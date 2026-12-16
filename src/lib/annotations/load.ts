import { annotationKind } from "@/lib/annotations/kind";
import { passageQuote } from "@/lib/annotations/passage";
import { authEnabled } from "@/lib/auth";
import { roleOf } from "@/lib/collab";
import { conversationTurns } from "@/lib/conversation";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import type { NotebookRole } from "@/lib/person";
import type { AnnotationItem, ReplyView, SectionView } from "@/lib/types";
import type { User } from "@prisma/client";

// One project's annotations as the annotations full page lists them
// (SPEC.md §6): the notes of the hidden Annotations section, grouped by the
// document the first anchor is in, in attach order, a detached document's
// after them, then Project for the sidebar assistant's conversations,
// anchored nowhere. Within a document the annotations stand in reading
// order: the anchor's block, then its offset, or its time in a media
// document. A side chat stays out, as everywhere but its chat box.

export type AnnotationGroup = {
  /** The document the annotations are anchored in; null for the project's
      group: the sidebar assistant's conversations. */
  documentId: string | null;
  title: string;
  /** A video or audio document: its annotations are anchored in time. */
  media: boolean;
  items: AnnotationItem[];
};

export type ProjectAnnotations = {
  notebook: { id: string; title: string; rev: number; userId: string | null; shared: boolean };
  role: NotebookRole;
  groups: AnnotationGroup[];
  /** The project's sections with their notes, for the menu's pickers (annotation-menu.tsx). */
  sections: SectionView[];
  authorIds: string[];
};

