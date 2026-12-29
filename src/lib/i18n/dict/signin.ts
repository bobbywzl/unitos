// The sign-in page (/signin): the front door, on the app's off-white ground —
// the intro, the line across the top, the sign-in card in the left half,
// the reader deck's tour in the right half. zh glossary: dict/common.ts.

export const en = {
  // The intro (signin/intro.tsx): two lines at the center of the screen,
  // huge, in capitals. heroB is the name, in clay.
  heroA: "Your Second Brain",
  heroB: "Unitos",
  // The line across the top of the page, in capitals.
  topLine: "Make things simple. See everything.",
  // The first screen of the card: one flow for sign in and sign up.
  firstTitle: "Sign in or sign up",
  // The front door's big button: it makes a virtual account and opens the
  // dashboard. Sign in (signIn) stands under it, smaller.
  start: "Start",
  continue: "Continue",
  ctaTitle: "New here? Start your first project",
  signinTitle: "Welcome back",
  forgotTitle: "Reset your password",
  // The sign-up box, for an email with no account: the email, then Start
  // now. No card, no name: the confirmation link opens the account.
  startNow: "Start now — it's free",
  signIn: "Sign in",
  emailLabel: "Email",
  passwordLabel: "Password",
  confirmPasswordLabel: "Confirm password",
  forgot: "Forgot password?",
  sendReset: "Send the reset link",
  or: "or",
  google: "Continue with Google",
  apple: "Continue with Apple",
  // The line under the card.
  noCard: "No card needed. Try everything for 2 months free.",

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
  deckCaptions: "Drop a PDF or paste a link. Unitos turns it into a document you can work on.|Select a passage. Highlight, simplify, comment, explain, ask, or visualize.|Zoom out. Every annotation of the document, in its kind color.|Add a passage to a note. Write beside the article.|Compare notes side by side. Merge two into one.|Every annotation of the project on one page. Open one, or search them all.|Every document and every link, drawn. The assistant answers across them.|Share a project. Read, comment, and reply together.",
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
  errExpired: "Sign-in expired or already used — try again",
  errPasswordShort: "Password must be at least 8 characters",
  errPasswordMatch: "Passwords do not match",
  // An invitation (lib/invitations.ts): the email's subject and heading, and
  // the line on the lit sign-in card.
  inviteLine: "{name} invited you to {project}",
  inviteCta: "Open project",
  // An invitation opened by another account (app/invite/page.tsx).
  inviteFor: "This invitation is for {email}",
  inviteSignedInAs: "You are signed in as {email}",
  inviteSwitch: "Switch account",
};
