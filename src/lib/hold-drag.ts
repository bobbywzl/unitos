// Hold to drag (SPEC.md §6). A note in its draggable mode is picked up by a
// hold anywhere on it: the pointer stays put for HOLD_MS, the card lifts, and
// from then on it follows the pointer. A press that ends before the hold is a
// click. A mouse skips the hold by moving HOLD_DISTANCE_PX: a mouse never
// scrolls by dragging the content, so a pull is a drag at once, however
// slow, and never a text selection. A finger that moves off before the hold
// is a scroll.
//
// The board's sensor (components/hold-sensor.ts) and the floating card
// (outline/floating-note-editor.tsx) read the same numbers, so a hold feels
// the same on every card.

/** How long the pointer holds still before the card lifts. */
export const HOLD_MS = 150;
/** How long a finger holds still before anything held to drag lifts — a
    note, a board's tile, the floating card, an annotation carried to a
    note, a row of the document list: long enough that a finger resting a
    moment before a swipe scrolls the list. A release before it, without
    a move, is a tap. */
export const TOUCH_HOLD_MS = 300;

/** The hold for this pointer: a finger's, else a mouse's or a pen's. */
export function holdMs(pointerType: string): number {
  return pointerType === "touch" ? TOUCH_HOLD_MS : HOLD_MS;
}
/** How long a mouse holds still on words before their quote can lift (a
    mark in the text, SPEC.md §6): long enough that a slow click, or a pause
    before a drag that selects, stays what it is. */
export const WORDS_HOLD_MS = 500;
/** How far the pointer may drift during the hold and still count as still. */
export const HOLD_TOLERANCE_PX = 6;
/** A mouse that moves this far lifts the card without the hold: just past
    the shake of a hand that clicks. */
export const HOLD_DISTANCE_PX = 4;

/** A press on one of these never starts a drag: the control keeps it. */
const NO_DRAG = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [data-no-drag]";

export function skipsDrag(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(NO_DRAG) !== null;
}

export function distanceBetween(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The point is on a character: where the pointer shows the I-beam. A
    press there is a text selection, never a hold. The browser names the
    nearest character even from blank space, so the character's own box
    decides: the point inside it is text, beside it is blank. */
export function pointsAtText(x: number, y: number): boolean {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (doc.caretPositionFromPoint) {
    const caret = doc.caretPositionFromPoint(x, y);
    if (!caret) return false;
    node = caret.offsetNode;
    offset = caret.offset;
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (!range) return false;
    node = range.startContainer;
    offset = range.startOffset;
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return false;
  const text = node.textContent ?? "";
  const range = document.createRange();
  // The character after the caret, else the one before it.
  for (const [start, end] of [
    [offset, offset + 1],
    [offset - 1, offset],
  ]) {
    if (start < 0 || end > text.length || !text.slice(start, end).trim()) continue;
    range.setStart(node, start);
    range.setEnd(node, end);
    for (const rect of range.getClientRects()) {
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return true;
    }
  }
  return false;
}

/** After a drag, the click the release would fire lands on the control the
    hold began on. One capture listener stops it — for the one click after the
    release, never longer (a listener left behind once killed every click in
    the app until a reload). */
export function stopClickAfterDrag() {
  const stop = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  document.addEventListener("click", stop, { capture: true });
  const release = () => {
    window.removeEventListener("pointerup", release);
    window.removeEventListener("pointercancel", release);
    setTimeout(() => document.removeEventListener("click", stop, { capture: true }), 50);
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
}

/** Watch a press until it is a hold or a move: onLift runs when the card
    should lift, with the pointer's place. A press that ends first, or a
    finger that drifts first, runs nothing. Returns at once; the listeners leave with the press.

    On words (`words`, a mark in the text), words are for selecting first.
    A touch never lifts: its long press selects the word, as everywhere,
    and the quote is carried from the card's grip. A mouse holds still for
    WORDS_HOLD_MS, `armed` shows the reader the quote is ready, and only a
    move after that lifts it: a press that ends where it began is a click,
    however slow, and a press that moves first is a selection. */
export function watchHold(
  e: { clientX: number; clientY: number; pointerType: string },
  onLift: (at: { x: number; y: number }) => void,
  {
    pull = true,
    words = false,
    armed,
  }: {
    /** False: a mouse pull never lifts, only the hold does — on text the
        reader may want to select, a pull is a selection. */
    pull?: boolean;
    /** The press is on words the reader may select (above). */
    words?: boolean;
    /** On words: true once the hold is ready to lift, false when the press
        ends either way. */
    armed?: (on: boolean) => void;
  } = {},
) {
  if (words && e.pointerType === "touch") return;
  const start = { x: e.clientX, y: e.clientY };
  const mouse = pull && !words && e.pointerType !== "touch";
  let lifted = false;
  let ready = false;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("blur", stop);
    if (ready) armed?.(false);
    ready = false;
  };
  const lift = (at: { x: number; y: number }) => {
    if (lifted) return;
    lifted = true;
    stop();
    stopClickAfterDrag();
    window.getSelection()?.removeAllRanges();
    onLift(at);
  };
  const onMove = (ev: PointerEvent) => {
    const at = { x: ev.clientX, y: ev.clientY };
    const moved = distanceBetween(start, at);
    if (ready && moved > HOLD_TOLERANCE_PX) lift(at);
    // A mouse's pull lifts and nothing else ends its press: a slow pull
    // once passed HOLD_TOLERANCE_PX first and selected the page's text.
    else if (mouse) {
      if (moved >= HOLD_DISTANCE_PX) lift(at);
    } else if (moved > HOLD_TOLERANCE_PX) stop();
  };
  const timer = words
    ? setTimeout(() => {
        ready = true;
        armed?.(true);
      }, WORDS_HOLD_MS)
    : setTimeout(() => lift(start), holdMs(e.pointerType));
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("blur", stop);
}
