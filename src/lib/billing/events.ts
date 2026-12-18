import type { Tier } from "@prisma/client";
import type Stripe from "stripe";
import { tierOfPriceId } from "@/lib/billing/config";
import { stripe } from "@/lib/billing/stripe";
import { db } from "@/lib/db";
import { recordFunnelStep } from "@/lib/funnel-record";
import { tierState } from "@/lib/tiers";

// Stripe events (SPEC.md §24): what a payment does to an account. One code
// path — the webhook and the confirmation page both come here, and every
// write is idempotent, so the two can land in either order or twice.
//
// The tier gates keep reading User.tier and User.trialEndsAt (TIERS.md):
// - A paid subscription writes tier = the tier bought, trialEndsAt = null.
// - A subscription that starts free on the trial (Stripe's status trialing)
//   leaves both alone while the trial runs: the trial holds Unitos Ultra
//   until its end, whatever tier was chosen for after it. The tier bought
//   lands with the first payment.
// - An ended subscription writes tier = PREMIUM, trialEndsAt = when it ended
//   (never ahead: a date ahead on PREMIUM is the trial): the account is
//   expired. One that ends while the trial runs leaves the trial alone.
// - Every paid invoice is one Purchase row: the receipt.

function idOf(x: string | { id: string } | null | undefined): string {
  return typeof x === "string" ? x : (x?.id ?? "");
}

// The tier a subscription or invoice buys: the tier whose price it carries,
// else the metadata the checkout set. The price is Stripe's own record;
// metadata is the fallback for a price that is no longer one of the four.
function tierOf(meta: Stripe.Metadata | null | undefined, priceId: string): Tier | null {
  const byPrice = tierOfPriceId(priceId);
  if (byPrice) return byPrice;
  const named = meta?.tier;
  return named === "PREMIUM" || named === "ULTRA" ? named : null;
}

// The account: the account whose Stripe customer this is, else the
// metadata's userId when that account exists. The customer is Stripe's own
// record of who pays; metadata is the fallback for the first checkout event,
// which can land before User.stripeCustomerId is written.
async function userIdOf(
  meta: Stripe.Metadata | null | undefined,
  customer: string | { id: string } | null | undefined,
): Promise<string | null> {
  const customerId = idOf(customer);
  if (customerId) {
    const user = await db.user.findFirst({ where: { stripeCustomerId: customerId }, select: { id: true } });
    if (user) return user.id;
  }
  if (meta?.userId) {
    const user = await db.user.findUnique({ where: { id: meta.userId }, select: { id: true } });
    if (user) return user.id;
  }
  return null;
}

/** Whether an event is older than what the account holds: the same
    subscription, with a period that ends before the one stored. Stripe
    retries an event for days, so an old one can land after a newer one; it
    must not move the period's end back, nor the tier with it. */
async function staleFor(userId: string, subscriptionId: string, periodEnd: Date): Promise<boolean> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { subscriptionId: true, subscriptionEndsAt: true } });
  return Boolean(user && subscriptionId && user.subscriptionId === subscriptionId && user.subscriptionEndsAt && periodEnd < user.subscriptionEndsAt);
}

/** The line of an invoice that says what it buys: the subscription's own
    line, not a proration (an upgrade's invoice credits the unused time of the
    old price first); an invoice of prorations alone takes its largest
    charge. */
function mainLine(invoice: Stripe.Invoice): Stripe.InvoiceLineItem | undefined {
  const lines = invoice.lines.data;
  const proration = (l: Stripe.InvoiceLineItem) =>
    Boolean(l.parent?.subscription_item_details?.proration || l.parent?.invoice_item_details?.proration);
  const latest = (list: Stripe.InvoiceLineItem[]) => [...list].sort((a, b) => b.period.end - a.period.end)[0];
  return latest(lines.filter((l) => !proration(l))) ?? [...lines].sort((a, b) => b.amount - a.amount)[0];
}

const PAID: readonly Stripe.Subscription.Status[] = ["active", "trialing"];
const ENDED: readonly Stripe.Subscription.Status[] = ["canceled", "unpaid", "incomplete_expired"];

