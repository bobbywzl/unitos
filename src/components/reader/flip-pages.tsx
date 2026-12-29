"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";

// Flip (SPEC.md §6, the phone's reader): the pane shows one screen of the
// document at a time. A swipe up or down, a tap at the pane's left or right
// edge, the two arrows of the flip foot, and a turn of a wheel each move one
// screen, however fast the finger went. No line is cut: a screen ends above the line the
// pane's foot would cut, and the next screen starts with that line.
//
// The pane stays the scroll box it is: flipping sets its scroll position, so
// a jump, the reading position, Read aloud, and every card keep working. The
// pane only stops scrolling under the finger (globals.css, [data-flip]).
// Selecting is as before: a long press, or a finger drawn along a line.

// A swipe: this far up or down, and that much further than sideways.
const SWIPE_PX = 36;
const UPRIGHT = 1.4;
const SWIPE_MS = 900;
// A tap: the finger barely moved and lifted soon.
const TAP_PX = 8;
const TAP_MS = 280;
// The share of the pane's width, at each side, where a tap flips.
const EDGE = 0.15;

// Where a swipe flips nothing: a card, a field, a menu.
const SWIPE_SKIP =
  "input, textarea, select, video, audio, [role=dialog], [role=menu], [data-jot-bar], [data-selection-popover], " +
  "[data-side-card], [data-annotation-card], [data-floating-note], [data-edit-toolbar], [data-layer-toolbar]";
// Where a tap flips nothing: what a tap already does something on.
const TAP_SKIP =
  SWIPE_SKIP +
  ", a, button, label, summary, img, svg, canvas, iframe, figure, [role], [contenteditable='true'], " +
  ".selection-mark, mark, [data-anchor-skip]";
// What a screen's foot must not cut, beside a line of text.
const WHOLE = "img, svg, video, canvas, iframe, tr, .katex-display, pre";
// What stands over the pane's top while it shows: the first line starts under it.
const OVER_TOP = ":scope > [data-article-band], .docs-header";

type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

type Edge = { top: number; bottom: number };

/** The line of text, or the picture, that the height y cuts in the pane. */
function cutAt(root: HTMLElement, y: number): Edge | null {
  const rect = root.getBoundingClientRect();
  const doc = document as CaretDocument;
  let found: Edge | null = null;
  const take = (top: number, bottom: number, tallest: number) => {
    if (top >= y - 1 || bottom <= y + 1 || bottom - top > tallest) return;
    found = found
      ? { top: Math.min(found.top, top), bottom: Math.max(found.bottom, bottom) }
      : { top, bottom };
  };
  for (const share of [0.2, 0.5, 0.8]) {
    const x = rect.left + rect.width * share;
    const el = document.elementFromPoint(x, y);
    if (!el || !root.contains(el)) continue;
    const whole = el.closest(WHOLE);
    if (whole && root.contains(whole)) {
      const r = whole.getBoundingClientRect();
      take(r.top, r.bottom, rect.height * 0.6);
    }
    let node: Node | null = null;
    let offset = 0;
    if (doc.caretPositionFromPoint) {
      const at = doc.caretPositionFromPoint(x, y);
      if (at) [node, offset] = [at.offsetNode, at.offset];
    } else {
      const at = doc.caretRangeFromPoint?.(x, y);
      if (at) [node, offset] = [at.startContainer, at.startOffset];
    }
    if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node)) continue;
    const length = node.textContent?.length ?? 0;
    if (length === 0) continue;
    const range = document.createRange();
    const from = Math.max(0, Math.min(offset, length - 1));
    range.setStart(node, from);
    range.setEnd(node, from + 1);
    for (const r of range.getClientRects()) take(r.top, r.bottom, rect.height * 0.4);
  }
  return found;
}

/** Whether something between the target and the pane scrolls up and down by itself. */
function scrollsInside(target: Element, root: HTMLElement): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") return true;
  }
  return false;
}

