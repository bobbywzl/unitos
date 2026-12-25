import { z } from "zod";
import { bumpNotebook } from "@/lib/collab";
import { db } from "@/lib/db";
import { SIMILAR_LINKS_EFFORT, SIMILAR_LINKS_MAX_OUTPUT_TOKENS, STITCH_WHOLE_THRESHOLD } from "@/lib/derive/config";
import { loadProfile } from "@/lib/derive/context";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { copyOf } from "@/lib/graph/link-pick";
import {
  loadDocuments,
  pickBlocks,
  readingOf,
  resolveQuote,
  selectedSystem,
  wholeSystem,
} from "@/lib/graph/stitch";
import type { Lang } from "@/lib/i18n/config";
import { similarLinksPrompt } from "@/lib/prompts/similar-links";
import type { UsageMeta } from "@/lib/usage";

// Similar links (SPEC.md §13): when a reader makes a link, one small run
// reads the project's other documents for passages that make the same point
// as the link, and stores each as a recommended link from one of the link's
// own two passages (DocLink.similarToId names the link). The graph says how
// many were found. A link gets one run (DocLink.similarAt), an account gets
// SIMILAR_RUNS_PER_DAY runs in 24 hours, and a run reads the documents the
// way a Stitch command does: whole under STITCH_WHOLE_THRESHOLD, else the
// blocks the reading passes pick from the skeletons. The run reads this
// project only. Nothing of the link the reader made changes but similarAt,
// and nothing paints in the text until the reader accepts a similar link.

/** The similar links one link may propose. */
export const SIMILAR_LINKS_MAX = 3;
/** The runs one account's links get in 24 hours. */
export const SIMILAR_RUNS_PER_DAY = 30;
// A long passage is cut for the prompt.
const QUOTE_CHARS = 600;

const outputSchema = z.object({
  links: z
    .array(
      z.object({
        end: z.enum(["from", "to"]),
        blockId: z.string().min(1),
        quote: z.string().max(600).optional(),
        reason: z.string().min(1).max(300),
      }),
    )
    .max(8),
});

const cut = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS);

export type SimilarLinksResult = {
  /** The similar links stored now. */
  linkCount: number;
  /** Why nothing ran, when nothing ran. */
  skipped?: "not-a-link" | "ran" | "no-point" | "day-spent" | "no-documents" | "no-model";
};

/** Find and store the similar links of one link the reader made, in one
    project. Never throws: a failed run is a run that found nothing. */
export async function findSimilarLinks(input: {
  linkId: string;
  notebookId: string;
  userId: string;
  lang: Lang;
  signal?: AbortSignal;
}): Promise<SimilarLinksResult> {
  try {
    return await run(input);
  } catch (err) {
    console.error("[similar-links] failed:", err);
    return { linkCount: 0 };
  }
}

