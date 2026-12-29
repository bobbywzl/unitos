import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { authEnabled, currentUser } from "@/lib/auth";
import { billingLinks } from "@/lib/billing/switch";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { personOf } from "@/lib/person";
import { accountTier, holdsUltra } from "@/lib/tiers";
import { Logo } from "@/components/logo";
import { AccountGuard } from "@/components/account-guard";
import { SignUpAsk } from "@/components/sign-up-ask";
import { TierButton } from "@/components/billing/tier-button";
import { TrialEnded } from "@/components/billing/trial-ended";
import { FunnelStepMark } from "@/components/funnel-step";
import { PersonBadge } from "@/components/collab/person-badge";
import { TierBand } from "@/components/tier-mark";
import { ActiveTimeClock } from "@/components/active-time-clock";
import { Companions } from "@/components/works/companions";
import { FeedbackHeaderButton } from "@/components/feedback-button";
import { Notifications } from "@/components/works/notifications";
import { currentLang } from "@/lib/i18n/server";
import { ensureReleaseNotifications, releaseKeyFilter } from "@/lib/releases-server";
import { ReaderWarmup } from "@/components/works/reader-warmup";
import { WelcomeFlow } from "@/components/works/welcome-flow";
import { cookies } from "next/headers";
import { WorksShelf, type WorkItem } from "@/components/works/works-shelf";
import { PROJECTS_VIEW_COOKIE, projectsViewOf } from "@/lib/projects-view";

export const dynamic = "force-dynamic";

// The dashboard's frame goes to the browser at once, with the page's styles
// and scripts, and the projects land in it when their reads are back: the
// browser loads the page while the database answers, not after.
export default function Home() {
  return (
    <Suspense fallback={<DashboardFrame />}>
      <Dashboard />
    </Suspense>
  );
}

// The frame while the reads run: the page's column and the header's mark and
// name, where the dashboard draws them.
async function DashboardFrame() {
  const t = await serverT();
  return (
    <main data-dashboard-loading className="mx-auto w-full max-w-[1080px] px-6 pb-16 sm:px-16">
      <header className="flex items-center gap-3 pt-[26px]">
        <Logo size={38} className="text-clay" />
        <span className="font-display text-[21px]">{t("common.appName")}</span>
      </header>
    </main>
  );
}

