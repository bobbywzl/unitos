// A run of voice typing in a text box (SPEC.md §6, the clean-up): the words
// typed by voice in a row, kept as where they start in the box's text and
// what they are, so the clean-up can put its text in their place. The box is
// a text field or a rich text box; a place is a count of characters from the
// start of the box's text.

export type Field = HTMLTextAreaElement | HTMLInputElement | HTMLElement;

export const isTextField = (el: Field): el is HTMLTextAreaElement | HTMLInputElement =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;

export type Run = { el: Field; start: number; text: string };

/** The box's text. */
export function fieldText(el: Field): string {
  return isTextField(el) ? el.value : (el.textContent ?? "");
}

/** Where the caret is (the start of a selection); null when it is not in the box. */
export function caretAt(el: Field): number | null {
  if (isTextField(el)) return el.selectionStart ?? el.value.length;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const at = sel.getRangeAt(0);
  if (!el.contains(at.startContainer)) return null;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.setEnd(at.startContainer, at.startOffset);
  return range.toString().length;
}

/** The text node and the offset of a place in a rich text box. A place
    between two nodes is the start of the second for `start`, the end of the
    first for `end`, so a span never reaches into the line before or after. */
function pointAt(el: HTMLElement, place: number, side: "start" | "end"): { node: Text; offset: number } | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let before = 0;
  let last: Text | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const length = node.data.length;
    const inside = side === "start" ? place >= before && place < before + length : place > before && place <= before + length;
    if (inside) return { node, offset: place - before };
    before += length;
    last = node;
  }
  return last && place === before ? { node: last, offset: last.data.length } : null;
}

/** Put `text` in the place of the run. The words go in as typing does, so
    the box keeps its undo and its save, and the caret stays where the reader
    has it. Null when the run is not in the box as it was typed (the reader
    changed it, the box was sent): nothing is changed then. The answer is the
    span replaced and how far the text after it moved. */
export function replaceRun(run: Run, text: string): { end: number; delta: number } | null {
  const el = run.el;
  if (!el.isConnected || text === run.text) return null;
  const all = fieldText(el);
  let start = run.start;
  if (all.slice(start, start + run.text.length) !== run.text) {
    // The text before the run changed: the run is found by its words, when
    // they are in the box once.
    start = all.indexOf(run.text);
    if (start < 0 || all.indexOf(run.text, start + 1) >= 0) return null;
  }
  const end = start + run.text.length;
  const delta = text.length - run.text.length;
  const moved = (place: number) => (place >= end ? place + delta : place <= start ? place : start + text.length);

  if (isTextField(el)) {
    if (el.disabled || el.readOnly) return null;
    const from = el.selectionStart ?? end;
    const to = el.selectionEnd ?? from;
    el.setSelectionRange(start, end);
    if (!(document.activeElement === el && document.execCommand("insertText", false, text))) {
      el.setRangeText(text, start, end, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.setSelectionRange(moved(from), moved(to));
    return { end, delta };
  }

  // A rich text box takes the words only while the caret is in it.
  const sel = window.getSelection();
  const caret = caretAt(el);
  if (!sel || caret === null) return null;
  const a = pointAt(el, start, "start");
  const b = pointAt(el, end, "end");
  if (!a || !b) return null;
  const kept = sel.getRangeAt(0).cloneRange();
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  sel.removeAllRanges();
  sel.addRange(range);
  if (!document.execCommand("insertText", false, text)) {
    sel.removeAllRanges();
    sel.addRange(kept);
    return null;
  }
  if (caret !== end) {
    const back = pointAt(el, moved(caret), "end") ?? pointAt(el, moved(caret), "start");
    if (back) sel.collapse(back.node, back.offset);
  }
  return { end, delta };
}