async function run(input: {
  linkId: string;
  notebookId: string;
  userId: string;
  lang: Lang;
  signal?: AbortSignal;
}): Promise<SimilarLinksResult> {
  if (!(await featureConfigured("stitch"))) return { linkCount: 0, skipped: "no-model" };
  const link = await db.docLink.findUnique({
    where: { id: input.linkId },
    include: { fromDocument: { select: { title: true } }, toDocument: { select: { title: true } } },
  });
  // A link the reader made, between two documents of this project.
  if (!link || link.recommended || link.similarToId) return { linkCount: 0, skipped: "not-a-link" };
  const attached = await db.notebookDocument.findMany({
    where: { notebookId: input.notebookId },
    select: { documentId: true, document: { select: { generatedCommand: true } } },
  });
  const inProject = new Set(attached.map((a) => a.documentId));
  if (!inProject.has(link.fromDocumentId) || !inProject.has(link.toDocumentId)) {
    return { linkCount: 0, skipped: "not-a-link" };
  }
  if (link.similarAt) return { linkCount: 0, skipped: "ran" };
  // The link's point comes from a passage or the description: a link from a
  // whole document to a whole document with no description names none.
  const fromQuote = link.fromWhole ? "" : cut(link.quotedText);
  const toQuote = cut(link.toQuotedText ?? "");
  const description = link.reason?.trim() ?? "";
  if (!fromQuote && !toQuote && !description) return { linkCount: 0, skipped: "no-point" };
  // The other documents: not the link's own two, and no generated document,
  // which repeats passages of the documents it was written from.
  const otherIds = attached
    .filter((a) => a.document.generatedCommand === null)
    .map((a) => a.documentId)
    .filter((id) => id !== link.fromDocumentId && id !== link.toDocumentId);
  if (otherIds.length === 0) return { linkCount: 0, skipped: "no-documents" };
  const spent = await db.docLink.count({
    where: { createdById: input.userId, similarAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });
  if (spent >= SIMILAR_RUNS_PER_DAY) return { linkCount: 0, skipped: "day-spent" };
  // One run per link: the run that sets similarAt is the run.
  const claimed = await db.docLink.updateMany({
    where: { id: link.id, similarAt: null },
    data: { similarAt: new Date() },
  });
  if (claimed.count === 0) return { linkCount: 0, skipped: "ran" };

  const docs = await loadDocuments(input.notebookId, otherIds);
  const { length, ...reading } = readingOf(docs);
  const { rendered, read, blockByRef } = reading;
  if (read.length === 0) return { linkCount: 0, skipped: "no-documents" };
  const profile = await loadProfile(input.notebookId);
  const answer = await featureCall("stitch", SIMILAR_LINKS_EFFORT);
  const usage = { userId: input.userId, feature: "similar-links", model: answer.modelId } satisfies UsageMeta;
  let context = wholeSystem(rendered);
  let selected = false;
  if (length > STITCH_WHOLE_THRESHOLD) {
    const picked = await pickBlocks({
      reading,
      command: [
        "Find the passages that make the same point as this link between two passages.",
        description && `What the link is about: ${description}`,
        fromQuote && `Passage: "${fromQuote}"`,
        toQuote && `Passage: "${toQuote}"`,
      ]
        .filter(Boolean)
        .join("\n"),
      history: [],
      profile,
      userId: input.userId,
      feature: "similar-links",
      signal: input.signal,
    });
    context = selectedSystem(rendered, picked);
    selected = true;
  }
  const result = await callForJson({
    model: answer.model,
    messages: [
      { role: "system", content: context },
      {
        role: "user",
        content: similarLinksPrompt({
          lang: input.lang,
          profile,
          documents: read.map((r) => ({ tag: r.letter, title: r.doc.title })),
          selected,
          link: {
            fromTitle: link.fromDocument.title,
            fromQuote,
            toTitle: link.toDocument.title,
            toQuote,
            description,
          },
          max: SIMILAR_LINKS_MAX,
        }),
      },
    ],
    maxOutputTokens: SIMILAR_LINKS_MAX_OUTPUT_TOKENS,
    providerOptions: answer.providerOptions,
    schema: outputSchema,
    label: "SIMILAR_LINKS",
    usage,
    abortSignal: input.signal,
  });
  if (!result.ok) {
    console.error(`[similar-links] ${result.error}`);
    return { linkCount: 0 };
  }

  // Each similar link runs from one of the link's own two passages to the
  // passage found. The to end is used only when it is a quote.
  const toEnd =
    link.toBlockId !== null && link.toStartOffset !== null && link.toEndOffset !== null && link.toQuotedText !== null
      ? {
          documentId: link.toDocumentId,
          blockId: link.toBlockId,
          startOffset: link.toStartOffset,
          endOffset: link.toEndOffset,
          quotedText: link.toQuotedText,
          prefix: link.toPrefix ?? "",
          suffix: link.toSuffix ?? "",
          whole: false,
        }
      : null;
  const fromEnd = {
    documentId: link.fromDocumentId,
    blockId: link.fromBlockId,
    startOffset: link.startOffset,
    endOffset: link.endOffset,
    quotedText: link.quotedText,
    prefix: link.prefix,
    suffix: link.suffix,
    whole: link.fromWhole,
  };
  const existing = await db.docLink.findMany({
    where: { fromBlockId: { in: [fromEnd.blockId, ...(toEnd ? [toEnd.blockId] : [])] }, toDocumentId: { in: otherIds } },
    select: { fromBlockId: true, toBlockId: true },
  });
  const seen = new Set(existing.map((l) => `${l.fromBlockId}|${l.toBlockId}`));
  // One similar link per other document, so the links spread over the
  // project and no two say the same thing about one document.
  const documentsUsed = new Set<string>();
  let linkCount = 0;
  for (const found of result.data.links) {
    if (linkCount >= SIMILAR_LINKS_MAX) break;
    const to = resolveQuote(blockByRef, found.blockId, found.quote);
    if (!to || documentsUsed.has(to.documentId)) continue;
    // A whole-document from end with no words of its own joins by the to end.
    const origin = found.end === "to" && toEnd ? toEnd : fromEnd.whole && toEnd ? toEnd : fromEnd;
    if (!origin.whole && copyOf(origin.quotedText, to.quotedText)) continue;
    const key = `${origin.blockId}|${to.blockId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    documentsUsed.add(to.documentId);
    await db.docLink.create({
      data: {
        recommended: true,
        reason: found.reason.trim(),
        createdById: input.userId,
        similarToId: link.id,
        fromDocumentId: origin.documentId,
        fromBlockId: origin.blockId,
        startOffset: origin.startOffset,
        endOffset: origin.endOffset,
        quotedText: origin.quotedText,
        prefix: origin.prefix,
        suffix: origin.suffix,
        fromWhole: origin.whole,
        toDocumentId: to.documentId,
        toBlockId: to.blockId,
        toStartOffset: to.startOffset,
        toEndOffset: to.endOffset,
        toQuotedText: to.quotedText,
        toPrefix: to.prefix,
        toSuffix: to.suffix,
      },
    });
    linkCount++;
  }
  if (linkCount > 0) await bumpNotebook(input.notebookId);
  return { linkCount };
}
