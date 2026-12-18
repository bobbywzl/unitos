import { notFound, redirect } from "next/navigation";
import { authEnabled, currentUser } from "@/lib/auth";
import { billingLinks } from "@/lib/billing/switch";
import { peopleByIds } from "@/lib/collab";
import { db } from "@/lib/db";
import { loadProjectAnnotations, type ProjectAnnotations } from "@/lib/annotations/load";
import { accountTier, holdsUltra } from "@/lib/tiers";
import { AccountGuard } from "@/components/account-guard";
import { ActiveTimeClock } from "@/components/active-time-clock";
import type { CollabState } from "@/components/collab/collab-context";
import { FeedbackHeaderButton } from "@/components/feedback-button";
import { BackToReader } from "@/components/back-to-reader";
import { AnnotationsFullPage, type AnnotationScope, type ProjectView } from "@/components/panels/annotations-full-page";

export const dynamic = "force-dynamic";

// The annotations full page (SPEC.md §6): the annotations as tiles in boxes
// — one box per annotation section, per kind, or per document. The scope is
// the open article, the project, or every project of the account
// (?scope=article|project|all; ?doc is the article). lib/annotations/load.ts
// reads one project's annotations.
export default async function AnnotationsPage(props: {
  params: Promise<{ notebookId: string }>;
  searchParams: Promise<{ scope?: string; doc?: string }>;
}) {
  const { notebookId } = await props.params;
  const { scope: scopeParam, doc } = await props.searchParams;
  const user = await currentUser();
  if (!user) redirect("/signin");
  const [home, billing] = await Promise.all([loadProjectAnnotations(notebookId, user), billingLinks()]);
  if (!home) notFound();

  const docId = doc && home.groups.some((g) => g.documentId === doc) ? doc : null;
  const scope: AnnotationScope =
    scopeParam === "all" ? "all" : scopeParam === "article" && docId ? "article" : "project";

  // Every project of the account: its own, then the ones shared with it.
  let loaded: ProjectAnnotations[] = [home];
  if (scope === "all") {
    const [own, shared] = await Promise.all([
      db.notebook.findMany({
        where: authEnabled() ? { userId: user.id } : undefined,
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      }),
      authEnabled()
        ? db.notebookCollaborator.findMany({ where: { email: user.email }, select: { notebookId: true } })
        : [],
    ]);
    const ids = [...new Set([...own.map((n) => n.id), ...shared.map((c) => c.notebookId)])].filter(
      (id) => id !== notebookId,
    );
    const others = await Promise.all(ids.map((id) => loadProjectAnnotations(id, user)));
    loaded = [home, ...others.filter((p): p is ProjectAnnotations => p !== null && p.groups.length > 0)];
  }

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
      groups:
        scope === "article" && p.notebook.id === notebookId ? p.groups.filter((g) => g.documentId === docId) : p.groups,
    };
  });

  return (
    <main className="mx-auto w-full max-w-[1240px] px-6 pt-[26px] pb-24">
      <AccountGuard userId={user.id} enabled={authEnabled()} />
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
        scope={scope}
        docId={docId}
        projects={projects}
      />
    </main>
  );
}
