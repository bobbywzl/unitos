"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { readPieces, type ReadPiece } from "@/components/reader/read-aloud";

// Read aloud from a word (SPEC.md §6, Voice): the Read aloud button, pressed
// with no text highlighted, turns the pick on. The pointer over the article
// becomes the pick cursor (globals.css, [data-read-pick]), the word under it
// is tinted, and a click on a word reads from that word to the document's
// end. Escape, a second press on the button, or a press outside the article
// turns the pick off. The block reader and the page editor draw every block
// with data-block-id, so one code path serves both.

const BLOCK = "[data-block-id], [data-edit-block]";
const WORD = /[\p{L}\p{N}'’-]/u;
/** Scripts written with no space between words: the pick starts at the
    character under the pointer. */
const NO_SPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Whether the character at `i` is inside a word: a letter, a digit, or a
    point or comma between two digits ("33.75" is one word). */
function inWord(data: string, i: number): boolean {
  const c = data[i];
  if (c === undefined || NO_SPACE.test(c)) return false;
  if (WORD.test(c)) return true;
  return (c === "." || c === ",") && /\d/.test(data[i - 1] ?? "") && /\d/.test(data[i + 1] ?? "");
}

type Caret = { node: Text; offset: number };

function caretAt(x: number, y: number): Caret | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y);
    return p && p.offsetNode instanceof Text ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = document.caretRangeFromPoint?.(x, y);
  return r && r.startContainer instanceof Text ? { node: r.startContainer, offset: r.startOffset } : null;
}

function idOf(el: HTMLElement): string | null {
  return el.dataset.blockId ?? el.dataset.editBlock ?? null;
}

type Picked = {
  /** The word's box on the screen. */
  box: DOMRect;
  /** The blocks drawn from the word's block on, in reading order. */
  ids: string[];
  /** The block's drawn text from the word to the block's end. */
  tail: string;
};

/** The word of the article at a point of the screen. */
function wordAt(container: HTMLElement, x: number, y: number): Picked | null {
  const caret = caretAt(x, y);
  if (!caret) return null;
  const el = caret.node.parentElement?.closest<HTMLElement>(BLOCK);
  if (!el || !container.contains(el)) return null;
  const data = caret.node.data;
  let start = Math.min(caret.offset, data.length);
  while (start > 0 && inWord(data, start - 1)) start--;
  while (start < data.length && /\s/.test(data[start])) start++;
  let end = start;
  if (end < data.length && NO_SPACE.test(data[end])) end++;
  else while (inWord(data, end)) end++;
  if (end === start) end = Math.min(data.length, start + 1);
  if (end === start) return null;
  const word = document.createRange();
  word.setStart(caret.node, start);
  word.setEnd(caret.node, end);
  const box = word.getClientRects()[0];
  // The caret snaps to the nearest text: a point far from the word is not on it.
  if (!box || x < box.left - 12 || x > box.right + 12 || y < box.top - 8 || y > box.bottom + 8) return null;
  const rest = document.createRange();
  rest.selectNodeContents(el);
  rest.setStart(caret.node, start);
  const all = [...container.querySelectorAll<HTMLElement>(BLOCK)];
  const ids: string[] = [];
  for (const block of all.slice(Math.max(0, all.indexOf(el)))) {
    const id = idOf(block);
    if (id && ids[ids.length - 1] !== id) ids.push(id);
  }
  return { box, ids, tail: rest.toString() };
}

/** A text's letters and digits, and where each one stands in the text: the
    drawn text and the read text differ in spaces, bullets, and stops. */
function letters(text: string): { chars: string; at: number[] } {
  let chars = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (!/[\p{L}\p{N}]/u.test(text[i])) continue;
    chars += text[i];
    at.push(i);
  }
  return { chars, at };
}

/** The pieces read from a picked word to the document's end. `ids` are the
    blocks drawn from the word's block on; `tail` is the drawn text from the
    word to its block's end. A block the document does not hold yet (typed
    since the last save) or does not read (a table, code) passes the start
    to the next block that is read. A tail not found in the block's text
    (the block drawn as its core) reads the whole block. */
