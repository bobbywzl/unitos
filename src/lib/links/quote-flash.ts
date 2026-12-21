// Arriving at a link's quote that has no mark in the text (a recommended
// link paints nowhere until accepted, SPEC.md §13): the quote's own words
// flash, with no change to the page's DOM. The flash is a CSS highlight
// (::highlight(quote-flash), globals.css), so it works in the block reader
// and in the page editor, whose DOM a class would not survive.

/** Where a link with no mark has its quote in the open document. */
export type LinkArrival = {
  blockId: string;
  /** The quote's place in the block's text. */
  start: number;
  end: number;
  quote: string;
};

const STRONG_MS = 1100;
const FADE_MS = 700;
const STRONG = "quote-flash";
const FADE = "quote-flash-fade";

/** Every text node under `el` with where its words start in the joined text. */
function textNodes(el: HTMLElement): { node: Text; at: number }[] {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out: { node: Text; at: number }[] = [];
  let at = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    out.push({ node: node as Text, at });
    at += node.textContent?.length ?? 0;
  }
  return out;
}

/** One space for every run of white space, with each kept character's place in `text`. */
function squeeze(text: string): { line: string; places: number[] } {
  let line = "";
  const places: number[] = [];
  let space = false;
  for (let i = 0; i < text.length; i++) {
    const white = /\s/.test(text[i]);
    if (white && space) continue;
    line += white ? " " : text[i];
    places.push(i);
    space = white;
  }
  places.push(text.length);
  return { line, places };
}

/** The quote's words inside `el`: the occurrence nearest to `near`, the
    quote's place in the block's text. Null when the element does not hold
    the quote. */
export function quoteRange(el: HTMLElement, quote: string, near: number): Range | null {
  const nodes = textNodes(el);
  const text = nodes.map((n) => n.node.textContent ?? "").join("");
  const { line, places } = squeeze(text);
  const wanted = squeeze(quote.trim()).line;
  if (!wanted) return null;
  let best = -1;
  for (let at = line.indexOf(wanted); at >= 0; at = line.indexOf(wanted, at + 1)) {
    if (best < 0 || Math.abs(places[at] - near) < Math.abs(places[best] - near)) best = at;
  }
  if (best < 0) return null;
  const from = places[best];
  const to = places[best + wanted.length - 1] + 1;
  const startAt = [...nodes].reverse().find((n) => n.at <= from);
  const endAt = [...nodes].reverse().find((n) => n.at < to);
  if (!startAt || !endAt) return null;
  const range = document.createRange();
  range.setStart(startAt.node, from - startAt.at);
  range.setEnd(endAt.node, to - endAt.at);
  return range;
}

let flashTimers: ReturnType<typeof setTimeout>[] = [];

/** Flash the range as a jump flashes a mark. False where the browser has no
    CSS highlights: the caller flashes the block. */
export function flashQuote(range: Range): boolean {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") return false;
  for (const timer of flashTimers) clearTimeout(timer);
  CSS.highlights.delete(FADE);
  CSS.highlights.set(STRONG, new Highlight(range));
  flashTimers = [
    setTimeout(() => {
      CSS.highlights.delete(STRONG);
      CSS.highlights.set(FADE, new Highlight(range));
    }, STRONG_MS),
    setTimeout(() => CSS.highlights.delete(FADE), STRONG_MS + FADE_MS),
  ];
  return true;
}

/** Bring the range to the middle of its scrolling pane. */
export function scrollToRange(range: Range, within: HTMLElement) {
  const rect = range.getBoundingClientRect();
  let pane: HTMLElement | null = within;
  while (pane && !(pane.scrollHeight > pane.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(pane).overflowY))) {
    pane = pane.parentElement;
  }
  if (!pane || rect.height === 0) {
    within.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const box = pane.getBoundingClientRect();
  const top = pane.scrollTop + rect.top - box.top - (pane.clientHeight - rect.height) / 2;
  pane.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}
