import type { Lang } from "@/lib/i18n/config";
import { languageName, profileLines, WORD_LINE, type ReaderProfileCtx } from "@/lib/prompts/types";

// Similar links (SPEC.md §13): the reader just made a link. The documents
// above are the project's other documents. The model finds the passages in
// them that make the same point as the link, each a recommended link from
// one of the link's own two passages. Output is JSON; a quote must be a
// verbatim substring of its block or the link lands on the whole block.

export type SimilarLinksCtx = {
  lang: Lang;
  profile: ReaderProfileCtx;
  // The documents above: their letters and titles.
  documents: { tag: string; title: string }[];
  // True when the blocks above are a first read's pick, not every document whole.
  selected: boolean;
  link: {
    fromTitle: string;
    fromQuote: string; // "" = the document as a whole
    toTitle: string;
    toQuote: string; // "" = the document as a whole
    description: string; // "" = none
  };
  max: number;
};

export function similarLinksPrompt(ctx: SimilarLinksCtx): string {
  const { link } = ctx;
  const listed = ctx.documents.map((d) => `[document ${d.tag}] "${d.title}"`).join("; ");
  return [
    "A reader just made a link between two passages of two documents of their project. The documents above are the project's other documents. Find the passages in them that make the same point as the link.",
    "",
    profileLines(ctx.profile),
    "",
    `The documents above, each under its letter: ${listed}. Every block is tagged [block <alias>]: the document's letter and the block's number in it (A1, B12). A video or audio document is its transcript lines.`,
    ...(ctx.selected ? ["A first read picked the blocks above out of every document. Answer from the blocks shown."] : []),
    "",
    "The link the reader made:",
    `from: "${link.fromTitle}": ${link.fromQuote ? `"${link.fromQuote}"` : "(the document as a whole)"}`,
    `to: "${link.toTitle}": ${link.toQuote ? `"${link.toQuote}"` : "(the document as a whole)"}`,
    `description: ${link.description || "(none)"}`,
    "",
    "Rules:",
    "1. First name the link's point to yourself: the one specific thing the two passages have in common (the claim, the problem, the cause, the number, the named method, entity, or event), or the thing they disagree on. The description, when there is one, says it.",
    "2. A similar link holds only when a passage above makes that same point, or contradicts it. A passage on the same broad subject does not hold. A shared word or term alone does not hold. A copy of the link's own text does not hold.",
    `3. Propose at most ${ctx.max} similar links, the strongest first, at most one per document. Every similar link adds something the link and the other similar links do not say: another case, another cause, another number, the other side. No similar link is a valid answer: fewer is better than weak ones.`,
    "4. end: which passage of the link the new passage joins: \"from\" or \"to\". Pick the passage the new passage is closest to.",
    "5. blockId: the alias of the block above that holds the new passage, as tagged. quote: the passage copied verbatim from that block, 8 to 300 characters, never paraphrased.",
    `6. reason: one plain sentence saying what the new passage and the link's passage have in common, under 140 characters, in ${languageName(ctx.lang)}. Name the claim, number, method, entity, or event itself, never "both discuss" or "related to". ${WORD_LINE}`,
    "",
    'Return ONLY JSON: {"links": [{"end": "from" | "to", "blockId": string, "quote": string, "reason": string}]}',
  ].join("\n");
}
