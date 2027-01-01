import { db } from "@/lib/db";
import { annotationKind } from "@/lib/annotations/kind";
import { clipWords, markdownPreview } from "@/lib/markdown-preview";
import { contentsEntries, headingContents } from "@/lib/contents";
import { partAt, type LinkPart } from "@/lib/graph/link-parts";
import { conversationTurns } from "@/lib/conversation";
import { ownWords } from "@/lib/links/project-ends";
import { isStitchLink } from "@/lib/links/stitch-link";
import type { GeneratedDocumentView, GraphEdge, GraphNode, LinkConversation, LinkNote, RecommendedLinkView, ReplyView } from "@/lib/types";

// The graph's data (SPEC.md §13, §22): the nodes, the edges, the recommended
// links, and the generated documents Stitch wrote for the project.

/** Every generated document of the project, newest first (SPEC.md §22):
    the attached documents that carry a Stitch command. */
export async function listGenerated(notebookId: string): Promise<GeneratedDocumentView[]> {
  const rows = await db.notebookDocument.findMany({
    where: { notebookId, document: { generatedCommand: { not: null } } },
    orderBy: { document: { createdAt: "desc" } },
    select: {
      document: {
        select: {
          id: true,
          title: true,
          generatedCommand: true,
          createdAt: true,
          _count: { select: { blocks: true } },
        },
      },
    },
  });
  return rows.map(({ document: g }) => ({
    id: g.id,
    title: g.title,
    command: g.generatedCommand,
    createdAt: g.createdAt.toISOString(),
    blockCount: g._count.blocks,
  }));
}

/** The graph among a set of documents: nodes, one edge per linked pair, and
    the recommended links awaiting Accept (SPEC.md §13). */
