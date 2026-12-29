import Link from "next/link";
import { redirect } from "next/navigation";
import { authEnabled, currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { driveConfig } from "@/lib/drive/config";
import { serverT } from "@/lib/i18n/server";
import { personOf } from "@/lib/person";
import { Logo } from "@/components/logo";
import { AccountGuard } from "@/components/account-guard";
import { SignUpAsk } from "@/components/sign-up-ask";
import { FeedbackHeaderButton } from "@/components/feedback-button";
import { SettingsForm } from "@/components/settings-form";
import { accountTier } from "@/lib/tiers";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const t = await serverT();
  const user = await currentUser();
  if (!user) redirect("/signin");
  const profile = await db.readerProfile.findUnique({ where: { userId: user.id } });

  // The profile is one Background field. Older purpose and application values
  // merge into it here, so nothing typed before the change is lost; the next
  // save writes the merged text and clears the old columns.
  const background = [profile?.background, profile?.purpose, profile?.application]
    .map((v) => v?.trim() ?? "")
    .filter(Boolean)
    .join("\n");

  const account = authEnabled()
    ? {
        ...personOf(user),
        email: user.email,
        virtual: user.virtual,
        storedSymbol: user.symbol,
        storedColor: user.color,
      }
    : null;

  // Google Drive (SPEC.md §14), linked on the More page.
  const drive = driveConfig(user);

  return (
    <main className="mx-auto max-w-2xl px-6 py-8">
      <AccountGuard userId={user.id} enabled={authEnabled()} />
      <SignUpAsk virtual={user.virtual} work={false} />
      <header className="mb-8 flex items-center gap-3">
        <Link
          href="/"
          className="flex items-center gap-2 rounded-full bg-sand-100 py-[7px] pr-4 pl-3 text-[13px] text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
        >
          <Logo size={16} />
          {t("common.works")}
        </Link>
        <h1 className="text-[28px]">{t("common.settings")}</h1>
        {/* Feedback on a phone: the floating pill would lie on the plan's
            words (FeedbackButton hides it below sm here). */}
        <div className="ml-auto">
          <FeedbackHeaderButton />
        </div>
      </header>
      <SettingsForm
        account={account}
        background={background}
        tier={accountTier(user, authEnabled())}
        driveNudge={Boolean(drive?.canLink && !drive.linked)}
      />
    </main>
  );
}