export function piecesFromWord(
  blocks: { id: string; type: string; text: string }[],
  ids: string[],
  tail: string,
  voices: Parameters<typeof readPieces>[2] = null,
): ReadPiece[] {
  const known = new Set(blocks.map((b) => b.id));
  const first = ids.find((id) => known.has(id));
  if (!first) return [];
  const all = readPieces(blocks, first, voices);
  if (first !== ids[0]) return all;
  const count = all.findIndex((p) => p.blockId !== first);
  const own = count < 0 ? all : all.slice(0, count);
  if (own.length === 0) return all;
  const rest = all.slice(own.length);
  const a = letters(own.map((p) => p.text).join(" "));
  const b = letters(tail);
  if (!b.chars) return rest;
  const want = a.chars.length - b.chars.length;
  let k = -1;
  if (want >= 0 && a.chars.endsWith(b.chars)) k = want;
  else {
    const head = b.chars.slice(0, 48);
    for (let i = a.chars.indexOf(head); i >= 0; i = a.chars.indexOf(head, i + 1)) {
      if (k < 0 || Math.abs(i - want) < Math.abs(k - want)) k = i;
    }
  }
  if (k <= 0) return all;
  const offset = a.at[k];
  const pieces: ReadPiece[] = [];
  let pos = 0;
  for (const piece of own) {
    const from = Math.max(0, offset - pos);
    pos += piece.text.length + 1;
    const text = piece.text.slice(from).trim();
    if (text) pieces.push({ ...piece, text });
  }
  return [...pieces, ...rest];
}

/** The pick, while it is on: the cursor, the tint on the word under the
    pointer, and the click that starts the reading. */
export function ReadAloudPick({
  container,
  onPick,
  onCancel,
}: {
  container: RefObject<HTMLElement | null>;
  onPick: (ids: string[], tail: string) => void;
  onCancel: () => void;
}) {
  const [box, setBox] = useState<DOMRect | null>(null);
  const onPickRef = useRef(onPick);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onPickRef.current = onPick;
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    const pane = container.current;
    if (!pane) return;
    pane.setAttribute("data-read-pick", "");
    const inPane = (target: EventTarget | null): target is Element => target instanceof Element && pane.contains(target);
    // A control inside the pane (a button, a link, a text box of a card)
    // keeps its press, and the pick goes off.
    const control = (el: Element) => !el.closest(BLOCK) && el.closest("button, a, input, textarea, select, [data-selection-popover]") !== null;
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // The presses that would select text, move the caret, or open a mark.
    const onPress = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (target instanceof Element && target.closest("[data-read-aloud]")) return;
      if (!inPane(target) || control(target)) {
        if (event.type === "pointerdown") onCancelRef.current();
        return;
      }
      swallow(event);
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || !inPane(event.target) || control(event.target)) return;
      swallow(event);
      const picked = wordAt(pane, event.clientX, event.clientY);
      if (picked) onPickRef.current(picked.ids, picked.tail);
    };
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const picked = inPane(event.target) && !control(event.target) ? wordAt(pane, event.clientX, event.clientY) : null;
        setBox(picked?.box ?? null);
      });
    };
    const onScroll = () => setBox(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      swallow(event);
      onCancelRef.current();
    };
    const presses = ["pointerdown", "mousedown", "mouseup"] as const;
    for (const type of presses) window.addEventListener(type, onPress, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      pane.removeAttribute("data-read-pick");
      cancelAnimationFrame(frame);
      for (const type of presses) window.removeEventListener(type, onPress, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [container]);

  if (!box) return null;
  return (
    <div
      aria-hidden
      data-read-pick-word
      className="pointer-events-none fixed z-[60] rounded bg-clay/25 ring-1 ring-clay print:hidden"
      style={{ top: box.top - 1, left: box.left - 2, width: box.width + 4, height: box.height + 2 }}
    />
  );
}
