import { isStepCount, type ModelMessage } from "ai";
import { imageAnchor, imageAnchorBytes } from "@/lib/original/image-anchor";
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolvedThinking, thinkingEffort, thinkingSchema } from "@/lib/assistant/thinking";
import { annotationKind } from "@/lib/annotations/kind";
import { passageSources, resolvePassage, segmentsSchema } from "@/lib/anchors/passage";
import { bumpNotebook, notebookAccess } from "@/lib/collab";
import {
  type ChatTurn,
  parseStoredConversation,
  parseTranscript,
  renderTranscript,
  TOOL_NAME,
  TOOL_OUTPUT_NAME,
  type ToolKind,
  toolKindOf,
} from "@/lib/conversation";
import { stripSimplifyMarkers } from "@/lib/sentences";
import { db } from "@/lib/db";
import { MAX_OUTPUT_TOKENS, SUGGEST_MAX_NEW_CHARS } from "@/lib/derive/config";
import { cropPageRegion, outlinePageRegion, pageBlockText, renderPdfPage } from "@/lib/handwritten/pages";
import { parseRegion, type Region } from "@/lib/video/types";
import { originalAnchor } from "@/lib/original/anchor";
import { HAZE_CORE } from "@/lib/original/words";

// A revise action reads its windows within the route's time: those not
// started by then are reported (lib/assistant/revise.ts).
const REVISE_DEADLINE_MS = 150_000;
import { figureWordsSuggestion, runSuggest, suggestDocument } from "@/lib/derive/suggest";
import { svgChartCall } from "@/lib/derive/svg-chart";
import type { SuggestResult } from "@/lib/docs/assistant-suggestions";
import { importShared, importSharedResponse } from "@/lib/docs/server";
import { scopeOf, takesSuggestions, windowsOf, wordsScope, type SuggestScope } from "@/lib/docs/suggest-ops";
import { runTargetPass } from "@/lib/assistant/target";
import { keepVersionBeforeSuggestions } from "@/lib/docs/versions";
import {
  annotationsSection,
  loadProfile,
  pageNames,
  passageContext,
  sectionSkeleton,
} from "@/lib/derive/context";
import { figureContent, figureVisual, nearbyFigures, type FigureImage } from "@/lib/derive/figure";
import { callForJson, modelErrorMessage } from "@/lib/derive/json-call";
import { failureLine, wordedReason } from "@/app/api/assistant/failure-line";
import { currentLang, serverT } from "@/lib/i18n/server";
import { WEB_SEARCH_MAX_USES } from "@/lib/kimi";
import { NO_WEB_MESSAGE, retryCalls, webCall, WebSources } from "@/lib/web-search";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { actionsSchema, enrichActions, fitActions, planShape, splitFigureWords, type DocumentEdits, type ReadActions } from "@/lib/assistant/plan";
import { runRevise } from "@/lib/assistant/revise";
import { orderSuggestOps, richTextUnits, runOrderPass } from "@/lib/assistant/reorder-run";
import { fitsOnePass, runOnePass } from "@/lib/assistant/one-pass";
import { actMaterial, actPrompt, actRules, textSelectionBlock } from "@/lib/prompts/act";
import { documentLayer, materialLayer, rulesLayer } from "@/lib/assistant/context";
import { transcriptContext } from "@/lib/assistant/transcript";
import { pageLines } from "@/lib/assistant/pages";
import { sheetKeepLines } from "@/lib/replica";
import { SUGGEST_COMMANDS, type SuggestCommand } from "@/lib/prompts/suggest";
import { parseBody } from "@/lib/validate";
import { ultraActive } from "@/lib/tiers";
import { formatTimeRange, regionSchema } from "@/lib/video/types";
import type { AssistantAction, AssistantPlan } from "@/lib/types";
import { featureCall, featureConfigured, pictureFeature } from "@/lib/feature-models";

export const maxDuration = 180;