async function Dashboard() {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const t = await serverT();
  const workInclude = {
    // Hidden sections (Annotations) stay out of the count, so the tag on a work
    // matches the number of sections its outline shows.
    _count: {
      select: {
        sections: { where: { hidden: false } },
        documents: true,
        collaborators: true,
      },
    },
    // The pending queue carries to the front door (design 2a).
    sections: { select: { _count: { select: { notes: { where: { status: "PENDING" as const } } } } } },
  };
  // The releases that shipped since the account was made land as update
  // notifications on this open (SPEC.md §18, lib/releases.ts). The account's
  // start: its sign-up, or the admin's last reset of it.
  const startedAt = user.resetAt ?? user.createdAt;
  const lang = await currentLang();
  // One round of reads: each read that depends on another follows it in its
  // own chain, so no chain waits for a read it does not need.
  const [works, [collabRows, owners], billing, notifications] = await Promise.all([
    db.notebook.findMany({
      // With sign-in on, the shelf is the signed-in reader's corpora.
      where: authEnabled() ? { userId: user.id } : undefined,
      orderBy: { updatedAt: "desc" },
      include: workInclude,
    }),
    // Corpora shared with this account, with their owners' names.
    (authEnabled()
      ? db.notebookCollaborator.findMany({
          where: { email: user.email },
          select: { role: true, notebook: { include: workInclude } },
        })
      : Promise.resolve([])
    ).then(async (rows) => {
      const ownerIds = [...new Set(rows.map((r) => r.notebook.userId))];
      const names =
        ownerIds.length > 0
          ? await db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } })
          : [];
      return [rows, names] as const;
    }),
    // Billing (SPEC.md §24): the tier chip is the tier button while the
    // switch is on — the upgrade panel for Unitos Premium, the plans page for
    // Unitos Ultra.
    billingLinks(),
    // The account's open notifications from the admin (SPEC.md §18), newest
    // first; a release's in this language only (one card per release). Read
    // after the releases' rows are in.
    ensureReleaseNotifications(user.id, startedAt, lang).then(() =>
      db.notificationRecipient.findMany({
        where: { userId: user.id, dismissedAt: null, notification: releaseKeyFilter(lang) },
        orderBy: { notification: { createdAt: "desc" } },
        select: {
          notification: {
            select: {
              id: true,
              kind: true,
              title: true,
              body: true,
              createdAt: true,
              releaseKey: true,
              // Kind "feedback": the feedback the reply answers, shown above it.
              feedback: { select: { message: true } },
            },
          },
        },
      }),
    ),
  ]);
  collabRows.sort(
    (a, b) => b.notebook.updatedAt.getTime() - a.notebook.updatedAt.getTime(),
  );
  const ownerById = new Map(owners.map((o) => [o.id, o.name]));

  // The account's tier (TIERS.md): the band over the page, the tier mark on
  // the badge, and the tier chip beside it. One read, the same as the reader's.
  const tier = accountTier(user, authEnabled());

  const toItem = (
    w: (typeof works)[number],
    shared?: { ownerName: string; role: "editor" | "viewer" },
  ): WorkItem => ({
    id: w.id,
    title: w.title,
    sectionCount: w._count.sections,
    documentCount: w._count.documents,
    collaboratorCount: w._count.collaborators,
    pendingCount: w.sections.reduce((sum, s) => sum + s._count.notes, 0),
    updatedAt: w.updatedAt.toISOString(),
    shared,
  });

  return (
    <main className="mx-auto w-full max-w-[1080px] px-6 pb-16 sm:px-16">
      <AccountGuard userId={user.id} enabled={authEnabled()} />
      {/* A virtual account (lib/virtual.ts): the sign-up ask, once it has a project. */}
      <SignUpAsk virtual={user.virtual} work={works.length > 0} dashboard />
      {/* The active time clock (lib/active-time.ts), and the billing ask. */}
      <ActiveTimeClock enabled={authEnabled()} />
      {/* The trial's end (TIERS.md): the trial ended and no tier is chosen. */}
      {billing && tier === "expired" && user.subscriptionId === "" && (
        <TrialEnded endedAt={user.trialEndsAt?.toISOString() ?? null} />
      )}
      {/* The onboarding funnel (lib/funnel.ts): the dashboard step. */}
      <FunnelStepMark step="dashboard" />
      <TierBand state={tier} />
      <header className="flex items-center gap-3 pt-[26px]">
        <Logo size={38} className="text-clay" />
        <span className="font-display text-[21px]">{t("common.appName")}</span>
        {/* Signed in, the badge is the Settings link; signed out, the gear
            is. On a phone Feedback sits here, not over the cards. */}
        <div className="ml-auto flex min-w-0 items-center gap-3">
          {authEnabled() && (
            <>
              <Link
                href="/settings"
                aria-label={t("common.settings")}
                data-tip={t("common.settings")}
                className="flex min-w-0 items-center gap-3"
              >
                <PersonBadge person={{ ...personOf(user), tier }} size={30} title={user.name} />
                {!user.virtual && (
                  <span className="hidden max-w-[200px] truncate text-xs text-sand-600 sm:inline">
                    {user.email}
                  </span>
                )}
              </Link>
              {/* A virtual account has no email to show: Sign up stands there. */}
              {user.virtual && (
                <a
                  href="/signin?mode=sign"
                  data-track="dashboard-sign-up"
                  className="flex h-[38px] shrink-0 items-center rounded-full bg-clay px-5 text-sm font-bold text-clay-fg hover:brightness-110 active:scale-[0.99]"
                >
                  {t("common.signUp")}
                </a>
              )}
              <TierButton state={tier} trialEndsAt={user.trialEndsAt?.toISOString() ?? null} billing={billing} />
            </>
          )}
          <FeedbackHeaderButton />
          {!authEnabled() && (
            <Link
              href="/settings"
              aria-label={t("common.settings")}
              className="flex size-[38px] items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </Link>
          )}
        </div>
      </header>

      <div className="pt-6 sm:pt-10">
        {/* The welcome flow and the nudges are for a new account: no project
            yet, and created within NEW_ACCOUNT_DAYS (welcome-flow.tsx).
            welcomeKey is the account's start: an admin reset stamps resetAt,
            so a reset account is new again and the splash shows again.
            An account older than that — one that signed up before the flow
            existed — is never welcomed and never nudged. */}
        <WelcomeFlow
          firstWork={works.length === 0 && collabRows.length === 0}
          createdAt={startedAt.toISOString()}
          firstName={user.name.trim().split(/\s+/)[0] || user.name}
          welcomeKey={`${user.id}:${startedAt.toISOString()}`}
        />
        <Notifications
          items={notifications.map(({ notification: n }) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            body: n.body,
            createdAt: n.createdAt.toISOString(),
            release: n.releaseKey !== null,
            feedback: n.feedback,
          }))}
        />
        <WorksShelf
          works={works.map((w) => toItem(w))}
          sharedWorks={collabRows.map((r) =>
            toItem(r.notebook, {
              ownerName: ownerById.get(r.notebook.userId) ?? "?",
              role: r.role === "EDITOR" ? "editor" : "viewer",
            }),
          )}
          myEmail={user.email}
          ultra={holdsUltra(tier)}
          billing={billing}
          initialView={projectsViewOf((await cookies()).get(PROJECTS_VIEW_COOKIE)?.value)}
        />
        {/* The steps around the dissection that Unitos does not do (SPEC.md §23). */}
        <Companions />
        {/* The reader's scripts, fetched while the dashboard is idle. */}
        <ReaderWarmup />
      </div>
    </main>
  );
}
