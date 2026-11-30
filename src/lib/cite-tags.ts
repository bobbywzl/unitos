// Cite tags (SPEC.md §7): Claude's web search has the model wrap the words
// it took from a page in <cite index="1-2">…</cite>. The tags are the
// model's markup, not words for the reader: every answer drops them and
// keeps the words between them. The pages show under the answer as Web
// sources (lib/web-search.ts).
//
// Only a tag with an index is an opening cite tag, and a closing tag is
// dropped only after an opening one, so the text "<cite>" of a document
// about HTML stays as it is. In JSON output the quotes of the index are
// escaped (\"), and the tag is dropped the same way.

const TAG = /<cite\s+index\s*=\s*\\?["'][^"'<>\\]*\\?["']\s*>|<\/cite\s*>/gi;

/** Whether `tail` — text from a "<" to the end of what has arrived, with no
    ">" in it — could still become a cite tag. */
function tagStart(tail: string): boolean {
  const lower = tail.toLowerCase();
  return "<cite".startsWith(lower) || "</cite".startsWith(lower) || /^<\/cite\s*$/.test(lower) || /^<cite\s[^<>]*$/.test(lower);
}

/** A cite tag is short: a longer tail is the text's own. */
const MAX_TAG = 200;

function drop(text: string, open: number): { text: string; open: number } {
  let depth = open;
  const out = text.replace(TAG, (tag) => {
    if (tag[1] !== "/") {
      depth++;
      return "";
    }
    if (depth === 0) return tag;
    depth--;
    return "";
  });
  return { text: out, open: depth };
}

/** The text without its cite tags; the cited words stay. */
export function stripCiteTags(text: string): string {
  return text.includes("<") ? drop(text, 0).text : text;
}

/** The same for a text that arrives in chunks: a tag cut by a chunk's end
    waits for the next chunk, so no part of a tag goes out. */
export class CiteTagStream {
  private held = "";
  private open = 0;

  /** The words of this chunk that are safe to show. */
  push(chunk: string): string {
    const text = this.held + chunk;
    const at = text.lastIndexOf("<");
    const tail = at === -1 ? "" : text.slice(at);
    const wait = tail !== "" && tail.length <= MAX_TAG && tagStart(tail);
    this.held = wait ? tail : "";
    const dropped = drop(wait ? text.slice(0, at) : text, this.open);
    this.open = dropped.open;
    return dropped.text;
  }

  /** What still waited when the text ended: it was not a tag. */
  end(): string {
    const rest = this.held;
    this.held = "";
    return rest;
  }
}
