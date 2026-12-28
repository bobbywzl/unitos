import { PendingLinkBar } from "@/components/links/pending-link-bar";
import { notFound, redirect } from "next/navigation";
import { authEnabled, currentUser } from "@/lib/auth";
import { peopleByIds, roleOf } from "@/lib/collab";
import { db } from "@/lib/db";
import { noteLinksOf } from "@/lib/links/note-links";
import type { NotebookView, SectionView } from "@/lib/types";
import { BackToReader } from "@/components/back-to-reader";
import { FeedbackHeaderButton } from "@/components/feedback-button";
import { AccountGuard } from "@/components/account-guard";
import { SignUpAsk } from "@/components/sign-up-ask";
import { ActiveTimeClock } from "@/components/active-time-clock";
import { CollabProvider, type CollabState } from "@/components/collab/collab-context";
import { SaveIndicator } from "@/components/save-indicator";
import { SyncRefresh } from "@/components/collab/sync-refresh";
import { NotesPageFrame } from "@/components/outline/annotation-side";
import { Outline } from "@/components/outline/outline";
import { billingLinks } from "@/lib/billing/switch";
import { accountTier, holdsUltra } from "@/lib/tiers";

export const dynamic = "force-dynamic";

export default async function NotesPage(props: {
  params: Promise<{ notebookId: string }>;
  searchParams: Promise<{ doc?: string }>;
}) {
  const { notebookId } = await props.params;
  // The document the reader had open, when the link carried it: Back opens it.
  const { doc } = await props.searchParams;
  const user = await currentUser();
  if (!user) redirect("/signin");
  // The project's rows read side by side (Prisma reads a nested include one
  // relation at a time, in sequence), with the translator and the billing switch.
  const [notebookCore, notebookDocuments, sections, billing] = await Promise.all([
    db.notebook.findUnique({ where: { id: notebookId }, include: { collaborators: true } }),
    // Attach order: the columns of the By document view (SPEC.md §6).
    db.notebookDocument.findMany({
      where: { notebookId },
      orderBy: { document: { createdAt: "asc" } },
      include: { document: { select: { id: true, title: true } } },
    }),
    db.section.findMany({
      where: { notebookId },
      orderBy: { order: "asc" },
      include: {
        notes: {
          where: { status: { not: "REJECTED" } },
          orderBy: { order: "asc" },
          include: {
            sources: { include: { document: { select: { id: true, title: true } } } },
            replies: { orderBy: { createdAt: "asc" } },
          },
        },
      },
    }),
    billingLinks(),
  ]);
  if (!notebookCore) notFound();
  const notebook = { ...notebookCore, documents: notebookDocuments, sections };
  const myRole = authEnabled() ? roleOf(notebook, user) : "owner";
  if (!myRole) notFound();

  // The links each note is an end of (SPEC.md §13).
  const noteLinks = await noteLinksOf(
    notebook.id,
    notebook.sections.flatMap((s) =>
      s.notes.map((n) => ({ id: n.id, content: n.content, documentId: n.documentId, annotation: s.hidden, sources: n.sources })),
    ),
    new Map(notebook.documents.map((nd) => [nd.document.id, nd.document.title])),
  );
  const toView = (s: (typeof notebook.sections)[number]): SectionView => ({
    id: s.id,
    title: s.title,
    order: s.order,
    parentId: s.parentId,
    notes: s.notes.map((n) => ({
      id: n.id,
      content: n.content,
      gist: n.gist,
      status: n.status,
      derivationType: n.derivationType,
      pinned: n.pinned,
      order: n.order,
      createdById: n.createdById,
      updatedAt: n.updatedAt.toISOString(),
      createdAt: n.createdAt.toISOString(),
      documentId: n.documentId,
      sources: n.sources.map((src) => ({
        id: src.id,
        documentId: src.documentId ?? "",
        documentTitle: src.document?.title ?? "",
        quotedText: src.quotedText,
        orphaned: src.orphaned,
      })),
      replies: n.replies.map((r) => ({
        id: r.id,
        content: r.content,
        userId: r.userId,
        resolvedById: r.resolvedById,
        createdAt: r.createdAt.toISOString(),
      })),
      ...(noteLinks.has(n.id) ? { links: noteLinks.get(n.id) } : {}),
    })),
    children: [],
  });

  const byParent = new Map<string | null, SectionView[]>();
  for (const s of notebook.sections) {
    if (s.hidden) continue; // Annotations section stays out of the outline
    const view = toView(s);
    const list = byParent.get(s.parentId) ?? [];
    list.push(view);
    byParent.set(s.parentId, list);
  }
  const top = byParent.get(null) ?? [];
  for (const s of top) s.children = byParent.get(s.id) ?? [];

  const view: NotebookView = {
    id: notebook.id,
    title: notebook.title,
    sections: top,
    documents: notebook.documents.map((nd) => ({ id: nd.document.id, title: nd.document.title })),
  };

  const authorIds = new Set<string>([notebook.userId]);
  for (const section of notebook.sections) {
    for (const n of section.notes) {
      if (n.createdById) authorIds.add(n.createdById);
      for (const r of n.replies) authorIds.add(r.userId);
    }
  }
  // One tier read for every gate on this page (TIERS.md): the mark in the
  // header, offline work, Visualize, and tool conversations.
  const tier = accountTier(user, authEnabled());
  const collab: CollabState = {
    authOn: authEnabled(),
    role: myRole,
    canEdit: myRole !== "viewer",
    shared: authEnabled() && notebook.collaborators.length > 0,
    myId: user.id,
    people: await peopleByIds(authorIds),
    tier,
    trialEndsAt: user.trialEndsAt?.toISOString() ?? null,
    premium: tier !== "expired",
    ultra: holdsUltra(tier),
    billing,
  };

  return (
    <NotesPageFrame>
      <AccountGuard userId={user.id} enabled={authEnabled()} />
      <SignUpAsk virtual={user.virtual} work />
      <ActiveTimeClock enabled={authEnabled()} />
      <header className="mb-[34px] flex items-center gap-2">
        <BackToReader notebookId={notebook.id} documentId={doc ?? null} />
        <div className="ml-auto flex items-center gap-2">
          <CollabProvider value={collab}>
            <SaveIndicator />
          </CollabProvider>
          <FeedbackHeaderButton />
        </div>
      </header>
      <CollabProvider value={collab}>
        <SyncRefresh notebookId={notebook.id} rev={notebook.rev} />
        <Outline notebook={view} />
        <PendingLinkBar notebookId={notebook.id} />
      </CollabProvider>
    </NotesPageFrame>
  );
}