/** Null: no such project, or the account has no role in it. */
export async function loadProjectAnnotations(notebookId: string, user: User): Promise<ProjectAnnotations | null> {
  // The project's rows read side by side (Prisma reads a nested include one
  // relation at a time, in sequence), with the blocks' order, the translator,
  // and the billing switch.
  const [notebookCore, notebookDocuments, sectionRows, blockRows, t] = await Promise.all([
    db.notebook.findUnique({ where: { id: notebookId }, include: { collaborators: true } }),
    db.notebookDocument.findMany({
      where: { notebookId },
      orderBy: { document: { createdAt: "asc" } },
      include: { document: { select: { id: true, title: true, video: { select: { id: true } } } } },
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
    // Reading order within a document: the anchor's block, then its offset.
    db.block.findMany({
      where: { document: { notebooks: { some: { notebookId } } } },
      select: { id: true, order: true },
    }),
    serverT(),
  ]);
  if (!notebookCore) return null;
  const notebook = { ...notebookCore, documents: notebookDocuments, sections: sectionRows };
  const myRole = authEnabled() ? roleOf(notebook, user) : "owner";
  if (!myRole) return null;

  const toReplyViews = (
    replies: { id: string; content: string; userId: string; resolvedById: string | null; createdAt: Date }[],
  ): ReplyView[] =>
    replies.map((r) => ({
      id: r.id,
      content: r.content,
      userId: r.userId,
      resolvedById: r.resolvedById,
      createdAt: r.createdAt.toISOString(),
    }));

  // The sections with their notes, for the menu's pickers (annotation-menu.tsx).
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
      replies: toReplyViews(n.replies),
    })),
    children: [],
  });
  const byParent = new Map<string | null, SectionView[]>();
  for (const s of notebook.sections) {
    if (s.hidden) continue;
    const list = byParent.get(s.parentId) ?? [];
    list.push(toView(s));
    byParent.set(s.parentId, list);
  }
  const sections = byParent.get(null) ?? [];
  for (const s of sections) s.children = byParent.get(s.id) ?? [];

  const attachedIds = notebook.documents.map((nd) => nd.document.id);
  const blockOrder = new Map(blockRows.map((b) => [b.id, b.order]));

  type Placed = { item: AnnotationItem; block: number; at: number; created: number };
  const placed = new Map<string, Placed[]>();
  const titles = new Map(notebook.documents.map((nd) => [nd.document.id, nd.document.title]));
  const project: Placed[] = [];
  const authorIds = new Set<string>([notebook.userId]);
  for (const section of notebook.sections) {
    if (!section.hidden) continue;
    for (const n of section.notes) {
      if (n.sideChatOfId) continue;
      if (n.createdById) authorIds.add(n.createdById);
      for (const r of n.replies) authorIds.add(r.userId);
      const source = n.sources[0] ?? null;
      const created = n.createdAt.getTime();
      if (!source) {
        // The sidebar assistant's own conversation: anchored nowhere.
        const sidebar = n.derivationType === "SYNTHESIS";
        if (!sidebar || (!n.content.trim() && n.replies.length === 0)) continue;
        project.push({
          created,
          block: 0,
          at: 0,
          item: {
            id: n.id,
            kind: "assistant",
            content: n.content,
            gist: n.gist,
            color: n.color,
            sourceId: null,
            quotedText: null,
            orphaned: false,
            figureLabel: null,
            layer: null,
            createdById: n.createdById,
            resolved: false,
            pinned: n.pinned,
            replies: toReplyViews(n.replies),
            conversation: conversationTurns(n),
            video: null,
          },
        });
        continue;
      }
      // A source whose document was deleted has no document to stand under.
      if (source.documentId === null || source.document === null) continue;
      if (!titles.has(source.documentId)) titles.set(source.documentId, source.document.title);
      const list = placed.get(source.documentId) ?? [];
      list.push({
        created,
        block: blockOrder.get(source.blockId) ?? Number.MAX_SAFE_INTEGER,
        at: source.startTime ?? source.startOffset,
        item: {
          id: n.id,
          kind: annotationKind(n),
          content: n.content,
          gist: n.gist,
          color: n.color,
          sourceId: source.id,
          // A passage across blocks: its whole quote (lib/annotations/passage.ts).
          quotedText:
            passageQuote(
              n.content,
              n.sources.filter((src) => src.documentId === source.documentId),
              (id) => blockOrder.get(id),
            ) ?? source.quotedText,
          orphaned: source.orphaned,
          figureLabel: null,
          layer: source.layer === "core" ? "core" : null,
          createdById: n.createdById,
          resolved: n.resolvedById !== null,
          pinned: n.pinned,
          replies: toReplyViews(n.replies),
          conversation: conversationTurns(n),
          video: source.startTime !== null ? { startTime: source.startTime, endTime: source.endTime ?? source.startTime + 4 } : null,
        },
      });
      placed.set(source.documentId, list);
    }
  }
  const inOrder = (list: Placed[]) =>
    [...list].sort((a, b) => a.block - b.block || a.at - b.at || a.created - b.created).map((p) => p.item);
  // Attached documents first, in attach order; a detached document's
  // annotations after them; the project's last.
  const detached = [...placed.keys()].filter((id) => !attachedIds.includes(id));
  const groups: AnnotationGroup[] = [
    ...notebook.documents
      .filter((nd) => placed.has(nd.document.id))
      .map((nd) => ({
        documentId: nd.document.id,
        title: nd.document.title,
        media: nd.document.video !== null,
        items: inOrder(placed.get(nd.document.id) ?? []),
      })),
    ...detached.map((id) => ({
      documentId: id,
      title: titles.get(id) ?? "",
      media: false,
      items: inOrder(placed.get(id) ?? []),
    })),
    ...(project.length > 0
      ? [{ documentId: null, title: t("panels.projectGroup"), media: false, items: [...project].sort((a, b) => b.created - a.created).map((p) => p.item) }]
      : []),
  ];

  return {
    notebook: {
      id: notebook.id,
      title: notebook.title,
      rev: notebook.rev,
      userId: notebook.userId,
      shared: authEnabled() && notebook.collaborators.length > 0,
    },
    role: myRole,
    groups,
    sections,
    authorIds: [...authorIds],
  };
}
