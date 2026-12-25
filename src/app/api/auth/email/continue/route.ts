import { NextResponse } from "next/server";
import { z } from "zod";
import { appOrigin, emailEnabled, startEmailConfirmation } from "@/lib/auth";
import { emailBlocked } from "@/lib/block";
import { db } from "@/lib/db";
import { currentLang } from "@/lib/i18n/server";

const Body = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
});

// Continue on the first screen of /signin: one email field for sign in and
// sign up. The email decides the next step:
// - an account with a password: the sign-in step, email and password;
// - an account with no password: its sign-in is the email link, sent now;
// - no account: the sign-up box, the email filled in.
// The answer says whether an account holds the email. That is what one field
// for both costs; the 300 ms wait blunts a script that tries many.
export async function POST(req: Request) {
  const origin = appOrigin(req);
  if (!emailEnabled()) return NextResponse.redirect(new URL("/", origin), 303);

  const to = (path: string) => NextResponse.redirect(new URL(path, origin), 303);
  const fail = (reason: string) => to(`/signin?error=${encodeURIComponent(reason)}`);

  const form = await req.formData().catch(() => null);
  const parsed = Body.safeParse({ email: form?.get("email")?.toString() ?? "" });
  if (!parsed.success) return fail("Enter a valid email");
  const { email } = parsed.data;
  const q = encodeURIComponent(email);

  await new Promise((r) => setTimeout(r, 300));
  if (await emailBlocked(email)) return fail("This email is blocked");
  const user = await db.user.findUnique({ where: { email }, select: { passwordHash: true } });
  if (!user) return to(`/signin?mode=up&email=${q}`);
  if (user.passwordHash) return to(`/signin?mode=in&email=${q}`);

  const sent = await startEmailConfirmation(origin, email, "", await currentLang());
  if (sent === "blocked") return fail("This email is blocked");
  if (!sent) return fail("Could not send the confirmation email — try again");
  return to(`/signin?sent=${q}`);
}
