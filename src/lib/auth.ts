import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  sign as cryptoSign,
  timingSafeEqual,
} from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { User } from "@prisma/client";
import { ACCOUNT_COOKIE, APPLE_STATE_COOKIE, SESSION_COOKIE, STATE_COOKIE, USER_ID, VIRTUAL_SESSION_PREFIX } from "@/lib/constants";
import { emailBlocked } from "@/lib/block";
import { db } from "@/lib/db";
import { sendConfirmationEmail, sendResetEmail } from "@/lib/email";
import { recordFunnelStep } from "@/lib/funnel-record";
import type { Lang } from "@/lib/i18n/config";
import { outboundFetch } from "@/lib/outbound-fetch";
import { trialEnd } from "@/lib/tiers";
import { mergeVirtual, VIRTUAL_NAME } from "@/lib/virtual";

// Google, Apple, and email sign-in (Scalae pattern): hand-rolled OIDC
// authorization-code flows plus an email confirmation flow, no dependencies;
// sessions in the database, token in an httpOnly cookie. Accounts key on the
// email, so one person signing in through any provider lands in one account.
// A blocked email (lib/block.ts, the admin accounts page) is refused at every
// door here: signIn, passwordLogin, startEmailConfirmation,
// startPasswordReset, resetPassword.
//
// DUAL MODE: with SESSION_SECRET plus any provider's credentials set,
// /signin gates the app and corpora belong to accounts. Unset, sign-in is off
// and the app runs as the local reader (USER_ID) — deploys never brick on
// missing credentials. The /admin area keeps its own ADMIN_PASSWORD gate,
// decoupled from reader sign-in.

export { ACCOUNT_COOKIE, APPLE_STATE_COOKIE, SESSION_COOKIE, STATE_COOKIE };

const SESSION_DAYS = 30;

export function googleEnabled(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.SESSION_SECRET,
  );
}

export function appleEnabled(): boolean {
  return Boolean(
    process.env.APPLE_CLIENT_ID &&
      process.env.APPLE_TEAM_ID &&
      process.env.APPLE_KEY_ID &&
      process.env.APPLE_PRIVATE_KEY &&
      process.env.SESSION_SECRET,
  );
}

export function emailEnabled(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.SESSION_SECRET,
  );
}

export function authEnabled(): boolean {
  return googleEnabled() || appleEnabled() || emailEnabled();
}

// The implicit reader when sign-in is off. Not a database row.
export const LOCAL_USER: User = {
  id: USER_ID,
  email: "local@dissect",
  name: "Local reader",
  picture: "",
  symbol: "",
  color: "",
  passwordHash: "",
  tier: "ULTRA", // the local reader owns the instance; nothing is gated
  trialEndsAt: null,
  driveRefreshToken: "", // linking needs an account row; the local reader uses the per-visit grant
  driveScope: "",
  stripeCustomerId: "", // billing needs an account row; the local reader never pays
  subscriptionId: "",
  subscriptionTier: null,
  subscriptionEndsAt: null,
  activeSeconds: 0,
  billingAskedAt: null,
  resetAt: null,
  virtual: false,
  virtualIp: "",
  virtualAdds: 0,
  createdAt: new Date(0),
  lastSeenAt: new Date(0),
};

const hmac = (data: string) =>
  createHmac("sha256", process.env.SESSION_SECRET ?? "dev").update(data).digest("hex");

// Signed OAuth state: random nonce + HMAC, round-tripped via cookie.
export function newState(): string {
  const nonce = randomBytes(16).toString("hex");
  return `${nonce}.${hmac(nonce)}`;
}

export function stateValid(state: string | null | undefined): boolean {
  if (!state) return false;
  const [nonce, sig] = state.split(".");
  if (!nonce || !sig) return false;
  const expect = hmac(nonce);
  try {
    return timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
  } catch {
    return false;
  }
}

// ── The pending sign-up ─────────────────────────────────────────────────────
// Google or Apple verified an email that has no account yet: the callback
// makes no account. It keeps the verified profile in a signed cookie and
// opens the sign-up box (/signin?mode=up&via=…); Start now there creates the
// account (POST /api/auth/signup). The cookie is the profile and its expiry
// in base64url, then the HMAC: 15 minutes, httpOnly.

export const SIGNUP_COOKIE = "dissect-signup";
const SIGNUP_MINUTES = 15;
export type PendingSignup = { email: string; name: string; picture: string };