// The assistant as an actor: a command (typed or spoken) becomes a plan of
// actions over the app's own tools. The plan is returned, never executed here —
// the client executes through the normal API routes after user approval (or
// immediately when the user has toggled auto).
const requestSchema = z.object({
  notebookId: z.string().min(1),
  documentId: z.string().min(1),
  command: z.string().min(1).max(4000),
  anchor: z
    .object({
      blockId: z.string().min(1),
      startOffset: z.number().int().min(0),
      endOffset: z.number().int().min(0),
      // The quote selectors (SPEC.md §5): when the block id or the offsets no
      // longer match — a re-parse gave the blocks new ids, an edit moved the
      // words — the quote re-finds the selection in the document.
      quotedText: z.string().max(10_000).optional(),
      prefix: z.string().max(64).optional(),
      suffix: z.string().max(64).optional(),
    })
    .optional(),
  // A selection over several blocks (lib/anchors/passage.ts): one anchor per
  // block, the first being `anchor`; every segment becomes a source of the
  // conversation note.
  segments: segmentsSchema,
  // A circled spot of a video document (SPEC.md §11): the time range, the
  // drawn region, and the paused frame as a JPEG data URL when the client
  // could capture it — the same shape EXPLAIN takes.
  video: z
    .object({
      startTime: z.number().min(0),
      endTime: z.number().min(0),
      region: regionSchema.optional(),
      frame: z
        .string()
        .startsWith("data:image/jpeg;base64,")
        .max(2_000_000)
        .optional(),
    })
    .optional(),
  // A region drawn on a page (SPEC.md §16, §30): a PAGE block of a
  // handwritten document, or a page of a PDF import's Original view by its
  // number — the same shape EXPLAIN takes. The server renders the page and
  // the region from the stored PDF.
  page: z
    .object({
      blockId: z.string().min(1).optional(),
      page: z.number().int().min(1).max(100_000).optional(),
      region: regionSchema,
    })
    .refine((d) => (d.blockId === undefined) !== (d.page === undefined), { message: "Provide blockId or page" })
    .optional(),
  // How hard the model thinks about this command (SPEC.md §7): Fast Thinking
  // or Deep Thinking. Absent = Deep, the effort every answer used before the
  // choice existed.
  thinking: thinkingSchema.optional(),
  // The reader's Web toggle (SPEC.md §7): the model can search the web.
  web: z.boolean().optional(),
  // The assistant chat sends the turns so far; the command continues them.
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        // An answer runs to 8000 characters (chatTurnSchema): a follow-up
        // after a long answer is never refused.
        content: z.string().min(1).max(8000),
      }),
    )
    .max(20)
    .optional(),
  // The persisted conversation note; later turns update it in place.
  conversationNoteId: z.string().optional(),
  // A side chat (SPEC.md §7): the conversation it was started from, and the
  // words it was started on. Its turns persist on a conversation note of its
  // own — no sources, so the side chat marks nothing in the article — and it
  // opens from its own chat box alone, never from assistant history.
  sideChatOf: z.string().min(1).optional(),
  sideChatQuote: z.string().min(1).max(2000).optional(),
  // A tool conversation (SPEC.md §21): the reader continues from an AI tool's
  // output — Explain+, Simplify+, Analyze+, Visualize+. The note is the
  // tool's annotation; the selection is its sources; the turns persist on
  // Note.conversation, never as a conversation note of their own.
  toolNoteId: z.string().optional(),
  // A command chip on selected words (SPEC.md §29): the assistant's
  // suggestions run with the chip's command and no chat model; `command` is
  // the chip's label, stored as the reader's message.
  suggestCommand: z.enum(Object.keys(SUGGEST_COMMANDS) as [SuggestCommand, ...SuggestCommand[]]).optional(),
  // A figure with no words to anchor to (an image pasted into the page
  // editor, SPEC.md §7 words from a figure): the selection is the figure
  // itself, sent in place of an anchor.
  figureBlockId: z.string().min(1).max(64).optional(),
});

// The matches (SPEC.md §7): the passages across the document that deal
// with the selection's topic, found before the reply is written so the reply
// answers from them and cites them. They are the model's working: the reply
// carries no list of them.
const matchSchema = z.object({
  blockId: z.string().min(1),
  quote: z.string().min(1).max(600),
  why: z.string().min(1).max(300),
});

const planSchema = z.object({
  reply: z.string().max(8000).nullable(),
  actions: actionsSchema,
  matches: z.array(matchSchema).max(12).optional(),
});

// Any unexpected throw still answers with the reason, never a bare 500 —
// the client toast shows this message.
/** One exchange put after the turns a conversation note holds, with the row
    locked (SPEC.md §21): the card sends only its last turns as history, and
    another tab may have added turns since, so the note is never written from
    the card's copy. False: no such note in this project (deleted). */
async function appendExchange(noteId: string, notebookId: string, exchange: ChatTurn[]): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ content: string }[]>`
      SELECT n."content" FROM "Note" n JOIN "Section" s ON s."id" = n."sectionId"
      WHERE n."id" = ${noteId} AND s."notebookId" = ${notebookId} FOR UPDATE OF n`;
    if (!row) return false;
    const content = renderTranscript([...parseTranscript(row.content), ...exchange]);
    await tx.note.update({ where: { id: noteId }, data: { content } });
    return true;
  });
}

export async function POST(req: Request) {
  const t = await serverT();
  try {
    return await handle(req, t);
  } catch (err) {
    console.error("[assistant:act] failed:", err);
    return NextResponse.json(
      { error: t("assistant.failedServer") },
      { status: 500 },
    );
  }
}

