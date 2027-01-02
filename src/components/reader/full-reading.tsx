"use client";

import { useEffect, useRef } from "react";

// Full reading (SPEC.md §6): the bars are away while the reader reads, and
// the pointer at the window's top edge brings them back, drawn over the
// document, so no word moves. This component sets data-full-bars on the
// workspace; globals.css draws the rest.

/** How far under the window's top edge the pointer brings the bars back. */
const EDGE = 16;
/** How long the pointer is in that strip first, so a selection that ends
    near the top brings nothing. A pointer that goes out of the window
    through its top edge brings the bars at once: a fast pointer passes the
    strip between two events. */
const SHOW_MS = 60;
/** How long the pointer is back on the document before the bars leave. */
const HIDE_MS = 300;
/** The bars, and what opens from them. */
const BARS =
  "[data-full-bar], .tray-column-peek, .docs-header, [data-pane-controls], [data-track-surface='article-menu'], [data-docs-menu], [role='dialog'], [role='menu'], [role='listbox']";
/** The document's pane: a scroll down in it sends the bars away. */
const DOCUMENT = "[data-reader-root]";
/** The pointer here sends the bars away: the document, and an open tray. */
const AWAY = "[data-reader-root], .tray-column";

export function FullReading({
  on,
  documentId,
  onWriting,
}: {
  on: boolean;
  documentId: string | null;
  onWriting: (seen: { id: string; writing: boolean }) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // The page editor in Editing or Suggesting is written in: its bars stay.
  // Its mode is on its shell; a document with no page editor is read.
  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>("[data-workspace]");
    if (!root || !on || !documentId) return;
    let last: boolean | null = null;
    let frame = 0;
    const read = () => {
      frame = 0;
      const shell = root.querySelector<HTMLElement>(".docs-shell");
      // The page editor's frame, while the editor loads, has no mode yet.
      if (shell && !shell.dataset.docsMode) return;
      const writing = shell ? shell.dataset.docsMode !== "viewing" : false;
      if (writing === last) return;
      last = writing;
      onWriting({ id: documentId, writing });
    };
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(read);
    });
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-docs-mode"] });
    read();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [on, documentId, onWriting]);
  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>("[data-workspace]");
    if (!root || !on) return;
    // The page editor's header is drawn under the top bar: how tall it is.
    const measure = () => {
      const header = root.querySelector<HTMLElement>(".docs-header-in");
      root.style.setProperty("--full-docs-h", `${header?.offsetHeight ?? 0}px`);
    };
    let showTimer: ReturnType<typeof setTimeout> | null = null;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const shown = () => root.hasAttribute("data-full-bars");
    const clear = (timer: ReturnType<typeof setTimeout> | null) => {
      if (timer) clearTimeout(timer);
      return null;
    };
    // Where each pane stood when the bars showed: a scroll down from there
    // sends them away.
    const tops = new WeakMap<Element, number>();
    const show = () => {
      hideTimer = clear(hideTimer);
      measure();
      for (const pane of root.querySelectorAll(DOCUMENT)) tops.set(pane, pane.scrollTop);
      root.setAttribute("data-full-bars", "");
    };
    // A menu open from a bar, or the keyboard in one, keeps the bars.
    const inUse = () =>
      root.querySelector(":is([data-full-bar], .docs-header) [aria-expanded='true']") !== null ||
      (document.activeElement?.matches(":focus-visible") === true && document.activeElement.closest("[data-full-bar]") !== null);
    const hide = () => {
      showTimer = clear(showTimer);
      hideTimer = clear(hideTimer);
      if (!inUse()) root.removeAttribute("data-full-bars");
    };
    const hideSoon = () => {
      if (hideTimer || !shown()) return;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        hide();
      }, HIDE_MS);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const target = e.target instanceof Element ? e.target : null;
      const onBars = target?.closest(BARS) != null;
      if (e.clientY <= EDGE) {
        hideTimer = clear(hideTimer);
        if (!shown() && !showTimer) {
          showTimer = setTimeout(() => {
            showTimer = null;
            show();
          }, SHOW_MS);
        }
        return;
      }
      showTimer = clear(showTimer);
      if (!shown()) return;
      if (!onBars && target?.closest(AWAY)) hideSoon();
      else hideTimer = clear(hideTimer);
    };
    // The pointer left the window. Through the top edge, it went to the
    // bars: they show, and stay until the pointer is back on the document.
    const leave = (e: MouseEvent) => {
      if (e.relatedTarget) return;
      showTimer = clear(showTimer);
      if (e.clientY <= EDGE && (e as PointerEvent).pointerType !== "touch") {
        if (!shown()) show();
        else hideTimer = clear(hideTimer);
        return;
      }
      hideSoon();
    };
    // The reader scrolls down: the bars leave at once.
    const scroll = (e: Event) => {
      const pane = e.target instanceof Element ? e.target : null;
      if (!pane?.matches(DOCUMENT)) return;
      const before = tops.get(pane) ?? pane.scrollTop;
      tops.set(pane, pane.scrollTop);
      if (pane.scrollTop > before + 2 && shown()) hide();
    };
    // The keyboard in a bar shows it; out of it, the pointer decides.
    const focusIn = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.matches(":focus-visible") && e.target.closest("[data-full-bar]")) show();
    };
    document.addEventListener("pointermove", move, { passive: true });
    // WebKit sends no pointerleave to the root on the way out of the window.
    document.documentElement.addEventListener("pointerleave", leave);
    document.addEventListener("mouseout", leave);
    root.addEventListener("scroll", scroll, { capture: true, passive: true });
    root.addEventListener("focusin", focusIn);
    return () => {
      clear(showTimer);
      clear(hideTimer);
      document.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      document.removeEventListener("mouseout", leave);
      root.removeEventListener("scroll", scroll, { capture: true });
      root.removeEventListener("focusin", focusIn);
      root.removeAttribute("data-full-bars");
      root.style.removeProperty("--full-docs-h");
    };
  }, [on]);
  // The grip: the small bar at the window's top edge that says the bars are
  // there.
  return <span ref={ref} aria-hidden data-full-grip className="full-grip print:hidden" />;
}