export function setPendingSignup(res: NextResponse, profile: PendingSignup): void {
  const body = Buffer.from(
    JSON.stringify({ ...profile, exp: Date.now() + SIGNUP_MINUTES * 60_000 }),
  ).toString("base64url");
  res.cookies.set(SIGNUP_COOKIE, `${body}.${hmac(`signup.${body}`)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SIGNUP_MINUTES * 60,
  });
}

export function clearPendingSignup(res: NextResponse): void {
  res.cookies.set(SIGNUP_COOKIE, "", { path: "/", maxAge: 0 });
}

/** The verified profile a signed, unexpired cookie value holds, else null. */
export function readPendingSignup(value: string | null | undefined): PendingSignup | null {
  if (!value) return null;
  const [body, sig] = value.split(".");
  if (!body || !sig) return null;
  try {
    if (!timingSafeEqual(Buffer.from(sig), Buffer.from(hmac(`signup.${body}`)))) return null;
    const data: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof data !== "object" || data === null) return null;
    const { email, name, picture, exp } = data as Record<string, unknown>;
    if (typeof email !== "string" || typeof name !== "string" || typeof picture !== "string") return null;
    if (typeof exp !== "number" || exp < Date.now()) return null;
    return { email, name, picture };
  } catch {
    return null;
  }
}

/** Whether an account holds this email. */
export async function accountExists(email: string): Promise<boolean> {
  const user = await db.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
  return Boolean(user);
}

// The app's own origin, for OAuth redirect URIs (proxy-aware on Vercel).
export function appOrigin(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

// The one redirect URI registered on the Google OAuth client. Sign-in and
// Link Google Drive (lib/drive/link.ts) both send it: Google rejects any
// redirect_uri not on the client's list (redirect_uri_mismatch), so a second
// callback path would need a second console entry, and this one is already
// there for sign-in.
export function googleRedirectUri(origin: string): string {
  return `${origin}/api/auth/callback`;
}

export function googleAuthUrl(origin: string, state: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: googleRedirectUri(origin),
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

type IdTokenClaims = {
  iss?: string;
  aud?: string;
  exp?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
};

// Exchange the authorization code server-to-server and validate the identity.
// The id_token arrives directly from Google's token endpoint over TLS, so
// claims validation (iss/aud/exp/email_verified) suffices without local JWKS
// signature verification.
export async function exchangeCode(
  origin: string,
  code: string,
): Promise<{ email: string; name: string; picture: string } | null> {
  const res = await outboundFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: googleRedirectUri(origin),
      grant_type: "authorization_code",
    }).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    console.error("[auth] google token exchange failed:", res.status, await res.text());
    return null;
  }
  const data = (await res.json()) as { id_token?: string };
  if (!data.id_token) return null;
  const payload = data.id_token.split(".")[1];
  if (!payload) return null;
  let claims: IdTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as IdTokenClaims;
  } catch {
    return null;
  }
  const issOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  const audOk = claims.aud === process.env.GOOGLE_CLIENT_ID;
  const fresh = (claims.exp ?? 0) * 1000 > Date.now();
  if (!issOk || !audOk || !fresh || !claims.email || claims.email_verified === false) return null;
  return {
    email: claims.email,
    name: claims.name ?? claims.email.split("@")[0],
    picture: claims.picture ?? "",
  };
}

// ── Sign in with Apple ──────────────────────────────────────────────────────
// Same code flow with two Apple particulars: the callback arrives as a
// cross-site POST (response_mode form_post — required when scope asks for
// name or email), and the client_secret is a short-lived ES256 JWT signed
// with the developer key, not a stored string.

export function appleAuthUrl(origin: string, state: string): string {
  const p = new URLSearchParams({
    client_id: process.env.APPLE_CLIENT_ID!,
    redirect_uri: `${origin}/api/auth/apple/callback`,
    response_type: "code",
    scope: "name email",
    response_mode: "form_post",
    state,
  });
  return `https://appleid.apple.com/auth/authorize?${p}`;
}

const b64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

// The client_secret Apple requires: ES256 JWT over the team, key, and
// Services ID, signed with the .p8 key (newlines may arrive escaped).
function appleClientSecret(): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "ES256", kid: process.env.APPLE_KEY_ID }));
  const payload = b64url(
    JSON.stringify({
      iss: process.env.APPLE_TEAM_ID,
      iat: now,
      exp: now + 600,
      aud: "https://appleid.apple.com",
      sub: process.env.APPLE_CLIENT_ID,
    }),
  );
  const data = `${header}.${payload}`;
  const key = process.env.APPLE_PRIVATE_KEY!.replace(/\\n/g, "\n");
  const signature = cryptoSign("sha256", Buffer.from(data), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${data}.${b64url(signature)}`;
}

// Apple sends the person's name exactly once — as a `user` JSON field on the
// first authorization's POST. Never again; capture it here or lose it.
export function appleUserName(userField: string | null): string | null {
  if (!userField) return null;
  try {
    const parsed = JSON.parse(userField) as { name?: { firstName?: string; lastName?: string } };
    const name = [parsed.name?.firstName, parsed.name?.lastName].filter(Boolean).join(" ").trim();
    return name || null;
  } catch {
    return null;
  }
}

// Exchange the authorization code with Apple. The id_token arrives directly
// from Apple's token endpoint over TLS, so claims validation suffices, same
// as the Google exchange above. email_verified arrives as a string.
export async function appleExchangeCode(
  origin: string,
  code: string,
): Promise<{ email: string; name: string } | null> {
  let clientSecret: string;
  try {
    clientSecret = appleClientSecret();
  } catch (err) {
    console.error("[auth] apple client secret failed (check APPLE_PRIVATE_KEY):", err);
    return null;
  }
  const res = await outboundFetch("https://appleid.apple.com/auth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.APPLE_CLIENT_ID!,
      client_secret: clientSecret,
      redirect_uri: `${origin}/api/auth/apple/callback`,
      grant_type: "authorization_code",
    }).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    console.error("[auth] apple token exchange failed:", res.status, await res.text());
    return null;
  }
  const data = (await res.json()) as { id_token?: string };
  const payload = data.id_token?.split(".")[1];
  if (!payload) return null;
  type AppleClaims = Omit<IdTokenClaims, "email_verified"> & {
    email_verified?: boolean | string;
  };
  let claims: AppleClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AppleClaims;
  } catch {
    return null;
  }
  const issOk = claims.iss === "https://appleid.apple.com";
  const audOk = claims.aud === process.env.APPLE_CLIENT_ID;
  const fresh = (claims.exp ?? 0) * 1000 > Date.now();
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (!issOk || !audOk || !fresh || !claims.email || !verified) return null;
  return { email: claims.email, name: claims.email.split("@")[0] };
}

// ── Email sign-in ───────────────────────────────────────────────────────────
// Standard confirmation flow: the form takes a name and an email, a link goes
// to that email, and the account is created only when the link is clicked.
// Tokens are stored hashed, expire after 30 minutes, and are single-use.

const EMAIL_CONFIRM_MINUTES = 30;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
type TokenPurpose = "signup" | "reset";

// Create the pending row for one email and purpose. One outstanding row per
// email and purpose; a request within 60 seconds of the last returns null so
// a refresh cannot flood an inbox.
async function createEmailToken(
  email: string,
  name: string,
  purpose: TokenPurpose,
): Promise<string | null> {
  const recent = await db.emailConfirmation.findFirst({
    where: { email, purpose, createdAt: { gt: new Date(Date.now() - 60_000) } },
    select: { id: true },
  });
  if (recent) return null;

  const token = randomBytes(32).toString("hex");
  await db.emailConfirmation.deleteMany({
    where: { OR: [{ email, purpose }, { expiresAt: { lt: new Date() } }] },
  });
  await db.emailConfirmation.create({
    data: {
      email,
      name,
      purpose,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + EMAIL_CONFIRM_MINUTES * 60_000),
    },
  });
  return token;
}

// Create the pending confirmation and send the email.
export async function startEmailConfirmation(
  origin: string,
  email: string,
  name: string,
  lang: Lang,
): Promise<boolean | "blocked"> {
  if (await emailBlocked(email)) return "blocked";
  const token = await createEmailToken(email, name, "signup");
  if (!token) return true; // one is already on its way
  return sendConfirmationEmail(email, `${origin}/api/auth/email/confirm?token=${token}`, lang);
}

// Redeem the token: delete the row (single-use), reject expired, unknown, or
// wrong-purpose.
export async function confirmEmailToken(
  token: string,
  purpose: TokenPurpose,
): Promise<{ email: string; name: string } | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await db.emailConfirmation.findUnique({ where: { tokenHash: sha256(token) } });
  if (!row || row.purpose !== purpose) return null;
  await db.emailConfirmation.delete({ where: { id: row.id } }).catch(() => {});
  if (row.expiresAt < new Date()) return null;
  return { email: row.email, name: row.name };
}

// Check the token without consuming it — the /reset page render.
export async function peekEmailToken(token: string, purpose: TokenPurpose): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const row = await db.emailConfirmation.findUnique({ where: { tokenHash: sha256(token) } });
  return Boolean(row && row.purpose === purpose && row.expiresAt >= new Date());
}

// ── Passwords ───────────────────────────────────────────────────────────────
// scrypt, no dependencies. Stored as "s1$<salt>$<hash>" (hex); "" = the
// account has no password (OAuth or link-only) — Forgot password sets one.

const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64, SCRYPT_OPTS).toString("hex");
  return `s1$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [tag, salt, hash] = stored.split("$");
  if (tag !== "s1" || !salt || !hash) return false;
  const check = scryptSync(password, salt, 64, SCRYPT_OPTS);
  const expect = Buffer.from(hash, "hex");
  return check.length === expect.length && timingSafeEqual(check, expect);
}

