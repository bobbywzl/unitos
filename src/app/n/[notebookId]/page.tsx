import { Logo } from "@/components/logo";
import { spotOf } from "@/lib/spot";
import { notFound, redirect } from "next/navigation";
import { annotationKind } from "@/lib/annotations/kind";
import { byPlace, NO_PLACE, type Place } from "@/lib/annotations/order";
import { passageQuote } from "@/lib/annotations/passage";
import { authEnabled, currentUser } from "@/lib/auth";
import { browserConfigured } from "@/lib/browser";
import { driveConfig } from "@/lib/drive/config";
import { currentLang, serverT } from "@/lib/i18n/server";
import { peopleByIds, roleOf } from "@/lib/collab";
import { matchInText } from "@/lib/anchors/match";
import { conversationTurns } from "@/lib/conversation";
import { editedRanges } from "@/lib/diff";
import { definitionFor, glossaryEntries, lacksDefinitionsIn } from "@/lib/glossary";
import { conversionIsStale } from "@/lib/handwritten/convert";
import { pageSizesFor } from "@/lib/handwritten/page-images";
import { captionGaps } from "@/lib/parse/figure-audit";
import { documentReferences } from "@/lib/parse/types";
import { wholeBlockSource } from "@/lib/anchors/passage";
import { resolveDocumentSources } from "@/lib/anchors/resolve";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { awayChanges, awayLinks } from "@/lib/history/away";
import { readSharedShape } from "@/lib/graph/shared-shape";
import { historyPage } from "@/lib/history/list";
import { stampVisit } from "@/lib/visit";
import { documentsGraph, listGenerated } from "@/lib/graph/view";
import { isStitchLink } from "@/lib/links/stitch-link";
import { LINK_NOTE_PARAM, type LinkEndNote } from "@/lib/links/end-note";
import { noteLinksOf } from "@/lib/links/note-links";
import type { LinkArrival } from "@/lib/links/quote-flash";
import {
  corpusDistillationList,
  distillationList,
  extractionList,
  formalizedArticle,
  type AnnotationItem,
  type CorpusDistillationView,
  type DistillationView,
  type ExtractionView,
  type HistoryEntry,
  type LinkIn,
  type LinkOut,
  type NotebookView,
  type ReplyView,
  type SectionView,
  type SummaryLevels,
} from "@/lib/types";
import { AccountGuard } from "@/components/account-guard";
import { SignUpAsk } from "@/components/sign-up-ask";
import { ActiveTimeClock } from "@/components/active-time-clock";
import { AssistantPanel } from "@/components/assistant/assistant-panel";
import type { CollabState } from "@/components/collab/collab-context";
import { AnnotationsPanel } from "@/components/panels/annotations-panel";
import { DistillPanel } from "@/components/panels/distill-panel";
import type { ConversionInfo } from "@/components/reader/conversion-strip";
import { GlossaryLanguage } from "@/components/reader/glossary-language";
import type { PageMark } from "@/components/reader/page-block";
import { ReaderInteractions } from "@/components/reader/reader-interactions";
import { ensureBlockIds, isOlderBlankDocument, richTextFromBlocks } from "@/lib/docs/blocks";
import { readPageSetup, type RichNode } from "@/lib/docs/schema";
import { figureMedia, importShared } from "@/lib/docs/server";
import { giveGeneratedRichText } from "@/lib/docs/generated";
import { syncRichText } from "@/lib/docs/sync";
import type { DocsMedia, Imported } from "@/components/docs/docs-editor";
import { PaneDocumentSelect, ReaderPanes, type ReaderViewKind } from "@/components/reader/reader-panes";
import { Workspace } from "@/components/reader/workspace";
import dynamicImport from "next/dynamic";
import { deeplConfigured } from "@/lib/translate/deepl";
import {
  parseRegion,
  parseSpeakers,
  parseTried,
  transcriptIsStale,
  type TranscriptLine,
  type VideoAnnotationItem,
  type VideoInfo,
} from "@/lib/video/types";
import { billingLinks } from "@/lib/billing/switch";
import { accountTier, holdsUltra } from "@/lib/tiers";
import { linkScanRunsLeft } from "@/lib/connect";
import { isTextStyle, type TextStyle } from "@/lib/text-style";
import { READING_LINE_PX, type BlockPosition } from "@/lib/reading-position";
import { storedPdfPages } from "@/lib/pdf-pages";
import { documentEditedAt, type DocumentKind } from "@/lib/document-order";
import { EmptyProjectAdd } from "@/components/reader/empty-project-add";

export const dynamic = "force-dynamic";

// The video pane's scripts come with the page only when a pane shows a
// video document (SPEC.md §11), not with every article.
const VideoPane = dynamicImport(() => import("@/components/video/video-pane").then((m) => m.VideoPane));

/** An import changed since it was imported or last re-parsed; suggestions
    count as changes. */
const editedSinceImport = (d: { importRev: number | null; richTextRev: number }): boolean =>
  d.importRev !== null && d.richTextRev > d.importRev;

// A split part of a long web page carries its part in its address's hash
// (lib/parse/ingest.ts SPLIT_URL_MARKER); its import line links the page.
const SPLIT_PART = /#unitos-part-\d+$/;

