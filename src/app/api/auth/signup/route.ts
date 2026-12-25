import { NextResponse } from "next/server";
import {
  appOrigin,
  authEnabled,
  clearPendingSignup,
  readPendingSignup,
  sessionRedirect,
  signIn,
  SIGNUP_COOKIE,
} from "@/lib/auth";
import { cookieValue } from "@/lib/drive/link";

// Start now on the sign-up box after Google or Apple (/signin?mode=up&via=…):
// the callback kept the verified profile in a signed cookie (lib/auth.ts,
// the pending sign-up). Here the account is created and the session set.
export async function POST(req: Request) {
  const origin = appOrigin(req);
  if (!authEnabled()) return NextResponse.redirect(new URL("/", origin), 303);
  const fail = (reason: string) => {
    const res = NextResponse.redirect(
      new URL(`/signin?error=${encodeURIComponent(reason)}`, origin),
      303,
    );
    clearPendingSignup(res);
    return res;
  };

  const profile = readPendingSignup(cookieValue(req, SIGNUP_COOKIE));
  if (!profile) return fail("Sign-in expired or already used — try again");
  const signed = await signIn(profile);
  if (signed === "blocked") return fail("This email is blocked");
  const res = sessionRedirect(origin, signed.session);
  clearPendingSignup(res);
  return res;
}