// Email + password → session. "bad" = unknown email or wrong password (one
// answer, no account enumeration); "nopass" = the account exists but has no
// password — the UI points that at Forgot password; "blocked" = the email is
// on the block list.
export async function passwordLogin(
  email: string,
  password: string,
): Promise<{ token: string; userId: string; expiresAt: Date } | "bad" | "nopass" | "blocked"> {
  if (await emailBlocked(email)) return "blocked";
  const user = await db.user.findUnique({ where: { email } });
  if (!user) return "bad";
  if (!user.passwordHash) return "nopass";
  if (!verifyPassword(password, user.passwordHash)) return "bad";
  return createSession(user.id);
}

export async function setPassword(userId: string, password: string): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { passwordHash: hashPassword(password) } });
}

// Create the pending reset and send the email — only when the account exists
// and the email is not blocked. The caller answers the same either way (no
// account enumeration).
export async function startPasswordReset(origin: string, email: string, lang: Lang): Promise<void> {
  if (await emailBlocked(email)) return;
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  const token = await createEmailToken(email, "", "reset");
  if (!token) return; // one is already on its way
  await sendResetEmail(email, `${origin}/reset?token=${token}`, lang);
}

// Redeem the reset token: set the new password, sign every other session out,
// mint a fresh one.
export async function resetPassword(
  token: string,
  password: string,
): Promise<{ token: string; userId: string; expiresAt: Date } | null> {
  const pending = await confirmEmailToken(token, "reset");
  if (!pending) return null;
  if (await emailBlocked(pending.email)) return null;
  const user = await db.user.findUnique({ where: { email: pending.email }, select: { id: true } });
  if (!user) return null;
  await setPassword(user.id, password);
  await db.session.deleteMany({ where: { userId: user.id } }).catch(() => {});
  return createSession(user.id);
}