export async function documentsGraph(
  notebookId: string,
  documents: { id: string; title: string; hasVideo: boolean; generated?: boolean }[],
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[]; recommended: RecommendedLinkView[] }> {
  const ids = documents.map((d) => d.id);
  const [links, proposedRows] = await Promise.all([
    db.docLink.findMany({
      where: { fromDocumentId: { in: ids }, toDocumentId: { in: ids } },
      orderBy: [{ recommended: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        fromDocumentId: true,
        toDocumentId: true,
        fromBlockId: true,
        toBlockId: true,
        startOffset: true,
        endOffset: true,
        toStartOffset: true,
        toEndOffset: true,
        fromNoteId: true,
        toNoteId: true,
        fromNoteQuote: true,
        fromWhole: true,
        recommended: true,
        acceptedAt: true,
        reason: true,
        title: true,
        quotedText: true,
        toQuotedText: true,
        fromContext: true,
        toContext: true,
        replies: { orderBy: { createdAt: "asc" } },
      },
    }),
    // The recommended links, and the links that may be Stitch links: those
    // are recommended links too (lib/links/stitch-link.ts), told below.
    db.docLink.findMany({
      where: {
        fromDocumentId: { in: ids },
        toDocumentId: { in: ids },
        OR: [{ recommended: true }, { acceptedAt: null, fromDocument: { generatedCommand: { not: null } } }],
      },
      orderBy: [{ recommended: "desc" }, { createdAt: "desc" }],
      include: {
        fromDocument: { select: { title: true } },
        toDocument: { select: { title: true } },
        replies: { orderBy: { createdAt: "asc" } },
      },
    }),
  ]);
  const generatedIds = new Set(documents.filter((d) => d.generated).map((d) => d.id));
  const recommendedRows = proposedRows.filter(
    (l) => l.recommended || isStitchLink(l, generatedIds.has(l.fromDocumentId)),
  );
  // The block each end's quote sits in: the passage an expanded link shows
  // around the quote (SPEC.md §13). A block a re-parse replaced is gone
  // until the reader opens the document and the link heals; the end then
  // shows its quote alone.
  const blockIds = [
    ...new Set(
      [...links, ...recommendedRows].flatMap((l) => [l.fromBlockId, l.toBlockId ?? ""]).filter(Boolean),
    ),
  ];
  const endBlocks =
    blockIds.length > 0
      ? await db.block.findMany({ where: { id: { in: blockIds } }, select: { id: true, text: true, order: true, documentId: true } })
      : [];
  const blockText = new Map(endBlocks.map((b) => [b.id, b.text] as const));
  const partOf = await linkParts(endBlocks);
  const ends = await linkEnds(notebookId, [...links, ...recommendedRows], blockText);
  const titleOf = new Map(documents.map((d) => [d.id, d.title]));
  const nodes: GraphNode[] = documents.map((d) => ({
    id: d.id,
    title: d.title,
    hasVideo: d.hasVideo,
    generated: d.generated ?? false,
  }));
  const edgeByPair = new Map<string, GraphEdge>();
  // A link with both ends in one document is an edge from the node to
  // itself: a loop on that node (SPEC.md §13).
  for (const link of links) {
    const [a, b] = [link.fromDocumentId, link.toDocumentId].sort();
    const edge = edgeByPair.get(`${a}|${b}`) ?? { a, b, accepted: 0, ai: 0, recommended: 0, links: [] };
    // A Stitch link is a recommended link until a reader accepts it.
    const recommended = link.recommended || isStitchLink(link, generatedIds.has(link.fromDocumentId));
    // An AI link: a recommended link a reader accepted. A link a reader made
    // carries no acceptedAt, and neither does a link accepted before the
    // field: it reads as a link a reader made.
    const ai = !recommended && link.acceptedAt !== null;
    if (recommended) edge.recommended++;
    else edge.accepted++;
    if (ai) edge.ai++;
    edge.links.push({
      id: link.id,
      fromDocumentId: link.fromDocumentId,
      fromTitle: titleOf.get(link.fromDocumentId) ?? "",
      toDocumentId: link.toDocumentId,
      toTitle: titleOf.get(link.toDocumentId) ?? "",
      quotedText: link.quotedText,
      toQuotedText: link.toQuotedText,
      fromContext: link.fromContext,
      toContext: link.toContext,
      fromBlockText: blockText.get(link.fromBlockId) ?? null,
      toBlockText: link.toBlockId ? (blockText.get(link.toBlockId) ?? null) : null,
      ...ends(link),
      fromPart: partOf(link.fromBlockId),
      toPart: link.toBlockId ? partOf(link.toBlockId) : null,
      reason: link.reason,
      title: link.title,
      recommended,
      ai,
      replies: link.replies.map(replyView),
    });
    edgeByPair.set(`${a}|${b}`, edge);
  }
  const recommended: RecommendedLinkView[] = recommendedRows.map((link) => ({
    id: link.id,
    fromDocumentId: link.fromDocumentId,
    fromTitle: link.fromDocument.title,
    toDocumentId: link.toDocumentId,
    toTitle: link.toDocument.title,
    quotedText: link.quotedText,
    toQuotedText: link.toQuotedText,
    fromContext: link.fromContext,
    toContext: link.toContext,
    fromBlockText: blockText.get(link.fromBlockId) ?? null,
    toBlockText: link.toBlockId ? (blockText.get(link.toBlockId) ?? null) : null,
    ...ends(link),
    reason: link.reason,
    title: link.title,
    similarToId: link.similarToId,
    createdById: link.createdById,
    replies: link.replies.map(replyView),
  }));
  return { nodes, edges: [...edgeByPair.values()], recommended };
}

function replyView(r: { id: string; content: string; userId: string; resolvedById: string | null; createdAt: Date }): ReplyView {
  return {
    id: r.id,
    content: r.content,
    userId: r.userId,
    resolvedById: r.resolvedById,
    createdAt: r.createdAt.toISOString(),
  };
}

/** The part each link end's block sits in (SPEC.md §13): the document's
    stored contents, else its headings (lib/contents.ts), top-level parts
    only. Read-only: nothing is built or stored here. */
async function linkParts(
  endBlocks: { id: string; order: number; documentId: string }[],
): Promise<(blockId: string) => LinkPart | null> {
  const documentIds = [...new Set(endBlocks.map((b) => b.documentId))];
  if (documentIds.length === 0) return () => null;
  const documents = await db.document.findMany({
    where: { id: { in: documentIds } },
    select: { id: true, title: true, contents: true },
  });
  const stored = new Map(documents.map((d) => [d.id, contentsEntries(d.contents).filter((e) => e.level === 1)]));
  const byHeadings = documents.filter((d) => (stored.get(d.id)?.length ?? 0) === 0).map((d) => d.id);
  const startIds = [...stored.values()].flatMap((entries) => entries.map((e) => e.blockId));
  const select = { id: true, documentId: true, type: true, text: true, order: true, html: true } as const;
  const [starts, headings, firsts] = await Promise.all([
    startIds.length > 0 ? db.block.findMany({ where: { id: { in: startIds } }, select: { id: true, order: true } }) : [],
    byHeadings.length > 0
      ? db.block.findMany({ where: { documentId: { in: byHeadings }, type: "HEADING" }, orderBy: { order: "asc" }, select })
      : [],
    // The first block of each document: headingContents tells a title from
    // a first part by it.
    byHeadings.length > 0
      ? db.block.findMany({
          where: { documentId: { in: byHeadings } },
          distinct: ["documentId"],
          orderBy: [{ documentId: "asc" }, { order: "asc" }],
          select,
        })
      : [],
  ]);
  const startOrder = new Map(starts.map((b) => [b.id, b.order]));
  const parts = new Map<string, LinkPart[]>();
  for (const document of documents) {
    const entries = stored.get(document.id) ?? [];
    if (entries.length > 0) {
      parts.set(
        document.id,
        entries
          .flatMap((e) => {
            const order = startOrder.get(e.blockId);
            return order === undefined ? [] : [{ title: e.title, order }];
          })
          .sort((x, y) => x.order - y.order),
      );
      continue;
    }
    const first = firsts.find((b) => b.documentId === document.id);
    const blocks = headings.filter((b) => b.documentId === document.id);
    if (first && blocks[0]?.id !== first.id) blocks.unshift(first);
    const orderOf = new Map(blocks.map((b) => [b.id, b.order]));
    parts.set(
      document.id,
      headingContents(blocks, document.title)
        .filter((e) => e.level === 1)
        .map((e) => ({ title: e.title, order: orderOf.get(e.blockId) ?? 0 })),
    );
  }
  const blockOf = new Map(endBlocks.map((b) => [b.id, b]));
  return (blockId) => {
    const block = blockOf.get(blockId);
    return block ? partAt(parts.get(block.documentId) ?? [], block.order) : null;
  };
}

type EndsRow = {
  fromDocumentId: string;
  fromBlockId: string;
  startOffset: number;
  endOffset: number;
  quotedText: string;
  toBlockId: string | null;
  toStartOffset: number | null;
  toEndOffset: number | null;
  fromNoteId: string | null;
  toNoteId: string | null;
  /** The words selected inside the from note, when the link started on them. */
  fromNoteQuote?: string | null;
  fromWhole: boolean;
};

/** How many annotations and notes an end lists. */
const END_NOTES_MAX = 4;
// An annotation or a note at a link's end shows whole in an open link; a very
// long one is cut here so the graph's data stays small.
const END_NOTE_CHARS = 4_000;
// A conversation at a link's end keeps whole turns up to this many
// characters, and the first turn always.
const END_CONVERSATION_CHARS = 16_000;

function endConversation(turns: LinkConversation["turns"]): LinkConversation | undefined {
  if (turns.length === 0) return undefined;
  const kept: LinkConversation["turns"] = [];
  let chars = 0;
  for (const turn of turns) {
    chars += turn.content.length;
    if (kept.length > 0 && chars > END_CONVERSATION_CHARS) break;
    kept.push({ role: turn.role, content: turn.content });
  }
  return { turns: kept, more: kept.length < turns.length, cited: {} };
}

/** The block ids a text cites. */
function citedBlocks(text: string): string[] {
  return [...text.matchAll(/\[block ([a-zA-Z0-9]+)\]/g)].map((m) => m[1]);
}

/** What the links panel shows at each end of a link beside its quote
    (SPEC.md §13): whether the from end is the document as a whole, and the
    annotations and notes of this project at each end — the one the link was
    made with first, then every one anchored on the end's quote. An anchor
    is on the quote when the two ranges share half of the shorter one, as a
    quote's origin is found (lib/link-origin.ts). A highlight with no words
    of its own is the quote again, so it is not listed. Only this project's
    annotations and notes are read: a document shared with another account's
    project never shows that account's words. */
async function linkEnds(
  notebookId: string,
  links: EndsRow[],
  blockText: Map<string, string>,
): Promise<(link: EndsRow) => { fromWhole: boolean; fromNotes: LinkNote[]; toNotes: LinkNote[] }> {
  const blockIds = [...new Set(links.flatMap((l) => [l.fromBlockId, l.toBlockId ?? ""]).filter(Boolean))];
  const noteIds = [...new Set(links.flatMap((l) => [l.fromNoteId ?? "", l.toNoteId ?? ""]).filter(Boolean))];
  const noteSelect = {
    id: true,
    content: true,
    gist: true,
    color: true,
    derivationType: true,
    conversation: true,
    section: { select: { hidden: true } },
  } as const;
  const live = { section: { notebookId }, status: { not: "REJECTED" as const }, sideChatOfId: null };
  // A link made before fromWhole existed is whole when its from end covers
  // the first block with words of its document, whole, and the to end is
  // the document: what a link drawn in the graph stored.
  const legacy = links.filter(
    (l) => !l.fromWhole && l.toBlockId === null && l.startOffset === 0 && blockText.get(l.fromBlockId) === l.quotedText,
  );
  const legacyDocs = [...new Set(legacy.map((l) => l.fromDocumentId))];
  const [sources, named, firstOrders, legacyBlocks] = await Promise.all([
    blockIds.length > 0
      ? db.source.findMany({
          where: { blockId: { in: blockIds }, orphaned: false, layer: null, startTime: null, note: live },
          orderBy: { id: "asc" },
          select: { blockId: true, startOffset: true, endOffset: true, quotedText: true, note: { select: noteSelect } },
        })
      : [],
    noteIds.length > 0 ? db.note.findMany({ where: { id: { in: noteIds }, ...live }, select: noteSelect }) : [],
    legacyDocs.length > 0
      ? db.block.groupBy({
          by: ["documentId"],
          where: { documentId: { in: legacyDocs }, text: { not: "" } },
          _min: { order: true },
        })
      : [],
    legacy.length > 0
      ? db.block.findMany({ where: { id: { in: legacy.map((l) => l.fromBlockId) } }, select: { id: true, order: true } })
      : [],
  ]);
  const firstOrder = new Map(firstOrders.map((r) => [r.documentId, r._min.order]));
  const orderOf = new Map(legacyBlocks.map((b) => [b.id, b.order]));
  const namedById = new Map(named.map((n) => [n.id, n]));
  type NoteRow = (typeof named)[number];
  // The conversation of each annotation that has one, and the document of
  // each block its turns cite: a citation opens there. Only the project's
  // documents are read.
  const conversations = new Map<string, LinkConversation>();
  for (const note of [...named, ...sources.map((s) => s.note)]) {
    if (!note.section.hidden || conversations.has(note.id)) continue;
    const conversation = endConversation(conversationTurns(note));
    if (conversation) conversations.set(note.id, conversation);
  }
  const citedIds = [
    ...new Set([...conversations.values()].flatMap((c) => c.turns.flatMap((turn) => citedBlocks(turn.content)))),
  ];
  if (citedIds.length > 0) {
    const cited = await db.block.findMany({
      where: { id: { in: citedIds }, document: { notebooks: { some: { notebookId } } } },
      select: { id: true, documentId: true },
    });
    const documentOf = new Map(cited.map((b) => [b.id, b.documentId]));
    for (const c of conversations.values()) {
      for (const id of c.turns.flatMap((turn) => citedBlocks(turn.content))) {
        const documentId = documentOf.get(id);
        if (documentId) c.cited[id] = documentId;
      }
    }
  }
  const view = (note: NoteRow, linked: boolean): LinkNote => {
    const kind = note.section.hidden ? annotationKind(note) : "note";
    const conversation = conversations.get(note.id);
    return {
      id: note.id,
      kind,
      color: note.color,
      // An assistant conversation's text is its transcript: the turns say it.
      text: kind === "assistant" && conversation ? "" : clipWords(markdownPreview(ownWords(note.content)), END_NOTE_CHARS),
      linked,
      conversation,
    };
  };
  const at = (blockId: string | null, start: number | null, end: number | null, linkedId: string | null): LinkNote[] => {
    const out: LinkNote[] = [];
    const linked = linkedId ? namedById.get(linkedId) : undefined;
    if (linked) out.push(view(linked, true));
    if (blockId === null || start === null || end === null) return out;
    for (const source of sources) {
      if (source.blockId !== blockId || out.some((n) => n.id === source.note.id)) continue;
      const shared = Math.min(end, source.endOffset) - Math.max(start, source.startOffset);
      if (shared <= 0 || shared * 2 < Math.min(end - start, source.endOffset - source.startOffset)) continue;
      // A highlight that is only its quote says nothing more than the quote.
      if (source.note.section.hidden && source.note.color && source.note.content.trim() === source.quotedText.trim()) continue;
      out.push(view(source.note, false));
      if (out.length >= END_NOTES_MAX) break;
    }
    return out;
  };
  return (link) => {
    const fromWhole =
      link.fromWhole ||
      (legacy.includes(link) && orderOf.get(link.fromBlockId) === firstOrder.get(link.fromDocumentId));
    // A link started on words selected inside its note shows those words.
    const quoted = (notes: LinkNote[]) =>
      link.fromNoteQuote ? notes.map((n) => (n.linked ? { ...n, text: link.fromNoteQuote ?? n.text, conversation: undefined } : n)) : notes;
    return {
      fromWhole,
      // A whole document's end sits on the title: an annotation there is not
      // the link's. The annotation or the note the link was made with is:
      // one that quotes no words is the end, with the document.
      fromNotes: quoted(
        fromWhole ? at(null, null, null, link.fromNoteId) : at(link.fromBlockId, link.startOffset, link.endOffset, link.fromNoteId),
      ),
      toNotes: at(link.toBlockId, link.toStartOffset, link.toEndOffset, link.toNoteId),
    };
  };
}
