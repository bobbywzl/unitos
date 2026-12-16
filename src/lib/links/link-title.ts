import { z } from "zod";
import { db } from "@/lib/db";
import { LINK_TITLE_EFFORT, LINK_TITLE_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { clipWords } from "@/lib/markdown-preview";
import { LINK_TITLE_MAX_CHARS, linkTitlePrompt } from "@/lib/prompts/link-title";
import type { UsageMeta } from "@/lib/usage";

// The link title (SPEC.md §13): the phrase a row of the links panel shows
// for a link with no description. AI writes it once, from the passage at
// each end, and it is stored on the link (DocLink.title). A link with a
// description takes none: the description is its title. A link whose title
// fails keeps none, and the row shows the quote's first words, as before.
// Nothing else of the link changes.

/** The most links one request titles. */
export const LINK_TITLE_MAX_IDS = 60;
const BATCH = 12;
// A long passage is cut for the prompt.
const QUOTE_CHARS = 400;

const titlesSchema = z.object({
  titles: z.array(z.object({ id: z.string().min(1), title: z.string().min(1).max(LINK_TITLE_MAX_CHARS * 3) })).max(BATCH),
});

const cut = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS);

/** Write the link title of each listed link of these documents that has no
    title and no description. Answers {<linkId>: <title>} for the ones
    written. */
export async function writeLinkTitles(
  linkIds: string[],
  documentIds: string[],
  userId: string | null,
): Promise<Record<string, string>> {
  const titles: Record<string, string> = {};
  if (linkIds.length === 0 || !(await featureConfigured("link-title"))) return titles;
  const links = await db.docLink.findMany({
    where: {
      id: { in: linkIds.slice(0, LINK_TITLE_MAX_IDS) },
      title: null,
      fromDocumentId: { in: documentIds },
      toDocumentId: { in: documentIds },
    },
    select: {
      id: true,
      reason: true,
      quotedText: true,
      toQuotedText: true,
      fromWhole: true,
      fromDocument: { select: { title: true } },
      toDocument: { select: { title: true } },
    },
  });
  // A link from a whole document to a whole document has no passage to name.
  const ready = links
    .filter((l) => !l.reason?.trim())
    .map((l) => ({
      id: l.id,
      fromTitle: l.fromDocument.title,
      fromQuote: l.fromWhole ? "" : cut(l.quotedText),
      toTitle: l.toDocument.title,
      toQuote: cut(l.toQuotedText ?? ""),
    }))
    .filter((l) => l.fromQuote !== "" || l.toQuote !== "")
    .map((l) => ({
      ...l,
      fromQuote: l.fromQuote || "(the whole document)",
      toQuote: l.toQuote || "(the whole document)",
    }));
  const batches: (typeof ready)[] = [];
  for (let i = 0; i < ready.length; i += BATCH) batches.push(ready.slice(i, i + BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const call = await featureCall("link-title", LINK_TITLE_EFFORT);
      const result = await callForJson({
        model: call.model,
        messages: [{ role: "user", content: linkTitlePrompt({ links: batch }) }],
        maxOutputTokens: LINK_TITLE_MAX_OUTPUT_TOKENS,
        providerOptions: call.providerOptions,
        schema: titlesSchema,
        label: "LINK_TITLE",
        usage: { userId, feature: "link-title", model: call.modelId } satisfies UsageMeta,
      });
      if (!result.ok) {
        console.error(`[link-title] ${result.error}`);
        return;
      }
      const known = new Set(batch.map((l) => l.id));
      for (const { id, title } of result.data.titles) {
        const text = clipWords(title.replace(/^["'“”‘’「『]+|["'“”‘’」』.。]+$/g, ""), LINK_TITLE_MAX_CHARS);
        if (!known.has(id) || text === "" || titles[id] !== undefined) continue;
        // Only a link with no title takes one: a title written in the
        // meantime stands.
        const written = await db.docLink.updateMany({ where: { id, title: null }, data: { title: text } });
        if (written.count > 0) titles[id] = text;
      }
    }),
  );
  return titles;
}
