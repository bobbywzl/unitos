import { Caveat, Noto_Serif_Display } from "next/font/google";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FunnelStepMark } from "@/components/funnel-step";
import { LangSwitcher } from "@/components/lang-switcher";
import { Logo } from "@/components/logo";
import { isAdmin } from "@/lib/admin-auth";
import { appleEnabled, authEnabled, currentUser, emailEnabled, googleEnabled } from "@/lib/auth";
import { billingOn } from "@/lib/billing/switch";
import { serverT } from "@/lib/i18n/server";
import { PlansStory } from "@/app/plans/plans-story";
import { BetaNotice } from "./beta-notice";
import { ReaderDeck } from "./reader-deck";
import { TrialBand } from "./trial-band";

export const dynamic = "force-dynamic";

// The sign-up email field's id: the trial band's offer jumps to it.
const SIGNUP_EMAIL_ID = "signup-email";

// The sign-in page's display face (.font-hero in globals.css): a condensed,
// high-contrast serif, set in capitals — the trial band's offer and the
// plans. Variable weight and width; .font-hero picks 900 and 66%.
const heroFont = Noto_Serif_Display({
  variable: "--font-hero",
  axes: ["wdth"],
  subsets: ["latin"],
  display: "swap",
});

// The sign-in page's handwriting face (.font-hand in globals.css): the hero,
// the line over the card, the card's title, and the beta notice's thanks
// and signature, as a person would write them. Latin only; Chinese falls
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
      className="flex h-[50px] w-full items-center justify-center gap-2.5 rounded-full bg-clay text-[15px] font-bold text-clay-fg shadow-[0_10px_24px_-12px_rgba(174,99,50,0.9)] hover:brightness-110 active:scale-[0.99]"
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