// The session cookie on a 303 redirect — every sign-in path ends here. The
// account cookie rides along: the readable account id open tabs watch, so a
// sign-out or account switch elsewhere in the browser surfaces instead of
// silently taking the tab over.
export function sessionRedirect(
  origin: string,
  session: { token: string; userId: string; expiresAt: Date },
  path = "/",
): NextResponse {
  const res = NextResponse.redirect(new URL(path, origin), 303);
  res.cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
  res.cookies.set(ACCOUNT_COOKIE, session.userId, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
  return res;
}

// Refresh the account cookie on a plain response — the confirm endpoint uses
// this to heal sessions minted before the cookie existed.
export function setAccountCookie(res: NextResponse, userId: string): void {
  res.cookies.set(ACCOUNT_COOKIE, userId, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

// The virtual account this browser's session belongs to (lib/virtual.ts), or
// null: no session, an account's session, or no request to read a cookie
// from. Every sign-in asks, so what a person made before sign-up is kept.
async function sessionVirtual(): Promise<User | null> {
  let token: string | undefined;
  try {
    token = (await cookies()).get(SESSION_COOKIE)?.value;
  } catch {
    return null;
  }
  if (!token?.startsWith(VIRTUAL_SESSION_PREFIX)) return null;
  return db.user.findFirst({
    where: { virtual: true, sessions: { some: { token, expiresAt: { gte: new Date() } } } },
  });
}

// Upsert the account. The first account ever adopts the local reader's data
// (corpora, profile, digests, feedback, notifications), so turning sign-in on
// never strands the work. A new email from a browser that holds a virtual
// account makes no second row: the virtual account's row takes the email and
// is the account from then on, with everything it made.
export async function upsertUser(profile: {
  email: string;
  name: string;
  picture: string;
}): Promise<User> {
  const email = profile.email.toLowerCase();
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    // The profile is the account's own (Settings): a sign-in only fills what
    // is empty, never overwrites a name or picture the person set.
    return db.user.update({
      where: { id: existing.id },
      data: {
        ...(existing.name ? {} : { name: profile.name }),
        ...(existing.picture ? {} : { picture: profile.picture }),
        lastSeenAt: new Date(),
      },
    });
  }
  const virtual = await sessionVirtual();
  if (virtual) {
    const user = await db.user.update({
      where: { id: virtual.id },
      data: {
        email,
        name: virtual.name && virtual.name !== VIRTUAL_NAME ? virtual.name : profile.name,
        picture: virtual.picture || profile.picture,
        virtual: false,
        lastSeenAt: new Date(),
      },
    });
    // The virtual session ends here: the caller mints the account's own.
    await db.session.deleteMany({ where: { userId: user.id } }).catch(() => {});
    await recordFunnelStep("account", user.id);
    return user;
  }
  const first = (await db.user.count()) === 0;
  // A new account starts its Premium trial (TIERS.md, lib/tiers.ts).
  const user = await db.user.create({
    data: { email, name: profile.name, picture: profile.picture, trialEndsAt: trialEnd(new Date()) },
  });
  // The onboarding funnel (lib/funnel.ts): the account step, once per email.
  await recordFunnelStep("account", user.id);
  if (first) {
    await db.$transaction([
      db.notebook.updateMany({ where: { userId: USER_ID }, data: { userId: user.id } }),
      db.notebookDigest.updateMany({ where: { userId: USER_ID }, data: { userId: user.id } }),
      db.readerProfile.updateMany({ where: { userId: USER_ID }, data: { userId: user.id } }),
      db.feedback.updateMany({ where: { userId: USER_ID }, data: { userId: user.id } }),
      db.notificationRecipient.updateMany({ where: { userId: USER_ID }, data: { userId: user.id } }),
    ]);
  }
  return user;
}

// Mint a session. Every sign-in ends here, so here is where a virtual
// account of this browser (sessionVirtual) hands what it made to the account
// that signs in (lib/virtual.ts, mergeVirtual). `virtual` marks the session
// of a virtual account itself: its token opens with VIRTUAL_SESSION_PREFIX.
export async function createSession(
  userId: string,
  virtual = false,
): Promise<{ token: string; userId: string; expiresAt: Date }> {
  if (!virtual) {
    const from = await sessionVirtual();
    if (from && from.id !== userId) await mergeVirtual(from.id, userId);
  }
  const token = `${virtual ? VIRTUAL_SESSION_PREFIX : ""}${randomBytes(32).toString("hex")}`;
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.session.create({ data: { token, userId, expiresAt } });
  return { token, userId, expiresAt };
}

// Sign the profile in: upsert the account, mint a session. "blocked" = the
// email is on the block list; no account is created or touched.
export async function signIn(profile: {
  email: string;
  name: string;
  picture: string;
}): Promise<{ user: User; session: { token: string; userId: string; expiresAt: Date } } | "blocked"> {
  if (await emailBlocked(profile.email)) return "blocked";
  const user = await upsertUser(profile);
  const session = await createSession(user.id);
  return { user, session };
}

export async function signOut(token: string | undefined): Promise<void> {
  if (token) await db.session.deleteMany({ where: { token } }).catch(() => {});
}

// Activity stamp, throttled to about one write per five minutes.
// The last time this instance stamped each account, so the stamp's write
// goes out once per interval per instance, not on every request: with one
// pooled connection per instance (lib/db.ts), a write that updates no row
// still holds the connection for a round trip ahead of the page's reads.
const LAST_SEEN_INTERVAL_MS = 5 * 60_000;
const lastSeenTouched = new Map<string, number>();

async function touchLastSeen(userId: string): Promise<void> {
  const now = Date.now();
  const touched = lastSeenTouched.get(userId);
  if (touched !== undefined && now - touched < LAST_SEEN_INTERVAL_MS) return;
  lastSeenTouched.set(userId, now);
  const cutoff = new Date(now - LAST_SEEN_INTERVAL_MS);
  await db.user
    .updateMany({ where: { id: userId, lastSeenAt: { lt: cutoff } }, data: { lastSeenAt: new Date(now) } })
    .catch(() => {
      lastSeenTouched.delete(userId);
    });
}

// The signed-in account — or the local reader when sign-in is off.
// One query: the account that holds a live session with this token. Every
// page and every API call starts here, so a second round trip (the session
// row, then its account) was paid on every request.
export async function currentUser(): Promise<User | null> {
  if (!authEnabled()) return LOCAL_USER;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const user = await db.user.findFirst({
    where: { sessions: { some: { token, expiresAt: { gte: new Date() } } } },
  });
  if (!user) {
    // No live session: an expired row of this token is litter.
    await db.session.deleteMany({ where: { token, expiresAt: { lt: new Date() } } }).catch(() => {});
    return null;
  }
  void touchLastSeen(user.id);
  return user;
}

// The corpus access gate lives in lib/collab.ts (notebookAccess): owner plus
// collaborators, role-checked per route.