export function FlipPages({
  container,
  paused,
}: {
  container: RefObject<HTMLElement | null>;
  /** A tap is taken by something else (Read aloud's pick): taps flip nothing. */
  paused: boolean;
}) {
  const t = useT();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [shown, setShown] = useState({ percent: 0, start: true, end: false });
  const topRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<(by: 1 | -1) => void>(() => {});
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    // The masks stand beside the pane, over it, so they do not scroll.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHost(container.current?.parentElement ?? null);
  }, [container]);

  useEffect(() => {
    const root = container.current;
    const top = topRef.current;
    const foot = footRef.current;
    const base = baseRef.current;
    if (!root || !host || !top || !foot || !base) return;
    root.setAttribute("data-flip", "");

    // The scroll positions this component set: a scroll event at one of them
    // is its own, any other is a jump.
    let ownUntil = 0;
    // The tops of the screens flipped forward from, so a flip back shows the
    // same screens again.
    let back: number[] = [];
    let boundary = 0; // the foot of the screen, in the window
    let ended = false;
    let timer = 0;

    const set = (scrollTop: number) => {
      ownUntil = performance.now() + 120;
      root.scrollTop = Math.max(0, Math.round(scrollTop));
    };
    // The base heights of the two masks: the gap over the first line and the
    // flip foot, each with the screen's safe area (globals.css, .flip-base).
    const baseTop = () => parseFloat(getComputedStyle(base).paddingTop) || 0;
    const baseFoot = () => parseFloat(getComputedStyle(base).paddingBottom) || 0;
    // The first line starts under what stands over the pane's top.
    const topRoom = () => {
      let room = baseTop();
      // With the phone menu open the header and the tools lie over the text
      // for the moment: the screens stay as they are.
      if (root.closest("[data-phone-menu]")) return room;
      for (const el of root.querySelectorAll<HTMLElement>(OVER_TOP)) {
        if (el.offsetHeight > 0 && getComputedStyle(el).visibility === "visible") {
          room = Math.max(room, el.offsetHeight + 6);
        }
      }
      return room;
    };
    const measure = <T,>(read: () => T): T => {
      // The masks lie over the lines they hide: off while a point is read.
      top.style.pointerEvents = "none";
      foot.style.pointerEvents = "none";
      const value = read();
      top.style.pointerEvents = "";
      foot.style.pointerEvents = "";
      return value;
    };

    /** Draws the screen at the pane's scroll position: hides the cut line
        at the foot. `lead` says what to do with a line the top edge cuts. */
    const settle = (lead: "show" | "skip" | "keep") => {
      const room = topRoom();
      top.style.height = `${room}px`;
      root.style.setProperty("--flip-room", `${root.clientHeight}px`);
      measure(() => {
        const rect = root.getBoundingClientRect();
        if (rect.height === 0) return;
        // The masks lie on the pane itself: a line under the pane (the edit
        // hint) is not the pane's foot.
        const around = host.getBoundingClientRect();
        top.style.top = `${rect.top - around.top}px`;
        foot.style.bottom = `${around.bottom - rect.bottom}px`;
        const edge = rect.top + room;
        if (lead !== "keep" && root.scrollTop > 0) {
          const cut = cutAt(root, edge);
          if (cut) set(root.scrollTop + (lead === "show" ? cut.top - edge - 2 : cut.bottom - edge + 2));
        }
        const full = rect.bottom - baseFoot();
        let y = full;
        for (let i = 0; i < 3; i++) {
          const cut = cutAt(root, y);
          if (!cut) break;
          y = cut.top - 2;
        }
        // Something taller than the screen: it is cut, as it must be.
        if (y < edge + (full - edge) * 0.4) y = full;
        boundary = y;
        foot.style.height = `${Math.ceil(rect.bottom - y)}px`;
        // The document's last line: the pane ends in a screen of empty room
        // (globals.css, [data-flip]::after), so any line can stand first.
        const height = root.scrollHeight - root.clientHeight;
        const end = rect.top - root.scrollTop + height;
        ended = y >= end - 1;
        const percent = height <= 0 ? 100 : Math.round((Math.min(end, y) - (rect.top - root.scrollTop)) / height * 100);
        const next = { percent: Math.max(0, Math.min(100, percent)), start: root.scrollTop <= 0, end: ended };
        setShown((was) => (was.percent === next.percent && was.start === next.start && was.end === next.end ? was : next));
      });
    };

    const flip = (by: 1 | -1) => {
      const rect = root.getBoundingClientRect();
      const room = topRoom();
      if (by === 1) {
        if (ended) return;
        back.push(root.scrollTop);
        set(root.scrollTop + boundary - rect.top - room);
        settle("keep");
      } else {
        if (root.scrollTop <= 0) return;
        const known = back.pop();
        if (known !== undefined && known < root.scrollTop) {
          set(known);
          settle("keep");
        } else {
          set(root.scrollTop - (rect.height - baseFoot() - room));
          settle("skip");
        }
      }
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        root.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      }
    };
    flipRef.current = flip;

    // A scroll this component did not make (a jump, the reading position,
    // Read aloud, a card that makes room): once it rests, the line at the
    // top shows whole and the foot is drawn again.
    const later = (lead: "show" | "keep") => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => settle(lead), 140);
    };
    const onScroll = () => {
      if (performance.now() < ownUntil) return;
      back = [];
      later("show");
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    const resize = new ResizeObserver(() => {
      back = [];
      later("keep");
    });
    resize.observe(root);
    // The text grows after it draws (a picture loads, a note opens) and the
    // tools over the top come and go: the screen is drawn again.
    let sign = "";
    const watch = window.setInterval(() => {
      const now = `${root.scrollHeight}:${topRoom()}:${baseFoot()}`;
      if (now === sign) return;
      sign = now;
      settle("keep");
    }, 600);
    settle("show");

    let touch: { x: number; y: number; at: number; picked: string; target: Element | null } | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        touch = null;
        return;
      }
      const at = e.touches[0];
      touch = {
        x: at.clientX,
        y: at.clientY,
        at: performance.now(),
        picked: window.getSelection()?.toString() ?? "",
        target: e.target instanceof Element ? e.target : null,
      };
    };
    const onEnd = (e: TouchEvent) => {
      const from = touch;
      touch = null;
      const at = e.changedTouches[0];
      if (!from || !at || e.touches.length > 0 || !from.target) return;
      // A second finger, a zoomed page, a selection the finger made or moved.
      if ((window.visualViewport?.scale ?? 1) > 1.01) return;
      const picked = window.getSelection()?.toString() ?? "";
      if (picked !== from.picked) return;
      const dx = at.clientX - from.x;
      const dy = at.clientY - from.y;
      const took = performance.now() - from.at;
      if (Math.abs(dy) >= SWIPE_PX && Math.abs(dy) > Math.abs(dx) * UPRIGHT && took < SWIPE_MS) {
        if (from.target.closest(SWIPE_SKIP) || scrollsInside(from.target, root)) return;
        flip(dy < 0 ? 1 : -1);
        return;
      }
      if (Math.abs(dx) > TAP_PX || Math.abs(dy) > TAP_PX || took > TAP_MS) return;
      if (pausedRef.current || picked !== "" || !root.contains(from.target) || from.target.closest(TAP_SKIP)) return;
      const rect = root.getBoundingClientRect();
      const share = (at.clientX - rect.left) / rect.width;
      if (share > EDGE && share < 1 - EDGE) return;
      // The tap flips and does nothing else: no click lands on the next
      // screen's words.
      if (e.cancelable) e.preventDefault();
      flip(share >= 1 - EDGE ? 1 : -1);
    };
    // A wheel (a narrow window on a computer) flips one screen per turn.
    let wheeled = 0;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 4 || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest(SWIPE_SKIP) || scrollsInside(target, root)) return;
      if (performance.now() - wheeled < 320) return;
      wheeled = performance.now();
      flip(e.deltaY > 0 ? 1 : -1);
    };
    host.addEventListener("wheel", onWheel, { passive: true });
    host.addEventListener("touchstart", onStart, { passive: true });
    host.addEventListener("touchend", onEnd, { passive: false });
    const onCancel = () => {
      touch = null;
    };
    host.addEventListener("touchcancel", onCancel, { passive: true });

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(watch);
      resize.disconnect();
      root.removeEventListener("scroll", onScroll);
      host.removeEventListener("wheel", onWheel);
      host.removeEventListener("touchstart", onStart);
      host.removeEventListener("touchend", onEnd);
      host.removeEventListener("touchcancel", onCancel);
      root.removeAttribute("data-flip");
      root.style.removeProperty("--flip-room");
      flipRef.current = () => {};
    };
  }, [container, host]);

  if (!host) return null;
  return createPortal(
    <>
      <div ref={baseRef} aria-hidden className="flip-base" />
      <div ref={topRef} aria-hidden data-flip-top className="flip-mask" />
      <div ref={footRef} data-flip-foot className="flip-mask flex items-end">
        <div className="flip-foot">
          <button
            onClick={() => flipRef.current(-1)}
            disabled={shown.start}
            data-track="flip-back"
            aria-label={t("reader.flipBack")}
            className="flip-arrow"
          >
            <ChevronLeftIcon size={18} />
          </button>
          <span className="min-w-10 text-center tabular-nums">{shown.percent}%</span>
          <button
            onClick={() => flipRef.current(1)}
            disabled={shown.end}
            data-track="flip-next"
            aria-label={t("reader.flipNext")}
            className="flip-arrow"
          >
            <ChevronRightIcon size={18} />
          </button>
        </div>
      </div>
    </>,
    host,
  );
}