export async function applySubscription(sub: Stripe.Subscription): Promise<void> {
  const priceId = idOf(sub.items.data[0]?.price);
  const tier = tierOf(sub.metadata, priceId);
  const userId = await userIdOf(sub.metadata, sub.customer);
  if (!tier || !userId) return;
  const periodEnd = new Date(Math.max(0, ...sub.items.data.map((i) => i.current_period_end)) * 1000);
  const customerId = idOf(sub.customer);

  if (PAID.includes(sub.status)) {
    if (await staleFor(userId, sub.id, periodEnd)) return;
    const before = await db.user.findUnique({
      where: { id: userId },
      select: { subscriptionId: true, tier: true, trialEndsAt: true },
    });
    // Started free on the trial: the trial keeps Unitos Ultra until its end.
    const onTrial = sub.status === "trialing" && before !== null && tierState(before) === "trial";
    await db.user.update({
      where: { id: userId },
      data: {
        stripeCustomerId: customerId || undefined,
        subscriptionId: sub.id,
        subscriptionTier: tier,
        subscriptionEndsAt: periodEnd,
        ...(onTrial ? {} : { tier, trialEndsAt: null }),
      },
    });
    // The onboarding funnel (lib/funnel.ts): the subscribed step, once per
    // subscription. The confirmation page and the webhook both apply the
    // session; the second finds the subscription already on the account.
    if (before && before.subscriptionId !== sub.id) await recordFunnelStep("subscribed", userId);
    return;
  }
  if (ENDED.includes(sub.status)) {
    // Only the subscription the account holds ends its tier. An older one
    // Stripe reports late does nothing.
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { subscriptionId: true, tier: true, trialEndsAt: true },
    });
    if (!user || user.subscriptionId !== sub.id) return;
    const now = new Date();
    await db.user.update({
      where: { id: userId },
      data: {
        subscriptionId: "",
        subscriptionTier: null,
        subscriptionEndsAt: null,
        // Canceled while the trial runs: the trial goes on to its end.
        ...(tierState(user, now) === "trial"
          ? {}
          : { tier: "PREMIUM" as const, trialEndsAt: periodEnd < now ? periodEnd : now }),
      },
    });
    return;
  }
  // past_due, paused, incomplete: the tier holds until Stripe ends the
  // subscription. The period's end is kept current.
  if (await staleFor(userId, sub.id, periodEnd)) return;
  await db.user.updateMany({
    where: { id: userId, subscriptionId: sub.id },
    data: { subscriptionEndsAt: periodEnd },
  });
}

/** Record a paid invoice as a Purchase and keep the tier on. Returns the
    purchase id, or null when the invoice is not paid, paid nothing (the
    trial's first invoice; a receipt is one payment), or names no account. */
export async function recordInvoice(invoice: Stripe.Invoice): Promise<string | null> {
  if (invoice.status !== "paid" || invoice.amount_paid === 0) return null;
  const details = invoice.parent?.subscription_details ?? null;
  const subscriptionId = idOf(details?.subscription);
  const line = mainLine(invoice);
  const priceId = idOf(line?.pricing?.price_details?.price);
  const tier = tierOf(details?.metadata, priceId);
  const userId = await userIdOf(details?.metadata, invoice.customer);
  if (!tier || !userId) return null;
  const period = line?.period ?? { start: invoice.period_start, end: invoice.period_end };
  const periodStart = new Date(period.start * 1000);
  const periodEnd = new Date(period.end * 1000);
  const paidAt = new Date((invoice.status_transitions.paid_at ?? invoice.created) * 1000);
  const links = {
    number: invoice.number ?? "",
    amount: invoice.amount_paid,
    currency: invoice.currency,
    hostedInvoiceUrl: invoice.hosted_invoice_url ?? "",
    invoicePdfUrl: invoice.invoice_pdf ?? "",
  };
  const purchase = await db.purchase.upsert({
    where: { stripeInvoiceId: invoice.id },
    create: { userId, tier, stripeInvoiceId: invoice.id, subscriptionId, periodStart, periodEnd, paidAt, ...links },
    update: links,
    select: { id: true },
  });
  // A paid invoice keeps the tier on: the same write the subscription
  // event makes, so a late subscription event cannot leave a paid account
  // gated. An old invoice that lands late is kept as its receipt and changes
  // nothing on the account.
  if (await staleFor(userId, subscriptionId, periodEnd)) return purchase.id;
  await db.user.update({
    where: { id: userId },
    data: {
      stripeCustomerId: idOf(invoice.customer) || undefined,
      subscriptionId: subscriptionId || undefined,
      subscriptionTier: tier,
      subscriptionEndsAt: periodEnd,
      tier,
      trialEndsAt: null,
    },
  });
  return purchase.id;
}

