import { Caveat, Noto_Serif_Display } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FunnelStepMark } from "@/components/funnel-step";
import { LangSwitcher } from "@/components/lang-switcher";
import { Logo } from "@/components/logo";
import { isAdmin } from "@/lib/admin-auth";
import {
  appleEnabled,
  authEnabled,
  currentUser,
  emailEnabled,
  googleEnabled,
  readPendingSignup,
  SIGNUP_COOKIE,
} from "@/lib/auth";
import { billingOn } from "@/lib/billing/switch";
import { INVITE_COOKIE } from "@/lib/constants";
import { invitationByToken, invitationFacts } from "@/lib/invitations";
import { serverT } from "@/lib/i18n/server";
import { PlansStory } from "@/app/plans/plans-story";
import { BetaNotice } from "./beta-notice";
import { SigninIntro } from "./intro";
import { ReaderDeck } from "./reader-deck";

export const dynamic = "force-dynamic";

// The sign-in page's display face (.font-hero in globals.css): a condensed,
// high-contrast serif, set in capitals — the intro's two lines and the line
// at the top of the page. Variable weight and width; .font-hero picks 900
// and 66%.
const heroFont = Noto_Serif_Display({
  variable: "--font-hero",
  axes: ["wdth"],
  subsets: ["latin"],
  display: "swap",
});

// The sign-in page's handwriting face (.font-hand in globals.css): the
// card's title, the line under the card, and the beta notice's title,
// thanks, and signature, as a person would write them. Latin only; Chinese falls
// back to a brush face of the system.
const handFont = Caveat({
  variable: "--font-hand",
  weight: "700",
  subsets: ["latin"],
  display: "swap",
});

function GoogleMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.1 38 46.5 31.8 46.5 24.5z"
      />
      <path
        fill="#FBBC05"
        d="M10.5 28.6a14.5 14.5 0 0 1 0-9.2l-7.9-6.2a24 24 0 0 0 0 21.6l7.9-6.2z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.3 0 11.6-2.1 15.5-5.7l-7.7-6c-2.1 1.4-4.8 2.3-7.8 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.2C6.5 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}

function AppleMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M17.05 12.54c-.03-2.36 1.93-3.49 2.02-3.55-1.1-1.61-2.81-1.83-3.42-1.85-1.45-.15-2.84.86-3.58.86-.74 0-1.88-.84-3.1-.82-1.59.02-3.06.93-3.88 2.36-1.66 2.87-.42 7.12 1.19 9.45.79 1.14 1.73 2.42 2.96 2.37 1.19-.05 1.64-.77 3.08-.77s1.84.77 3.1.75c1.28-.02 2.09-1.16 2.87-2.31.9-1.32 1.28-2.6 1.3-2.67-.03-.01-2.5-.96-2.54-3.82ZM14.7 5.6c.65-.79 1.09-1.89.97-2.98-.94.04-2.07.62-2.74 1.41-.6.7-1.13 1.82-.99 2.89 1.05.08 2.11-.53 2.76-1.32Z" />
    </svg>
  );
}

// The clay submit pill every Unitos-account form ends in: the mark, the
// label, an arrow.
function UnitosButton({ label }: { label: string }) {
  return (
    <button
      type="submit"
      className="flex h-[50px] w-full items-center justify-center gap-2.5 rounded-full bg-clay text-[15px] font-bold text-clay-fg hover:brightness-110 active:scale-[0.99]"
    >
      <Logo size={16} />
      {label}
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M5 12h14m-6-6 6 6-6 6" />
      </svg>
    </button>
  );
}

