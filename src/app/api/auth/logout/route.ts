import { NextResponse } from "next/server";
import { ACCOUNT_COOKIE, appOrigin, SESSION_COOKIE, signOut } from "@/lib/auth";

// Delete the session and return to /signin, or to an invitation's link.
export async function GET(req: Request) {
  const token = req.headers.get("cookie")?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];
  await signOut(token);
  // Switch account on an invitation (app/invite/page.tsx) returns to the
  // invitation's link, which leads to the sign-in page with the card lit.
  const next = new URL(req.url).searchParams.get("next") ?? "";
  const path = /^\/invite\/[\w-]{1,100}$/.test(next) ? next : "/signin";
  const res = NextResponse.redirect(new URL(path, appOrigin(req)));
  res.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  res.cookies.set(ACCOUNT_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
