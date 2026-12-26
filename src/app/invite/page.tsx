import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/logo";
import { currentUser } from "@/lib/auth";
import { serverT } from "@/lib/i18n/server";
import { invitationByToken } from "@/lib/invitations";

export const dynamic = "force-dynamic";

// An invitation opened by an account it was not sent to (app/invite/[token]):
// whose invitation it is, and Switch account, which signs out and opens the
// sign-in page with the card lit.
export default async function InvitationPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t: token } = await searchParams;
  const invitation = await invitationByToken(token);
  const user = await currentUser();
  if (!invitation || !user || user.email === invitation.email) redirect("/");
  const t = await serverT();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-paper px-6">
      <Logo size={72} className="text-clay" />
      <h1 className="max-w-sm text-center font-display text-[24px] text-ink">
        {t("signin.inviteFor", { email: invitation.email })}
      </h1>
      <p className="text-sm text-sand-600">{t("signin.inviteSignedInAs", { email: user.email })}</p>
      <div className="flex items-center gap-3">
        <a
          href={`/api/auth/logout?next=/invite/${invitation.token}`}
          className="rounded-full bg-clay px-5 py-2 text-sm font-semibold text-clay-fg hover:bg-clay-600"
        >
          {t("signin.inviteSwitch")}
        </a>
        <Link href="/" className="rounded-full bg-sand-100 px-5 py-2 text-sm font-semibold text-sand-700 hover:bg-sand-200">
          {t("common.notFoundHome")}
        </Link>
      </div>
    </main>
  );
}
