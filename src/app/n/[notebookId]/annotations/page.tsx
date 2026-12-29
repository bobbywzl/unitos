import { notFound, redirect } from "next/navigation";
import { authEnabled, currentUser } from "@/lib/auth";
import { billingLinks } from "@/lib/billing/switch";
import { peopleByIds } from "@/lib/collab";
import { loadProjectAnnotations, type ProjectAnnotations } from "@/lib/annotations/load";
import { accountTier, holdsUltra } from "@/lib/tiers";
import { AccountGuard } from "@/components/account-guard";
import { SignUpAsk } from "@/components/sign-up-ask";
import { ActiveTimeClock } from "@/components/active-time-clock";
import type { CollabState } from "@/components/collab/collab-context";
import { FeedbackHeaderButton } from "@/components/feedback-button";
import { BackToReader } from "@/components/back-to-reader";
import { AnnotationsFullPage, type ProjectView } from "@/components/panels/annotations-full-page";

export const dynamic = "force-dynamic";

// The annotations full page (SPEC.md §6): every annotation of the project
// as a tile, one box per document. ?doc is the document Back opens. An old
// ?scope is not read: the page is always the project.
export default async function AnnotationsPage(props: {
  params: Promise<{ notebookId: string }>;
  searchParams: Promise<{ doc?: string }>;
}) {
  const { notebookId } = await props.params;
  const { doc } = await props.searchParams;
  const user = await currentUser();
  if (!user) redirect("/signin");
  const [home, billing] = await Promise.all([loadProjectAnnotations(notebookId, user), billingLinks()]);
  if (!home) notFound();

  const loaded: ProjectAnnotations[] = [home];

  const tier = accountTier(user, authEnabled());
  const people = await peopleByIds(new Set(loaded.flatMap((p) => p.authorIds)));
  const projects: ProjectView[] = loaded.map((p) => {
    const collab: CollabState = {
      authOn: authEnabled(),
      role: p.role,
      canEdit: p.role !== "viewer",
      shared: p.notebook.shared,
      myId: user.id,
      people,
      tier,
      trialEndsAt: user.trialEndsAt?.toISOString() ?? null,
      premium: tier !== "expired",
      ultra: holdsUltra(tier),
      billing,
    };
    return {
      notebookId: p.notebook.id,
      title: p.notebook.title,
      collab,
      sections: p.sections,
      groups: p.groups,
    };
  });

  return (
    <main className="mx-auto w-full max-w-[1240px] px-6 pt-[26px] pb-24">
      <AccountGuard userId={user.id} enabled={authEnabled()} />
      <SignUpAsk virtual={user.virtual} work />
      <ActiveTimeClock enabled={authEnabled()} />
      <header className="mb-[26px] flex items-center gap-2">
        <BackToReader notebookId={home.notebook.id} documentId={doc ?? null} />
        <span className="ml-2 truncate text-[13px] text-sand-600">{home.notebook.title}</span>
        <div className="ml-auto flex items-center gap-2">
          <FeedbackHeaderButton />
        </div>
      </header>
      <AnnotationsFullPage
        notebookId={home.notebook.id}
        rev={home.notebook.rev}
        projects={projects}
      />
    </main>
  );
}
