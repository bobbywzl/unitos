import { isStepCount, streamText, type ModelMessage } from "ai";
import { imageAnchor, imageAnchorBytes } from "@/lib/original/image-anchor";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { originalAnchor } from "@/lib/original/anchor";
import { HAZE_CORE } from "@/lib/original/words";
import { z } from "zod";
import { passageSources, resolvePassage, segmentsSchema } from "@/lib/anchors/passage";
import { bumpNotebook, notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { definable } from "@/lib/define";
import {
  DERIVATION_EFFORT,
  MAX_OUTPUT_TOKENS,
  STREAM_ERROR_TOKEN,
  DISTILL_DEADLINE_MS,
  STREAM_NOTE_TOKEN,
  VISUALIZE_CHECK,
  VISUALIZE_CHECK_MAX_SVG,
  VISUALIZE_CHECK_MIN_MS,
  VISUALIZE_DEADLINE_MARGIN_MS,
  VISUALIZE_EFFORT,
} from "@/lib/derive/config";
import { stageToken } from "@/lib/derive/stages";
import { derivationFeature, fallbackCall, featureCall, featureConfigured, featureModelId } from "@/lib/feature-models";
import type { ModelCall } from "@/lib/model-call";
import { modelErrorMessage } from "@/lib/derive/json-call";
import {
  annotationsSection,
  corpusSection,
  documentPrefix,
  loadProfile,
  pageNames,
  passageContext,
  renderBlockLines,
  sectionSkeleton,
} from "@/lib/derive/context";
import { comparisonMarkdown } from "@/lib/derive/analysis";
import { figureContent, figureVisual, nearbyFigures, renderFigurePage, type FigureImage } from "@/lib/derive/figure";
import { svgChartCall } from "@/lib/derive/svg-chart";
import {
  compareOutputSchema,
  distillOutputSchema,
  findOutputSchema,
  formalizeArticleSchema,
  formalizeNotesSchema,
  resolveSpan,
  salienceOutputSchema,
} from "@/lib/derive/json";
import { callForJson } from "@/lib/derive/json-call";
import { failureLine } from "@/app/api/assistant/failure-line";
import { carriedOptions, type Carry } from "@/lib/derive/paused-turn";
import { streamTextTo } from "@/lib/derive/text-stream";
import {
  renderVisual,
  visualizationMarkdown,
  visualizeCheckSchema,
  visualizeOutputSchema,
  visualSchema,
} from "@/lib/derive/visualize";
import { visualizeCheckPrompt } from "@/lib/prompts/visualize-check";
import { cropPageRegion, outlinePageRegion, pageBlockText, renderPdfPage } from "@/lib/handwritten/pages";
import { parseRegion } from "@/lib/video/types";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { currentLang, serverT } from "@/lib/i18n/server";
import { checkOutput, flagOutput, quotesAsText } from "@/lib/derive/check";
import { gatewayHeaders } from "@/lib/gateway";
import { kimiConfigured, WEB_SEARCH_MAX_USES } from "@/lib/kimi";
import { claudeConfigured } from "@/lib/claude";
import { NO_WEB_MESSAGE, retryCalls, webCall, WebSources } from "@/lib/web-search";
import { resolveModelId } from "@/lib/models";
import { promptTemplates } from "@/lib/prompts";
import { corpusDistillPrompt } from "@/lib/prompts/distill";
import type { PromptCtx } from "@/lib/prompts/types";
import {
  corpusDistillationList,
  DISTILL_REGENERATE_MAX,
  distillationList,
  FORMALIZE_FORMATS,
  formalizedArticle,
  SUMMARY_DEPTHS,
  type CorpusDistillation,
  type Distillation,
  type FormalizedArticle,
  type SummaryLevels,
} from "@/lib/types";
import { materializeArticle } from "@/lib/video/article-document";
import { landingSection } from "@/lib/derive/landing";
import { videoAnchorFor } from "@/lib/video/anchor";
import { describeYouTubeClip } from "@/lib/video/gemini";
import {
  formatTimeRange,
  isAudioMime,
  regionSchema,
  timeRangeSchema,
  type VideoFindMatch,
} from "@/lib/video/types";
import { ultraActive } from "@/lib/tiers";
import { addTokens, computeCostUsd, recordUsage, sdkTokens, type TokenCounts } from "@/lib/usage";
import { parseBody } from "@/lib/validate";

// The check's retry (lib/derive/check.ts): an extraction failing this many
// criteria runs once more, and the better run is kept.
const DISTILL_CHECK_ATTEMPTS = 2;
const DISTILL_RETRY_FAILS = 2;

// FORMALIZE holds the connection for minutes on a long transcript (heartbeat
// stream); 120 s would kill it mid-call.
export const maxDuration = 300;

// The one derivation pipeline (SPEC.md §4). Never fork per feature: new derivation =
// new prompt template + destination handler below.
const deriveSchema = z
  .object({
  type: z.enum([
    "EXPLAIN",
    "SIMPLIFY",
    "SALIENCE",
    "DISTILL",
    "SUMMARIZE",
    "FIND",
    "FORMALIZE",
    "ASK",
    "COMPARE",
    "ANALYZE",
    "VISUALIZE",
    "DEFINE",
  ]),
  // Absent only for corpus-scope DISTILL, which reads every document, and for
  // COMPARE, which names its two documents in documentIds.
  documentId: z.string().min(1).optional(),
  // COMPARE only: the two documents, both attached to the project.
  documentIds: z.array(z.string().min(1)).length(2).optional(),
  // DISTILL only: "corpus" scans every document in the corpus (SPEC.md §13).
  scope: z.enum(["document", "corpus"]).optional(),
  // The reader's Web toggle (SPEC.md §7): EXPLAIN, ANALYZE, and ASK may
  // search the web. Absent reads as on, the toggle's default.
  web: z.boolean().optional(),
  // VISUALIZE only (SPEC.md §20): the reader was told the picture may not be
  // accurate and confirmed. The run draws the best picture anyway.
  confirm: z.boolean().optional(),
  notebookId: z.string().min(1),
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
  // block, the first being `anchor`. The passage is the anchored text, and
  // every segment becomes a source of the annotation.
  segments: segmentsSchema,
  depth: z.enum(SUMMARY_DEPTHS).optional(), // SUMMARIZE only
  query: z.string().min(1).max(500).optional(), // FIND only
  question: z.string().min(1).max(500).optional(), // DISTILL and ASK; DISTILL's anchor is optional focus
  // DISTILL: the extraction this run regenerates. It goes when the new one is
  // stored, and the new one counts the runs; at DISTILL_REGENERATE_MAX the
  // run is refused (SPEC.md §4).
  replaceId: z.string().min(1).optional(),
  // DISTILL: the page shows the run's stages (lib/derive/stages.ts); the
  // stream carries them only when asked.
  progress: z.boolean().optional(),
  // EXPLAIN, SIMPLIFY, ANALYZE, VISUALIZE: Regenerate on an annotation with a
  // tool conversation (SPEC.md §4, §21). The annotation this run replaces:
  // its turns go on under the new output, copied onto the new annotation.
  conversationOf: z.string().min(1).optional(),
  format: z.enum(FORMALIZE_FORMATS).optional(), // FORMALIZE only
  sectionId: z.string().min(1).optional(), // FORMALIZE notes, COMPARE: where the notes land
  // EXPLAIN on a video moment (SPEC.md §11): the time range, the drawn region,
  // and the paused frame as a JPEG data URL when the client could capture it.
  // ASK: the time range the question is about.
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
  // EXPLAIN on a handwritten page (SPEC.md §16): Highlight & ask. The PAGE block,
  // the drawn region, and the reader's question when one was typed. The server
  // renders the page and the circled part from the stored PDF.
  // On a page of a PDF import's Original view (§30) the page's number stands
  // in for the PAGE block.
  page: z
    .object({
      blockId: z.string().min(1).optional(),
      page: z.number().int().min(1).max(100_000).optional(),
      region: regionSchema,
      question: z.string().min(1).max(500).optional(),
    })
    .refine((d) => (d.blockId === undefined) !== (d.page === undefined), { message: "Provide blockId or page" })
    .optional(),
  })
  .refine(
    (d) =>
      d.documentId ||
      (d.type === "DISTILL" && d.scope === "corpus") ||
      (d.type === "COMPARE" && d.documentIds),
    { message: "documentId is required" },
  )
  .refine((d) => d.type !== "COMPARE" || (d.documentIds && d.documentIds[0] !== d.documentIds[1]), {
    message: "COMPARE needs two different documents",
  })
  .refine((d) => d.scope !== "corpus" || d.type === "DISTILL", {
    message: "scope corpus is DISTILL only",
  })
  .refine((d) => !(d.video && d.page), {
    message: "Provide video or page, not both",
  })
  .refine((d) => !(d.anchor && d.page), {
    message: "Provide anchor or page, not both",
  })
  .refine((d) => !d.page || d.type === "EXPLAIN", {
    message: "page is EXPLAIN only",
  });

const ANCHOR_REQUIRED = new Set(["EXPLAIN", "SIMPLIFY", "ANALYZE", "VISUALIZE", "DEFINE"]);

// A model call that holds one connection for minutes dies at idle proxies, so
// the response streams a heartbeat space while the model works and ends with
// the payload JSON or STREAM_ERROR_TOKEN + the reason — the DISTILL pattern.
// The reason is a line for the reader: a ReaderLine's own words, a reason
// worded for the reader, or the plain line, the raw text to the log
// (failure-line.ts). Cancel aborts the request: a cancelled run persists
// nothing.
function heartbeatResponse(
  req: Request,
  t: TFunc,
  run: () => Promise<{ ok: true } & Record<string, unknown>>,
  label: string,
): Response {
  const encoder = new TextEncoder();
  let cancelled = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (!cancelled) controller.enqueue(encoder.encode(text));
      };
      heartbeat = setInterval(() => send(" "), 5_000);
      try {
        const payload = await run();
        if (cancelled || req.signal.aborted) return;
        send(JSON.stringify(payload));
      } catch (err) {
        if (!cancelled && !req.signal.aborted) {
          send(
            `${STREAM_ERROR_TOKEN}${
              err instanceof ReaderLine
                ? err.message
                : failureLine(t, err instanceof DeriveFailure ? err.message : err, label)
            }`,
          );
        }
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
      if (heartbeat) clearInterval(heartbeat);
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

// A failed JSON call throws with the reason; heartbeatResponse reports it.
class DeriveFailure extends Error {}
// A run that ends with words for the reader (no points found): sent as they are.
class ReaderLine extends Error {}

// Any unexpected throw still answers with the reason, never a bare 500 (the
// assistant route's pattern): the reader's card shows it, and the log keeps it.
export async function POST(req: Request) {
  const t = await serverT();
  try {
    return await handle(req, t);
  } catch (err) {
    // The reader's line is the plain one; the reason goes to the log.
    return NextResponse.json({ error: failureLine(t, err, "derive") }, { status: 500 });
  }
}

async function handle(req: Request, t: TFunc) {
  // Visualize's time budget counts from here: the host's maxDuration does.
  const startedAt = Date.now();
  // The tools run on Claude while GLM is off; either key turns them on.
  if (!kimiConfigured() && !claudeConfigured()) {
    return NextResponse.json({ error: t("api.deriveNeedsKey") }, { status: 503 });
  }

  const { data, error } = await parseBody(req, deriveSchema);
  if (error) return error;
  // Every derivation persists something (annotation, layer, summary), so the
  // gate is editor — except FIND, ASK, and DEFINE, which persist nothing and
  // stay open to viewers.
  const access = await notebookAccess(
    data.notebookId,
    data.type === "FIND" || data.type === "ASK" || data.type === "DEFINE" ? "viewer" : "editor",
  );
  if (access instanceof NextResponse) return access;
  const user = access.user;
  // VISUALIZE is Unitos Ultra (TIERS.md) and runs on Claude (SPEC.md §20).
  if (data.type === "VISUALIZE") {
    if (!ultraActive(user)) {
      return NextResponse.json({ error: t("api.visualizeNeedsUltra") }, { status: 403 });
    }
    if (!(await featureConfigured("visualize"))) {
      return NextResponse.json({ error: t("api.visualizeNeedsKey") }, { status: 503 });
    }
  }
  const usageMeta = {
    userId: user.id,
    feature: data.type.toLowerCase(),
    model: await resolveModelId(await featureModelId(derivationFeature(data.type))),
  };

  const template = promptTemplates[data.type];
  if (!template) {
    return NextResponse.json({ error: t("api.typeNotBuilt", { type: data.type }) }, { status: 501 });
  }
  // A video or page anchor stands in for a text anchor on EXPLAIN (SPEC.md §11, §16).
  if (
    ANCHOR_REQUIRED.has(data.type) &&
    !data.anchor &&
    !(data.type === "EXPLAIN" && (data.video || data.page))
  ) {
    return NextResponse.json({ error: t("api.typeRequiresAnchor", { type: data.type }) }, { status: 400 });
  }
  if (data.type === "FIND" && !data.query) {
    return NextResponse.json({ error: t("api.findRequiresQuery") }, { status: 400 });
  }
  if (data.type === "DISTILL" && !data.question?.trim()) {
    return NextResponse.json({ error: t("api.distillRequiresQuestion") }, { status: 400 });
  }
  if (data.type === "FORMALIZE" && !data.format) {
    return NextResponse.json({ error: t("api.formalizeRequiresFormat") }, { status: 400 });
  }
  if (data.type === "ASK" && (!data.question?.trim() || !data.video)) {
    return NextResponse.json({ error: t("api.askRequiresRangeAndQuestion") }, { status: 400 });
  }
  if (data.video && !timeRangeSchema.safeParse(data.video).success) {
    return NextResponse.json({ error: t("api.endBeforeStart") }, { status: 400 });
  }

  // ── Corpus scope (SPEC.md §13): one question, every document ──────────────
  // The corpus rides as one cacheable system message, rendered like the
  // connect scan; quotes come back as block spans and the server maps each to
  // its document — block ids are unique across the corpus.
  if (data.type === "DISTILL" && data.scope === "corpus") {
    const notebookBefore = data.replaceId
      ? await db.notebook.findUnique({ where: { id: data.notebookId }, select: { distillations: true } })
      : null;
    const replacedCorpus = data.replaceId
      ? (corpusDistillationList(notebookBefore?.distillations).find((d) => d.id === data.replaceId) ?? null)
      : null;
    if (replacedCorpus && (replacedCorpus.regenerations ?? 0) >= DISTILL_REGENERATE_MAX) {
      return NextResponse.json({ error: t("api.distillRegenerateLimit") }, { status: 400 });
    }
    const attachments = await db.notebookDocument.findMany({
      where: { notebookId: data.notebookId },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            importRev: true,
            pageLabels: true,
            blocks: {
              orderBy: { order: "asc" },
              select: { id: true, type: true, text: true, startTime: true, endTime: true, cell: true, page: true },
            },
          },
        },
      },
    });
    const corpusDocs = attachments
      .map((a) => a.document)
      .filter((d) => d.blocks.some((b) => b.text.trim()));
    if (corpusDocs.length === 0) {
      return NextResponse.json({ error: t("api.corpusDistillNeedsDocuments") }, { status: 400 });
    }
    const profile = await loadProfile(data.notebookId);

    // Past the budget, later documents cut whole with a declared marker, never
    // silently (the digest discipline, SPEC.md §7).
    const PER_DOCUMENT = 100_000;
    const TOTAL = 450_000;
    const sections: string[] = [];
    const skipped: string[] = [];
    let used = 0;
    for (const doc of corpusDocs) {
      const lines = renderBlockLines(doc.blocks, pageNames(doc));
      const rendered = `[document ${doc.id}] "${doc.title}"` + "\n" +
        (lines.length > PER_DOCUMENT ? lines.slice(0, PER_DOCUMENT) : lines);
      if (used + rendered.length > TOTAL) {
        skipped.push(doc.title);
        continue;
      }
      used += rendered.length;
      sections.push(rendered);
    }
    const corpusText = [
      "You assist a reader dissecting a corpus of documents. Every document follows.",
      "Each document starts with its id as [document <id>]; each block starts with its id as [block <id>]. Block ids are unique across all documents. Reference block ids exactly as given.",
      "",
      sections.join("\n\n"),
      ...(skipped.length > 0 ? ["", `Documents cut for length (not shown): ${skipped.join("; ")}`] : []),
    ].join("\n");
    const corpusMessages: ModelMessage[] = [
      {
        role: "system",
        content: corpusText,
      },
      {
        role: "user",
        content: corpusDistillPrompt({
          profile,
          lang: await currentLang(),
          question: data.question!.trim(),
        }),
      },
    ];
    const corpusBlockById = new Map(
      corpusDocs.flatMap((d) => d.blocks.map((b) => [b.id, { id: b.id, text: b.text }] as const)),
    );
    const docByBlock = new Map(
      corpusDocs.flatMap((d) => d.blocks.map((b) => [b.id, d.id] as const)),
    );
    const orderByBlock = new Map<string, number>();
    corpusDocs.forEach((d, di) =>
      d.blocks.forEach((b, bi) => orderByBlock.set(b.id, di * 1_000_000 + bi)),
    );

    // Same in-band streaming as document DISTILL: heartbeat spaces while the
    // model works, then the distillation JSON or the error token.
    const corpusEncoder = new TextEncoder();
    let corpusCancelled = false;
    let corpusHeartbeat: ReturnType<typeof setInterval> | null = null;
    const corpusStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) => {
          if (!corpusCancelled) controller.enqueue(corpusEncoder.encode(text));
        };
        corpusHeartbeat = setInterval(() => send(" "), 5_000);
        const fail = (message: string) => send(`${STREAM_ERROR_TOKEN}${message}`);
        // The run's clock (DISTILL_DEADLINE_MS): past it the reader is told
        // so, never left with a stream that ended empty.
        const deadline = AbortSignal.timeout(DISTILL_DEADLINE_MS);
        try {
          const distillCall = await featureCall("distill", DERIVATION_EFFORT.DISTILL);
          const result = await callForJson({
            model: distillCall.model,
            messages: corpusMessages,
            maxOutputTokens: MAX_OUTPUT_TOKENS.DISTILL,
            providerOptions: distillCall.providerOptions,
            schema: distillOutputSchema,
            label: "DISTILL:corpus",
            usage: usageMeta,
            abortSignal: AbortSignal.any([req.signal, deadline]),
          });
          if (corpusCancelled || req.signal.aborted) return;
          if (!result.ok) {
            fail(deadline.aborted ? t("api.distillTimedOut") : failureLine(t, result.error, "derive DISTILL"));
            return;
          }
          const quotes = result.data.quotes
            .map((q) => {
              const span = resolveSpan(q, corpusBlockById);
              const quoteDocumentId = span ? docByBlock.get(span.blockId) : undefined;
              return span && quoteDocumentId
                ? { ...span, caption: q.caption, documentId: quoteDocumentId }
                : null;
            })
            .filter((q) => q !== null)
            .sort(
              (a, b) =>
                (orderByBlock.get(a.blockId) ?? 0) - (orderByBlock.get(b.blockId) ?? 0) ||
                a.start - b.start,
            );
          if (quotes.length === 0) {
            console.error(
              "[derive] DISTILL:corpus resolved no quotes:",
              JSON.stringify(result.data.quotes.map((q) => ({ blockId: q.blockId, start: q.start, end: q.end, quote: q.quote?.slice(0, 80) }))),
            );
            fail(t("api.distillNoQuotes"));
            return;
          }
          const distillation: CorpusDistillation = {
            id: crypto.randomUUID(),
            question: data.question!.trim(),
            createdAt: new Date().toISOString(),
            createdById: user.id,
            quotes: quotes.map((q) => ({
              documentId: q.documentId,
              blockId: q.blockId,
              start: q.start,
              end: q.end,
              quotedText: q.quotedText,
              prefix: q.prefix,
              suffix: q.suffix,
              caption: q.caption,
            })),
          };
          if (corpusCancelled || req.signal.aborted) return;
          if (data.progress) send(stageToken("save"));
          const notebookRow = await db.notebook.findUnique({
            where: { id: data.notebookId },
            select: { distillations: true },
          });
          if (replacedCorpus) distillation.regenerations = (replacedCorpus.regenerations ?? 0) + 1;
          await db.notebook.update({
            where: { id: data.notebookId },
            data: {
              // Keep the newest 20; the page deletes the rest. The replaced
              // extraction goes with the new one's arrival.
              distillations: [
                distillation,
                ...corpusDistillationList(notebookRow?.distillations).filter((d) => d.id !== data.replaceId),
              ].slice(0, 20),
            },
          });
          await bumpNotebook(data.notebookId);
          send(JSON.stringify({ ok: true, distillation }));
        } catch (err) {
          if (!corpusCancelled && !req.signal.aborted) {
            console.error("[derive] DISTILL:corpus failed:", err);
            fail(deadline.aborted ? t("api.distillTimedOut") : failureLine(t, err, "derive DISTILL"));
          }
        } finally {
          if (corpusHeartbeat) clearInterval(corpusHeartbeat);
          if (!corpusCancelled) controller.close();
        }
      },
      cancel() {
        corpusCancelled = true;
        if (corpusHeartbeat) clearInterval(corpusHeartbeat);
      },
    });
    return new Response(corpusStream, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // ── COMPARE (SPEC.md §4): two documents, read whole ────────────────────────
  // Both documents ride as one cacheable system message under their ids, the
  // corpus DISTILL rendering; the points come back citing block spans, and the
  // server resolves each against the real text before one PENDING note lands
  // with a source per span — nothing enters notes without the reader.
  if (data.type === "COMPARE") {
    const [firstId, secondId] = data.documentIds!;
    const attachments = await db.notebookDocument.findMany({
      where: { notebookId: data.notebookId, documentId: { in: [firstId, secondId] } },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            importRev: true,
            pageLabels: true,
            blocks: {
              orderBy: { order: "asc" },
              select: { id: true, type: true, text: true, startTime: true, endTime: true, cell: true, page: true },
            },
          },
        },
      },
    });
    const first = attachments.find((a) => a.documentId === firstId)?.document;
    const second = attachments.find((a) => a.documentId === secondId)?.document;
    if (!first || !second) {
      return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
    }
    if (!first.blocks.some((b) => b.text.trim()) || !second.blocks.some((b) => b.text.trim())) {
      return NextResponse.json({ error: t("api.compareNeedsText") }, { status: 400 });
    }
    const profile = await loadProfile(data.notebookId);
    const PER_DOCUMENT = 220_000;
    const renderDoc = (doc: typeof first) => {
      const lines = renderBlockLines(doc.blocks, pageNames(doc));
      return (
        `[document ${doc.id}] "${doc.title}"` +
        "\n" +
        (lines.length > PER_DOCUMENT
          ? `${lines.slice(0, PER_DOCUMENT)}\n\n(document cut for length)`
          : lines)
      );
    };
    const compareText = [
      "You assist a reader comparing two documents of a project. Both follow.",
      "Each document starts with its id as [document <id>]; each block starts with its id as [block <id>]. Block ids are unique across both documents. Reference block ids exactly as given.",
      "",
      renderDoc(first),
      "",
      renderDoc(second),
    ].join("\n");
    const compareMessages: ModelMessage[] = [
      {
        role: "system",
        content: compareText,
      },
      {
        role: "user",
        content: template({
          profile,
          lang: await currentLang(),
          documentTitle: first.title,
          anchoredText: "",
          contextBefore: "",
          contextAfter: "",
          sectionSkeleton: await sectionSkeleton(data.notebookId),
          compare: {
            first: { id: first.id, title: first.title },
            second: { id: second.id, title: second.title },
          },
        }),
      },
    ];
    const compareBlockById = new Map(
      [...first.blocks, ...second.blocks].map((b) => [b.id, { id: b.id, text: b.text }] as const),
    );
    const docByBlock = new Map<string, string>([
      ...first.blocks.map((b) => [b.id, first.id] as const),
      ...second.blocks.map((b) => [b.id, second.id] as const),
    ]);
    return heartbeatResponse(
      req,
      t,
      async () => {
        const compareCall = await featureCall("compare", DERIVATION_EFFORT.COMPARE);
        const result = await callForJson({
          model: compareCall.model,
          messages: compareMessages,
          maxOutputTokens: MAX_OUTPUT_TOKENS.COMPARE,
          providerOptions: compareCall.providerOptions,
          schema: compareOutputSchema,
          label: "COMPARE",
          usage: usageMeta,
          abortSignal: req.signal,
        });
        if (!result.ok) throw new DeriveFailure(result.error);
        // Every span resolves against the real block text; a point keeps only
        // its resolved spans, and a point with none still stands as text.
        const resolvePoints = (points: { point: string; spans: { blockId: string; start: number; end: number }[] }[]) =>
          points.map((p) => ({
            point: p.point.trim(),
            spans: p.spans
              .map((span) => {
                const resolved = resolveSpan(span, compareBlockById);
                const documentId = resolved ? docByBlock.get(resolved.blockId) : undefined;
                return resolved && documentId ? { ...resolved, documentId } : null;
              })
              .filter((span) => span !== null),
          }));
        const comparison = {
          agreements: resolvePoints(result.data.agreements),
          disagreements: resolvePoints(result.data.disagreements),
          onlyFirst: resolvePoints(result.data.onlyFirst),
          onlySecond: resolvePoints(result.data.onlySecond),
        };
        const total =
          comparison.agreements.length +
          comparison.disagreements.length +
          comparison.onlyFirst.length +
          comparison.onlySecond.length;
        if (total === 0) throw new ReaderLine(t("api.compareNoPoints"));
        const content = comparisonMarkdown(comparison, { first: first.title, second: second.title }, t);
        // One source per distinct span, the first document's first, capped so
        // the card stays readable.
        const seen = new Set<string>();
        const sources: { documentId: string; blockId: string; start: number; end: number; quotedText: string; prefix: string; suffix: string }[] = [];
        for (const list of [comparison.agreements, comparison.disagreements, comparison.onlyFirst, comparison.onlySecond]) {
          for (const point of list) {
            for (const span of point.spans) {
              const key = `${span.blockId}:${span.start}:${span.end}`;
              if (seen.has(key) || sources.length >= 24) continue;
              seen.add(key);
              sources.push(span);
            }
          }
        }
        const section = await landingSection(data.notebookId, data.sectionId, t("reader.defaultSectionTitle"));
        const order = await db.note.count({ where: { sectionId: section.id } });
        const note = await db.note.create({
          data: {
            sectionId: section.id,
            content,
            status: "PENDING",
            derivationType: "COMPARE",
            createdById: user.id,
            order,
            sources: {
              create: sources.map((span) => ({
                documentId: span.documentId,
                blockId: span.blockId,
                startOffset: span.start,
                endOffset: span.end,
                quotedText: span.quotedText,
                prefix: span.prefix,
                suffix: span.suffix,
              })),
            },
          },
        });
        await bumpNotebook(data.notebookId);
        return { ok: true, noteId: note.id, sectionTitle: section.title, pointCount: total };
      },
      "derive COMPARE",
    );
  }

  if (!data.documentId) {
    return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  }
  const documentId = data.documentId;

  // 1. Load the attachment, the document's blocks (the cached prompt prefix),
  // the profile, the section skeleton, and the carried conversation: five
  // reads that need only the ids, in one round trip. The model waits on
  // nothing else, so every round trip here is time before the answer starts.
  const [attachment, document, profile, skeleton, carried] = await Promise.all([
    db.notebookDocument.findUnique({
      where: {
        notebookId_documentId: { notebookId: data.notebookId, documentId: documentId },
      },
    }),
    db.document.findUnique({
      where: { id: documentId },
      include: { blocks: { orderBy: { order: "asc" }, select: { id: true, type: true, text: true, startTime: true, endTime: true, cell: true, page: true } } },
      // An import's rich text runs to megabytes.
      omit: { richText: true },
    }),
    loadProfile(data.notebookId),
    sectionSkeleton(data.notebookId),
    data.conversationOf ? carriedConversation(data.conversationOf, data.notebookId, documentId) : null,
  ]);
  if (!attachment) {
    return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
  }
  // Regenerate on a document extraction: the count rides on the replaced one.
  const replaced =
    data.type === "DISTILL" && data.replaceId
      ? (distillationList(attachment.distillations).find((d) => d.id === data.replaceId) ?? null)
      : null;
  if (replaced && (replaced.regenerations ?? 0) >= DISTILL_REGENERATE_MAX) {
    return NextResponse.json({ error: t("api.distillRegenerateLimit") }, { status: 400 });
  }
  if (!document) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  const blockById = new Map(document.blocks.map((b) => [b.id, { id: b.id, text: b.text }]));

  // The anchor resolves through the ladder (SPEC.md §5): block id and offsets,
  // then the quote inside the block, then the quote across the document. A
  // re-parse gives every block a new id while an open reader still sends the
  // old ones; the quote carries the selection across. A selection over
  // several blocks resolves segment by segment (lib/anchors/passage.ts): the
  // first segment is the anchor, the passage is the anchored text.
  const anchorBlocks = document.blocks;
  const passage = data.anchor ? resolvePassage(anchorBlocks, data.anchor, data.segments) : [];
  const anchor = passage[0] ?? null;
  let anchored: ReturnType<typeof passageContext> = null;
  if (data.anchor) {
    anchored = passageContext(anchorBlocks, passage);
    if (!anchored || !anchored.anchoredText.trim()) {
      return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
    }
  }
  // DEFINE takes one word, in one block, never Chinese text (lib/define.ts):
  // the toolbar offers it on nothing else.
  if (data.type === "DEFINE" && (passage.length !== 1 || !definable(anchored?.anchoredText ?? ""))) {
    return NextResponse.json({ error: t("api.defineNeedsWord") }, { status: 400 });
  }

  // The new annotation takes the replaced one's turns (Regenerate, SPEC.md §4).
  const keptTurns = carried === null ? {} : { conversation: carried };
  // EXPLAIN's corpus context (below) scores the other documents by the
  // anchored text, known here: its reads start now, beside the figure and
  // video reads that follow. ANALYZE scores by the figure's whole text,
  // read below, so it waits.
  const explainCorpus =
    data.type === "EXPLAIN" && anchored ? corpusSection(data.notebookId, documentId, anchored.anchoredText) : null;

  const depth = data.depth ?? "layman";
  const ctx: PromptCtx = {
    profile,
    lang: await currentLang(),
    documentTitle: document.title,
    anchoredText: anchored?.anchoredText ?? "",
    contextBefore: anchored?.contextBefore ?? "",
    contextAfter: anchored?.contextAfter ?? "",
    sectionSkeleton: skeleton,
    depth,
    query: data.query,
    question: data.question?.trim(),
    format: data.format,
    confirmed: data.type === "VISUALIZE" && data.confirm === true,
  };

  // FIND searches the transcript; without one there is nothing to search.
  const timedBlocks = document.blocks.filter(
    (b) => b.type === "TRANSCRIPT" && b.startTime !== null && b.endTime !== null,
  );
  if ((data.type === "FIND" || data.type === "ASK") && timedBlocks.length === 0) {
    return NextResponse.json({ error: t("api.findNeedsTranscript") }, { status: 400 });
  }
  // ASK: the question is about a time range (SPEC.md §11). The range's lines
  // repeat in the prompt; the whole transcript stays the cached prefix, so
  // the answer can say where else the recording deals with it.
  if (data.type === "ASK" && data.video) {
    const asset = await db.videoAsset.findUnique({
      where: { documentId: document.id },
      select: { mimeType: true },
    });
    const excerpt = timedBlocks
      .filter((b) => b.startTime! < data.video!.endTime && b.endTime! > data.video!.startTime)
      .map((b) => `[${formatTimeRange(b.startTime!, b.endTime!)}] ${b.text}`)
      .join("\n");
    ctx.video = {
      timeRange: formatTimeRange(data.video.startTime, data.video.endTime),
      transcriptExcerpt: excerpt.length > 60_000 ? `${excerpt.slice(0, 59_999)}…` : excerpt,
      hasFrame: false,
      hasRegion: false,
      audio: isAudioMime(asset?.mimeType ?? null),
    };
  }
  // FORMALIZE rewrites the transcript; without one there is nothing to rewrite.
  if (data.type === "FORMALIZE" && timedBlocks.length === 0) {
    return NextResponse.json({ error: t("api.formalizeNeedsTranscript") }, { status: 400 });
  }

  // EXPLAIN on a video moment: the anchor is the time range; the frame rides
  // along as an image when the client could capture it. A YouTube frame cannot
  // be captured cross-origin, so Gemini watches the clip instead and its
  // description grounds the explanation (SPEC.md §11).
  let videoAnchor: { blockId: string; quotedText: string } | null = null;
  let frameImage: Uint8Array | null = null;
  if (data.type === "EXPLAIN" && data.video) {
    videoAnchor = await videoAnchorFor(document.id, data.video.startTime, data.video.endTime);
    if (!videoAnchor) {
      return NextResponse.json({ error: t("api.noVideoBlock") }, { status: 400 });
    }
    if (data.video.frame) {
      frameImage = new Uint8Array(
        Buffer.from(data.video.frame.slice("data:image/jpeg;base64,".length), "base64"),
      );
      if (frameImage.length === 0) frameImage = null;
    }
    // A YouTube frame comes from the storyboard sheets, which are small. Gemini
    // watches the same clip at full resolution, so the model gets two
    // independent looks at the moment: the actual cropped frame and a
    // description of it. They corroborate each other.
    const asset = await db.videoAsset.findUnique({
      where: { documentId: document.id },
      select: { kind: true, youtubeId: true, mimeType: true },
    });
    const previewFrame = asset?.kind === "YOUTUBE";
    let frameDescription: string | undefined;
    if (previewFrame && asset?.youtubeId && process.env.GEMINI_API_KEY) {
      frameDescription = await describeYouTubeClip(
        asset.youtubeId,
        data.video.startTime,
        data.video.endTime,
        data.video.region ?? null,
        { userId: usageMeta.userId, feature: "describe" },
      ).catch((err) => {
        console.warn("[derive] clip description failed:", err);
        return undefined;
      });
    }
    const excerpt = timedBlocks
      .filter((b) => b.startTime! < data.video!.endTime && b.endTime! > data.video!.startTime)
      .map((b) => b.text)
      .join(" ");
    ctx.video = {
      timeRange: formatTimeRange(data.video.startTime, data.video.endTime),
      transcriptExcerpt: excerpt.length > 1500 ? `${excerpt.slice(0, 1499)}…` : excerpt,
      hasFrame: frameImage !== null,
      hasRegion: Boolean(data.video.region),
      previewFrame: previewFrame && frameImage !== null,
      frameDescription,
      audio: isAudioMime(asset?.mimeType ?? null),
    };
  }

  // EXPLAIN on a figure block: the model deciphers the visual. ANALYZE reads
  // a FIGURE or TABLE block (SPEC.md §4). Both take the anchored block with
  // its visual when one can be produced. An image figure attaches its image
  // bytes (fetched here — a failed fetch degrades to caption and context,
  // never fails the request); an SVG chart attaches its source; a PDF figure
  // attaches its rendered page; a video figure reads from caption and
  // context only.
  let figureImage: FigureImage | null = null;
  let analyzedBlock: { id: string; type: string; text: string } | null = null;
  if ((data.type === "ANALYZE" || data.type === "EXPLAIN") && anchor) {
    const anchoredBlock = await db.block.findUnique({
      where: { id: anchor.blockId },
      select: { type: true, html: true, text: true, page: true, region: true },
    });
    if (data.type === "ANALYZE") {
      if (!anchoredBlock || (anchoredBlock.type !== "FIGURE" && anchoredBlock.type !== "TABLE")) {
        return NextResponse.json({ error: t("api.analyzeNeedsFigureOrTable") }, { status: 400 });
      }
      analyzedBlock = { id: anchor.blockId, type: anchoredBlock.type, text: anchoredBlock.text };
      if (anchoredBlock.type === "TABLE") {
        // The markup carries the cells; a PDF table's page region rides along
        // so the model can check the markup against the print.
        const region = parseRegion(anchoredBlock.region);
        const image =
          anchoredBlock.page !== null && region
            ? await renderFigurePage(document.id, anchoredBlock.page, region)
            : null;
        figureImage = image;
        ctx.table = {
          html: (anchoredBlock.html ?? anchoredBlock.text).slice(0, 60_000),
          hasImage: image !== null,
        };
      }
    }
    const figure = figureContent(anchoredBlock);
    if (figure && anchoredBlock) {
      const visual = await figureVisual(figure, anchoredBlock, document.id, document.sourceUrl);
      figureImage = visual?.image ?? null;
      ctx.figure = {
        // The prompt must never claim an attachment that is not there: a
        // figure with an attached visual is an image figure; one without
        // degrades to a plain figure (unless it is SVG or video).
        kind: visual ? "image" : figure.kind === "image" ? "figure" : figure.kind,
        caption: figure.caption,
        svgSource: figure.svgSource,
        page: visual?.page ?? false,
      };
    }
  }

  // EXPLAIN on a handwritten page (SPEC.md §16): Highlight & ask. The server
  // renders the page and the circled part from the stored PDF and attaches
  // both — the page carries the context, the crop carries the circled spot.
  let pageAnchor: { blockId: string; quotedText: string; region: unknown; page: number | null } | null = null;
  const pageImages: { bytes: Uint8Array; mediaType: string }[] = [];
  // A region on an image of the document (lib/original/image-anchor.ts): the
  // image and the highlighted part go to the model, as a page's do.
  const imageSpot =
    data.type === "EXPLAIN" && data.page && data.page.page === undefined
      ? await imageAnchor(documentId, data.page.blockId)
      : null;
  if (data.type === "EXPLAIN" && data.page && imageSpot) {
    const image = await imageAnchorBytes(imageSpot, document.sourceUrl);
    if (!image) {
      return NextResponse.json({ error: t("api.blockNotInDocument") }, { status: 404 });
    }
    pageImages.push(image);
    const crop = await cropPageRegion(image.bytes, data.page.region);
    if (crop) pageImages.push({ bytes: crop, mediaType: "image/png" });
    pageAnchor = { blockId: imageSpot.blockId, quotedText: imageSpot.quotedText, region: data.page.region, page: null };
    ctx.page = { number: 0, image: true, hasCrop: crop !== null, question: data.page.question };
  } else if (data.type === "EXPLAIN" && data.page) {
    // The page's number: a PAGE block's, or the Original view's own (§30).
    let on: { blockId: string; number: number; original: boolean; quotedText: string; words: string } | null = null;
    if (data.page.page !== undefined) {
      const anchor = await originalAnchor(documentId, data.page.page, data.page.region);
      if (anchor) on = { blockId: anchor.blockId, number: anchor.page, original: true, quotedText: anchor.quotedText, words: anchor.words };
    } else {
      const row = await db.block.findUnique({
        where: { id: data.page.blockId },
        select: { id: true, documentId: true, type: true, page: true },
      });
      if (row && row.documentId === documentId && row.type === "PAGE" && row.page !== null) {
        on = { blockId: row.id, number: row.page, original: false, quotedText: pageBlockText(row.page), words: "" };
      }
    }
    if (!on) {
      return NextResponse.json({ error: t("api.blockNotInDocument") }, { status: 404 });
    }
    const pageBlock = { page: on.number };
    // The stored PDF, read by name here alone (lib/db.ts omits it by default).
    const stored = await db.document.findUnique({ where: { id: documentId }, select: { fileData: true } });
    if (!stored?.fileData) {
      return NextResponse.json({ error: t("api.noStoredPdf") }, { status: 400 });
    }
    const pageImage = await renderPdfPage(new Uint8Array(stored.fileData), pageBlock.page);
    // The crop keeps the region's own shape, and the page shows where it is.
    const crop = await cropPageRegion(pageImage, data.page.region, { mask: true, haze: on.original ? HAZE_CORE : 1 });
    pageImages.push({ bytes: crop ? await outlinePageRegion(pageImage, data.page.region) : pageImage, mediaType: "image/png" });
    if (crop) pageImages.push({ bytes: crop, mediaType: "image/png" });
    pageAnchor = {
      blockId: on.blockId,
      quotedText: on.quotedText,
      region: data.page.region,
      page: on.original ? on.number : null,
    };
    ctx.page = {
      number: pageBlock.page,
      original: on.original,
      hasCrop: crop !== null,
      words: on.words,
      question: data.page.question,
    };
  }

  // EXPLAIN answers confusions and ANALYZE links a figure or table to the
  // rest of the project, so both see the corpus: related passages from the
  // other documents, the reader's notes, and their annotations. Its own
  // system message after the cached prefix, so the prefix cache holds. The
  // whole block's text scores the related passages for ANALYZE: a table
  // selection alone is a few cells.
  const corpus = explainCorpus
    ? await explainCorpus
    : data.type === "EXPLAIN" || data.type === "ANALYZE"
      ? await corpusSection(
          data.notebookId,
          documentId,
          analyzedBlock?.text || (anchored?.anchoredText ?? ""),
        )
      : null;
  ctx.corpus = corpus !== null;

  // 2. Template by type. The document is the cached prefix, byte-identical for every
  // derivation on this document (SPEC.md §2).
  const attachedImages: { bytes: Uint8Array; mediaType: string }[] = figureImage
    ? [{ bytes: figureImage.bytes, mediaType: figureImage.mediaType }]
    : frameImage
      ? [{ bytes: frameImage, mediaType: "image/jpeg" }]
      : pageImages;
  // EXPLAIN on a text selection carries the figures near it (nearbyFigures):
  // a passage that says "the following diagram" is explained with that
  // diagram seen.
  if (data.type === "EXPLAIN" && attachedImages.length === 0 && !ctx.figure && !ctx.table && passage.length > 0) {
    const near = await nearbyFigures(document.blocks, passage.map((s) => s.blockId), document.id, document.sourceUrl);
    if (near) {
      attachedImages.push(...near.images);
      ctx.nearbyFigures = near.lines;
    }
  }
  // The feature's model (lib/feature-models.ts) at the feature's effort. A
  // call with an image goes to the vision feature's model (SPEC.md §2): the
  // default, GLM 5.3, takes text alone. An SVG chart goes to the svg-chart
  // feature's model, which reads the source whole (lib/derive/svg-chart.ts).
  const svgChart = ctx.figure?.kind === "svg" ? await svgChartCall() : null;
  // Web access (SPEC.md §7): an explanation, an analysis, or an answer about
  // a range may search the web, as the assistant does — the same search, the
  // same rules (WEB_LINES): Gemini with Google Search (lib/web-search.ts). A
  // call with an image or an SVG chart goes to the model that reads it,
  // without the web.
  const web =
    (data.web ?? true) &&
    (data.type === "EXPLAIN" || data.type === "ANALYZE" || data.type === "ASK") &&
    attachedImages.length === 0 &&
    !svgChart;
  ctx.web = web;
  const webTurn = web ? await webCall(DERIVATION_EFFORT[data.type]) : null;
  const chat =
    svgChart ??
    webTurn?.call ??
    (await featureCall(attachedImages.length > 0 ? "vision" : derivationFeature(data.type), DERIVATION_EFFORT[data.type]));
  usageMeta.model = chat.modelId;
  const messages: ModelMessage[] = [
    {
      role: "system",
      content: documentPrefix(document.title, document.blocks, document.references, pageNames(document)),
    },
    ...(corpus
      ? [
          {
            role: "system" as const,
            content: corpus,
          },
        ]
      : []),
    attachedImages.length > 0
      ? {
          role: "user",
          content: [
            { type: "text", text: template(ctx) },
            ...attachedImages.map((i) => ({
              type: "file" as const,
              data: i.bytes,
              mediaType: i.mediaType,
            })),
          ],
        }
      : { role: "user", content: template(ctx) },
  ];
  // VISUALIZE (SPEC.md §20, Unitos Ultra): two JSON calls on Claude at its
  // highest effort. The model judges first; when it is certain a picture
  // carries the passage's core idea it draws one, and the server lays it out
  // (diagram) or reduces it (picture, animation). Then the check reads the
  // finished picture back and keeps it, replaces it, or withdraws it — the
  // pass that drew it never sees it. What stands is stored as an SVG
  // ImageAsset, and one annotation lands on the selection whose markdown
  // points at it. When the model is not certain, or the check withdraws the
  // picture, the run answers unsure with the reason and persists nothing:
  // the card says the picture may not be accurate and asks the reader to
  // confirm. A confirmed run (data.confirm) draws the best picture anyway,
  // the check never withdraws it, and the caption carries "May not be
  // accurate." when the model is still not certain. Runs behind the
  // heartbeat stream, inside a time budget: each call aborts at the
  // deadline, so the run answers before the host ends the function, and
  // the check starts only with time left for it.
  if (data.type === "VISUALIZE" && anchor) {
    const deadline = startedAt + maxDuration * 1000 - VISUALIZE_DEADLINE_MARGIN_MS;
    const timeLeft = () => deadline - Date.now();
    const callSignal = () => AbortSignal.any([req.signal, AbortSignal.timeout(Math.max(1, timeLeft()))]);
    return heartbeatResponse(
      req,
      t,
      async () => {
        const visualCall = await featureCall("visualize", VISUALIZE_EFFORT);
        const visualModel = visualCall.model;
        const visualUsage = { ...usageMeta, model: visualCall.modelId };
        const result = await callForJson({
          model: visualModel,
          messages,
          maxOutputTokens: MAX_OUTPUT_TOKENS.VISUALIZE,
          providerOptions: visualCall.providerOptions,
          // Confirmed: a null visual fails validation, so the model is asked
          // again for the picture it owes.
          schema: ctx.confirmed ? visualizeOutputSchema.extend({ visual: visualSchema }) : visualizeOutputSchema,
          label: "VISUALIZE",
          usage: visualUsage,
          abortSignal: callSignal(),
        });
        if (!result.ok) {
          if (timeLeft() <= 0 && !req.signal.aborted) throw new ReaderLine(t("api.visualizeOutOfTime"));
          throw new DeriveFailure(result.error);
        }
        const { judgment, visual: drawn } = result.data;
        if (!drawn || (!judgment.certain && !ctx.confirmed)) {
          return { ok: true, unsure: true, reason: judgment.reason.trim() };
        }
        const unsure = !judgment.certain;
        const first = await renderVisual(drawn);
        if ("error" in first) {
          throw new DeriveFailure(`picture not drawn: ${first.error}`);
        }
        let visual = drawn;
        let rendered = first;
        // The check. A failed check leaves the picture as drawn: the draft is
        // the work, and losing it to a second call that did not answer would
        // be the worse outcome. A simulation is checked on its spec — its
        // frames are the server's, and too long to read back.
        const simulation = drawn.kind === "simulation";
        const checkFits = simulation || rendered.svg.length <= VISUALIZE_CHECK_MAX_SVG;
        if (VISUALIZE_CHECK && checkFits && timeLeft() < VISUALIZE_CHECK_MIN_MS) {
          console.warn(`[derive] VISUALIZE:check skipped: ${Math.round(timeLeft() / 1000)} s left; the picture stands`);
        }
        if (VISUALIZE_CHECK && checkFits && timeLeft() >= VISUALIZE_CHECK_MIN_MS) {
          const checked = await callForJson({
            model: visualModel,
            // The document prefix again, so the cache holds; the draft is
            // not repeated — the picture below is what it came to.
            messages: [
              ...messages,
              {
                role: "user",
                content: visualizeCheckPrompt({
                  lang: ctx.lang,
                  passage: ctx.anchoredText,
                  kind: drawn.kind,
                  caption: drawn.caption.trim(),
                  spec: drawn.diagram
                    ? JSON.stringify(drawn.diagram)
                    : drawn.simulation
                      ? JSON.stringify(drawn.simulation)
                      : null,
                  svg: simulation ? null : rendered.svg,
                  confirmed: ctx.confirmed === true,
                }),
              },
            ],
            maxOutputTokens: MAX_OUTPUT_TOKENS.VISUALIZE,
            providerOptions: visualCall.providerOptions,
            schema: visualizeCheckSchema,
            label: "VISUALIZE:check",
            usage: visualUsage,
            // At the deadline the check fails, and the picture stands as drawn.
            abortSignal: callSignal(),
          });
          if (checked.ok && !checked.data.keep) {
            if (!checked.data.visual) {
              if (!ctx.confirmed) return { ok: true, unsure: true, reason: checked.data.reason.trim() };
              // Confirmed: the reader asked for the picture; it stands as drawn.
              console.warn("[derive] VISUALIZE:check withdrew a confirmed picture; it stands:", checked.data.reason);
            } else {
            const again = await renderVisual(checked.data.visual);
            // A replacement that does not render is no replacement: the
            // picture that already rendered stands.
            if (!("error" in again)) {
              visual = checked.data.visual;
              rendered = again;
            } else {
              console.warn("[derive] VISUALIZE:check replacement not rendered:", again.error);
            }
            }
          } else if (!checked.ok) {
            console.warn("[derive] VISUALIZE:check failed; the picture stands:", checked.error);
          }
        }
        const bytes = new TextEncoder().encode(rendered.svg);
        const image = await db.imageAsset.create({
          data: { mimeType: "image/svg+xml", size: bytes.length, data: bytes, userId: user.id },
          select: { id: true },
        });
        const content = visualizationMarkdown(image.id, visual.caption.trim(), unsure ? t("api.visualizeMayBeInaccurate") : null);
        const section = await annotationsSection(data.notebookId);
        const count = await db.note.count({ where: { sectionId: section.id } });
        const note = await db.note.create({
          data: {
            sectionId: section.id,
            content,
            status: "ACCEPTED",
            derivationType: "VISUALIZE",
            createdById: user.id,
            order: count,
            sources: { create: passageSources(documentId, passage) },
            ...keptTurns,
          },
        });
        await bumpNotebook(data.notebookId);
        return { ok: true, noteId: note.id, kind: visual.kind, caption: visual.caption.trim(), content, unsure };
      },
      "derive VISUALIZE",
    );
  }

  const model = chat.model;
  const maxOutputTokens = MAX_OUTPUT_TOKENS[data.type];
  const providerOptions = chat.providerOptions;

  // 3 + 4. Stream or collect, then route by destination.
  // EXPLAIN, SIMPLIFY, ANALYZE, SUMMARIZE, ASK, and DEFINE stream text.
  // SALIENCE and DISTILL return validated JSON. DEFINE's destination is the
  // toolbar under the Define row: the stream is the whole of it, and nothing
  // persists.
  if (
    data.type === "EXPLAIN" ||
    data.type === "SIMPLIFY" ||
    data.type === "ANALYZE" ||
    data.type === "SUMMARIZE" ||
    data.type === "ASK" ||
    data.type === "DEFINE"
  ) {
    const searchUsd = webTurn?.searchUsd ?? 0;
    const pages = new WebSources();
    // The stream on one model: the call's own, or the fallback's when the
    // first failed before any text came (below).
    // carry: the call continues a turn the call before left open
    // (lib/derive/paused-turn.ts).
    const startStream = (call: ModelCall, withWeb = true, streamMessages: ModelMessage[] = messages, carry?: Carry) => {
      usageMeta.model = call.modelId;
      return streamText({
        model: call.model,
        maxOutputTokens,
        providerOptions: carriedOptions(call.providerOptions, carry),
        headers: gatewayHeaders(usageMeta),
        allowSystemInMessages: true,
        messages: carry ? [...streamMessages, ...carry.messages] : streamMessages,
        ...(webTurn && withWeb
          ? {
              tools: webTurn.tools,
              stopWhen: isStepCount(WEB_SEARCH_MAX_USES + 1),
              ...(carry?.answerNow ? { toolChoice: "none" as const } : {}),
            }
          : {}),
        // Stop aborts the model call too (SPEC.md §6), not just the response.
        abortSignal: req.signal,
        // Stopped: the steps that finished were billed, so they are recorded.
        // A step cut off mid-answer reports no usage at all.
        onAbort: ({ steps }) => {
          const tokens = steps.reduce<TokenCounts>((sum, step) => addTokens(sum, sdkTokens(step.usage)), {});
          const searches = steps.reduce((sum, step) => sum + step.toolCalls.length, 0);
          recordUsage(usageMeta, tokens, searches > 0 ? computeCostUsd(usageMeta.model, tokens) + searches * searchUsd : undefined);
        },
        onEnd: async ({ text, usage, steps }) => {
          console.log(
            `[derive] ${data.type} cacheRead=${usage.inputTokenDetails.cacheReadTokens ?? 0} ` +
              `cacheWrite=${usage.inputTokenDetails.cacheWriteTokens ?? 0} ` +
              `output=${usage.outputTokens ?? 0}`,
          );
          const tokens = sdkTokens(usage);
          const searches = steps.reduce((sum, step) => sum + step.toolCalls.length, 0);
          recordUsage(usageMeta, tokens, searches > 0 ? computeCostUsd(usageMeta.model, tokens) + searches * searchUsd : undefined);
          // SUMMARIZE persists per notebook+document+depth, so reopening the
          // Summary tab does not re-pay tokens. Regenerate overwrites the depth.
          if (data.type === "SUMMARIZE" && text.trim()) {
            const where = {
              notebookId_documentId: { notebookId: data.notebookId, documentId: documentId },
            };
            const nd = await db.notebookDocument.findUnique({ where, select: { summaries: true } });
            const current = (nd?.summaries ?? {}) as SummaryLevels;
            await db.notebookDocument.update({
              where,
              data: { summaries: { ...current, [depth]: text } },
            });
            await bumpNotebook(data.notebookId);
            void checkOutput({
              tool: "summarize",
              input: `${document.title} · ${depth}`,
              output: text,
              lang: await currentLang(),
              userId: user.id,
              notebookId: data.notebookId,
              documentId,
            });
          }
        },
        onError: (err) => {
          console.error("[derive] stream error:", err);
        },
      });
    };
    const result = startStream(chat);
    // The stream commits HTTP 200 when it opens, so a failure after that
    // reports in-band: the stream ends with STREAM_ERROR_TOKEN + the reason,
    // and the client shows it (lib/derive/text-stream.ts: heartbeat spaces
    // while the model reasons, the real reason on failure). A failed stream
    // persists nothing.
    // EXPLAIN, SIMPLIFY, and ANALYZE persist in the hidden Annotations section before
    // the stream closes, then the stream ends with STREAM_NOTE_TOKEN + the
    // note id: the client's refresh always finds the stored mark, and the
    // card can delete its annotation in place.
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // A closed stream takes nothing more: the heartbeat runs on a timer,
        // and a throw there would take the process down.
        const send = (chunk: string) => {
          if (cancelled) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cancelled = true;
          }
        };
        let text = "";
        let failure: unknown = null;
        // Whether any of the answer reached the reader (the heartbeat's
        // spaces do not count).
        let sent = 0;
        const sendCounted = (chunk: string) => {
          if (chunk.trim() !== "") sent += chunk.length;
          send(chunk);
        };
        try {
          text = await streamTextTo(result, sendCounted, {
            t,
            onPart: (part) => pages.read(part),
            // A web turn the call left open runs on (lib/derive/paused-turn.ts).
            ...(webTurn ? { resume: (carry: Carry) => startStream(chat, true, messages, carry) } : {}),
          });
          // The pages the search read, under the answer, kept with it
          // (lib/web-search.ts).
          const sources = pages.section(text, t("assistant.webSources"), (code) => t("assistant.webSearchError", { code }));
          if (sources) {
            send(sources);
            text += sources;
          }
        } catch (err) {
          failure = err;
        }
        // The model failed before any text came (a provider's outage, its
        // balance spent): the call runs again on the fallback model, once
        // (lib/feature-models.ts fallbackCall). With web search on, the
        // search is the model's provider's, so the call stays on its model.
        // The web turn failed before any text came (the search refused, the
        // model refused the tool): the answer runs again without the web, on
        // the tool's own model, under one line that says the search failed
        // and why.
        if (failure !== null && !req.signal.aborted && sent === 0 && web) {
          const reason = modelErrorMessage(failure);
          console.error(`[derive stream] ${data.type} web turn failed, running without the web:`, reason);
          failure = null;
          const note = `${t("assistant.webFailed", { reason })}\n\n`;
          // The tool's own model first, then a fallback model with a key.
          const own = await featureCall(derivationFeature(data.type), DERIVATION_EFFORT[data.type]);
          const plainCalls = [own, ...(await retryCalls(own.modelId, DERIVATION_EFFORT[data.type], false, false)).map((r) => r.call)];
          for (const plain of plainCalls) {
            let head = note;
            const sendAfterHead = (chunk: string) => {
              if (head && chunk.trim()) {
                sendCounted(head);
                head = "";
              }
              sendCounted(chunk);
            };
            try {
              text = note + (await streamTextTo(startStream(plain, false, [...messages, NO_WEB_MESSAGE]), sendAfterHead, { t }));
              failure = null;
              break;
            } catch (err) {
              failure = err;
              if (req.signal.aborted || sent > 0) break;
            }
          }
        }
        if (failure !== null && !req.signal.aborted && sent === 0 && !web) {
          const fallback = await fallbackCall(chat.modelId, DERIVATION_EFFORT[data.type], attachedImages.length > 0);
          if (fallback) {
            console.error(`[derive stream] ${chat.modelId} failed, running again on ${fallback.modelId}:`, modelErrorMessage(failure));
            failure = null;
            try {
              text = await streamTextTo(startStream(fallback), send, { t });
            } catch (err) {
              failure = err;
            }
          }
        }
        if (failure !== null) {
          // Stopped by the reader: nobody is listening, and nothing persists.
          if (req.signal.aborted) return;
          try {
            // The plain line for the reader; the reason goes to the log.
            send(`${STREAM_ERROR_TOKEN}${failureLine(t, failure, "derive stream")}`);
            controller.close();
          } catch {
            // The reader left before the reason could be sent.
          }
          return;
        }
        if (
          (data.type === "EXPLAIN" || data.type === "SIMPLIFY" || data.type === "ANALYZE") &&
          anchor &&
          text.trim()
        ) {
          try {
            const block = blockById.get(anchor.blockId);
            if (block) {
              const section = await annotationsSection(data.notebookId);
              const count = await db.note.count({ where: { sectionId: section.id } });
              const note = await db.note.create({
                data: {
                  sectionId: section.id,
                  content: text,
                  status: "ACCEPTED",
                  derivationType: data.type,
                  createdById: user.id,
                  order: count,
                  // One source per segment: the marks cover the whole passage.
                  sources: { create: passageSources(documentId, passage) },
                  ...keptTurns,
                },
              });
              await bumpNotebook(data.notebookId);
              send(`${STREAM_NOTE_TOKEN}${note.id}`);
              // The check (SPEC.md §25): the rewrite against its rubric on
              // Jev, after the reader has it; a weak one is flagged.
              if (data.type === "SIMPLIFY") {
                void checkOutput({
                  tool: "simplify",
                  input: data.anchor?.quotedText ?? "",
                  output: text,
                  lang: await currentLang(),
                  userId: user.id,
                  notebookId: data.notebookId,
                  documentId,
                  noteId: note.id,
                });
              }
            }
          } catch (err) {
            console.error("[derive] annotation save failed:", err);
            send(`${STREAM_ERROR_TOKEN}${t("api.annotationNotSaved")}`);
          }
        }
        // A video EXPLAIN persists with its time anchor, so the explained
        // moment joins the overlay and Visual (SPEC.md §11).
        if (data.type === "EXPLAIN" && data.video && videoAnchor && text.trim()) {
          try {
            const section = await annotationsSection(data.notebookId);
            const count = await db.note.count({ where: { sectionId: section.id } });
            const note = await db.note.create({
              data: {
                sectionId: section.id,
                content: text,
                status: "ACCEPTED",
                derivationType: "EXPLAIN",
                createdById: user.id,
                order: count,
                sources: {
                  create: {
                    documentId: documentId,
                    blockId: videoAnchor.blockId,
                    startOffset: 0,
                    endOffset: 0,
                    quotedText: videoAnchor.quotedText,
                    prefix: "",
                    suffix: "",
                    startTime: data.video.startTime,
                    endTime: data.video.endTime,
                    region: data.video.region,
                  },
                },
              },
            });
            await bumpNotebook(data.notebookId);
            send(`${STREAM_NOTE_TOKEN}${note.id}`);
          } catch (err) {
            console.error("[derive] annotation save failed:", err);
            send(`${STREAM_ERROR_TOKEN}${t("api.annotationNotSaved")}`);
          }
        }
        // A page EXPLAIN persists with its page anchor, so the circled spot
        // stays marked on the page (SPEC.md §16).
        if (data.type === "EXPLAIN" && data.page && pageAnchor && text.trim()) {
          try {
            const section = await annotationsSection(data.notebookId);
            const count = await db.note.count({ where: { sectionId: section.id } });
            const note = await db.note.create({
              data: {
                sectionId: section.id,
                content: text,
                status: "ACCEPTED",
                derivationType: "EXPLAIN",
                createdById: user.id,
                order: count,
                sources: {
                  create: {
                    documentId: documentId,
                    blockId: pageAnchor.blockId,
                    startOffset: 0,
                    endOffset: 0,
                    quotedText: pageAnchor.quotedText,
                    prefix: "",
                    suffix: "",
                    region: pageAnchor.region as object,
                    page: pageAnchor.page,
                  },
                },
              },
            });
            await bumpNotebook(data.notebookId);
            send(`${STREAM_NOTE_TOKEN}${note.id}`);
          } catch (err) {
            console.error("[derive] annotation save failed:", err);
            send(`${STREAM_ERROR_TOKEN}${t("api.annotationNotSaved")}`);
          }
        }
        if (!cancelled) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // FIND: matches reference transcript blocks; resolve them to time ranges.
  // Renders as seekable cards — never persisted without the user (SPEC.md §11).
  if (data.type === "FIND") {
    const result = await callForJson({
      model,
      messages,
      maxOutputTokens,
      providerOptions,
      schema: findOutputSchema,
      label: "FIND",
      usage: usageMeta,
      abortSignal: req.signal,
    });
    if (!result.ok) {
      return NextResponse.json({ error: t("api.findFailed", { reason: result.error }) }, { status: 422 });
    }
    const timedById = new Map(timedBlocks.map((b) => [b.id, b]));
    const matches: VideoFindMatch[] = [];
    for (const match of result.data.matches) {
      const blocks = match.blockIds
        .map((id) => timedById.get(id))
        .filter((b) => b !== undefined);
      if (blocks.length === 0) continue;
      const text = blocks.map((b) => b.text).join(" ");
      matches.push({
        startTime: Math.min(...blocks.map((b) => b.startTime!)),
        endTime: Math.max(...blocks.map((b) => b.endTime!)),
        explanation: match.explanation,
        quotedText: text.length > 240 ? `${text.slice(0, 239)}…` : text,
        blockIds: blocks.map((b) => b.id),
      });
    }
    return NextResponse.json({ ok: true, matches });
  }

  if (data.type === "SALIENCE") {
    const result = await callForJson({
      model,
      messages,
      maxOutputTokens,
      providerOptions,
      schema: salienceOutputSchema,
      label: "SALIENCE",
      usage: usageMeta,
      abortSignal: req.signal,
    });
    if (!result.ok) {
      return NextResponse.json({ error: t("api.salienceFailed", { reason: result.error }) }, { status: 422 });
    }
    const spans = result.data.spans
      .map((s) => resolveSpan(s, blockById))
      .filter((s) => s !== null);
    if (spans.length === 0) {
      return NextResponse.json({ error: t("api.salienceNoSpans") }, { status: 422 });
    }
    await db.notebookDocument.update({
      where: {
        notebookId_documentId: { notebookId: data.notebookId, documentId: documentId },
      },
      data: { salience: spans },
    });
    await bumpNotebook(data.notebookId);
    return NextResponse.json({ ok: true, spanCount: spans.length });
  }

  // FORMALIZE: the transcript rewritten (SPEC.md §11). format article stores
  // {title, markdown} on the attachment and renders under the transcript —
  // Regenerate overwrites, like summaries. format notes lands one PENDING note
  // per topic, each with a time source resolved from the topic's transcript
  // blocks — nothing enters notes without the user (SPEC.md §1). The model
  // call holds the connection for minutes on a long transcript, so the
  // response streams heartbeat spaces and ends with the payload JSON or
  // STREAM_ERROR_TOKEN + the reason, the DISTILL pattern.
  if (data.type === "FORMALIZE") {
    const format = data.format!;
    const formalizeEncoder = new TextEncoder();
    let formalizeCancelled = false;
    let formalizeHeartbeat: ReturnType<typeof setInterval> | null = null;
    const formalizeStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) => {
          if (!formalizeCancelled) controller.enqueue(formalizeEncoder.encode(text));
        };
        formalizeHeartbeat = setInterval(() => send(" "), 5_000);
        const fail = (message: string) => send(`${STREAM_ERROR_TOKEN}${message}`);
        try {
          if (format === "article") {
            const result = await callForJson({
              model,
              messages,
              maxOutputTokens,
              providerOptions,
              schema: formalizeArticleSchema,
              label: "FORMALIZE:article",
              usage: usageMeta,
              abortSignal: req.signal,
            });
            if (formalizeCancelled || req.signal.aborted) return;
            if (!result.ok) {
              fail(failureLine(t, result.error, "derive FORMALIZE"));
              return;
            }
            const article: FormalizedArticle = {
              title: result.data.title.trim(),
              markdown: result.data.markdown.trim(),
              createdAt: new Date().toISOString(),
              createdById: user.id,
            };
            // The article becomes a document in the corpus (SPEC.md §11):
            // parsed into blocks so every reader tool works on it. Regenerate
            // rewrites the same document — its id carries over from the stored
            // article.
            const attachment = await db.notebookDocument.findUnique({
              where: {
                notebookId_documentId: { notebookId: data.notebookId, documentId: documentId },
              },
              select: { formalized: true },
            });
            const previous = formalizedArticle(attachment?.formalized ?? null);
            article.documentId = await materializeArticle(data.notebookId, {
              ...article,
              documentId: previous?.documentId,
            });
            await db.notebookDocument.update({
              where: {
                notebookId_documentId: { notebookId: data.notebookId, documentId: documentId },
              },
              data: { formalized: { article } },
            });
            await bumpNotebook(data.notebookId);
            send(JSON.stringify({ ok: true, article }));
            return;
          }

          const result = await callForJson({
            model,
            messages,
            maxOutputTokens,
            providerOptions,
            schema: formalizeNotesSchema,
            label: "FORMALIZE:notes",
            usage: usageMeta,
            abortSignal: req.signal,
          });
          if (formalizeCancelled || req.signal.aborted) return;
          if (!result.ok) {
            fail(failureLine(t, result.error, "derive FORMALIZE"));
            return;
          }
          // Where the notes land: the requested section, else the first
          // visible section, else a new "Notes" section.
          const section = await landingSection(
            data.notebookId,
            data.sectionId,
            t("reader.defaultSectionTitle"),
          );
          // Every note cites its span of the recording: the topic's blocks
          // give the time range; a topic with no resolvable blocks anchors to
          // the whole recording on the VIDEO block.
          const timedById = new Map(timedBlocks.map((b) => [b.id, b]));
          const videoBlock = document.blocks.find((b) => b.type === "VIDEO") ?? null;
          const lastEnd = Math.max(...timedBlocks.map((b) => b.endTime!));
          let order = await db.note.count({ where: { sectionId: section.id } });
          let noteCount = 0;
          for (const topic of result.data.topics) {
            const blocks = topic.blockIds
              .map((id) => timedById.get(id))
              .filter((b) => b !== undefined);
            const anchorBlock = blocks[0] ?? videoBlock;
            if (!anchorBlock) continue;
            const startTime = blocks.length > 0 ? Math.min(...blocks.map((b) => b.startTime!)) : 0;
            const endTime = blocks.length > 0 ? Math.max(...blocks.map((b) => b.endTime!)) : lastEnd;
            const excerpt = blocks.map((b) => b.text).join(" ").trim();
            const quotedText =
              excerpt.length > 240
                ? `${excerpt.slice(0, 239)}…`
                : excerpt || formatTimeRange(startTime, endTime);
            await db.note.create({
              data: {
                sectionId: section.id,
                content: `**${topic.heading.trim()}**\n\n${topic.bullets.map((b) => `- ${b.trim()}`).join("\n")}`,
                status: "PENDING",
                derivationType: "FORMALIZE",
                createdById: user.id,
                documentId,
                order: order++,
                sources: {
                  create: {
                    documentId: documentId,
                    blockId: anchorBlock.id,
                    startOffset: 0,
                    endOffset: 0,
                    quotedText,
                    prefix: "",
                    suffix: "",
                    startTime,
                    endTime,
                  },
                },
              },
            });
            noteCount++;
          }
          if (noteCount === 0) {
            fail(t("api.formalizeNoTopics"));
            return;
          }
          await bumpNotebook(data.notebookId);
          send(JSON.stringify({ ok: true, noteCount, sectionTitle: section.title }));
        } catch (err) {
          if (!formalizeCancelled && !req.signal.aborted) {
            console.error("[derive] FORMALIZE failed:", err);
            fail(failureLine(t, err, "derive FORMALIZE"));
          }
        } finally {
          if (formalizeHeartbeat) clearInterval(formalizeHeartbeat);
          if (!formalizeCancelled) controller.close();
        }
      },
      cancel() {
        formalizeCancelled = true;
        if (formalizeHeartbeat) clearInterval(formalizeHeartbeat);
      },
    });
    return new Response(formalizeStream, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // DISTILL: question → the quotes that answer it. Every span resolves against
  // the real block text (clamped, dropped when empty) before anything persists,
  // so the page always shows verbatim article text. The distillation stores on
  // the attachment, newest first; quotes only reach notes through the page's
  // "Add to notes", which lands them PENDING (SPEC.md §1).
  // The model call holds one connection for minutes, and a silent connection
  // dies at idle proxies — the client sees "Failed to fetch". So the response
  // streams a heartbeat space while the model works, then ends with the
  // payload: the distillation JSON, or STREAM_ERROR_TOKEN + the reason
  // (the same in-band pattern the text streams use).
  // Cancel aborts the request: the model call stops with it, and a cancelled
  // run never persists — the reader edits the question and runs again.
  const encoder = new TextEncoder();
  let cancelled = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (!cancelled) controller.enqueue(encoder.encode(text));
      };
      heartbeat = setInterval(() => send(" "), 5_000);
      const fail = (message: string) => send(`${STREAM_ERROR_TOKEN}${message}`);
      const stage = (key: string) => {
        if (data.progress) send(stageToken(key));
      };
      // The run's clock (DISTILL_DEADLINE_MS): past it the reader is told
      // so, never left with a stream that ended empty. A second attempt the
      // clock cuts keeps the first attempt's quotes.
      const deadline = AbortSignal.timeout(DISTILL_DEADLINE_MS);
      try {
        // The check (SPEC.md §25): the quotes against Extract's rubric on
        // Jev. A run that fails DISTILL_RETRY_FAILS criteria or more runs
        // once again; the run with fewer failures is kept, and a kept run
        // that still fails is flagged for the loop.
        const orderByBlock = new Map(document.blocks.map((b, i) => [b.id, i]));
        type ResolvedQuote = NonNullable<ReturnType<typeof resolveSpan>> & { caption: string };
        const question = data.question!.trim();
        const lang = await currentLang();
        let best: { quotes: ResolvedQuote[]; failed: string[] } | null = null;
        for (let attempt = 0; attempt < DISTILL_CHECK_ATTEMPTS; attempt++) {
          if (attempt > 0) stage("read");
          const result = await callForJson({
            model,
            messages,
            maxOutputTokens,
            providerOptions,
            schema: distillOutputSchema,
            label: "DISTILL",
            usage: usageMeta,
            abortSignal: AbortSignal.any([req.signal, deadline]),
          });
          if (cancelled || req.signal.aborted) return;
          if (!result.ok) {
            if (best) break;
            fail(deadline.aborted ? t("api.distillTimedOut") : failureLine(t, result.error, "derive DISTILL"));
            return;
          }
          const resolved: ResolvedQuote[] = result.data.quotes
            .map((q) => {
              const span = resolveSpan(q, blockById);
              return span ? { ...span, caption: q.caption } : null;
            })
            .filter((q): q is ResolvedQuote => q !== null)
            .sort(
              (a, b) =>
                (orderByBlock.get(a.blockId) ?? 0) - (orderByBlock.get(b.blockId) ?? 0) ||
                a.start - b.start,
            );
          if (resolved.length === 0) {
            if (best) break;
            console.error(
              "[derive] DISTILL resolved no quotes:",
              JSON.stringify(result.data.quotes.map((q) => ({ blockId: q.blockId, start: q.start, end: q.end, quote: q.quote?.slice(0, 80) }))),
            );
            fail(t("api.distillNoQuotes"));
            return;
          }
          stage("check");
          const check = await checkOutput({
            tool: "distill",
            input: question,
            output: quotesAsText(resolved),
            lang,
            userId: user.id,
            notebookId: data.notebookId,
            documentId,
            record: false,
          });
          const failed = check?.failed ?? [];
          if (!best || failed.length < best.failed.length) best = { quotes: resolved, failed };
          if (!check || failed.length < DISTILL_RETRY_FAILS) break;
        }
        if (!best) return;
        const quotes = best.quotes;
        if (best.failed.length > 0) {
          void flagOutput({
            tool: "distill",
            input: question,
            output: quotesAsText(quotes),
            lang,
            userId: user.id,
            notebookId: data.notebookId,
            documentId,
            failed: best.failed,
          });
        }
        const distillation: Distillation = {
          id: crypto.randomUUID(),
          question: data.question!.trim(),
          createdAt: new Date().toISOString(),
          createdById: user.id,
          quotes: quotes.map((q) => ({
            blockId: q.blockId,
            start: q.start,
            end: q.end,
            quotedText: q.quotedText,
            prefix: q.prefix,
            suffix: q.suffix,
            caption: q.caption,
          })),
        };
        if (cancelled || req.signal.aborted) return;
        stage("save");
        if (replaced) distillation.regenerations = (replaced.regenerations ?? 0) + 1;
        await db.notebookDocument.update({
          where: {
            notebookId_documentId: { notebookId: data.notebookId, documentId: documentId },
          },
          data: {
            // Keep the newest 20; the page deletes the rest. The replaced
            // extraction goes with the new one's arrival.
            distillations: [
              distillation,
              ...distillationList(attachment.distillations).filter((d) => d.id !== data.replaceId),
            ].slice(0, 20),
          },
        });
        await bumpNotebook(data.notebookId);
        send(JSON.stringify({ ok: true, distillation }));
      } catch (err) {
        if (!cancelled && !req.signal.aborted) {
          console.error("[derive] DISTILL failed:", err);
          fail(deadline.aborted ? t("api.distillTimedOut") : failureLine(t, err, "derive DISTILL"));
        }
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
      if (heartbeat) clearInterval(heartbeat);
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// The turns of the annotation a Regenerate replaces (SPEC.md §4, §21): read
// only from an annotation of this project on this document, so a run never
// reaches another project's notes. The replaced annotation itself is left as
// it is; the reader deletes it once the new one is stored, and History keeps
// it.
async function carriedConversation(
  noteId: string,
  notebookId: string,
  documentId: string,
): Promise<Prisma.InputJsonValue | null> {
  const note = await db.note.findUnique({
    where: { id: noteId },
    select: {
      conversation: true,
      section: { select: { notebookId: true } },
      sources: { where: { documentId }, select: { id: true }, take: 1 },
    },
  });
  if (!note || note.section.notebookId !== notebookId || note.sources.length === 0) return null;
  if (!Array.isArray(note.conversation) || note.conversation.length === 0) return null;
  return note.conversation as Prisma.InputJsonValue;
}