// Split view: reader left, notes drawer right (SPEC.md §6). The reader itself
// shows one document (Normal) or two panes (Side by Side, Top and Bottom);
// every pane carries the full tool set.
export default async function NotebookPage(props: {
  params: Promise<{ notebookId: string }>;
  searchParams: Promise<{ doc?: string; doc2?: string; view?: string; src?: string }>;
}) {
  const { notebookId } = await props.params;
  const { doc, doc2, view: viewParam } = await props.searchParams;

  const user = await currentUser();
  if (!user) redirect("/signin");

  // The project's rows. Prisma reads a nested include one relation at a time,
  // in sequence; four reads side by side finish in the time of the longest.
  // The reads that need only the ids (the stored files' first bytes, the
  // last document, the billing switch, the link scan quota, the language,
  // the cookies) start with them.
  const documentSelect = {
    id: true,
    title: true,
    sourceUrl: true,
    parserVersion: true,
    fileHash: true,
    handwritten: true,
    figureRenderAt: true,
    figureRenderError: true,
    richTextRev: true,
    importRev: true,
    // The document list's sort and grouping (SPEC.md §6).
    createdAt: true,
    format: true,
    generatedCommand: true,
    // Last edited (SPEC.md §6): a rich text's last save.
    richTextSavedAt: true,
  } satisfies Prisma.DocumentSelect;
  // The notes that count: every note of the project but the rejected ones.
  const noteScope = { section: { notebookId }, status: { not: "REJECTED" as const } };
  const inProject = { notebooks: { some: { notebookId } } };
  const [
    notebookCore,
    folders,
    documentRows,
    attachedDocuments,
    attachedVideos,
    sectionRows,
    noteRows,
    sourceRows,
    sourceDocuments,
    replyRows,
    headRows,
    lastRow,
    billing,
    linkScansLeft,
    lang,
    t,
  ] = await Promise.all([
    db.notebook.findUnique({ where: { id: notebookId }, include: { collaborators: true } }),
    // The project's folders (SPEC.md §6); the tree is drawn client-side.
    db.documentFolder.findMany({
      where: { notebookId },
      select: { id: true, title: true, parentId: true, position: true, createdAt: true },
    }),
    // The project's documents and its notes, each table in a read of its
    // own, side by side: a nested include reads one relation after another
    // (sections, then notes, then sources, then their documents, then
    // replies), five round trips in a row where this is one. The rows are
    // joined below into the shape the include gave.
    db.notebookDocument.findMany({
      where: { notebookId },
      // Attach order. Without it the rows come back in scan order, and the
      // first row picks the document a bare project URL opens.
      orderBy: { document: { createdAt: "asc" } },
    }),
    db.document.findMany({ where: inProject, select: documentSelect }),
    db.videoAsset.findMany({ where: { document: inProject }, select: { id: true, documentId: true } }),
    db.section.findMany({ where: { notebookId }, orderBy: { order: "asc" } }),
    db.note.findMany({ where: noteScope, orderBy: { order: "asc" } }),
    db.source.findMany({ where: { note: noteScope }, orderBy: { id: "asc" } }),
    db.document.findMany({
      where: { sources: { some: { note: noteScope } } },
      select: { id: true, title: true },
    }),
    db.reply.findMany({ where: { note: noteScope }, orderBy: { createdAt: "asc" } }),
    // Which stored files are PDFs (a stored file that does not start with
    // `%PDF-` is a Markdown file, §2): Re-parse on a PDF asks which shape
    // (SPEC.md §16). Read from the first bytes, never the whole file. The same
    // read says which documents are Word files (a zip, "PK") and which hold
    // rich text, for the document list's Sort by Kind (SPEC.md §6).
    db.$queryRaw<{ id: string; head: string | null; rich: boolean }[]>`
      SELECT d.id, encode(substring(d."fileData" from 1 for 5), 'escape') AS head, (d."richText" IS NOT NULL) AS rich
      FROM "Document" d
      JOIN "NotebookDocument" nd ON nd."documentId" = d.id
      WHERE nd."notebookId" = ${notebookId}
    `,
    // No document in the address (the dashboard's card, Back to the project):
    // the document the account last had open here (SPEC.md §6, LastDocument),
    // if the project still holds it; else the first document.
    doc
      ? null
      : db.lastDocument.findUnique({
          where: { userId_notebookId: { userId: user.id, notebookId } },
          select: { documentId: true },
        }),
    billingLinks(),
    linkScanRunsLeft(user.id),
    // The reader's language: glossary definitions read in it (SPEC.md §8 Phase 7).
    currentLang(),
    serverT(),
  ]);
  if (!notebookCore) notFound();
  // The rows joined: each document with its video, each section with its
  // notes, each note with its sources (and each source's document) and its
  // replies, in the order each read returned them.
  const videoOf = new Map(attachedVideos.map((v) => [v.documentId, { id: v.id }]));
  const documentOf = new Map(attachedDocuments.map((d) => [d.id, { ...d, video: videoOf.get(d.id) ?? null }]));
  const notebookDocuments = documentRows.flatMap((nd) => {
    const document = documentOf.get(nd.documentId);
    return document ? [{ ...nd, document }] : [];
  });
  const sourceDocumentOf = new Map(sourceDocuments.map((d) => [d.id, d]));
  const group = <T,>(rows: T[], key: (row: T) => string | null) => {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
      const k = key(row);
      if (k === null) continue;
      const list = groups.get(k);
      if (list) list.push(row);
      else groups.set(k, [row]);
    }
    return groups;
  };
  const sourcesOf = group(sourceRows, (src) => src.noteId);
  const repliesOf = group(replyRows, (reply) => reply.noteId);
  const notesOf = group(noteRows, (note) => note.sectionId);
  const sections = sectionRows.map((section) => ({
    ...section,
    notes: (notesOf.get(section.id) ?? []).map((note) => ({
      ...note,
      sources: (sourcesOf.get(note.id) ?? []).map((src) => ({
        ...src,
        document: src.documentId ? (sourceDocumentOf.get(src.documentId) ?? null) : null,
      })),
      replies: repliesOf.get(note.id) ?? [],
    })),
  }));
  const notebook = { ...notebookCore, folders, documents: notebookDocuments, sections };
  // Owner or collaborator opens the corpus; anyone else gets 404 (no
  // disclosure). Viewers read; the role gates every write server-side too.
  const myRole = authEnabled() ? roleOf(notebook, user) : "owner";
  if (!myRole) notFound();
  const heads = new Map(headRows.map((r) => [r.id, r]));
  const pdfIds = new Set(
    notebook.documents
      .filter((nd) => nd.document.fileHash !== null && heads.get(nd.document.id)?.head === "%PDF-")
      .map((nd) => nd.document.id),
  );
  const kindOf = (nd: (typeof notebook.documents)[number]): DocumentKind => {
    const d = nd.document;
    const head = heads.get(d.id);
    if (d.video) return "media";
    if (d.handwritten) return "handwritten";
    if (d.generatedCommand) return "generated";
    if (d.format === "slides" || d.format === "sheets") return d.format;
    if (d.fileHash !== null) return pdfIds.has(d.id) ? "pdf" : head?.head?.startsWith("PK") ? "word" : "markdown";
    if (d.sourceUrl && /^https?:/i.test(d.sourceUrl)) return "page";
    return head?.rich ? "blank" : "text";
  };
  // Last edited (SPEC.md §6): the last change to each document's notes and
  // annotations in this project, those written in it and those quoting it.
  const noteEdits = new Map<string, Date>();
  for (const section of notebook.sections) {
    for (const note of section.notes) {
      const ids = new Set([note.documentId, ...note.sources.map((source) => source.documentId)]);
      for (const id of ids) {
        if (!id) continue;
        const at = noteEdits.get(id);
        if (!at || note.updatedAt > at) noteEdits.set(id, note.updatedAt);
      }
    }
  }
  const attached = notebook.documents.map((nd) => ({
    id: nd.document.id,
    title: nd.document.title,
    sourceUrl: nd.document.sourceUrl,
    parserVersion: nd.document.parserVersion,
    hasFile: nd.document.fileHash !== null,
    pdf: pdfIds.has(nd.document.id),
    hasVideo: nd.document.video !== null,
    handwritten: nd.document.handwritten,
    figureRenderAt: nd.document.figureRenderAt?.toISOString() ?? null,
    figureRenderError: nd.document.figureRenderError,
    folderId: nd.folderId,
    // Its place in its list under Custom order (SPEC.md §6); null = never placed.
    position: nd.position,
    // Re-parse of an edited import asks first (document-bar.tsx).
    importEdited: editedSinceImport(nd.document),
    kind: kindOf(nd),
    // When it was added to this project; a row older than that column reads
    // as the document's own creation.
    addedAt: (nd.addedAt ?? nd.document.createdAt).toISOString(),
    editedAt: documentEditedAt(nd.document.createdAt.toISOString(), [
      nd.document.richTextSavedAt?.toISOString(),
      noteEdits.get(nd.document.id)?.toISOString(),
    ]),
  }));
  // No document in the address (the dashboard's card, Back to the project):
  // the document the account last had open here (SPEC.md §6, LastDocument),
  // if the project still holds it; else the first document.
  const lastId = lastRow?.documentId ?? null;
  const openId = doc ?? lastId;
  const activeId = openId && attached.some((d) => d.id === openId) ? openId : (attached[0]?.id ?? null);
  // The address named a document this project does not hold (a note's jump
  // or a History row after Remove from this project, an old link): the
  // first document opens, and the reader says so (reader-panes.tsx). A
  // document the project held once, by its DOCUMENT_DETACH event, is named
  // and offers Add back; any other id is not named.
  const missingDoc =
    doc && doc !== activeId
      ? await (async () => {
          const held = await db.notebookEvent.findFirst({
            where: { notebookId, kind: "DOCUMENT_DETACH", meta: { path: ["documentId"], equals: doc } },
            select: { id: true },
          });
          const row = held ? await db.document.findUnique({ where: { id: doc }, select: { title: true } }) : null;
          return { documentId: doc, title: row?.title ?? null, held: row !== null };
        })()
      : null;
  // The reader view is a per-visit choice carried in the URL; a fresh open is Normal.
  const readerView: ReaderViewKind =
    viewParam === "side" || viewParam === "stack" ? viewParam : "normal";
  const paneTwoId =
    readerView !== "normal" && activeId
      ? doc2 && attached.some((d) => d.id === doc2)
        ? doc2
        : (attached.find((d) => d.id !== activeId)?.id ?? activeId)
      : null;

  // The notes that paint. A resolved comment paints no mark, so it opens no
  // card; it lists under Resolved in the Annotations tab (SPEC.md §29).
  const noteById = new Map(
    notebook.sections
      .flatMap((s) => s.notes)
      .filter((n) => !n.resolvedById)
      .map((n) => [n.id, n]),
  );
  const annotationNoteIds = new Set(
    notebook.sections.filter((s) => s.hidden).flatMap((s) => s.notes.map((n) => n.id)),
  );
  // Anchor resolution across every open pane; note chips read orphan state here.
  const resolutionById = new Map<string, { orphaned: boolean }>();
  const attachedIds = new Set(attached.map((d) => d.id));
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

  // ── One pane's data: everything the reader needs for one document ─────────
  async function paneData(documentId: string) {
    // The document, its anchors on both layers, and the links touching it
    // need only its id: one round trip for all five.
    const sourceOrder = { orderBy: { id: "asc" as const } };
    // Each table in a read of its own, side by side (a nested include reads
    // one relation after another): the document, its blocks, its video, the
    // links, the documents at their far ends, and their replies.
    const [
      documentCore,
      blockRows,
      videoRow,
      textSources,
      coreSources,
      outgoingRows,
      incomingRows,
      toDocuments,
      fromDocuments,
      linkReplies,
    ] = await Promise.all([
      db.document.findUnique({ where: { id: documentId } }),
      db.block.findMany({ where: { documentId }, orderBy: { order: "asc" } }),
      db.videoAsset.findUnique({ where: { documentId } }),
      db.source.findMany({ where: { documentId, layer: null }, ...sourceOrder }),
      db.source.findMany({ where: { documentId, layer: "core" }, ...sourceOrder }),
      db.docLink.findMany({ where: { fromDocumentId: documentId }, orderBy: { createdAt: "desc" } }),
      db.docLink.findMany({ where: { toDocumentId: documentId }, orderBy: { createdAt: "desc" } }),
      db.document.findMany({
        where: { linksTo: { some: { fromDocumentId: documentId } } },
        select: { id: true, title: true },
      }),
      db.document.findMany({
        where: { linksFrom: { some: { toDocumentId: documentId } } },
        select: { id: true, title: true, generatedCommand: true },
      }),
      db.reply.findMany({
        where: { docLink: { OR: [{ fromDocumentId: documentId }, { toDocumentId: documentId }] } },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    const documentRow = documentCore ? { ...documentCore, blocks: blockRows, video: videoRow } : null;
    const linkRepliesOf = group(linkReplies, (reply) => reply.docLinkId);
    const toDocumentOf = new Map(toDocuments.map((d) => [d.id, { title: d.title }]));
    const fromDocumentOf = new Map(
      fromDocuments.map((d) => [d.id, { title: d.title, generatedCommand: d.generatedCommand }]),
    );
    // A link whose far document is gone in the moment between the reads is
    // left out, as the include would not have returned it.
    const outgoing = outgoingRows.flatMap((link) => {
      const toDocument = toDocumentOf.get(link.toDocumentId);
      return toDocument ? [{ ...link, toDocument, replies: linkRepliesOf.get(link.id) ?? [] }] : [];
    });
    const incoming = incomingRows.flatMap((link) => {
      const fromDocument = fromDocumentOf.get(link.fromDocumentId);
      return fromDocument ? [{ ...link, fromDocument, replies: linkRepliesOf.get(link.id) ?? [] }] : [];
    });
    let document = documentRow;
    if (!document) return null;
    // A blank document made before the page editor holds only blocks: it
    // gets its rich text once, on this open (SPEC.md §29).
    if (!document.richText && isOlderBlankDocument(document) && myRole !== "viewer") {
      await syncRichText({
        documentId,
        userId: user!.id,
        baseRev: null,
        richText: ensureBlockIds(richTextFromBlocks(document.blocks)),
      });
      document = await db.document.findUnique({
        where: { id: documentId },
        include: { blocks: { orderBy: { order: "asc" } }, video: true },
      });
      if (!document) return null;
    }
    // A generated document made before it opened in the page editor holds
    // only blocks: it gets its rich text once, on this open (SPEC.md §29).
    if (!document.richText && document.generatedCommand !== null && myRole !== "viewer") {
      if (await giveGeneratedRichText(documentId, user!.id)) {
        document = await db.document.findUnique({
          where: { id: documentId },
          include: { blocks: { orderBy: { order: "asc" } }, video: true },
        });
        if (!document) return null;
      }
    }
    // A document with rich text sends the media of its figure objects and
    // its PDF's page labels (an import, or a copy of one: SPEC.md §30): only
    // the media its rich text names (figureMedia).
    let media: DocsMedia | null = null;
    // An import (SPEC.md §30): rich text made from a PDF, a web page, a
    // Markdown or text file, or a Word file. The page editor draws its import
    // line; Editing is off while a project another account owns holds it too.
    let imported: Imported | null = null;
    if (document.richText !== null) {
      const [figures, shared] = await Promise.all([
        figureMedia(documentId, document.richText as unknown as RichNode, readPageSetup(document.pageSetup)),
        document.importRev !== null ? importShared(documentId) : false,
      ]);
      const labels = document.pageLabels;
      const pageLabels =
        Array.isArray(labels) && labels.every((label) => typeof label === "string") ? (labels as string[]) : null;
      if (figures || pageLabels) media = { figures: figures ?? {}, pageLabels };
      if (document.importRev !== null) {
        const pdf = pdfIds.has(documentId);
        // A stored file that opens a zip ("PK") is a Word file: slides and
        // sheets never open in the page editor. Read from the first bytes,
        // never the whole file.
        const word = heads.get(documentId)?.head?.startsWith("PK") ?? false;
        const lastPage = document.blocks.reduce((n, b) => Math.max(n, b.page ?? 0), 0);
        // A PDF's pages the reader chose at the add (SPEC.md §15), and the
        // PDF's page count with them.
        const chosen = pdf ? storedPdfPages(document) : null;
        imported = {
          kind: pdf ? "pdf" : word ? "docx" : document.fileHash !== null ? "markdown" : "url",
          origin: document.sourceUrl?.replace(SPLIT_PART, "") ?? "",
          pages: pdf ? (chosen?.count ?? pageLabels?.length ?? (lastPage || null)) : null,
          pdfPages: chosen?.ranges ?? null,
          importRev: document.importRev,
          edited: editedSinceImport(document),
          shared,
        };
      }
    }
    const blockById = new Map(document.blocks.map((b) => [b.id, b]));
    const blockOrderOf = (blockId: string) => blockById.get(blockId)?.order;
    // Video anchors are time ranges, not text spans: they skip the text
    // highlight painting and render on the player overlay (SPEC.md §11).
    const sourceById = new Map(
      notebook!.sections
        .flatMap((s) => s.notes)
        .flatMap((n) => n.sources)
        .map((src) => [src.id, src]),
    );

    // Resolve anchors, then paint only this notebook's notes. A note's color
    // rides along so manual highlights paint in their chosen hue.
    const anchorHighlights: Record<
      string,
      {
        sourceId: string;
        start: number;
        end: number;
        color: string | null;
        annotation: boolean;
        comment: boolean;
        figureLabel: string | null;
        // The owning note. On a regular note's mark, click jumps to the note
        // in the tray — the link between quote and note works both ways.
        noteId: string;
      }[]
    > = {};
    // A source made on a block's core stands on its whole block
    // (wholeBlockSource): it paints and lists with the rest.
    const resolved = [
      ...(await resolveDocumentSources(document.id, document.blocks, textSources)),
      ...coreSources.map((source) => wholeBlockSource(source, blockById)),
    ];

    // Annotated figure, table, and equation blocks carry sequential labels
    // ("A1", "A2", …) in document order. The label renders at the block and on
    // the annotation card, so the connection is visible at both ends.
    const NONTEXT_TYPES = new Set(["FIGURE", "TABLE", "EQUATION"]);
    const figureLabelBySource = new Map<string, string>();
    {
      const byBlock = new Map<string, typeof resolved>();
      for (const r of resolved) {
        if (r.orphaned || !noteById.has(r.noteId)) continue;
        const block = blockById.get(r.blockId);
        if (!block || !NONTEXT_TYPES.has(block.type)) continue;
        // A region on an image paints on the image, with no label.
        if (sourceById.get(r.id)?.region != null) continue;
        const list = byBlock.get(r.blockId) ?? [];
        list.push(r);
        byBlock.set(r.blockId, list);
      }
      let counter = 0;
      for (const b of document.blocks) {
        const list = byBlock.get(b.id);
        if (!list) continue;
        list.sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));
        for (const r of list) figureLabelBySource.set(r.id, `A${++counter}`);
      }
    }

    for (const r of resolved) {
      resolutionById.set(r.id, { orphaned: r.orphaned });
      if (r.orphaned || !noteById.has(r.noteId)) continue;
      if (sourceById.get(r.id)?.startTime != null) continue;
      // Page anchors are drawn regions, not text spans: they paint on the
      // page through pageMarksByBlock, never as text highlights (SPEC.md §16).
      // So are the regions drawn on an import's Original pages (§30).
      if (
        sourceById.get(r.id)?.region != null &&
        (blockById.get(r.blockId)?.type === "PAGE" ||
          blockById.get(r.blockId)?.type === "FIGURE" ||
          sourceById.get(r.id)?.page != null)
      )
        continue;
      const list = anchorHighlights[r.blockId] ?? [];
      const note = noteById.get(r.noteId);
      list.push({
        sourceId: r.id,
        start: r.start,
        end: r.end,
        color: note?.color ?? null,
        annotation: annotationNoteIds.has(r.noteId),
        // Comment annotation: a comment icon renders beside the text.
        comment:
          annotationNoteIds.has(r.noteId) && note?.derivationType == null && note?.color == null,
        figureLabel: figureLabelBySource.get(r.id) ?? null,
        noteId: r.noteId,
      });
      anchorHighlights[r.blockId] = list;
    }

    // Stored summaries, distillations, extractions, and the
    // formalized article live on the attachment (SPEC.md §4).
    const attachment = notebook!.documents.find((d) => d.documentId === document.id);
    const summaries = (attachment?.summaries as SummaryLevels | null) ?? {};
    const formalized = formalizedArticle(attachment?.formalized ?? null);

    // Stored distillation quotes and extraction spans heal at render with the
    // anchor ladder (SPEC.md §5): exact offsets, the quote matcher within the
    // stored block, then across all blocks — a re-parse gives new block ids.
    const healSpan = <T extends { blockId: string; start: number; end: number; quotedText: string; prefix: string; suffix: string }>(
      q: T,
    ): T & { orphaned: boolean } => {
      const block = blockById.get(q.blockId);
      if (block && block.text.slice(q.start, q.end) === q.quotedText) {
        return { ...q, orphaned: false };
      }
      if (block) {
        const hit = matchInText(block.text, q);
        if (hit) return { ...q, start: hit.start, end: hit.end, orphaned: false };
      }
      for (const b of document.blocks) {
        if (b.id === q.blockId) continue;
        const hit = matchInText(b.text, q);
        if (hit) return { ...q, blockId: b.id, start: hit.start, end: hit.end, orphaned: false };
      }
      return { ...q, orphaned: true };
    };
    const distillations: DistillationView[] = distillationList(attachment?.distillations).map(
      (d) => ({
        id: d.id,
        question: d.question,
        createdAt: d.createdAt,
        createdById: d.createdById,
        quotes: (d.quotes ?? []).map(healSpan),
      }),
    );
    const extractions: ExtractionView[] = extractionList(attachment?.extractions).map((x, i) => ({
      id: x.id,
      createdAt: x.createdAt,
      createdById: x.createdById,
      label: `M${i + 1}`,
      origin: healSpan(x.origin),
      spans: (x.spans ?? []).map(healSpan),
    }));
    // Glossary hover terms: first occurrence per term per listed block. The
    // definition reads in the reader's language (SPEC.md §8 Phase 7). An entry
    // without one in it still underlines; "" leaves its hover at "Click for
    // tools" until the definitions land.
    const termsByBlock: Record<string, { start: number; end: number; definition: string }[]> = {};
    const glossary = glossaryEntries(document.glossary);
    for (const entry of glossary) {
      const definition = definitionFor(entry, lang) ?? "";
      for (const blockId of entry.blockIds) {
        const block = blockById.get(blockId);
        if (!block) continue;
        const idx = block.text.toLowerCase().indexOf(entry.term.toLowerCase());
        if (idx === -1) continue;
        const list = termsByBlock[blockId] ?? [];
        list.push({ start: idx, end: idx + entry.term.length, definition });
        termsByBlock[blockId] = list;
      }
    }
    // The glossary has an entry without a definition in the reader's language:
    // the pane asks for them once per browser session (glossary-language.tsx).
    const glossaryLanguage = glossary.length > 0 && lacksDefinitionsIn(glossary, lang);

    // Annotations anchored in this document: highlights, comments, EXPLAIN,
    // SIMPLIFY, ANALYZE — all notes in the hidden Annotations section with a
    // source here — and the sidebar assistant's conversations started in
    // this document (SPEC.md §7, `Note.documentId`): anchored nowhere, so
    // with no anchor to jump to, and the comments on their answers under
    // them. The tab lists this document's annotations alone; the
    // annotations full page lists the project's. A conversation from before
    // the document was recorded (null) lists on every document, as it did.
    // A side chat stays out, as everywhere but its chat box.
    const annotationPlace = new Map<string, Place>();
    const unordered: AnnotationItem[] = notebook!.sections
      .filter((s) => s.hidden)
      .flatMap((s) => s.notes)
      .map((n): AnnotationItem | null => {
        const source = n.sources.find((src) => src.documentId === document.id);
        if (!source) {
          annotationPlace.set(n.id, { block: NO_PLACE, at: 0, created: -n.createdAt.getTime() });
          const sidebar =
            n.sources.length === 0 &&
            n.derivationType === "SYNTHESIS" &&
            n.sideChatOfId === null &&
            (n.documentId === null || n.documentId === document.id);
          if (!sidebar || (!n.content.trim() && n.replies.length === 0)) return null;
          return {
            id: n.id,
            kind: "assistant",
            content: n.content,
            gist: n.gist,
            color: n.color,
            sourceId: null,
            quotedText: null,
            orphaned: false,
            figureLabel: null,
            createdById: n.createdById,
            resolved: false,
            pinned: n.pinned,
            replies: toReplyViews(n.replies),
            conversation: conversationTurns(n),
            video: null,
          };
        }
        annotationPlace.set(n.id, {
          block: blockOrderOf(source.blockId) ?? NO_PLACE,
          at: source.startTime ?? source.startOffset,
          created: n.createdAt.getTime(),
        });
        return {
          id: n.id,
          kind: annotationKind(n),
          content: n.content,
          gist: n.gist,
          color: n.color,
          sourceId: source.id,
          // A passage across blocks: its whole quote (lib/annotations/passage.ts).
          quotedText:
            passageQuote(n.content, n.sources.filter((src) => src.documentId === document.id), blockOrderOf) ??
            source.quotedText,
          orphaned: resolutionById.get(source.id)?.orphaned ?? source.orphaned,
          figureLabel: figureLabelBySource.get(source.id) ?? null,
          createdById: n.createdById,
          resolved: n.resolvedById !== null,
          pinned: n.pinned,
          replies: toReplyViews(n.replies),
          conversation: conversationTurns(n),
          video: source.startTime !== null ? { startTime: source.startTime, endTime: source.endTime ?? source.startTime + 4 } : null,
          ...(spotOf(source) ? { spot: spotOf(source) } : {}),
        };
      })
      .filter((a): a is AnnotationItem => a !== null);
    // The tab lists them in the order their anchors stand in the document
    // (lib/annotations/order.ts); the conversations, anchored nowhere, after
    // them, the newest first.
    const placeOf = (a: AnnotationItem) => annotationPlace.get(a.id) ?? { block: NO_PLACE, at: 0, created: 0 };
    const annotations = [...unordered].sort((a, b) => byPlace(placeOf(a), placeOf(b)));

    // A passage across blocks is one note with one source per block. The
    // tab lists the note once, by its first source here; every other source
    // here carries the same card, so each block of the passage paints in
    // the kind's color and a click on any of them opens the card. Only the
    // first carries the tool's symbol (chipless).
    // The passage's quote (lib/annotations/passage.ts): a highlight whose
    // content is that quote holds no comment (SPEC.md §6).
    const otherSourcesByNote = new Map<string, string[]>();
    const passageQuoteByNote = new Map<string, string>();
    for (const n of notebook!.sections.filter((s) => s.hidden).flatMap((s) => s.notes)) {
      const here = n.sources.filter((src) => src.documentId === document.id);
      if (here.length < 2) continue;
      otherSourcesByNote.set(n.id, here.slice(1).map((src) => src.id));
      passageQuoteByNote.set(n.id, passageQuote(n.content, here, blockOrderOf) ?? n.content);
    }
    const everySource = <T,>(a: AnnotationItem, value: T): [string, T][] => [
      [a.sourceId as string, value],
      ...(otherSourcesByNote.get(a.id) ?? []).map((id): [string, T] => [id, { ...value, chipless: true }]),
    ];

    // Stored EXPLAIN, SIMPLIFY, ANALYZE, VISUALIZE, comment, and assistant
    // conversation content by source id: clicking the mark reopens the card
    // with this content.
    const annotationBubbles = Object.fromEntries(
      annotations
        .filter(
          (a) =>
            (a.kind === "explain" ||
              a.kind === "simplify" ||
              a.kind === "analyze" ||
              a.kind === "visualize" ||
              a.kind === "comment" ||
              a.kind === "assistant") &&
            a.sourceId,
        )
        .flatMap((a) =>
          everySource(a, {
            kind: a.kind as "explain" | "simplify" | "analyze" | "visualize" | "comment" | "assistant",
            content: a.content,
            noteId: a.id,
            conversation: a.conversation,
            chipless: false,
          }),
        ),
    );

    // Highlights and comments by source id, for the on-mark edit controls.
    const annotationsBySource: Record<
      string,
      {
        noteId: string;
        kind: "highlight" | "comment";
        color: string | null;
        content: string;
        quotedText: string | null;
        createdById: string | null;
      }
    > = {};
    for (const a of annotations) {
      if ((a.kind === "highlight" || a.kind === "comment") && a.sourceId) {
        const value = {
          noteId: a.id,
          kind: a.kind,
          color: a.color,
          content: a.content,
          // The whole passage's quote: the card compares the content with it.
          quotedText: passageQuoteByNote.get(a.id) ?? a.quotedText,
          createdById: a.createdById,
        };
        for (const [id] of everySource(a, value)) annotationsBySource[id] = value;
      }
    }

    // Links touching this document: outgoing ranges and incoming two-ended
    // ranges paint as hyperlinks (healed like anchors); both directions list
    // in the Annotations tab. Same-document links paint both ends.
    const linksByBlock: Record<
      string,
      {
        linkId: string;
        start: number;
        end: number;
        href: string;
        title: string;
        reason: string | null; // what the link is about, shown in the mark's tip
        // The link card a click on the words opens (SPEC.md §13): which end
        // of the link these words are, the quote at the other end, and
        // whether this end is the document as a whole (no quote to change).
        linkEnd: "from" | "to";
        otherQuote: string | null;
        whole?: true;
        // This end is the passage a quote of a generated document copied:
        // arriving through the link opens the annotation or the note the
        // passage belongs to (lib/link-origin.ts).
        origin?: true;
        // The annotation or the note at this end (SPEC.md §13): arriving
        // through the link opens it.
        note?: LinkEndNote;
        // A Stitch link (lib/links/stitch-link.ts) draws lighter. "page":
        // this end is the generated document's part; "passage": this end is
        // the passage the part came from, which the reader can hide.
        stitch?: "page" | "passage";
      }[]
    > = {};
    // Where a link with no mark here has its quote (a recommended link
    // paints nowhere until accepted): arriving through ?link= lands on the
    // quote's words and flashes them (lib/links/quote-flash.ts).
    const linkArrivals: Record<string, LinkArrival[]> = {};
    const arrivesAt = (linkId: string, at: { blockId: string; start: number; end: number }, quote: string) => {
      (linkArrivals[linkId] ??= []).push({ ...at, quote });
    };
    const linksOut: LinkOut[] = [];
    const linksIn: LinkIn[] = [];
    // The annotation or the note at a link's end (SPEC.md §13): arriving
    // through the link opens it. Only this project's are read.
    const linkNoteIds = [
      ...new Set([...outgoing, ...incoming].flatMap((l) => [l.fromNoteId ?? "", l.toNoteId ?? ""]).filter(Boolean)),
    ];
    const linkNotes = new Map(
      (linkNoteIds.length > 0
        ? await db.note.findMany({
            where: { id: { in: linkNoteIds }, section: { notebookId }, status: { not: "REJECTED" } },
            select: {
              id: true,
              section: { select: { hidden: true } },
              sources: { orderBy: { id: "asc" }, select: { id: true, documentId: true, orphaned: true } },
            },
          })
        : []
      ).map((n) => [n.id, n] as const),
    );
    /** The note at an end in `inDocumentId`, as the reader opens it. */
    const linkNote = (noteId: string | null, inDocumentId: string): LinkEndNote | undefined => {
      const note = noteId ? linkNotes.get(noteId) : undefined;
      if (!note) return undefined;
      return {
        noteId: note.id,
        annotation: note.section.hidden,
        sourceId: note.sources.find((x) => x.documentId === inDocumentId && !x.orphaned)?.id ?? null,
      };
    };
    /** The address of a link's other end: the document at the link's mark
        there, or, when the end is an annotation or a note with no mark, the
        document with it open. */
    const linkHref = (toDocumentId: string, linkId: string, marked: boolean, note: LinkEndNote | undefined) =>
      marked
        ? `/n/${notebookId}?doc=${toDocumentId}&link=${linkId}`
        : note
          ? `/n/${notebookId}?doc=${toDocumentId}&${LINK_NOTE_PARAM}=${note.annotation ? "a" : "n"}${note.noteId}`
          : `/n/${notebookId}?doc=${toDocumentId}`;
    for (const link of outgoing) {
      // Same ladder as resolveDocumentSources: stored offsets, re-find in the
      // stored block, re-find across all blocks (re-parse gives new block ids).
      // Rebinds are written back so links self-heal like note anchors.
      const selector = { quotedText: link.quotedText, prefix: link.prefix, suffix: link.suffix };
      const stored = blockById.get(link.fromBlockId);
      let resolved: { blockId: string; start: number; end: number } | null = null;
      if (stored && stored.text.slice(link.startOffset, link.endOffset) === link.quotedText) {
        resolved = { blockId: link.fromBlockId, start: link.startOffset, end: link.endOffset };
      } else if (stored) {
        const hit = matchInText(stored.text, selector);
        if (hit) resolved = { blockId: stored.id, ...hit };
      }
      if (!resolved) {
        for (const block of document.blocks) {
          if (stored && block.id === stored.id) continue;
          const hit = matchInText(block.text, selector);
          if (hit) {
            resolved = { blockId: block.id, ...hit };
            break;
          }
        }
      }
      const detached = !attachedIds.has(link.toDocumentId);
      linksOut.push({
        id: link.id,
        toDocumentId: link.toDocumentId,
        toTitle: link.toDocument.title,
        quotedText: link.quotedText,
        targetQuotedText: link.toQuotedText,
        orphaned: resolved === null,
        targetOrphaned: link.toOrphaned,
        detached,
        recommended: link.recommended,
        stitch: isStitchLink(link, document.generatedCommand !== null),
        reason: link.reason,
        createdById: link.createdById,
        replies: toReplyViews(link.replies),
      });
      if (!resolved) {
        // Orphan flags write back, so both ends report honestly (SPEC.md §5).
        if (!link.fromOrphaned) {
          await db.docLink.update({ where: { id: link.id }, data: { fromOrphaned: true } });
        }
        continue;
      }
      if (
        resolved.blockId !== link.fromBlockId ||
        resolved.start !== link.startOffset ||
        resolved.end !== link.endOffset ||
        link.fromOrphaned
      ) {
        await db.docLink.update({
          where: { id: link.id },
          data: {
            fromBlockId: resolved.blockId,
            startOffset: resolved.start,
            endOffset: resolved.end,
            fromOrphaned: false,
          },
        });
      }
      // A link to a detached document would fall back to the first attached
      // document on click — list it in the panel, do not paint it as a link.
      // A recommended link paints nowhere until accepted (SPEC.md §13).
      if (link.recommended && !link.fromWhole) arrivesAt(link.id, resolved, link.quotedText);
      if (detached || link.recommended) continue;
      const list = linksByBlock[resolved.blockId] ?? [];
      list.push({
        linkId: link.id,
        start: resolved.start,
        end: resolved.end,
        href: linkHref(link.toDocumentId, link.id, link.toQuotedText !== null, linkNote(link.toNoteId, link.toDocumentId)),
        title: link.toDocument.title,
        reason: link.reason,
        linkEnd: "from" as const,
        otherQuote: link.toQuotedText,
        ...(link.fromWhole ? { whole: true as const } : {}),
        note: linkNote(link.fromNoteId, document.id),
        ...(isStitchLink(link, document.generatedCommand !== null) ? { stitch: "page" as const } : {}),
      });
      linksByBlock[resolved.blockId] = list;
    }
    for (const link of incoming) {
      const twoEnded =
        link.toQuotedText !== null &&
        link.toBlockId !== null &&
        link.toStartOffset !== null &&
        link.toEndOffset !== null;
      let resolved: { blockId: string; start: number; end: number } | null = null;
      if (twoEnded) {
        const selector = {
          quotedText: link.toQuotedText!,
          prefix: link.toPrefix ?? "",
          suffix: link.toSuffix ?? "",
        };
        const stored = blockById.get(link.toBlockId!);
        if (
          stored &&
          stored.text.slice(link.toStartOffset!, link.toEndOffset!) === link.toQuotedText
        ) {
          resolved = { blockId: link.toBlockId!, start: link.toStartOffset!, end: link.toEndOffset! };
        } else if (stored) {
          const hit = matchInText(stored.text, selector);
          if (hit) resolved = { blockId: stored.id, ...hit };
        }
        if (!resolved) {
          for (const block of document.blocks) {
            if (block.id === link.toBlockId) continue;
            const hit = matchInText(block.text, selector);
            if (hit) {
              resolved = { blockId: block.id, ...hit };
              break;
            }
          }
        }
      }
      // A same-document link already listed under outgoing is not listed again.
      if (link.fromDocumentId !== document.id) {
        linksIn.push({
          id: link.id,
          fromDocumentId: link.fromDocumentId,
          fromTitle: link.fromDocument.title,
          quotedText: link.quotedText,
          hereQuotedText: link.toQuotedText,
          orphaned: twoEnded && resolved === null,
          fromOrphaned: link.fromOrphaned,
          recommended: link.recommended,
          stitch: isStitchLink(link, link.fromDocument.generatedCommand !== null),
          reason: link.reason,
          createdById: link.createdById,
          replies: toReplyViews(link.replies),
        });
      }
      if (!twoEnded) continue;
      if (!resolved) {
        // Orphan flags write back, so both ends report honestly (SPEC.md §5).
        if (!link.toOrphaned) {
          await db.docLink.update({ where: { id: link.id }, data: { toOrphaned: true } });
        }
        continue;
      }
      if (
        resolved.blockId !== link.toBlockId ||
        resolved.start !== link.toStartOffset ||
        resolved.end !== link.toEndOffset ||
        link.toOrphaned
      ) {
        await db.docLink.update({
          where: { id: link.id },
          data: {
            toBlockId: resolved.blockId,
            toStartOffset: resolved.start,
            toEndOffset: resolved.end,
            toOrphaned: false,
          },
        });
      }
      if (link.recommended) {
        arrivesAt(link.id, resolved, link.toQuotedText!);
        continue;
      }
      const list = linksByBlock[resolved.blockId] ?? [];
      list.push({
        linkId: link.id,
        start: resolved.start,
        end: resolved.end,
        href: `/n/${notebookId}?doc=${link.fromDocumentId}&link=${link.id}`,
        title: link.fromDocument.title,
        reason: link.reason,
        linkEnd: "to" as const,
        otherQuote: link.fromWhole ? null : link.quotedText,
        ...(link.fromDocument.generatedCommand !== null ? { origin: true as const } : {}),
        note: linkNote(link.toNoteId, document.id),
        ...(isStitchLink(link, link.fromDocument.generatedCommand !== null) ? { stitch: "passage" as const } : {}),
      });
      linksByBlock[resolved.blockId] = list;
    }
    // Where links share words the first one draws the mark: the reader's own
    // link before a Stitch link.
    for (const list of Object.values(linksByBlock)) {
      list.sort((x, y) => Number(x.stitch !== undefined) - Number(y.stitch !== undefined));
    }

    // Edited-vs-original coloring: spans of each block that differ from the
    // text as first parsed render in the edited color.
    const editedByBlock: Record<string, { start: number; end: number }[]> = {};
    for (const b of document.blocks) {
      if (b.originalText === null || b.originalText === b.text) continue;
      const ranges = editedRanges(b.originalText, b.text);
      if (ranges.length > 0) editedByBlock[b.id] = ranges;
    }

    // Inline styles (bold/italic/underline/code/text color): decoration spans
    // healed like salience.
    type StyleSpan = { start: number; end: number; style: string; quotedText: string };
    const stylesByBlock: Record<string, { start: number; end: number; style: TextStyle }[]> = {};
    for (const b of document.blocks) {
      const spans = (Array.isArray(b.styles) ? b.styles : []) as unknown as StyleSpan[];
      for (const span of spans) {
        if (!isTextStyle(span.style)) continue;
        let hit: { start: number; end: number } | null = null;
        if (b.text.slice(span.start, span.end) === span.quotedText) {
          hit = { start: span.start, end: span.end };
        } else {
          hit = matchInText(b.text, { quotedText: span.quotedText, prefix: "", suffix: "" });
        }
        if (!hit) continue;
        const list = stylesByBlock[b.id] ?? [];
        list.push({
          start: hit.start,
          end: hit.end,
          style: span.style,
        });
        stylesByBlock[b.id] = list;
      }
    }

    // Contents links and PDF hyperlinks: spans healed like styles. targetOrder
    // resolves to the heading block at that order; a missing target drops the span.
    type LinkSpanJson = {
      start: number;
      end: number;
      quotedText: string;
      targetOrder?: number;
      href?: string;
    };
    const blockByOrder = new Map(document.blocks.map((b) => [b.order, b]));
    const contentsLinksByBlock: Record<
      string,
      { start: number; end: number; targetBlockId?: string; href?: string }[]
    > = {};
    for (const b of document.blocks) {
      const spans = (Array.isArray(b.links) ? b.links : []) as unknown as LinkSpanJson[];
      for (const span of spans) {
        const target =
          span.targetOrder !== undefined ? blockByOrder.get(span.targetOrder) : undefined;
        if (!target && !span.href) continue;
        let hit: { start: number; end: number } | null = null;
        if (b.text.slice(span.start, span.end) === span.quotedText) {
          hit = { start: span.start, end: span.end };
        } else {
          hit = matchInText(b.text, { quotedText: span.quotedText, prefix: "", suffix: "" });
        }
        if (!hit) continue;
        const list = contentsLinksByBlock[b.id] ?? [];
        list.push({
          start: hit.start,
          end: hit.end,
          targetBlockId: target?.id,
          href: span.href,
        });
        contentsLinksByBlock[b.id] = list;
      }
    }

    // References and each block's citation spans — healed like styles.
    type CitationJson = { start: number; end: number; refId: string; quotedText: string };
    const references = documentReferences(document.references);
    const referenceIds = new Set(references.map((r) => r.id));
    const citationsByBlock: Record<string, { start: number; end: number; referenceId: string }[]> =
      {};
    if (references.length > 0) {
      for (const b of document.blocks) {
        const spans = (Array.isArray(b.citations) ? b.citations : []) as unknown as CitationJson[];
        for (const span of spans) {
          if (!referenceIds.has(span.refId)) continue;
          let hit: { start: number; end: number } | null = null;
          if (b.text.slice(span.start, span.end) === span.quotedText) {
            hit = { start: span.start, end: span.end };
          } else {
            hit = matchInText(b.text, { quotedText: span.quotedText, prefix: "", suffix: "" });
          }
          if (!hit) continue;
          const list = citationsByBlock[b.id] ?? [];
          list.push({ start: hit.start, end: hit.end, referenceId: span.refId });
          citationsByBlock[b.id] = list;
        }
      }
    }

    // ── Video documents (SPEC.md §11) ───────────────────────────────────────
    // The pane needs the stored video, the transcript lines, every annotation
    // with a time anchor, and a seek time per time source for chip jumps.
    const video: VideoInfo | null = document.video
      ? {
          kind: document.video.kind,
          youtubeId: document.video.youtubeId,
          mimeType: document.video.mimeType,
          size: document.video.size,
          duration: document.video.duration,
          width: document.video.width,
          height: document.video.height,
          transcriptStatus: document.video.transcriptStatus,
          transcriptError: document.video.transcriptError,
          transcriptStale: transcriptIsStale(
            document.video.transcriptStatus,
            document.video.transcriptStartedAt,
          ),
          transcriptTried:
            document.video.transcriptStatus === "PENDING" ? parseTried(document.video.transcriptTried) : [],
          speakers: parseSpeakers(document.video.speakers),
          transcriptTimed: true, // set with the lines, below
        }
      : null;
    // A transcript pasted without times (SPEC.md §11): no line has a time,
    // and every line shows. Else the lines with times, as before.
    const lineBlocks = document.blocks.filter((b) => b.type === "TRANSCRIPT");
    const timedBlocks = lineBlocks.filter((b) => b.startTime !== null && b.endTime !== null);
    const transcriptTimed = timedBlocks.length > 0 || lineBlocks.length === 0;
    const transcript: TranscriptLine[] = (transcriptTimed ? timedBlocks : lineBlocks).map((b) => ({
      id: b.id,
      text: b.text,
      startTime: b.startTime ?? 0,
      endTime: b.endTime ?? 0,
      speaker: b.speaker,
    }));
    if (video) video.transcriptTimed = transcriptTimed;
    const videoAnnotations: VideoAnnotationItem[] = notebook!.sections
      .filter((s) => s.hidden)
      .flatMap((s) => s.notes)
      .flatMap((n) =>
        n.sources
          .filter((src) => src.documentId === document.id && src.startTime !== null)
          .map((src) => ({
            noteId: n.id,
            sourceId: src.id,
            kind: n.derivationType === "EXPLAIN" ? ("explain" as const) : ("comment" as const),
            content: n.content,
            startTime: src.startTime!,
            endTime: src.endTime ?? src.startTime! + 4,
            region: parseRegion(src.region),
          })),
      )
      .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
    const videoSeekBySource: Record<string, number> = {};
    for (const src of sourceById.values()) {
      if (src.documentId === document.id && src.startTime !== null) {
        videoSeekBySource[src.id] = src.startTime;
      }
    }

    // ── Handwritten documents (SPEC.md §16) ─────────────────────────────────
    // The stored marks per PAGE block — Highlight & ask answers and page comments
    // — and the conversion status for the strip under the pages. Built from
    // the resolved sources, so a mark healed onto a rebuilt page paints in the
    // same render.
    const pageMarksByBlock: Record<string, PageMark[]> = {};
    // The stored page sizes: the reader lays each page out before its image
    // arrives, so the pages load lazily instead of all at once.
    const pageSizeByBlock = document.handwritten
      ? await pageSizesFor(documentId, document.blocks.filter((b) => b.type === "PAGE"))
      : {};
    if (document.handwritten) {
      for (const r of resolved) {
        if (r.orphaned || !annotationNoteIds.has(r.noteId)) continue;
        const src = sourceById.get(r.id);
        const note = noteById.get(r.noteId);
        if (!src || !note || src.startTime !== null) continue;
        const region = parseRegion(src.region);
        if (!region || blockById.get(r.blockId)?.type !== "PAGE") continue;
        const list = pageMarksByBlock[r.blockId] ?? [];
        list.push({
          sourceId: r.id,
          noteId: r.noteId,
          kind:
            note.derivationType === "EXPLAIN"
              ? "explain"
              : note.color !== null
                ? "highlight"
                : "comment",
          color: note.color,
          region,
        });
        pageMarksByBlock[r.blockId] = list;
      }
    }
    const conversion: ConversionInfo | null = document.handwritten
      ? {
          status: document.conversionStatus,
          error: document.conversionError,
          stale: conversionIsStale(document.conversionStatus, document.conversionStartedAt),
        }
      : null;

    return {
      document,
      imported,
      media,
      summaries,
      distillations,
      extractions,
      anchorHighlights,
      annotations,
      annotationBubbles,
      annotationsBySource,
      termsByBlock,
      glossaryLanguage,
      linksByBlock,
      linkArrivals,
      linksOut,
      linksIn,
      editedByBlock,
      stylesByBlock,
      contentsLinksByBlock,
      citationsByBlock,
      references,
      video,
      transcript,
      formalized,
      videoAnnotations,
      videoSeekBySource,
      pageMarksByBlock,
      pageSizeByBlock,
      conversion,
    };
  }

  // Corpus distillations cite documents by id; their blocks load below.
  const storedCorpusDistillations = corpusDistillationList(notebook.distillations);
  const corpusQuoteDocIds = [
    ...new Set(storedCorpusDistillations.flatMap((d) => d.quotes.map((q) => q.documentId))),
  ];
  const attachedIdList = attached.map((d) => d.id);
  // The open articles whose reading position the account keeps (SPEC.md §6).
  // A video pane keeps the tab's copy alone: playback moves its pane.
  const hasVideo = (id: string | null) => attached.find((d) => d.id === id)?.hasVideo ?? false;
  const positionIds = [...new Set([activeId, paneTwoId].filter((id): id is string => id !== null && !hasVideo(id)))];

  // The panes' data and the rest of the page's reads depend on nothing
  // below: they start together.
  const [
    paneOne,
    paneTwoOwn,
    documentHistoryFirst,
    corpusQuoteDocs,
    graph,
    historyFirst,
    generated,
    positionRows,
    away,
    graphShape,
  ] =
    await Promise.all([
      activeId ? paneData(activeId) : null,
      paneTwoId === null || paneTwoId === activeId ? null : paneData(paneTwoId),
      // History's This document (SPEC.md §12): the open document's rows,
      // newest first: its edits, each with its replies, and the notes and
      // annotations removed from it. Show older reads the rest.
      activeId ? historyPage(notebookId, [activeId], null, undefined, { documentId: activeId }) : null,
      corpusQuoteDocIds.length > 0
        ? db.document.findMany({
            where: { id: { in: corpusQuoteDocIds } },
            select: {
              id: true,
              title: true,
              blocks: { orderBy: { order: "asc" }, select: { id: true, text: true } },
            },
          })
        : [],
      // The graph (SPEC.md §13): attached documents as nodes; links between
      // them as undirected weighted edges — thicker with more links, dashed
      // while only recommended ones connect a pair — and the recommended
      // links, both ends with their passages, the AI's reason, and the
      // replies. Accept and Dismiss live in the graph.
      documentsGraph(
        notebookId,
        notebook.documents.map((nd) => ({
          id: nd.document.id,
          title: nd.document.title,
          hasVideo: nd.document.video !== null,
          generated: nd.document.generatedCommand !== null,
        })),
      ),
      // The History panel (SPEC.md §12): its newest page; Show older reads
      // the rest (lib/history/list.ts).
      historyPage(notebookId, attachedIdList),
      // The pages Stitch wrote for the project (SPEC.md §22): the graph's
      // Generated content list.
      listGenerated(notebookId),
      // The account's copy of each open article's reading position. A preview
      // build reads the production database before its migration runs: with
      // no table, nothing resumes.
      positionIds.length > 0
        ? db.readingPosition
            .findMany({ where: { userId: user.id, documentId: { in: positionIds } } })
            .catch(() => [])
        : [],
      // The change bars (SPEC.md §12): what collaborators changed in the open
      // document while the account was away. A project shared with nobody
      // has no collaborator's change to mark.
      authEnabled() && notebook.collaborators.length > 0
        ? stampVisit(notebookId, user.id).then(async (window) => ({
            changes: activeId ? await awayChanges(activeId, user.id, window) : [],
            // The graph's marks (SPEC.md §13): the links they changed.
            links: await awayLinks(attachedIdList, user.id, window),
          }))
        : { changes: [], links: {} as Record<string, string> },
      // The graph's shape the project's people share (SPEC.md §13).
      readSharedShape(notebookId),
    ]);
  const paneTwo = paneTwoId === null ? null : paneTwoId === activeId ? paneOne : paneTwoOwn;
  // A media document's article (SPEC.md §11) is its own document: its reader
  // data goes to the video pane, and the article card renders through the
  // reader's interaction layer, so every text tool works on it in place.
  const articleData = async (pane: typeof paneOne) =>
    pane?.video && pane.formalized?.documentId ? await paneData(pane.formalized.documentId) : null;
  const articleOne = await articleData(paneOne);
  const articleTwo = paneTwo === paneOne ? articleOne : await articleData(paneTwo);

  // The links each note is an end of (SPEC.md §13).
  const noteLinks = await noteLinksOf(
    notebookId,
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
        orphaned: resolutionById.get(src.id)?.orphaned ?? src.orphaned,
        ...(spotOf(src) ? { spot: spotOf(src) } : {}),
      })),
      replies: toReplyViews(n.replies),
      ...(noteLinks.has(n.id) ? { links: noteLinks.get(n.id) } : {}),
    })),
    children: [],
  });
  const byParent = new Map<string | null, SectionView[]>();
  for (const s of notebook.sections) {
    if (s.hidden) continue; // Annotations section: rail only, not the outline
    const list = byParent.get(s.parentId) ?? [];
    list.push(toView(s));
    byParent.set(s.parentId, list);
  }
  const top = byParent.get(null) ?? [];
  for (const s of top) s.children = byParent.get(s.id) ?? [];
  const view: NotebookView = {
    id: notebook.id,
    title: notebook.title,
    sections: top,
    documents: attached.map((d) => ({ id: d.id, title: d.title })),
  };

  const sectionChoices = top.flatMap((s) => [
    { id: s.id, label: s.title },
    ...s.children.map((c) => ({ id: c.id, label: `${s.title} / ${c.title}` })),
  ]);

  const accountPositionOf = (documentId: string): BlockPosition | null => {
    const row = positionRows.find((r) => r.documentId === documentId);
    return row
      ? { blockId: row.blockId, offset: row.offset, line: READING_LINE_PX, height: row.height, at: row.at.getTime() }
      : null;
  };

  const documentHistory: HistoryEntry[] = documentHistoryFirst?.entries ?? [];


  // Corpus distillations (SPEC.md §13): quotes heal against the current blocks
  // of every document they cite, orphaning visibly (SPEC.md §5); each quote
  // carries its document's title for the corpus distilled page.
  const corpusQuoteDocById = new Map(corpusQuoteDocs.map((d) => [d.id, d]));
  const corpusDistillations: CorpusDistillationView[] = storedCorpusDistillations.map((d) => ({
    id: d.id,
    question: d.question,
    createdAt: d.createdAt,
    createdById: d.createdById,
    quotes: d.quotes.map((q) => {
      const doc = corpusQuoteDocById.get(q.documentId);
      const documentTitle = doc?.title ?? "";
      if (!doc) return { ...q, orphaned: true, documentTitle };
      const block = doc.blocks.find((b) => b.id === q.blockId);
      if (block && block.text.slice(q.start, q.end) === q.quotedText) {
        return { ...q, orphaned: false, documentTitle };
      }
      if (block) {
        const hit = matchInText(block.text, q);
        if (hit) return { ...q, start: hit.start, end: hit.end, orphaned: false, documentTitle };
      }
      for (const b of doc.blocks) {
        if (b.id === q.blockId) continue;
        const hit = matchInText(b.text, q);
        if (hit) {
          return { ...q, blockId: b.id, start: hit.start, end: hit.end, orphaned: false, documentTitle };
        }
      }
      return { ...q, orphaned: true, documentTitle };
    }),
  }));

  const graphNodes = graph.nodes;
  const graphEdges = graph.edges;
  const recommendedLinks = graph.recommended;

  const history: HistoryEntry[] = historyFirst.entries;

  // Everyone whose work is on this page: owner, collaborators, and every
  // author referenced by a note, edit, link, reply, distillation, extraction,
  // or history entry.
  const authorIds = new Set<string>([notebook.userId]);
  for (const section of notebook.sections) {
    for (const n of section.notes) {
      if (n.createdById) authorIds.add(n.createdById);
      for (const r of n.replies) authorIds.add(r.userId);
    }
  }
  for (const entry of [...history, ...documentHistory]) {
    if (entry.userId) authorIds.add(entry.userId);
    for (const r of entry.edit?.replies ?? []) authorIds.add(r.userId);
  }
  for (const change of away.changes) authorIds.add(change.userId);
  for (const id of Object.values(away.links)) authorIds.add(id);
  if (graphShape?.userId) authorIds.add(graphShape.userId);
  for (const link of recommendedLinks) {
    if (link.createdById) authorIds.add(link.createdById);
    for (const r of link.replies) authorIds.add(r.userId);
  }
  for (const d of corpusDistillations) if (d.createdById) authorIds.add(d.createdById);
  for (const pane of [paneOne, paneTwo]) {
    for (const d of pane?.distillations ?? []) if (d.createdById) authorIds.add(d.createdById);
    for (const x of pane?.extractions ?? []) if (x.createdById) authorIds.add(x.createdById);
    for (const link of [...(pane?.linksOut ?? []), ...(pane?.linksIn ?? [])]) {
      if (link.createdById) authorIds.add(link.createdById);
      for (const r of link.replies) authorIds.add(r.userId);
    }
  }
  if (authEnabled() && notebook.collaborators.length > 0) {
    const collaboratorUsers = await db.user.findMany({
      where: { email: { in: notebook.collaborators.map((c) => c.email) } },
      select: { id: true },
    });
    for (const u of collaboratorUsers) authorIds.add(u.id);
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

  // The text layer over a document's blocks: marks, links, terms, and the
  // tool cards. An article gets it directly; a video document's transcript
  // lines get the same layer through the video pane (SPEC.md §11).
  const textLayer = (pane: NonNullable<typeof paneOne>) => ({
    attachedDocuments: attached,
    anchorHighlights: pane.anchorHighlights,
    annotationsBySource: pane.annotationsBySource,
    annotationBubbles: pane.annotationBubbles,
    distillations: pane.distillations,
    extractions: pane.extractions,
    termsByBlock: pane.termsByBlock,
    linksByBlock: pane.linksByBlock,
    linkArrivals: pane.linkArrivals,
    editedByBlock: pane.editedByBlock,
    stylesByBlock: pane.stylesByBlock,
    contentsLinksByBlock: pane.contentsLinksByBlock,
    citationsByBlock: pane.citationsByBlock,
    references: pane.references,
    pageMarksByBlock: pane.pageMarksByBlock,
    pageSizeByBlock: pane.pageSizeByBlock,
    conversion: pane.conversion,
    font: pane.document.font,
    columnWidth: pane.document.columnWidth,
    // The captions left without their figure and the browser render's
    // state: the reader marks each figure's place (figure-capture.tsx).
    captionGaps: captionGaps(pane.document.blocks),
    figureRender: {
      attemptedAt: pane.document.figureRenderAt?.toISOString() ?? null,
      error: pane.document.figureRenderError,
      browser: browserConfigured(),
    },
  });
  // A split view (SPEC.md §6): each pane's header carries the pane's
  // document, and the pane's tool cards stay collapsed to their symbols until
  // the reader clicks one.
  const split = readerView !== "normal";
  const paneNode = (pane: NonNullable<typeof paneOne>, key: string, role: "one" | "two") => {
    const paneHeader = split ? (
      <PaneDocumentSelect
        key="pane-header"
        notebookId={notebook.id}
        view={readerView}
        pane={role}
        paneOneId={paneOne?.document.id ?? pane.document.id}
        paneTwoId={paneTwo?.document.id ?? null}
        documents={attached.map((d) => ({ id: d.id, title: d.title }))}
        imported={pane.imported}
      />
    ) : null;
    const articlePane = role === "one" ? articleOne : articleTwo;
    return (
    <div key={key} className="content-in flex min-h-0 min-w-0 flex-1 flex-col">
      {pane.video ? (
        <VideoPane
          notebookId={notebook.id}
          documentId={pane.document.id}
          title={pane.document.title}
          video={pane.video}
          transcript={pane.transcript}
          formalized={pane.formalized}
          article={
            articlePane
              ? {
                  documentId: articlePane.document.id,
                  title: articlePane.document.title,
                  blocks: articlePane.document.blocks.map((b) => ({
                    id: b.id,
                    type: b.type,
                    text: b.text,
                    html: b.html,
                  })),
                  reader: textLayer(articlePane),
                }
              : null
          }
          annotations={pane.videoAnnotations}
          seekBySource={pane.videoSeekBySource}
          sectionChoices={sectionChoices}
          sections={top}
          translationAvailable={deeplConfigured()}
          split={split}
          paneHeader={paneHeader}
          reader={textLayer(pane)}
        />
      ) : (
        <ReaderInteractions
          documentId={pane.document.id}
          richText={
            pane.document.richText
              ? {
                  doc: pane.document.richText as unknown as RichNode,
                  rev: pane.document.richTextRev,
                  pageSetup: readPageSetup(pane.document.pageSetup),
                  imported: pane.imported,
                  media: pane.media,
                }
              : null
          }
          notebookId={notebook.id}
          sectionChoices={sectionChoices}
          sections={top}
          title={pane.document.title}
          split={split}
          paneHeader={paneHeader}
          blocks={pane.document.blocks.map((b) => ({
            id: b.id,
            type: b.type,
            text: b.text,
            html: b.html,
          }))}
          translationAvailable={deeplConfigured()}
          accountPosition={accountPositionOf(pane.document.id)}
          {...textLayer(pane)}
        />
      )}
      {pane.glossaryLanguage && myRole !== "viewer" && (
        <GlossaryLanguage documentId={pane.document.id} lang={lang} />
      )}
    </div>
    );
  };

  return (
    <>
    <AccountGuard userId={user.id} enabled={authEnabled()} />
    <SignUpAsk virtual={user.virtual} work />
    <ActiveTimeClock enabled={authEnabled()} />
    <Workspace
      notebook={view}
      documents={attached}
      folders={notebook.folders.map((f) => ({ ...f, createdAt: f.createdAt.toISOString() }))}
      readerView={readerView}
      activeDocumentId={paneOne?.document.id ?? null}
      drive={driveConfig(user)}
      figureGaps={paneOne ? captionGaps(paneOne.document.blocks).map((g) => g.label) : []}
      browserConfigured={browserConfigured()}
      collab={collab}
      rev={notebook.rev}
      graph={{
        nodes: graphNodes,
        edges: graphEdges,
        recommended: recommendedLinks,
        generated,
        linkScansLeft: linkScansLeft,
        shape: graphShape,
        awayLinks: away.links,
      }}
      history={history}
      documentHistory={documentHistory}
      awayChanges={away.changes}
      liveBlockIds={paneOne?.document.blocks.map((b) => b.id) ?? []}
      corpusDistillations={corpusDistillations}
      assistant={
        <AssistantPanel
          key={paneOne?.document.id ?? "none"}
          notebookId={notebook.id}
          documentId={paneOne?.document.id ?? null}
          summaries={paneOne?.summaries ?? {}}
          drive={driveConfig(user)}
        />
      }
      // The panels are keyed, as the reader below is: each crosses to the
      // client as a lazy chunk on a large page (an import's rich text), and
      // React's dev key check would otherwise warn on the tray's row.
      distillPanel={
        <DistillPanel
          key="distill"
          documentId={paneOne && !paneOne.video ? paneOne.document.id : null}
          distillations={paneOne?.distillations ?? []}
          corpusDistillations={corpusDistillations}
          hasDocuments={attached.length > 0}
        />
      }
      annotationsPanel={
        <AnnotationsPanel
          key="annotations"
          notebookId={notebook.id}
          documentId={paneOne?.document.id ?? null}
          annotations={paneOne?.annotations ?? []}
          linksOut={paneOne?.linksOut ?? []}
          linksIn={paneOne?.linksIn ?? []}
          sections={view.sections}
        />
      }
      annotationCount={
        (paneOne?.annotations.length ?? 0) +
        // Stitch links stay out of the count: it says what the reader made.
        (paneOne?.linksOut.filter((l) => !l.recommended && !l.stitch).length ?? 0) +
        (paneOne?.linksIn.filter((l) => !l.recommended && !l.stitch).length ?? 0)
      }
      distillationCount={
        (paneOne?.distillations.length ?? 0) +
        corpusDistillations.length
      }
      reader={
        // Keyed: the element crosses to the client as a lazy chunk, and
        // React's dev key check would otherwise warn on the reader's row.
        paneOne ? (
          <ReaderPanes
            key="panes"
            notebookId={notebook.id}
            view={readerView}
            paneOneId={paneOne.document.id}
            paneTwoId={paneTwo?.document.id ?? null}
            documents={attached.map((d) => ({ id: d.id, title: d.title }))}
            paneOne={paneNode(paneOne, `one:${paneOne.document.id}`, "one")}
            paneTwo={paneTwo ? paneNode(paneTwo, `two:${paneTwo.document.id}`, "two") : null}
            missing={
              missingDoc
                ? {
                    documentId: missingDoc.documentId,
                    title: missingDoc.title,
                    canAddBack: missingDoc.held && myRole !== "viewer",
                  }
                : null
            }
          />
        ) : (
          <div key="empty" className="content-in flex h-full flex-col items-center justify-center gap-5">
            <Logo size={140} className="text-sand-400" />
            <p className="max-w-sm text-center text-sm text-sand-600">
              {t("panes.noDocumentOpen")}
            </p>
            {/* The one thing to do here; a viewer cannot add. */}
            {myRole !== "viewer" && <EmptyProjectAdd />}
          </div>
        )
      }
    />
    </>
  );
}