async function handle(req: Request, t: TFunc) {
  const started = Date.now();
  const { data, error } = await parseBody(req, requestSchema);
  if (error) return error;
  const chip = data.suggestCommand;
  if (!(await featureConfigured(chip ? "suggest" : "act"))) {
    return NextResponse.json({ error: t(chip ? "api.suggestNeedsKey" : "api.assistantNeedsKey") }, { status: 503 });
  }
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const user = access.user;
  // Continuing an AI tool's output into a conversation (SPEC.md §21) is
  // Unitos Ultra (TIERS.md): the toolbar offers it to every account, and a
  // non-Ultra turn answers with the plain Ultra message, like VISUALIZE.
  if (data.toolNoteId && !ultraActive(user)) {
    return NextResponse.json({ error: t("api.continueNeedsUltra") }, { status: 403 });
  }

  const notebook = await db.notebook.findUnique({ where: { id: data.notebookId } });
  if (!notebook) return NextResponse.json({ error: t("api.corpusNotFound") }, { status: 404 });
  const attachment = await db.notebookDocument.findUnique({
    where: {
      notebookId_documentId: { notebookId: data.notebookId, documentId: data.documentId },
    },
  });
  if (!attachment) {
    return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
  }
  const document = await db.document.findUnique({
    where: { id: data.documentId },
    include: {
      blocks: { orderBy: { order: "asc" }, select: { id: true, type: true, text: true, html: true, startTime: true, endTime: true, speaker: true, cell: true, page: true } },
    },
    // An import's rich text runs to megabytes, and so does a PDF's file:
    // only the assistant's suggestions read the rich text
    // (storedRichText); a figure's picture reads the file itself.
    omit: { richText: true, fileData: true },
  });
  if (!document) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  const [presence] = await db.$queryRaw<{ rich: boolean }[]>`
    SELECT ("richText" IS NOT NULL) AS "rich" FROM "Document" WHERE "id" = ${document.id}`;
  let stored: { richText: unknown } | null | undefined;
  const storedRichText = async (): Promise<unknown> => {
    stored ??= await db.document.findUnique({ where: { id: document.id }, select: { richText: true } });
    return stored?.richText ?? null;
  };

  const [profile, sections, attachedDocs, notes] = await Promise.all([
    loadProfile(data.notebookId),
    sectionSkeleton(data.notebookId),
    db.notebookDocument.findMany({
      where: { notebookId: data.notebookId },
      include: { document: { select: { id: true, title: true } } },
    }),
    // Full notebook context: the accepted notes, so commands can reference the
    // reader's own thinking, not just this document.
    db.note.findMany({
      where: { section: { notebookId: data.notebookId }, status: "ACCEPTED" },
      orderBy: { createdAt: "asc" },
      take: 400,
      include: { section: { select: { title: true, hidden: true } } },
    }),
  ]);

  // A tool conversation continues from the tool's stored annotation: its
  // sources are the selection, its content the output the turns build on.
  let toolNote: {
    id: string;
    kind: ToolKind;
    content: string;
    turns: ChatTurn[];
    sources: { blockId: string; startOffset: number; endOffset: number; quotedText: string; prefix: string; suffix: string; layer: string | null; region: unknown; page: number | null }[];
  } | null = null;
  if (data.toolNoteId) {
    const note = await db.note.findUnique({
      where: { id: data.toolNoteId },
      select: {
        id: true,
        content: true,
        derivationType: true,
        conversation: true,
        section: { select: { notebookId: true } },
        sources: {
          where: { documentId: data.documentId },
          select: { blockId: true, startOffset: true, endOffset: true, quotedText: true, prefix: true, suffix: true, layer: true, region: true, page: true },
        },
      },
    });
    const kind = note ? toolKindOf(note.derivationType) : null;
    if (!note || !kind || note.section.notebookId !== data.notebookId || note.sources.length === 0) {
      return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
    }
    toolNote = {
      id: note.id,
      kind,
      content: note.content,
      turns: parseStoredConversation(note.conversation),
      sources: note.sources,
    };
  }

  // A selection on a FIGURE block carries the figure itself: image bytes when
  // they can be produced (fetched, decoded, or the PDF page rendered), SVG
  // source for charts — same treatment as EXPLAIN (SPEC.md §4: one pipeline).
  let selectionBlock = "";
  let attachedImage: FigureImage | null = null;
  // Images after the first: a highlighted page's whole page, after its crop.
  const extraImages: FigureImage[] = [];
  // The figures near a text selection (nearbyFigures): context the model
  // sees, never the selection itself. Like every image, they go to a model
  // that reads images, without the web.
  const nearbyImages: FigureImage[] = [];
  let svgSource: string | null = null;
  // A tool conversation on a highlighted spot of a handwritten page (SPEC.md
  // §16): the tool's source is a region on a PAGE block, not words, so it
  // resolves to no text. The spot's crop and the page go to the model
  // instead, as the first Explain sent them.
  // A region the request carries is the selection of an assistant
  // conversation: the same images, and the region is the conversation's
  // source. `page` set: the region is on that page of a PDF import's
  // Original view (§30); null: on a PAGE block.
  const pageRegion = toolNote ? parseRegion(toolNote.sources[0]?.region) : null;
  const pageSource: { blockId: string | null; page: number | null; region: Region } | null =
    toolNote && pageRegion
      ? { blockId: toolNote.sources[0].blockId, page: toolNote.sources[0].page, region: pageRegion }
      : !toolNote && data.page
        ? { blockId: data.page.blockId ?? null, page: data.page.page ?? null, region: data.page.region }
        : null;
  // The anchor resolves through the ladder (SPEC.md §5): block id and offsets,
  // then the quote inside the block, then the quote across the document. A
  // re-parse gives every block a new id while an open reader still sends the
  // old ones; the quote carries the selection across.
  // A tool note made on a block's core stands on its whole block
  // (lib/anchors/passage.ts wholeBlockSource): its sources are read as the
  // block's words.
  const toolSources = toolNote
    ? toolNote.sources.map((source) => {
        const block = source.layer === "core" ? document.blocks.find((b) => b.id === source.blockId) : null;
        return block ? { blockId: block.id, startOffset: 0, endOffset: block.text.length, quotedText: block.text } : source;
      })
    : null;
  const anchorInput = pageSource ? null : toolSources ? toolSources[0] : data.anchor;
  const segmentsInput = toolSources ?? data.segments;
  const anchorBlocks = document.blocks;
  const passage = anchorInput ? resolvePassage(anchorBlocks, anchorInput, segmentsInput) : [];
  const anchor = passage[0] ?? null;
  const anchored = anchor ? passageContext(anchorBlocks, passage) : null;
  if (anchorInput && (!anchor || !anchored)) {
    return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
  }
  // The assistant's suggestions (SPEC.md §29) change a document with rich
  // text; a chip changes the selected words. An import another account's
  // project holds takes no edits.
  const suggestible = takesSuggestions({ richText: presence?.rich ?? false, format: document.format });
  const shared = suggestible && (await importShared(document.id));
  const edits: DocumentEdits = shared ? "none" : suggestible ? "suggestions" : "blocks";
  if (chip && shared) return importSharedResponse(t);
  if (chip && edits !== "suggestions") return NextResponse.json({ error: t("api.suggestNeedsRichText") }, { status: 400 });
  if (chip && passage.length === 0) return NextResponse.json({ error: t("api.anchorMissing") }, { status: 400 });
  // A selected figure carries the figure itself: image bytes when there is
  // one, an SVG chart's source, or the PDF page it sits on. The model sees
  // it, so words read from it can go under it (figureBlockId).
  let figureBlockId: string | null = null;
  // The page and the row a region resolves to.
  let pageSpot: { blockId: string; number: number; original: boolean; region: Region; quotedText: string; words: string } | null = null;
  const selectFigure = async (blockId: string): Promise<boolean> => {
    const block = await db.block.findFirst({
      where: { id: blockId, documentId: document.id },
      select: { type: true, html: true, text: true, page: true, region: true },
    });
    const figure = figureContent(block);
    if (!figure || !block) return false;
    const visual = await figureVisual(figure, block, document.id, document.sourceUrl);
    attachedImage = visual?.image ?? null;
    svgSource = figure.svgSource ?? null;
    if (attachedImage || svgSource) figureBlockId = blockId;
    selectionBlock = [
      `The reader has selected the figure in block ${blockId}. Its caption: "${figure.caption.slice(0, 500) || "(no caption)"}".`,
      ...(visual
        ? [
            visual.page
              ? "The PDF page the figure sits on is attached. Find the figure on it by its caption; read only that figure."
              : "The figure's image is attached.",
          ]
        : []),
      ...(figure.svgSource ? ["The figure is this SVG chart:", figure.svgSource] : []),
      ...(figure.kind === "video"
        ? ["The figure is a video you cannot watch. Work from the caption and the document."]
        : []),
      "The command applies to this figure unless it says otherwise.",
    ].join("\n");
    return true;
  };
  // A text selection carries the figures near it (nearbyFigures): the
  // reader asks about "the diagram that follows" with words selected, and
  // the model must see that diagram. A chip asks the chat model nothing.
  const withNearbyFigures = async (text: string): Promise<string> => {
    if (chip) return text;
    const words = [data.command, ...(toolNote ? toolNote.turns : (data.history ?? [])).slice(-6).map((turn) => turn.content)].join("\n");
    const near = await nearbyFigures(document.blocks, passage.map((s) => s.blockId), document.id, document.sourceUrl, words);
    if (!near) return text;
    nearbyImages.push(...near.images);
    return [text, "", ...near.lines].join("\n");
  };
  if (anchor && anchored) {
    if (!(await selectFigure(anchor.blockId))) {
      selectionBlock = await withNearbyFigures(textSelectionBlock(anchor.blockId, anchored.anchoredText));
    }
  } else if (data.figureBlockId) {
    if (!(await selectFigure(data.figureBlockId))) return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
  } else if (pageSource) {
    if (pageSource.page !== null) {
      const on = await originalAnchor(document.id, pageSource.page, pageSource.region);
      if (on) pageSpot = { blockId: on.blockId, number: on.page, original: true, region: pageSource.region, quotedText: on.quotedText, words: on.words };
    } else {
      const row = document.blocks.find((b) => b.id === pageSource.blockId);
      if (row && row.type === "PAGE" && row.page !== null) {
        pageSpot = { blockId: row.id, number: row.page, original: false, region: pageSource.region, quotedText: pageBlockText(row.page), words: "" };
      }
    }
    // A region on an image of the document (lib/original/image-anchor.ts):
    // the highlighted part and the whole image go to the model.
    const imageSpot = !pageSpot && pageSource.page === null ? await imageAnchor(document.id, pageSource.blockId ?? undefined) : null;
    const image = imageSpot ? await imageAnchorBytes(imageSpot, document.sourceUrl) : null;
    if (imageSpot && image) {
      pageSpot = { blockId: imageSpot.blockId, number: 0, original: false, region: pageSource.region, quotedText: imageSpot.quotedText, words: "" };
    }
    const spot = pageSpot;
    const file = spot && !image ? await db.document.findUnique({ where: { id: document.id }, select: { fileData: true } }) : null;
    if (!spot || (!image && !file?.fileData)) {
      return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
    }
    const pageImage = image ? image.bytes : await renderPdfPage(new Uint8Array(file!.fileData!), spot.number);
    const wholeType = image ? image.mediaType : "image/png";
    // A page's crop keeps the region's own shape, and the page shows where it is.
    const crop = image
      ? await cropPageRegion(pageImage, spot.region)
      : await cropPageRegion(pageImage, spot.region, { mask: true, haze: spot.original ? HAZE_CORE : 1 });
    attachedImage = crop ? { bytes: crop, mediaType: "image/png" } : { bytes: pageImage, mediaType: wholeType };
    if (crop) {
      extraImages.push(
        image
          ? { bytes: pageImage, mediaType: wholeType }
          : { bytes: await outlinePageRegion(pageImage as Uint8Array<ArrayBuffer>, spot.region), mediaType: "image/png" },
      );
    }
    const marked = spot.original ? "marked" : "highlighted";
    selectionBlock = image
      ? [
          `The reader highlighted a spot on an image of this document (block ${spot.blockId}).`,
          crop
            ? "The first attached image is the highlighted part, enlarged. The second is the whole image."
            : "The attached image is the whole image; find the highlighted spot on it.",
          "The command applies to this spot unless it says otherwise. Never state anything about the image you cannot actually see.",
        ].join("\n")
      : [
      spot.original
        ? `The reader marked a spot on page ${spot.number} of this document's PDF.`
        : `The reader highlighted a spot on page ${spot.number} ("${pageBlockText(spot.number)}", block ${spot.blockId}) of this handwritten document.`,
      crop
        ? `The first attached image is the ${marked} spot, enlarged: the ${marked} spot is the part in full color, and the faded part around it is not ${marked}. The second is the whole page, with the spot marked in orange.`
        : `The attached image is the whole page; find the ${marked} spot on it.`,
      ...(spot.words
        ? [
            "The words the PDF holds in the marked spot:",
            `"""${spot.words}"""`,
            "The marked spot is these words and what the image shows with them (a figure, a formula). Words beside them are not marked.",
          ]
        : []),
      spot.original
        ? "The command applies to this spot unless it says otherwise. Never state anything about the image you cannot actually see."
        : "The command applies to this spot unless it says otherwise. Never state anything about the image you cannot actually see; where the handwriting is illegible, say so plainly.",
    ].join("\n");
  } else if (data.video) {
    // A circled spot of a video document: the frame is attached when the
    // client could capture it; the transcript for the range grounds the words.
    if (data.video.frame) {
      const bytes = new Uint8Array(
        Buffer.from(data.video.frame.slice("data:image/jpeg;base64,".length), "base64"),
      );
      if (bytes.length > 0) attachedImage = { bytes, mediaType: "image/jpeg" };
    }
    const excerpt = document.blocks
      .filter(
        (b) =>
          b.type === "TRANSCRIPT" &&
          b.startTime !== null &&
          b.endTime !== null &&
          b.startTime < data.video!.endTime &&
          b.endTime > data.video!.startTime,
      )
      .map((b) => b.text)
      .join(" ");
    selectionBlock = [
      `The reader has circled a spot of the video at ${formatTimeRange(data.video.startTime, data.video.endTime)}.`,
      ...(attachedImage
        ? [
            data.video.region
              ? "The attached image IS the video frame at this moment, cropped to the shape they drew."
              : "The attached image IS the video frame at this moment.",
          ]
        : ["No frame could be captured; work from the transcript and the document."]),
      ...(excerpt
        ? [`The transcript over this range: "${excerpt.length > 1500 ? `${excerpt.slice(0, 1499)}…` : excerpt}"`]
        : []),
      "The command applies to this spot unless it says otherwise.",
    ].join("\n");
  }

  const otherDocs = attachedDocs
    .map((nd) => nd.document)
    .filter((d) => d.id !== data.documentId);

  // The tool's output, for a tool conversation: the turns go deeper on it.
  const toolBlock = toolNote
    ? [
        `The reader ran ${TOOL_NAME[toolNote.kind]} on this selection. The ${TOOL_OUTPUT_NAME[toolNote.kind]} it got:`,
        toolNote.kind === "simplify" ? stripSimplifyMarkers(toolNote.content) : toolNote.content,
        "",
        `The reader's messages continue from this ${TOOL_OUTPUT_NAME[toolNote.kind]}: they want to expand it, go deeper, and understand the selection better. Answer from the ${TOOL_OUTPUT_NAME[toolNote.kind]}, the selection, and the document. Keep the ${TOOL_OUTPUT_NAME[toolNote.kind]}'s terms. Never repeat what it already says; add to it.`,
      ].join("\n")
    : "";
  // A tool conversation continues its stored turns; an assistant conversation
  // the turns the client sends. The prompt reads the last 20.
  const priorTurns: ChatTurn[] = toolNote ? toolNote.turns : (data.history ?? []);
  const history = priorTurns.slice(-20);

  // Web access (SPEC.md §7): the same tool and rules as the sidebar's. A
  // frame or an SVG chart goes to the model that reads it, without the web.
  const svgChart = svgSource ? await svgChartCall() : null;
  const web = data.web === true && !attachedImage && nearbyImages.length === 0 && !svgChart;
  const lang = await currentLang();
  // A video's or an audio's voices, chapters, and anchored words (SPEC.md §11).
  const transcript = await transcriptContext(document.id);
  const promptCtx = {
    profile,
    lang,
    selectionBlock,
    toolBlock,
    web,
    hasSelection: Boolean(anchored),
    sections,
    otherDocuments: otherDocs,
    // The notes first, then the annotations under their kind, so the reply
    // can name the reader's previous work (CONNECTION_RULE).
    notes: [
      ...notes.filter((n) => !n.section.hidden).map((n) => ({ id: n.id, sectionTitle: n.section.title, content: n.content })),
      ...notes
        .filter((n) => n.section.hidden && n.content.trim())
        .map((n) => ({ id: n.id, sectionTitle: annotationKind(n), content: n.content })),
    ],
    history,
    command: data.command,
    edits,
    sheets: document.format === "sheets" ? sheetKeepLines(document.blocks) : undefined,
    pages: pageLines(document.blocks),
    transcript: transcript?.lines ?? null,
    figureBlockId,
  };
  const userPrompt = actPrompt(promptCtx);

  // The context layers (lib/assistant/context.ts): the document, which every
  // surface on this document reads from one cache entry; the rules, the
  // same for every message; the project's material, the same until the
  // reader adds a note; then this message, which holds only what is new.
  const pictures: FigureImage[] = [...(attachedImage ? [attachedImage] : []), ...extraImages, ...nearbyImages];
  const messages: ModelMessage[] = [
    documentLayer(document.title, document.blocks, document.references, pageNames(document)),
    rulesLayer(actRules(promptCtx)),
    materialLayer(actMaterial(promptCtx)),
    pictures.length > 0
      ? {
          role: "user",
          content: [
            { type: "text", text: userPrompt },
            ...pictures.map((image) => ({ type: "file" as const, data: image.bytes, mediaType: image.mediaType })),
          ],
        }
      : { role: "user", content: userPrompt },
  ];

  // A video frame goes to a model that reads images (SPEC.md §2): the act's
  // own when it reads them (Gemini), else Kimi K3 (pictureFeature); an SVG
  // chart to Claude Opus 5.6, which reads the source whole (lib/derive/svg-chart.ts);
  // a turn with the web on to Gemini with Google Search (lib/web-search.ts).
  // How hard this command runs (SPEC.md §7): the reader's choice, or Auto's
  // reading of the command (lib/assistant/depth.ts).
  const depthInput = { message: data.command, turns: history.length, attachments: attachedImage ? 1 : 0, scope: "document" as const };
  const effort = thinkingEffort(data.thinking, depthInput);
  const webTurn = web ? await webCall(effort) : null;
  const chatCall = webTurn ? webTurn.call : await featureCall(pictures.length > 0 ? await pictureFeature("act") : "act", effort);
  const chat = svgChart ?? chatCall;
  const pages = new WebSources();
  // A chip asks the chat model nothing: its command is fixed.
  let result = chip
    ? { ok: true as const, data: { reply: null, actions: { actions: [], unreadable: [] } as ReadActions } }
    : await callForJson({
        model: chat.model,
        messages,
        maxOutputTokens: MAX_OUTPUT_TOKENS.SYNTHESIS,
        providerOptions: chat.providerOptions,
        schema: planSchema,
        label: "assistant:act",
        usage: { userId: user.id, feature: "act", model: chat.modelId },
        // Stop aborts here too (SPEC.md §6): the client disconnecting stops the
        // model call, not just the response the client would have read.
        abortSignal: req.signal,
        // The search goes with the web turn's model, never with the SVG
        // chart's (Claude reads the chart's source, with no search).
        ...(webTurn && !svgChart
          ? {
              tools: webTurn.tools,
              stopWhen: isStepCount(WEB_SEARCH_MAX_USES + 1),
              toolCallUsd: webTurn.searchUsd,
              pages,
            }
          : {}),
      });
  // The model failed (the search refused, the provider out of service or
  // out of balance): the command runs again on the next call of retryCalls
  // (lib/web-search.ts) — after a web turn, the web feature's model with
  // its own search, then a fallback model without the web. A reply without
  // the web opens with one line that says the search failed and why.
  let webFailed: string | null = null;
  if (!result.ok && !chip && !svgChart && !req.signal.aborted) {
    const firstReason = result.error;
    for (const retry of await retryCalls(chatCall.modelId, effort, webTurn !== null, pictures.length > 0)) {
      console.error(`[assistant:act] ${chatCall.modelId} failed, running again on ${retry.call.modelId}:`, result.ok ? "" : result.error);
      const withoutWeb = webTurn !== null && retry.tools === null;
      result = await callForJson({
        model: retry.call.model,
        messages: withoutWeb ? [...messages, NO_WEB_MESSAGE] : messages,
        maxOutputTokens: MAX_OUTPUT_TOKENS.SYNTHESIS,
        providerOptions: retry.call.providerOptions,
        schema: planSchema,
        label: "assistant:act",
        usage: { userId: user.id, feature: "act", model: retry.call.modelId },
        abortSignal: req.signal,
        ...(retry.tools ? { tools: retry.tools, stopWhen: isStepCount(WEB_SEARCH_MAX_USES + 1), pages } : {}),
      });
      if (result.ok) {
        // After a failed web turn the reply says why, whichever model answered.
        if (webTurn !== null) webFailed = t(withoutWeb ? "assistant.webFailed" : "assistant.webRetried", { reason: firstReason });
        break;
      }
      if (req.signal.aborted) break;
    }
  }
  if (!result.ok) {
    const error = wordedReason(t, result.error)
      ? t("api.planFailed", { reason: result.error })
      : failureLine(t, result.error, "assistant:act");
    return NextResponse.json({ error }, { status: 422 });
  }

  // Validate and enrich every action against the real document
  // (lib/assistant/plan.ts): the sidebar assistant's plan takes the same path.
  const planContext = {
    documentId: data.documentId,
    edits,
    format: document.format,
    blocks: document.blocks,
    transcript,
    attachedIds: new Set(attachedDocs.map((nd) => nd.documentId)),
    sectionIds: new Set(sections.map((s) => s.id)),
    sources: [data.command, ...history.map((turn) => turn.content)],
    figureBlockId,
    t,
  };
  // Words read from the selected figure and put under it (SPEC.md §7): on a
  // document with rich text they become one suggestion of new blocks after
  // the figure, landed with the other suggestions; on a document without it
  // they stay insert_paragraph actions, which the reader shows under the
  // figure as the assistant's suggestion.
  const fitted = fitActions(result.data.actions, edits);
  const figureWords = edits === "suggestions" ? splitFigureWords(fitted, figureBlockId) : { words: [], rest: fitted };
  const enriched = enrichActions(figureWords.rest, planContext);
  let actions = enriched.actions;
  const warnings = enriched.warnings;

  // A revise action (a document without rich text, SPEC.md §7) is read part
  // by part now, as the sidebar's is: the plan carries the block actions it
  // finds in its place. It covers the selected blocks when it names no
  // blocks and no sections.
  const revise = actions.find((a): a is Extract<AssistantAction, { type: "revise" }> => a.type === "revise");
  if (revise) {
    const selected = [...new Set(passage.map((segment) => segment.blockId))];
    const deadline = AbortSignal.timeout(Math.max(1_000, started + REVISE_DEADLINE_MS - Date.now()));
    const revised = await runRevise({
      userId: user.id,
      document: { title: document.title, references: document.references, blocks: document.blocks },
      shape: planShape(planContext),
      profile,
      lang,
      t,
      command: data.command,
      instruction: revise.instruction,
      material: result.data.reply,
      history,
      blockIds: revise.blockIds ?? (!revise.sections && selected.length > 0 ? selected : undefined),
      sections: revise.sections,
      reorder: revise.reorder,
      caretBlockId: null,
      thinking: resolvedThinking(data.thinking, depthInput),
      signal: AbortSignal.any([req.signal, deadline]),
      deadline,
    });
    const at = actions.indexOf(revise);
    actions = [...actions.slice(0, at), ...revised.actions, ...actions.slice(at + 1)];
    warnings.push(...revised.warnings);
  }

  // The assistant's suggestions (SPEC.md §29): a chip, or the plan's suggest
  // action, runs here once and the page lands its ops; the other actions
  // wait for the plan card. The scope is the selected words; named blocks,
  // or the whole document with no selection, take their first window here.
  const suggest = actions.find((a): a is Extract<AssistantAction, { type: "suggest" }> => a.type === "suggest");
  let suggestions: SuggestResult | undefined;
  if (suggest && !(await featureConfigured("suggest"))) warnings.push(t("api.suggestNeedsKey"));
  else if (chip || suggest) {
    const doc = suggestDocument({ ...document, richText: await storedRichText() });
    let scope: SuggestScope;
    let window: { n: number; of: number; whole: boolean } | null = null;
    const cut: string[] = [];
    let onePassRows: string[] | null = null;
    const named = Boolean(suggest?.blockIds || suggest?.sections);
    if (!named && passage.length > 0) scope = wordsScope(document.blocks, passage);
    else {
      const whole = !named;
      const inScope = whole ? doc.rows.map((r) => r.id) : scopeOf(doc.rows, doc.places, suggest!.blockIds ?? [], suggest!.sections);
      let windows = windowsOf(doc.rows, doc.places, inScope);
      let targeted = false;
      // A scope past one window and the one pass: the target pass names the
      // blocks the command changes, and the window is cut from those alone
      // (lib/assistant/target.ts).
      if (!chip && windows.length > 1 && !fitsOnePass(doc.rows, whole ? [] : inScope)) {
        const rows = await runTargetPass({
          userId: user.id,
          document: { title: doc.title, references: doc.references, rows: doc.rows, pageName: doc.pageName },
          scope: inScope,
          whole,
          profile,
          command: data.command,
          instruction: suggest?.instruction ?? null,
          history,
          signal: req.signal,
        });
        if (rows) {
          windows = windowsOf(doc.rows, doc.places, rows);
          targeted = true;
        }
      }
      if (whole || windows.length > 1) await keepVersionBeforeSuggestions(document.id, t("api.suggestVersionName"));
      if (windows.length > 1) cut.push(t("api.suggestTooLong"));
      scope = { kind: "blocks", blockIds: windows[0] ?? [] };
      window = { n: 1, of: windows.length, whole: whole && !targeted };
      // A scope that fits one call goes by the one pass (lib/assistant/one-pass.ts).
      // A move reads the whole document: the blocks go where the instruction says, in or out of the scope.
      const rowsInScope = whole || suggest!.reorder ? [] : inScope;
      if (!chip && fitsOnePass(doc.rows, rowsInScope)) onePassRows = rowsInScope;
    }
    if (onePassRows !== null && suggest) {
      try {
        const units = richTextUnits(doc.richText!, doc.rows);
        const pass = await runOnePass({
          userId: user.id,
          document: { title: doc.title, references: doc.references, rows: doc.rows, pageName: doc.pageName },
          units,
          places: doc.places,
          scopeRowIds: onePassRows,
          profile,
          lang,
          t,
          command: data.command,
          instruction: suggest.instruction,
          material: null,
          history,
          caretBlockId: null,
          thinking: resolvedThinking(data.thinking, depthInput),
          plan: false,
          signal: req.signal,
        });
        const first = Math.max(-1, ...pass.ops.map((op) => op.i)) + 1;
        const moves = pass.order ? orderSuggestOps(units, pass.scope, { ...pass.order, removed: [] }, doc.rows, pass.why, first) : [];
        suggestions = { ops: [...pass.ops, ...moves], warnings: pass.warnings, summary: pass.summary };
      } catch (err) {
        return NextResponse.json({ error: failureLine(t, err, "assistant:act") }, { status: 422 });
      }
    } else {
      // A command that moves blocks: the order pass runs beside the window,
      // and its moves land after the window's words (lib/assistant/reorder.ts).
      const units = suggest?.reorder ? richTextUnits(doc.richText!, doc.rows) : [];
      const ordering = suggest?.reorder
        ? runOrderPass({
            userId: user.id,
            document: { title: doc.title, references: doc.references, rows: doc.rows, pageName: doc.pageName },
            units,
            scopeRowIds: [],
            profile,
            lang,
            t,
            command: data.command,
            instruction: suggest.instruction,
            material: null,
            history,
            thinking: resolvedThinking(data.thinking, depthInput),
            signal: req.signal,
          }).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))))
        : null;
      try {
        const run = await runSuggest({
          userId: user.id,
          document: doc,
          profile,
          lang,
          t,
          command: chip ? SUGGEST_COMMANDS[chip] : data.command,
          instruction: suggest?.instruction ?? null,
          material: null,
          history,
          scope,
          window,
          caretBlockId: null,
          thinking: resolvedThinking(data.thinking, depthInput),
          budget: { chars: SUGGEST_MAX_NEW_CHARS },
          signal: req.signal,
          reorder: suggest?.reorder,
        });
        suggestions = { ...run, warnings: [...run.warnings, ...cut] };
        const order = ordering ? await ordering : null;
        if (order instanceof Error) suggestions.warnings.push(modelErrorMessage(order));
        else if (order) {
          const first = Math.max(-1, ...run.ops.map((op) => op.i)) + 1;
          const moves = order.plan ? orderSuggestOps(units, order.scope, order.plan, doc.rows, order.why, first) : [];
          suggestions = {
            ops: [...run.ops, ...moves],
            warnings: [...order.warnings, ...suggestions.warnings],
            summary: [moves.length > 0 ? order.summary : "", run.ops.length > 0 ? run.summary : ""].filter(Boolean).join(" ") || run.summary,
          };
        }
      } catch (err) {
        return NextResponse.json({ error: failureLine(t, err, "assistant:act") }, { status: 422 });
      }
    }
  }

  if (figureBlockId && figureWords.words.length > 0) {
    const under = await figureWordsSuggestion(figureWords.words, figureBlockId, suggestDocument({ ...document, richText: await storedRichText() }), t);
    // Its index follows the command's other ops: each op's index is its own.
    const first = Math.max(-1, ...(suggestions?.ops ?? []).map((op) => op.i)) + 1;
    suggestions = {
      ops: [...(suggestions?.ops ?? []), ...under.ops.map((op) => ({ ...op, i: first + op.i }))],
      warnings: [...(suggestions?.warnings ?? []), ...under.warnings],
      summary: suggestions?.summary || result.data.reply || figureWords.words[0].description,
    };
  }

  // An anchored conversation persists like the tools' output: one note in the
  // hidden Annotations section, anchored to the selection, updated per turn.
  // Clicking the mark reopens the conversation; the Annotations tab deletes it.
  let conversationNoteId: string | null = data.conversationNoteId ?? null;
  // With suggestions, the reply shown is their summary, one sentence whose
  // subject is the suggestions; the stored turn adds that they are in the
  // document, so a later confirmation reads as answered. A suggest run that
  // landed nothing says why, not what it meant to change.
  const landed = suggestions ? suggestions.ops.length > 0 : false;
  // A model reply that says what it would change never stands in for that.
  const answer =
    suggestions && !landed
      ? suggestions.warnings[0]
        ? t("api.suggestNoneLanded", { why: suggestions.warnings[0] })
        : t("api.suggestNoChange")
      : (result.data.reply ??
    (suggestions
      ? suggestions.summary
      : actions.length > 0
        ? `Proposed ${actions.length} action${actions.length === 1 ? "" : "s"} for approval.`
        : "No actions proposed."));
  // The pages the search read, under the reply (lib/web-search.ts).
  const replyText = (webFailed ? `${webFailed}\n\n` : "") + answer + pages.section(answer, t("assistant.webSources"), (code) => t("assistant.webSearchError", { code }));
  // The stored turn names the actions it proposed, so a later "implement"
  // reads which change it confirms; a suggest that ran is not proposed, its
  // suggestions are in the document, and the turn says so.
  const proposed = actions.filter((a) => !(suggestions && a.type === "suggest")).map((a) => a.description).filter(Boolean);
  const turns: ChatTurn[] = [
    ...priorTurns,
    { role: "user", content: data.command },
    {
      role: "assistant",
      content: [replyText, landed ? t("api.suggestMade") : "", proposed.length > 0 ? `Proposed actions: ${proposed.join("; ")}` : ""].filter(Boolean).join("\n\n"),
    },
  ];
  if (data.sideChatOf) {
    // A side chat persists like the conversation it came from, on a note that
    // knows its parent. The parent's mark still opens the parent.
    const transcript = renderTranscript(turns);
    if (conversationNoteId) {
      if (await appendExchange(conversationNoteId, data.notebookId, turns.slice(-2))) {
        await bumpNotebook(data.notebookId);
      } else {
        conversationNoteId = null; // the note was deleted; a new one starts below
      }
    }
    if (!conversationNoteId) {
      const section = await annotationsSection(data.notebookId);
      const count = await db.note.count({ where: { sectionId: section.id } });
      const note = await db.note.create({
        data: {
          sectionId: section.id,
          content: transcript,
          status: "ACCEPTED",
          derivationType: "SYNTHESIS",
          createdById: user.id,
          order: count,
          sideChatOfId: data.sideChatOf,
          sideChatQuote: data.sideChatQuote ?? "",
        },
      });
      conversationNoteId = note.id;
      await bumpNotebook(data.notebookId);
    }
  } else if (toolNote) {
    // A tool conversation (SPEC.md §21) persists on the tool's own annotation:
    // the turns after the output, the mark gaining its plus. The log is stale
    // by its turn count; the next hover writes it again.
    await db.note.update({
      where: { id: toolNote.id },
      data: { conversation: turns.slice(-60) },
    });
    await bumpNotebook(data.notebookId);
    conversationNoteId = toolNote.id;
  } else if (anchor) {
    const transcript = renderTranscript(turns);
    if (conversationNoteId) {
      if (await appendExchange(conversationNoteId, data.notebookId, turns.slice(-2))) {
        await bumpNotebook(data.notebookId);
      } else {
        conversationNoteId = null; // the note was deleted; a new one starts below
      }
    }
    if (!conversationNoteId) {
      const block = document.blocks.find((b) => b.id === anchor.blockId);
      if (block) {
        const section = await annotationsSection(data.notebookId);
        const count = await db.note.count({ where: { sectionId: section.id } });
        const note = await db.note.create({
          data: {
            sectionId: section.id,
            content: transcript,
            status: "ACCEPTED",
            derivationType: "SYNTHESIS",
            createdById: user.id,
            order: count,
            // One source per segment: the marks cover the whole passage.
            sources: { create: passageSources(data.documentId, passage) },
          },
        });
        conversationNoteId = note.id;
        await bumpNotebook(data.notebookId);
      }
    }
  }

  if (!data.sideChatOf && !toolNote && !anchor && data.page && pageSpot) {
    // A conversation on a region of a page persists like one on words: one
    // note in the hidden Annotations section, the region its source, so the
    // spot stays marked on the page and a press on it opens the conversation.
    const spot = pageSpot;
    if (conversationNoteId) {
      if (await appendExchange(conversationNoteId, data.notebookId, turns.slice(-2))) {
        await bumpNotebook(data.notebookId);
      } else {
        conversationNoteId = null; // the note was deleted; a new one starts below
      }
    }
    if (!conversationNoteId) {
      const section = await annotationsSection(data.notebookId);
      const count = await db.note.count({ where: { sectionId: section.id } });
      const note = await db.note.create({
        data: {
          sectionId: section.id,
          content: renderTranscript(turns),
          status: "ACCEPTED",
          derivationType: "SYNTHESIS",
          createdById: user.id,
          order: count,
          sources: {
            create: {
              documentId: data.documentId,
              blockId: spot.blockId,
              startOffset: 0,
              endOffset: 0,
              quotedText: spot.quotedText,
              prefix: "",
              suffix: "",
              region: spot.region as object,
              page: spot.original ? spot.number : null,
            },
          },
        },
      });
      conversationNoteId = note.id;
      await bumpNotebook(data.notebookId);
    }
  }

  const plan: AssistantPlan = {
    reply: result.data.reply === null && !suggestions ? null : replyText,
    actions: actions.filter((a) => a.type !== "suggest"),
    warnings,
    conversationNoteId,
    suggestions,
  };
  return NextResponse.json(plan);
}
