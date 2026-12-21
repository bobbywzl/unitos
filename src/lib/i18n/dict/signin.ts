// The sign-in page (/signin): the front door, on a dark ground — the hero and
// the sign-in card at the left, written as by hand; the reader deck's tour
// at the right. zh glossary: dict/common.ts.

export const en = {
  // The hero: one sentence. heroB is the name, in clay, with a pen stroke
  // under it.
  heroA: "Your Second Brain.",
  heroB: "Unitos.",
  // The trial band under the card and the deck, above the plans
  // (signin/trial-band.tsx): the lead line, then the offer, bigger, sparkling.
  trialLead: "Make things simple. See everything.",
  trialOffer: "Unitos Ultra, 2 months free!",
  ctaTitle: "New here? Start your first project",
  signinTitle: "Welcome back",
  forgotTitle: "Reset your password",
  // The sign-up card: the email alone, then Start now. No card, no name:
  // the confirmation link opens the account.
  startNow: "Start now — it's free",
  signIn: "Sign in",
  emailLabel: "Email",
  passwordLabel: "Password",
  confirmPasswordLabel: "Confirm password",
  forgot: "Forgot password?",
  toSignin: "Already have an account? Sign in",
  toSignup: "New here? Create one",
  sendReset: "Send the reset link",
  or: "or",
  google: "Continue with Google",
  apple: "Continue with Apple",
  accountNote: "Sign-in creates your account and keeps your projects yours.",
  // The line over the card, a drawn arrow from it to the card.
  noCard: "No card needed. Start now.",

  // The beta notice: opens once per tab when the page loads. Few words, set
  // large; no model is named. betaBow stands beside the bowing figure above
  // the card. The signature stands at the bottom right.
  betaTitle: "Unitos is in beta",
  betaBow: "Thank you!",
  betaThanks: "Thank you for being here early. Your projects and your feedback shape Unitos.",
  betaFree: "As our thanks, every beta account gets Unitos free, with no limit on token usage.",
  betaSigned: "— The Unitos team",
  betaContinue: "Continue",

  // Check-your-email state (/signin?sent=<email>; mode=forgot after a reset)
  sentTitle: "Check your email",
  sentTo: "We sent a confirmation link to",
  sentRest: "Click it to open your account. The link expires in 30 minutes.",
  resetSentTo: "If an account exists, a reset link is on its way to",
  resetSentRest: "Click it to set a new password. The link expires in 30 minutes.",
  sentBack: "Use a different email",

  // The confirmation email
  emailSubject: "Confirm your email — Unitos",
  emailTitle: "Confirm your email",
  emailBody: "Click the button to confirm this email address and create your Unitos account.",
  emailCta: "Confirm email",
  emailExpiry: "The link expires in 30 minutes.",
  emailIgnore: "If you did not request this, ignore this email.",

  // The reset email
  resetEmailSubject: "Reset your password — Unitos",
  resetEmailTitle: "Reset your password",
  resetEmailBody: "Click the button to set a new password for your Unitos account.",
  resetEmailCta: "Set a new password",

  // The reset page (/reset)
  setPassword: "Set password",
  resetTitle: "Set a new password",

  // The reader deck (signin/reader-deck.tsx): the tour's eight screens, in
  // the order they play, | separated — the tab of each and the caption
  // under it.
  deckTabs: "Import|Reader|Annotations|Notes|Notes full page|Annotations full page|Graph|Collaboration",
  deckCaptions: "Drop a PDF or paste a link. Unitos turns it into a document you can work on.|Select a passage. Simplify, explain, analyze, visualize, comment, or ask.|Zoom out. Every annotation of the document, in its kind color.|Notes beside the article. Drag a highlight into a note.|Compare notes. Hold one over another to merge.|Every annotation as a tile: by type, by section, or by document.|Every document and every link, drawn. The assistant answers across them.|Share a project. Every change signed.",
  deckPrev: "Previous screen",
  deckNext: "Next screen",

  tagline: "One project · every note anchored · accepted by you",

  // Single-reader mode
  singleTitle: "Sign-in is off on this instance.",
  singleDesc:
    "It runs as a single reader. Set SESSION_SECRET plus Google (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET), Apple (APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY), or email (RESEND_API_KEY, EMAIL_FROM) credentials to open sign-in.",
  singleContinue: "Open Unitos",

  // Callback errors
  errNoCode: "Google returned no code",
  errState: "Sign-in state mismatch — try again",
  errVerify: "Could not verify your Google identity",
  errAppleNoCode: "Apple returned no code",
  errAppleVerify: "Could not verify your Apple identity",
  errEmailInvalid: "Enter a valid email",
  errEmailSend: "Could not send the confirmation email — try again",
  errEmailToken: "Confirmation link expired or already used — request a new one",
  errBadLogin: "Wrong email or password",
  errNoPassword: "This account has no password yet — use Forgot password to set one",
  errBlocked: "This email is blocked",
  errPasswordShort: "Password must be at least 8 characters",
  errPasswordMatch: "Passwords do not match",
};
