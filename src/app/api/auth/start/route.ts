import { NextResponse } from "next/server";
import { appOrigin, authEnabled, createSession, currentUser, sessionRedirect } from "@/lib/auth";
import { createVirtualUser, ipHashOf } from "@/lib/virtual";

// Start on the sign-in page: a virtual account (lib/virtual.ts) is made, with
// no email and no question, and the dashboard opens. A browser that is signed
// in already goes to its dashboard. At a limit on new virtual accounts the
// sign-in card opens instead, so a person can still sign up.
export async function POST(req: Request) {
  const origin = appOrigin(req);
  if (!authEnabled() || (await currentUser())) return NextResponse.redirect(new URL("/", origin), 303);
  const user = await createVirtualUser(ipHashOf(req));
  if (!user) return NextResponse.redirect(new URL("/signin?mode=sign", origin), 303);
  return sessionRedirect(origin, await createSession(user.id, true));
}