/** A completed checkout: the subscription it started and the invoice it
    paid. The confirmation page calls this too, so the tier is on before the
    webhook lands. */
export async function applyCheckoutSession(
  session: Stripe.Checkout.Session,
): Promise<{ purchaseId: string | null }> {
  const userId = await userIdOf(session.metadata, session.customer);
  const customerId = idOf(session.customer);
  if (userId && customerId) {
    await db.user.updateMany({
      where: { id: userId, stripeCustomerId: "" },
      data: { stripeCustomerId: customerId },
    });
  }
  if (session.subscription) {
    const sub =
      typeof session.subscription === "string"
        ? await stripe().subscriptions.retrieve(session.subscription)
        : session.subscription;
    await applySubscription(sub);
  }
  let purchaseId: string | null = null;
  if (session.invoice) {
    const invoice =
      typeof session.invoice === "string" ? await stripe().invoices.retrieve(session.invoice) : session.invoice;
    purchaseId = await recordInvoice(invoice);
  }
  return { purchaseId };
}

// A refunded charge marks its invoice's Purchase refunded. The charge names
// its payment intent; the invoice payments list names the invoice.
async function applyRefund(charge: Stripe.Charge): Promise<void> {
  if (!charge.refunded) return;
  const paymentIntent = idOf(charge.payment_intent);
  if (!paymentIntent) return;
  const payments = await stripe().invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntent },
    limit: 10,
  });
  const invoiceIds = payments.data.map((p) => idOf(p.invoice)).filter(Boolean);
  if (invoiceIds.length === 0) return;
  await db.purchase.updateMany({
    where: { stripeInvoiceId: { in: invoiceIds } },
    data: { status: "REFUNDED" },
  });
}

/** Every Stripe event the webhook handles. Unknown types do nothing. */
export async function applyStripeEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    // A payment method that settles later (a bank debit) completes the
    // session unpaid and pays it days after: both events come here, and
    // applyCheckoutSession grants nothing until the subscription is active
    // and the invoice is paid.
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      await applyCheckoutSession(event.data.object);
      return;
    case "checkout.session.async_payment_failed":
      // Nothing was granted: the subscription stays incomplete and expires
      // (customer.subscription.updated, below). Logged so the operator can
      // see a first payment that never settled.
      console.warn(
        `[billing] checkout ${event.data.object.id} payment failed (customer ${idOf(event.data.object.customer)})`,
      );
      return;
    case "invoice.paid":
      await recordInvoice(event.data.object);
      return;
    case "invoice.payment_failed": {
      // A renewal that did not pay. Stripe retries and emails the customer
      // (Dashboard: Billing → Subscriptions and emails → Manage failed
      // payments); the subscription goes past_due, which holds the tier,
      // and ends as unpaid or canceled, which ends it. Logged only.
      const invoice = event.data.object;
      console.warn(
        `[billing] invoice ${invoice.id} payment failed (customer ${idOf(invoice.customer)}, attempt ${invoice.attempt_count})`,
      );
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await applySubscription(event.data.object);
      return;
    case "charge.refunded":
      await applyRefund(event.data.object);
      return;
    default:
      return;
  }
}
