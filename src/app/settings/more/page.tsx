import Link from "next/link";
import { redirect } from "next/navigation";
import { accountData } from "@/lib/account-data";
import { authEnabled, currentUser } from "@/lib/auth";
import { subscriptionSummary } from "@/lib/billing/subscription";
import { billingLinks } from "@/lib/billing/switch";
import { db } from "@/lib/db";
import { driveConfig } from "@/lib/drive/config";
import { serverT } from "@/lib/i18n/server";
import { AccountGuard } from "@/components/account-guard";
import { SignUpAsk } from "@/components/sign-up-ask";
import { FeedbackHeaderButton } from "@/components/feedback-button";
import { SettingsMore } from "@/components/settings-more";
import { accountStorage } from "@/lib/storage";
import { accountTier, betaOn, tierState } from "@/lib/tiers";

export const dynamic = "force-dynamic";

// The More page of Settings: the subscription and Storage, Connections, and
// Your data. The More button on Settings opens it.
export default async function SettingsMorePage() {
  const t = await serverT();
  const user = await currentUser();
  if (!user) redirect("/signin");
  const [profile, data, billing, storage] = await Promise.all([
    db.readerProfile.findUnique({ where: { userId: user.id } }),
    accountData(user, authEnabled()),
    billingLinks(),
    accountStorage(user.id),
  ]);

  // The profile is one Background field; older purpose and application
  // values count as it (app/settings/page.tsx).
  const backgroundStored = [profile?.background, profile?.purpose, profile?.application].some((v) => v?.trim());

  // Google Drive under Connections (SPEC.md §14): shown when the account can
  // link or has linked. The local reader has no account row to link on.
  const drive = driveConfig(user);

  return (
    <main className="mx-auto max-w-2xl px-6 py-8">
      <AccountGuard userId={user.id} enabled={authEnabled()} />
      <SignUpAsk virtual={user.virtual} work={false} />
      <header className="mb-8 flex items-center gap-3">
        <Link
          href="/settings"
          className="flex items-center gap-2 rounded-full bg-sand-100 py-[7px] pr-4 pl-3 text-[13px] text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
        >
          <svg
            viewBox="0 0 16 16"
            aria-hidden
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10 3.5L5.5 8l4.5 4.5" />
          </svg>
          {t("common.settings")}
        </Link>
        <h1 className="text-[28px]">{t("settings.more")}</h1>
        {/* Feedback on a phone: the floating pill would lie on the plan's
            words (FeedbackButton hides it below sm here). */}
        <div className="ml-auto">
          <FeedbackHeaderButton />
        </div>
      </header>
      <SettingsMore
        account={authEnabled() ? { email: user.virtual ? "" : user.email, name: user.name, picture: user.picture } : null}
        backgroundStored={backgroundStored}
        plan={{
          state: accountTier(user, authEnabled()),
          trialEndsAt: user.trialEndsAt?.toISOString() ?? null,
          // The beta (TIERS.md): the app has every account on Ultra; the
          // subscription panel's status reads the record, like the plan page.
          record: authEnabled() && betaOn() ? tierState(user) : null,
        }}
        // The subscription panel (SPEC.md §24): the account's subscription as
        // Stripe reports it, while billing is on.
        billing={billing ? { subscription: await subscriptionSummary(user) } : null}
        drive={
          drive && (drive.canLink || drive.linked)
            ? { linked: drive.linked, canLink: drive.canLink, access: drive.access, grant: drive.grant }
            : null
        }
        data={data}
        storage={storage}
      />
    </main>
  );
}