// The front door (SPEC.md §2), on a dark ground. The left side reads as
// made by hand: the hero, one sentence in a handwriting face with a pen
// stroke under the name, one handwritten line (no card needed) with a drawn arrow,
// and the sign-in card as a sheet of paper held by a strip of tape (the
// email alone, Start now, then Sign in, Google, and Apple). The right side
// is the reader deck, wider than the left: the tour, eight screens of the
// app that play in order. The two sides share a top edge and a bottom
// edge. Under the fold, when billing is on, the plans story
// (app/plans/plans-story.tsx) follows down a gradient from the dark ground
// to its cream. The wrapper carries .dark so every token resolves to the
// dark ramp, whatever theme the visitor's system prefers; the paper card
// carries --on-light, which sets the light theme's tokens again inside it.
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string; mode?: string }>;
}) {
  const { error, sent, mode: rawMode } = await searchParams;
  // The Unitos-account block has three modes: sign up (default), sign in
  // (email + password), forgot (email → reset link).
  const mode = rawMode === "in" || rawMode === "forgot" ? rawMode : "up";
  const enabled = authEnabled();
  if (enabled && (await currentUser())) redirect("/");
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
  };

  const inputCls =
    "h-12 w-full rounded-[14px] border border-ink/15 bg-white px-4 text-[15px] text-ink placeholder:text-sand-600 focus:border-clay focus:outline-none";
  const link = "font-semibold text-clay hover:brightness-110";
  // The sign-in card: a sheet of paper. --on-light turns the light theme's
  // tokens on inside it (globals.css).
  const paperCls = "si-paper relative rounded-[18px] p-[22px]";
  const onLight = { ["--on-light" as string]: "1" };
  const deckTabs = t("signin.deckTabs").split("|");
  const deckCaptions = t("signin.deckCaptions").split("|");
  const cardTitle =
    mode === "in"
      ? t("signin.signinTitle")
      : mode === "forgot"
        ? t("signin.forgotTitle")
        : t("signin.ctaTitle");

  return (
    <div
      className={`${heroFont.variable} ${handFont.variable} dark relative flex min-h-screen flex-col overflow-x-clip bg-[#14110d] text-ink`}
    >
      {/* The onboarding funnel (lib/funnel.ts): the first step. */}
      <FunnelStepMark step="signin" />
      {/* Backdrop: clay glow + dot lattice + the mark covering the top-left quadrant, behind everything */}
      <div aria-hidden className="signin-glow pointer-events-none absolute inset-0" />
      <div aria-hidden className="signin-dots pointer-events-none absolute inset-0" />
      <div aria-hidden className="pointer-events-none absolute top-0 left-0 h-1/2 w-1/2 opacity-[0.07]">
        <Logo size="100%" fit="cover" className="text-clay" />
      </div>

      <header className="relative z-10 mx-auto flex w-full max-w-[1560px] items-center justify-between px-6 pt-6 sm:px-10">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl border border-clay/30 bg-clay/12">
            <Logo size={22} className="text-clay" />
          </span>
          <span className="font-display text-xl text-ink">{t("common.appName")}</span>
        </div>
        <LangSwitcher />
      </header>

      {/* The beta notice, once per tab: Unitos is in beta, and free and
          unlimited for beta accounts for now. */}
      {enabled && <BetaNotice />}

      <main className="relative z-10 mx-auto w-full max-w-[1560px] flex-1 px-6 pt-10 pb-20 sm:px-10 lg:pt-4">
        <section className="grid items-stretch gap-[clamp(28px,3.4vw,52px)] min-[1160px]:[grid-template-columns:minmax(0,0.74fr)_minmax(0,1.26fr)]">
          {/* The pitch: the hero at the top, the line and the card at the
              foot, so the column starts and ends where the deck does. */}
          <div className="rise-in relative flex flex-col @container">
            {/* One sentence in the handwriting face: "Your Second Brain."
                and then the name, in clay, with a pen stroke under it. The
                type sizes with the column (cqw). */}
            <h1 className="font-hand text-[length:clamp(2.6rem,13.4cqw,4.9rem)] leading-[1.08] text-balance text-ink">
              {t("signin.heroA")}{" "}
              <span className="relative inline-block text-clay">
                {t("signin.heroB")}
                <svg
                  viewBox="0 0 330 14"
                  preserveAspectRatio="none"
                  fill="none"
                  aria-hidden
                  className="si-stroke pointer-events-none absolute -bottom-[0.06em] left-0 h-[0.2em] w-full"
                >
                  <path
                    d="M3 9c44-7 92-6 142-2s112 3 182-4"
                    pathLength={1}
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </span>
            </h1>

            {error && (
              <p className="relative mt-6 max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
                {authErrors[error] ?? error}
              </p>
            )}

            <div aria-hidden className="min-h-8 flex-1" />

            {/* The line over the card, a drawn arrow from it down to the card. */}
            {enabled && (
              <p className="mb-5 flex max-w-[440px] items-end gap-2 pl-1 font-hand text-[length:clamp(1.6rem,6cqw,2.1rem)] leading-none text-[#e9a874]">
                {t("signin.noCard")}
                <svg
                  width="46"
                  height="40"
                  viewBox="0 0 46 40"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="-mb-3 shrink-0"
                  aria-hidden
                >
                  <path d="M4 6c16-4 30 4 31 26" />
                  <path d="m26 25 9 9 7-11" />
                </svg>
              </p>
            )}

            <div className="max-w-[440px]">
              <div className="relative">
                {/* The strip of tape that holds the sheet. */}
                <span aria-hidden className="si-tape absolute -top-3 left-1/2 z-10 h-6 w-[92px]" />
                {enabled && sent ? (
                  // Check your email — the account opens once the link is clicked.
                  <div className={paperCls} style={onLight}>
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
                    <Link href={mode === "forgot" ? "/signin?mode=forgot" : "/signin"} className={`mt-3 inline-block text-xs ${link}`}>
                      {t("signin.sentBack")}
                    </Link>
                  </div>
                ) : enabled ? (
                  <div className={paperCls} style={onLight}>
                    <p className="mb-3 font-hand text-[26px] leading-tight text-ink">{cardTitle}</p>
                    {emailEnabled() && mode === "up" && (
                      // Sign-up is the email alone: the confirmation link
                      // opens the account on the dashboard, and no card is
                      // asked for.
                      <form action="/api/auth/email/start" method="post" className="space-y-2.5">
                        <input
                          id={SIGNUP_EMAIL_ID}
                          name="email"
                          type="email"
                          required
                          autoComplete="email"
                          maxLength={200}
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.startNow")} />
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
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <input
                          name="password"
                          type="password"
                          required
                          autoComplete="current-password"
                          maxLength={200}
                          placeholder={t("signin.passwordLabel")}
                          aria-label={t("signin.passwordLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.signIn")} />
                        <p className="flex justify-between text-xs text-sand-600">
                          <Link href="/signin?mode=forgot" className={link}>
                            {t("signin.forgot")}
                          </Link>
                          <Link href="/signin" className={link}>
                            {t("signin.toSignup")}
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
                          placeholder={t("signin.emailLabel")}
                          aria-label={t("signin.emailLabel")}
                          className={inputCls}
                        />
                        <UnitosButton label={t("signin.sendReset")} />
                        <p className="text-center text-xs text-sand-600">
                          <Link href="/signin?mode=in" className={link}>
                            {t("signin.toSignin")}
                          </Link>
                        </p>
                      </form>
                    )}
                    {emailEnabled() && (mode === "up" || googleEnabled() || appleEnabled()) && (
                      <div className="my-3.5 flex items-center gap-3 text-[11px] text-sand-600">
                        <span className="h-px flex-1 bg-ink/10" />
                        {t("signin.or")}
                        <span className="h-px flex-1 bg-ink/10" />
                      </div>
                    )}
                    <div className="space-y-2.5">
                      {/* Someone with an account sees where to go at once:
                          Sign in, first under "or", as tall as Start now,
                          on every device and in the app. */}
                      {emailEnabled() && mode === "up" && (
                        <Link
                          href="/signin?mode=in"
                          className="flex h-[50px] w-full items-center justify-center rounded-full border border-ink/20 bg-ink/[0.04] text-[15px] font-bold text-ink hover:bg-ink/[0.09] active:scale-[0.99]"
                        >
                          {t("signin.signIn")}
                        </Link>
                      )}
                      {googleEnabled() && (
                        <a
                          href="/api/auth/login"
                          className="flex h-12 items-center justify-center gap-2.5 rounded-full border border-ink/15 bg-white text-sm font-semibold text-[#3c4043] hover:bg-[#f1eee9] active:scale-[0.99]"
                        >
                          <GoogleMark />
                          {t("signin.google")}
                        </a>
                      )}
                      {appleEnabled() && (
                        <a
                          href="/api/auth/apple/login"
                          className="flex h-12 items-center justify-center gap-2.5 rounded-full bg-ink text-sm font-semibold text-paper hover:brightness-95 active:scale-[0.99]"
                        >
                          <AppleMark />
                          {t("signin.apple")}
                        </a>
                      )}
                    </div>
                    <p className="mt-3 text-center text-[11px] leading-relaxed text-sand-600">{t("signin.accountNote")}</p>
                  </div>
                ) : (
                  <div className={paperCls} style={onLight}>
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

            </div>
          </div>

          {/* The reader deck: the tour, eight screens that play in order */}
          <div className="rise-in-late relative min-w-0">
            <ReaderDeck
              tabs={deckTabs}
              captions={deckCaptions}
              prevLabel={t("signin.deckPrev")}
              nextLabel={t("signin.deckNext")}
            />
          </div>
        </section>

        {/* The trial band: the lead line and the offer, under the card and
            the deck, above the plans. Only where sign-in is on: a
            single-reader instance has no trial. The offer jumps to the
            sign-up email field. */}
        {enabled && (
          <TrialBand lead={t("signin.trialLead")} offer={t("signin.trialOffer")} emailId={SIGNUP_EMAIL_ID} />
        )}
      </main>

      {plans && (
        <>
          <div aria-hidden className="si-to-plans relative z-10" />
          <div className="plans-root">
            <PlansStory preview={!plansOn} />
          </div>
        </>
      )}

      <footer className="relative z-10 border-t border-white/[0.06] bg-[#0b0a08]">
        <div className="mx-auto flex w-full max-w-[1560px] flex-col items-center justify-between gap-2 px-6 py-5 text-[11px] text-sand-600 sm:flex-row sm:px-10">
          <span className="flex items-center gap-1.5">
            <Logo size={14} className="text-clay/80" />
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
  );
}