// The front door (SPEC.md §2), on the plain off-white ground of the app.
// It opens with the intro (signin/intro.tsx): two huge lines at the center,
// then the mark at the top left; the lines go and the mark stays. Then the
// page loads in: one line plastered across the top, and under it two equal
// halves. The left half is the sign-in card alone, as wide as its half: a
// plain light card. It holds two buttons: Start, which makes a virtual
// account (lib/virtual.ts) and opens the dashboard with no question, and
// under it the smaller Sign in, which opens the one flow for sign in and
// sign up (the email, Continue, then Google and Apple; the email or the
// provider decides the next step). A person on a virtual account who comes
// here to sign up sees that flow at once. Under the card, one line: no card
// needed, two months free. The right half is the reader deck alone: the
// tour, eight screens of the app that play in order. Under the fold, when
// billing is on, the plans story (app/plans/plans-story.tsx) follows on its
// own cream. The wrapper carries --on-light, so the light theme's tokens
// hold on this page whatever theme the account or the system prefers.
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string; mode?: string; email?: string; via?: string }>;
}) {
  const { error, sent, mode: rawMode, email: rawEmail, via } = await searchParams;
  const enabled = authEnabled();
  // The email Continue carried to the next step.
  const email = typeof rawEmail === "string" ? rawEmail.slice(0, 200) : "";
  // Google or Apple verified an email with no account yet (lib/auth.ts, the
  // pending sign-up): the sign-up box shows that email, and Start now
  // creates the account.
  const pending =
    rawMode === "up" && (via === "google" || via === "apple")
      ? readPendingSignup((await cookies()).get(SIGNUP_COOKIE)?.value)
      : null;
  const user = enabled ? await currentUser() : null;
  if (user && !user.virtual) redirect("/");
  // A virtual account is here to sign up: no Start, no beta notice.
  const virtual = Boolean(user?.virtual);
  // The reader came by an invitation's link (app/invite/[token]): the card
  // is lit, says who invited them, and holds the invited email. It opens on
  // the sign-in flow, not on Start: only the invited email gets in.
  const invitation = enabled ? await invitationByToken((await cookies()).get(INVITE_COOKIE)?.value) : null;
  const invited = invitation ? await invitationFacts(invitation) : null;
  // The card has five modes. first: Start, and Sign in under it. sign: one
  // screen for sign in and sign up — the email, Continue, then Google and
  // Apple; a virtual account, an invited reader, and a failed step land here. in: the sign-in
  // step, email and password. up: the sign-up box, for an email with no
  // account (from Continue, or from Google or Apple). forgot: email → reset
  // link.
  const mode =
    rawMode === "in" || rawMode === "forgot"
      ? rawMode
      : rawMode === "up" && (email || pending)
        ? "up"
        : rawMode === "sign" || virtual || error || invited
          ? "sign"
          : "first";
  const t = await serverT();
  // The plans story under the fold (SPEC.md §24): while the billing switch
  // is on, or as the admin's preview; off, the page ends at the front door.
  const plansOn = enabled && (await billingOn());
  const plans = plansOn || (enabled && (await isAdmin()));

  // Known failure phrases → the UI language (unknown → raw).
  const authErrors: Record<string, string> = {
    "Google returned no code": t("signin.errNoCode"),
    "Apple returned no code": t("signin.errAppleNoCode"),
    "Sign-in state mismatch — try again": t("signin.errState"),
    "Could not verify your Google identity": t("signin.errVerify"),
    "Could not verify your Apple identity": t("signin.errAppleVerify"),
    "Enter a valid email": t("signin.errEmailInvalid"),
    "Could not send the confirmation email — try again": t("signin.errEmailSend"),
    "Confirmation link expired or already used — request a new one": t("signin.errEmailToken"),
    "Wrong email or password": t("signin.errBadLogin"),
    "This account has no password yet — use Forgot password to set one":
      t("signin.errNoPassword"),
    "This email is blocked": t("signin.errBlocked"),
    "Sign-in expired or already used — try again": t("signin.errExpired"),
  };

  const inputCls =
    "h-12 w-full rounded-[14px] border border-ink/15 bg-white px-4 text-[15px] text-ink placeholder:text-sand-600 focus:border-clay focus:outline-none";
  const link = "font-semibold text-clay hover:brightness-110";
  // The sign-in card: plain and light. On the first screen it glows
  // (.si-glow); for a reader who came by an invitation it is lit (.si-invited).
  const cardCls = `si-card relative rounded-[20px] bg-card p-6 sm:p-7${invited ? " si-invited" : ""}`;
  const deckTabs = t("signin.deckTabs").split("|");
  const deckCaptions = t("signin.deckCaptions").split("|");
  const cardTitle =
    mode === "in"
      ? t("signin.signinTitle")
      : mode === "forgot"
        ? t("signin.forgotTitle")
        : mode === "up"
          ? t("signin.ctaTitle")
          : mode === "sign"
            ? t("signin.firstTitle")
            : "";

  return (
    <div
      className={`${heroFont.variable} ${handFont.variable} relative flex min-h-screen flex-col overflow-x-clip bg-paper text-ink`}
      style={{ ["--on-light" as string]: "1" }}
    >
      {/* The onboarding funnel (lib/funnel.ts): the first step. */}
      <FunnelStepMark step="signin" />

      {/* The intro, once per tab, and the mark at the top left. */}
      <SigninIntro lineA={t("signin.heroA")} lineB={t("signin.heroB")} />

      {/* The beta notice, once per tab, after the intro: Unitos is in beta,
          and free for beta accounts, with no limit on token usage. */}
      {enabled && !invited && !virtual && <BetaNotice />}

      <div className="si-after-intro flex flex-1 flex-col">
        <header className="relative z-10 mx-auto flex w-full max-w-[1560px] justify-end px-6 pt-6 sm:px-10">
          <LangSwitcher />
        </header>

        <main className="relative z-10 mx-auto w-full max-w-[1560px] flex-1 px-6 pt-6 pb-20 sm:px-10 sm:pt-2">
          {/* The line across the top. The mark stands at its left on a wide
              screen, so the line keeps clear of it. */}
          <h1 className="mx-auto max-w-[1200px] px-0 text-center font-hero text-[length:clamp(1.9rem,4.7vw,4.4rem)] leading-[1.02] text-balance text-ink uppercase max-sm:mt-14 sm:px-24">
            {t("signin.topLine")}
          </h1>

          {error && (
            <p className="relative mx-auto mt-6 max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-center text-sm text-red-700">
              {authErrors[error] ?? error}
            </p>
          )}

          <section className="mt-[clamp(28px,4vw,56px)] grid items-center gap-[clamp(28px,3.4vw,52px)] lg:grid-cols-2">
            {/* The left half: the sign-in card, as wide as the half, and the
                line under it. */}
            <div className="relative min-w-0">
              <div className="relative">
                {enabled && sent ? (
                  // Check your email — the account opens once the link is clicked.
                  <div className={cardCls}>
                    <span className="mb-3.5 flex size-11 items-center justify-center rounded-xl border border-clay/25 bg-clay/12 text-clay">
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <path d="M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm0 1 8 6 8-6" />
                      </svg>
                    </span>
                    <p className="text-base font-semibold text-ink">{t("signin.sentTitle")}</p>
                    <p className="mt-1.5 text-sm leading-relaxed text-sand-600">
                      {t(mode === "forgot" ? "signin.resetSentTo" : "signin.sentTo")}{" "}
                      <strong className="font-semibold text-ink">{sent}</strong>
                    </p>
                    <p className="mt-1.5 text-sm leading-relaxed text-sand-600">
                      {t(mode === "forgot" ? "signin.resetSentRest" : "signin.sentRest")}
                    </p>
                    <Link href={mode === "forgot" ? "/signin?mode=forgot" : "/signin?mode=sign"} className={`mt-3 inline-block text-xs ${link}`}>
                      {t("signin.sentBack")}
                    </Link>
                  </div>
                ) : enabled ? (
                  <div className={mode === "first" && !invited ? `${cardCls} si-glow` : cardCls}>
                    {invited && (
                      <p data-invited className="mb-2 text-sm font-semibold text-clay">
                        {t("signin.inviteLine", { name: invited.inviter, project: invited.project })}
                      </p>
                    )}
                    {cardTitle && (
                      <div className="mb-3.5 flex items-center gap-2">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-clay" aria-hidden>
                          <path d="M11 4l1.7 4.3L17 10l-4.3 1.7L11 16l-1.7-4.3L5 10l4.3-1.7L11 4Zm7 9 .9 2.1L21 16l-2.1.9L18 19l-.9-2.1L15 16l2.1-.9L18 13Z" />
                        </svg>
                        <span className="text-[16px] font-bold text-ink">{cardTitle}</span>
                      </div>
                    )}
                    {mode === "first" && (
                      // The two buttons of the front door. Start makes a
                      // virtual account and opens the dashboard
                      // (api/auth/start); Sign in, smaller and under it,
                      // opens the flow for sign in and sign up.
                      <form action="/api/auth/start" method="post" className="flex flex-col items-center gap-5 py-4">
                        <button
                          type="submit"
                          data-track="signin-start"
                          className="flex h-[72px] w-full items-center justify-center gap-3 rounded-full bg-clay text-[24px] font-bold text-clay-fg shadow-[0_14px_30px_-12px_rgba(174,99,50,0.9)] hover:brightness-110 active:scale-[0.99]"
                        >
                          <Logo size={24} />
                          {t("signin.start")}
                        </button>
                        <Link
                          href="/signin?mode=sign"
                          data-track="signin-sign-in"
                          className="rounded-full px-5 py-2 text-[15px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
                        >
                          {t("signin.signIn")}
                        </Link>
                      </form>
                    )}
                    {emailEnabled() && mode === "sign" && (
                      // One field for sign in and sign up: Continue sends
                      // the email, and the email decides the next step
                      // (api/auth/email/continue).
                      <form action="/api/auth/email/continue" method="post" className="space-y-2.5">
                        <input
                          name="email"
                          type="email"
                          required
                          autoComplete="email"
                          maxLength={200}
                          defaultValue={invited?.email}
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.continue")} />
                      </form>
                    )}
                    {mode === "up" && (pending || emailEnabled()) && (
                      // The sign-up box, for an email with no account. From
                      // Continue: Start now sends the confirmation link,
                      // which opens the account on the dashboard. From
                      // Google or Apple: the email is verified, and Start
                      // now creates the account. No card is asked for.
                      <form
                        action={pending ? "/api/auth/signup" : "/api/auth/email/start"}
                        method="post"
                        className="space-y-2.5"
                      >
                        <input
                          name="email"
                          type="email"
                          required
                          readOnly={Boolean(pending)}
                          autoComplete="email"
                          maxLength={200}
                          defaultValue={pending ? pending.email : email}
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.startNow")} />
                        <p className="text-center text-xs text-sand-600">
                          <Link href="/signin?mode=sign" className={link}>
                            {t("signin.sentBack")}
                          </Link>
                        </p>
                      </form>
                    )}
                    {emailEnabled() && mode === "in" && (
                      <form action="/api/auth/password/login" method="post" className="space-y-2.5">
                        <input
                          name="email"
                          type="email"
                          required
                          autoComplete="email"
                          maxLength={200}
                          defaultValue={email}
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <input
                          name="password"
                          type="password"
                          required
                          autoFocus={Boolean(email)}
                          autoComplete="current-password"
                          maxLength={200}
                          placeholder={t("signin.passwordLabel")}
                          aria-label={t("signin.passwordLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.signIn")} />
                        <p className="flex justify-between text-xs text-sand-600">
                          <Link
                            href={email ? `/signin?mode=forgot&email=${encodeURIComponent(email)}` : "/signin?mode=forgot"}
                            className={link}
                          >
                            {t("signin.forgot")}
                          </Link>
                          <Link href="/signin?mode=sign" className={link}>
                            {t("signin.sentBack")}
                          </Link>
                        </p>
                      </form>
                    )}
                    {emailEnabled() && mode === "forgot" && (
                      <form action="/api/auth/password/forgot" method="post" className="space-y-2.5">
                        <input
                          name="email"
                          type="email"
                          required
                          autoComplete="email"
                          maxLength={200}
                          defaultValue={email}
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.sendReset")} />
                        <p className="text-center text-xs text-sand-600">
                          <Link
                            href={email ? `/signin?mode=in&email=${encodeURIComponent(email)}` : "/signin?mode=in"}
                            className={link}
                          >
                            {t("signin.signIn")}
                          </Link>
                        </p>
                      </form>
                    )}
                    {mode === "sign" && emailEnabled() && (googleEnabled() || appleEnabled()) && (
                      <div className="my-3.5 flex items-center gap-3 text-[11px] text-sand-600">
                        <span className="h-px flex-1 bg-ink/10" />
                        {t("signin.or")}
                        <span className="h-px flex-1 bg-ink/10" />
                      </div>
                    )}
                    {/* Google and Apple, on the first screen alone: an account
                        signs in, a new email goes to the sign-up box. */}
                    <div className="space-y-2.5">
                      {mode === "sign" && googleEnabled() && (
                        <a
                          href="/api/auth/login"
                          className="flex h-12 items-center justify-center gap-2.5 rounded-full border border-ink/15 bg-white text-sm font-semibold text-[#3c4043] hover:bg-[#f1eee9] active:scale-[0.99]"
                        >
                          <GoogleMark />
                          {t("signin.google")}
                        </a>
                      )}
                      {mode === "sign" && appleEnabled() && (
                        <a
                          href="/api/auth/apple/login"
                          className="flex h-12 items-center justify-center gap-2.5 rounded-full bg-ink text-sm font-semibold text-paper hover:brightness-95 active:scale-[0.99]"
                        >
                          <AppleMark />
                          {t("signin.apple")}
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className={cardCls}>
                    <p className="text-sm font-semibold text-ink">{t("signin.singleTitle")}</p>
                    <p className="mt-1 text-xs leading-relaxed text-sand-600">{t("signin.singleDesc")}</p>
                    <Link
                      href="/"
                      className="mt-3 inline-block rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:brightness-110"
                    >
                      {t("signin.singleContinue")}
                    </Link>
                  </div>
                )}
              </div>

              {/* The line under the card. */}
              {enabled && (
                <p className="mt-5 text-center text-[15px] font-semibold text-balance text-sand-700">
                  {t("signin.noCard")}
                </p>
              )}
            </div>

            {/* The right half: the reader deck alone, the tour */}
            <div className="relative min-w-0">
              <ReaderDeck
                tabs={deckTabs}
                captions={deckCaptions}
                prevLabel={t("signin.deckPrev")}
                nextLabel={t("signin.deckNext")}
              />
            </div>
          </section>
        </main>

        {plans && (
          <div className="plans-root">
            <PlansStory preview={!plansOn} />
          </div>
        )}

        <footer className="relative z-10 border-t border-ink/10">
          <div className="mx-auto flex w-full max-w-[1560px] flex-col items-center justify-between gap-2 px-6 py-5 text-[11px] text-sand-700 sm:flex-row sm:px-10">
            <span className="flex items-center gap-1.5">
              <Logo size={14} className="text-clay" />
              {t("common.appName")}
            </span>
            <span>{t("signin.tagline")}</span>
            <span>
              <Link href="/privacy" className="hover:text-clay-700">
                {t("legal.seePrivacy")}
              </Link>
              <span aria-hidden> · </span>
              <Link href="/terms" className="hover:text-clay-700">
                {t("legal.seeTerms")}
              </Link>
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
