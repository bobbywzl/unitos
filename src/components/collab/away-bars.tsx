"use client";

import { useEffect } from "react";
import type { AwayChange } from "@/lib/types";
import { useCollab } from "@/components/collab/collab-context";

// The change bars (SPEC.md §12): beside each line, picture, table row, or
// figure a collaborator changed while the account was away, one thin bar in
// that collaborator's color, exactly as tall as what it stands beside. Its
// tooltip is the collaborator's name. The bars stand in one column at the
// left of the text. They are drawn over the pane, never written into the
// document, and a change made during the visit draws none. They never print.

const BAR_WIDTH = 3;
/** From the bar's right edge to the text column's left edge. */
const BAR_GAP = 8;
const TEXT_ROOT = "article, .ProseMirror";
const OBJECT = "img, svg, video, canvas, iframe, table, pre, figure, .katex-display";

type Bar = { pane: HTMLElement; top: number; bottom: number; left: number; userId: string };

function scrollPane(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const flow = getComputedStyle(at).overflowY;
    if (flow === "auto" || flow === "scroll") return at;
  }
  return null;
}

/** The block's words as the page draws them, each text node with where it starts. */
function textNodes(el: HTMLElement): { node: Text; start: number }[] {
  const out: { node: Text; start: number }[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest("[data-anchor-skip]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  let start = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    out.push({ node: node as Text, start });
    start += (node as Text).length;
  }
  return out;
}

/** The top and the bottom of the lines a range of the block's words is on. */
function linesOf(el: HTMLElement, from: number, to: number): { top: number; bottom: number } | null {
  const nodes = textNodes(el);
  const last = nodes[nodes.length - 1];
  if (!last) return null;
  const total = last.start + last.node.length;
  if (total === 0) return null;
  // A range with no words (words were removed there) takes the letter beside it.
  let a = Math.max(0, Math.min(from, total));
  let b = Math.max(a, Math.min(to, total));
  if (a === b) {
    if (b < total) b += 1;
    else a -= 1;
  }
  const at = (offset: number) => {
    const hit = [...nodes].reverse().find((n) => n.start <= offset) ?? nodes[0];
    return { node: hit.node, offset: Math.min(offset - hit.start, hit.node.length) };
  };
  const range = document.createRange();
  const start = at(a);
  const end = at(b);
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  let top = Infinity;
  let bottom = -Infinity;
  for (const rect of range.getClientRects()) {
    if (rect.height === 0) continue;
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  return bottom > top ? { top, bottom } : null;
}

/** What the bar stands beside, in the window's coordinates. */
function extentOf(el: HTMLElement, before: string | null): { top: number; bottom: number } | null {
  // A table cell: its row.
  const row = el.closest("td, th")?.closest("tr");
  if (row) {
    const rect = row.getBoundingClientRect();
    return rect.height > 0 ? { top: rect.top, bottom: rect.bottom } : null;
  }
  const text = textNodes(el)
    .map((n) => n.node.data)
    .join("");
  // A picture, a table, a figure, an equation, a code box: its own box.
  const object = el.matches(OBJECT) ? el : text.trim() === "" || !el.matches("p, h1, h2, h3, h4, h5, h6, li, span, blockquote") ? (el.querySelector<HTMLElement>(OBJECT) ?? el) : null;
  if (object) {
    const box = text.trim() === "" ? object : el;
    const rect = box.getBoundingClientRect();
    return rect.height > 0 ? { top: rect.top, bottom: rect.bottom } : null;
  }
  // Text: the lines that changed, or every line of the block.
  let from = 0;
  let to = text.length;
  if (before !== null && before !== text) {
    const max = Math.min(before.length, text.length);
    let head = 0;
    while (head < max && before[head] === text[head]) head++;
    let tail = 0;
    while (tail < max - head && before[before.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
    from = head;
    to = text.length - tail;
  }
  return linesOf(el, from, to) ?? linesOf(el, 0, text.length);
}

function measure(changes: AwayChange[]): Bar[] {
  const bars: Bar[] = [];
  for (const change of changes) {
    const found = document.querySelectorAll<HTMLElement>(`[data-block-id="${CSS.escape(change.blockId)}"]`);
    for (const el of found) {
      const root = el.closest<HTMLElement>(TEXT_ROOT);
      const pane = root && scrollPane(root);
      if (!root || !pane) continue;
      const extent = extentOf(el, change.before);
      if (!extent) continue;
      const rootRect = root.getBoundingClientRect();
      const column = rootRect.left + (parseFloat(getComputedStyle(root).paddingLeft) || 0);
      bars.push({ pane, ...extent, left: column - BAR_GAP - BAR_WIDTH, userId: change.userId });
    }
  }
  // One person's bars that touch are one bar: the rows of a table, the
  // lines of a list.
  bars.sort((x, y) => x.top - y.top);
  const merged: Bar[] = [];
  for (const bar of bars) {
    const last = merged.findLast((m) => m.pane === bar.pane && m.userId === bar.userId && Math.abs(m.left - bar.left) < 1);
    if (last && bar.top <= last.bottom + 1) last.bottom = Math.max(last.bottom, bar.bottom);
    else merged.push({ ...bar });
  }
  return merged;
}

export function AwayBars({ changes }: { changes: AwayChange[] }) {
  const { people } = useCollab();

  useEffect(() => {
    if (changes.length === 0) return;
    const layers = new Map<HTMLElement, HTMLElement>();
    const madeRelative = new Set<HTMLElement>();
    let disposed = false;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const layerOf = (pane: HTMLElement): HTMLElement => {
      let layer = layers.get(pane);
      if (layer && layer.parentElement === pane) return layer;
      if (getComputedStyle(pane).position === "static") {
        pane.style.position = "relative";
        madeRelative.add(pane);
      }
      layer = document.createElement("div");
      layer.className = "away-bars";
      layer.dataset.anchorSkip = "";
      layer.setAttribute("contenteditable", "false");
      pane.append(layer);
      layers.set(pane, layer);
      return layer;
    };

    const draw = () => {
      const bars = measure(changes);
      // The text's own box: a text size or a pane's width moves every line.
      for (const root of document.querySelectorAll(TEXT_ROOT)) {
        if (watched.has(root)) continue;
        watched.add(root);
        resize.observe(root);
      }
      const drawn = new Map<HTMLElement, HTMLElement[]>();
      for (const bar of bars) {
        const person = people[bar.userId];
        if (!person) continue;
        const layer = layerOf(bar.pane);
        const paneRect = bar.pane.getBoundingClientRect();
        const el = document.createElement("span");
        el.className = "away-bar";
        el.dataset.tip = person.name;
        el.dataset.awayBar = bar.userId;
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", person.name);
        el.style.top = `${bar.top - paneRect.top - bar.pane.clientTop + bar.pane.scrollTop}px`;
        el.style.left = `${Math.max(2, bar.left - paneRect.left - bar.pane.clientLeft + bar.pane.scrollLeft)}px`;
        el.style.height = `${bar.bottom - bar.top}px`;
        el.style.background = person.color;
        drawn.set(layer, [...(drawn.get(layer) ?? []), el]);
      }
      // A layer changes only when its bars do, so drawing wakes no observer twice.
      for (const layer of layers.values()) {
        const next = drawn.get(layer) ?? [];
        const key = next.map((el) => `${el.dataset.awayBar}:${el.style.top}:${el.style.left}:${el.style.height}`).join("|");
        if (layer.dataset.key === key) continue;
        layer.dataset.key = key;
        layer.replaceChildren(...next);
      }
    };

    const schedule = () => {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(draw);
      }, 120);
    };

    // The page lays its text out again when it loads, when the reader types,
    // changes the text size, folds a pane, or resizes the window.
    const observer = new MutationObserver((records) => {
      if (records.every((r) => r.target instanceof Element && r.target.closest(".away-bars"))) return;
      schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(document.body);
    const watched = new Set<Element>();
    window.addEventListener("resize", schedule);
    void document.fonts?.ready.then(schedule);
    schedule();

    return () => {
      disposed = true;
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("resize", schedule);
      if (timer) clearTimeout(timer);
      cancelAnimationFrame(frame);
      for (const layer of layers.values()) layer.remove();
      for (const pane of madeRelative) pane.style.position = "";
    };
  }, [changes, people]);

  return null;
}
