import { matchInTextLoose } from "@/lib/anchors/match";
import { quotesOf } from "@/lib/notes/quote-sources";
import type { QuoteDrag } from "@/lib/quote-drag";

// The new quotes of a change the note's assistant proposes (SPEC.md §6),
// each with its place in its document. A "> " quote the change adds is a
// document's words; found in one block of the project, it is returned as
// the quote a reader drags from the reader, so Accept makes it a source of
// the note and the quote points back to its document. A quote the note
// already held, and one no single block holds (words skipped, a passage
// over blocks), gets none: its words still land. No server imports.

const CONTEXT = 32;
const MIN_QUOTE = 8;
const MAX_QUOTES = 20;

const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** `blocks` in the order to search: the note's own document first. */
export function newQuoteSources(
  before: string,
  after: string,
  blocks: { id: string; documentId: string; text: string }[],
): QuoteDrag[] {
  const held = new Set(quotesOf(before).map(normalize));
  const found: QuoteDrag[] = [];
  const seen = new Set<string>();
  for (const quote of quotesOf(after)) {
    const key = normalize(quote);
    if (key.length < MIN_QUOTE || held.has(key) || seen.has(key)) continue;
    seen.add(key);
    const quotedText = quote.replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
    for (const block of blocks) {
      const hit = matchInTextLoose(block.text, { quotedText, prefix: "", suffix: "" });
      if (!hit || hit.end <= hit.start) continue;
      const text = block.text.slice(hit.start, hit.end);
      found.push({
        source: {
          documentId: block.documentId,
          blockId: block.id,
          startOffset: hit.start,
          endOffset: hit.end,
          quotedText: text,
          prefix: block.text.slice(Math.max(0, hit.start - CONTEXT), hit.start),
          suffix: block.text.slice(hit.end, hit.end + CONTEXT),
        },
        text,
      });
      break;
    }
    if (found.length >= MAX_QUOTES) break;
  }
  return found;
}
