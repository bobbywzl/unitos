"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MenuIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { useEscapeLayer } from "@/lib/escape-layers";
import { setFlip, useFlip } from "@/lib/flip";
import { usePhone } from "@/lib/use-phone";

// The phone menu (below md): the one round button at the reader's bottom
// right. At rest a phone's reader shows the document and this button, and
// nothing else: no header, no bottom bar. A press opens the menu — the
// header comes back at the window's top (back, the document list), and a
// panel of tiles stands over the button: the tray's tabs, the reader's own
// tile (Contents: TopMenuRows fills the slot), the header's (Add, Share),
// and what the bottom bar's More held. Under the tiles: Flip or Scroll
// (lib/flip.ts). At md and up the menu is not drawn and every control stands
// in its own place. Code keeps `TopMenu` and `top-menu`.

/** Opens the add-document dialog (document-bar.tsx). */
export const ADD_DOCUMENT_OPEN_EVENT = "dissect:open-add-document";
/** Opens the Share dialog (share-control.tsx). */
export const SHARE_OPEN_EVENT = "dissect:open-share";

/** A tile of the phone menu. */
export const TOP_ROW =
  "relative flex min-w-0 flex-col items-center gap-1.5 rounded-2xl px-0.5 py-2.5 text-center text-[11px] leading-tight text-sand-800 active:bg-clay-100 disabled:opacity-40 aria-pressed:bg-clay-200 aria-pressed:font-semibold aria-pressed:text-clay-800 [&>svg]:size-5 [&>svg]:shrink-0";

/** What the phone menu shows: nothing, the header alone (a tile opened
    something that drops from the header), or the header and the panel. */
export type PhoneMenuState = "closed" | "bar" | "open";

// The pane's own controls, which a phone shows only while the menu is open
// or one is in use: the article's Read aloud row and the page editor's header.
const PANE_CONTROLS = "[data-pane-controls], .docs-shell > .docs-header";

export function TopMenu({
  state,
  onState,
  away,
  views,
  children,
  nudge,
}: {
  state: PhoneMenuState;
  onState: (next: PhoneMenuState) => void;
  /** The sheet is open: it has its own ✕, and the button would lie on it. */
  away: boolean;
  /** A split view: the reader views show, so the reader can go back to Normal. */
  views: boolean;
  children: ReactNode;
  nudge?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const flip = useFlip();
  const open = state === "open";
  // The menu closes on a press outside it and outside the header, and on
  // any tile's press (the reader's tile is outside this component's tree, so
  // a native listener hears it). A tile that opens something under the
  // header (data-top-row="bar") keeps the header.
  useEffect(() => {
    if (state === "closed") return;
    const menu = ref.current;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (menu?.contains(target) || target.closest?.('[data-track-surface="topbar"]')) return;
      // The pane's own controls show only while the menu is open
      // (globals.css, [data-phone-rest]): a press on one must reach it
      // before the menu closes, or Read aloud could never start.
      if (target.closest?.(PANE_CONTROLS)) return;
      onState("closed");
    };
    const onPaneClick = (e: MouseEvent) => {
      if ((e.target as Element).closest?.(PANE_CONTROLS)) onState("closed");
    };
    const onClick = (e: MouseEvent) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-top-row], [data-more-row]");
      if (row) onState(row.dataset.topRow === "bar" ? "bar" : "closed");
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("click", onPaneClick);
    menu?.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("click", onPaneClick);
      menu?.removeEventListener("click", onClick);
    };
  }, [state, onState]);
  useEscapeLayer(state !== "closed", () => onState("closed"));

  return (
    <div
      ref={ref}
      data-phone-menu-button
      className={`fixed right-3 bottom-[calc(6px+env(safe-area-inset-bottom))] z-30 md:hidden print:hidden ${away ? "hidden" : ""}`}
    >
      <button
        onClick={() => onState(open ? "closed" : "open")}
        data-track="top-menu"
        data-nudge={nudge}
        aria-label={t("panes.menu")}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex size-10 items-center justify-center rounded-full shadow-float transition-colors ${
          open ? "bg-clay-200 text-clay-800" : "bg-card text-sand-700"
        }`}
      >
        <MenuIcon size={17} />
      </button>
      {/* Rendered closed, so the slots are there when the reader mounts. */}
      <div
        role="menu"
        className={`${open ? "menu-in flex" : "hidden"} absolute right-0 bottom-full z-40 mb-2.5 max-h-[calc(100dvh-160px)] w-[min(320px,calc(100vw-24px))] origin-bottom-right flex-col overflow-y-auto rounded-3xl bg-card p-2 shadow-float`}
      >
        <div className="grid grid-cols-4 gap-0.5">
          {children}
        </div>
        <div
          data-reader-view-slot
          className={views ? "mt-1 flex flex-col border-t border-line pt-1" : "hidden"}
        />
        <div role="group" aria-label={t("panes.flip")} className="mt-1.5 flex gap-1 rounded-full bg-sand-100 p-1">
          {([true, false] as const).map((on) => (
            <button
              key={String(on)}
              onClick={() => setFlip(on)}
              data-track={on ? "flip-on" : "flip-off"}
              aria-pressed={flip === on}
              className="flex-1 rounded-full py-1.5 text-[13px] text-sand-700 aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-clay-800 aria-pressed:shadow-soft"
            >
              {t(on ? "panes.flip" : "panes.scroll")}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The reader's tiles of the phone menu, drawn in its slot (a box with no
    box of its own, so each is a tile of the grid). Draws nothing at md and up. */
export function TopMenuRows({ children }: { children: ReactNode }) {
  const phone = usePhone();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    // The header mounts with the reader, in the same commit.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSlot(document.querySelector<HTMLElement>("[data-top-menu-slot]"));
  }, []);
  return phone && slot ? createPortal(children, slot) : null;
}
