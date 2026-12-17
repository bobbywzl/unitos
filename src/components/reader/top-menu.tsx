"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MenuIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { useEscapeLayer } from "@/lib/escape-layers";
import { usePhone } from "@/lib/use-phone";

// The top menu (below md): one button at the header's right end that holds
// what a phone's top has no room for at rest. The reader puts its rows first
// (Contents, Collapse: TopMenuRows fills the slot), then the header's own
// rows (Add, Share). Read aloud is not here: it keeps its button over the
// article. At md and up the menu is not drawn and every control stands in
// its own place.

/** Opens the add-document dialog (document-bar.tsx). */
export const ADD_DOCUMENT_OPEN_EVENT = "dissect:open-add-document";
/** Opens the Share dialog (share-control.tsx). */
export const SHARE_OPEN_EVENT = "dissect:open-share";

/** A row of the top menu. */
export const TOP_ROW =
  "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-sand-800 hover:bg-clay-100 hover:text-clay-800 active:bg-clay-100 aria-pressed:font-semibold aria-pressed:text-clay-800";

export function TopMenu({ children, nudge }: { children: ReactNode; nudge?: string }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // The menu closes on a press outside it and on any row's press (the
  // reader's rows are outside this component's tree, so a native listener
  // hears them).
  useEffect(() => {
    if (!open) return;
    const menu = ref.current;
    const onPointerDown = (e: PointerEvent) => {
      if (!menu?.contains(e.target as Node)) setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest("[data-top-row]")) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    menu?.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      menu?.removeEventListener("click", onClick);
    };
  }, [open]);
  useEscapeLayer(open, () => setOpen(false));

  return (
    <div ref={ref} className="relative shrink-0 md:hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        data-track="top-menu"
        data-nudge={nudge}
        aria-label={t("panes.menu")}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex size-[38px] items-center justify-center rounded-full shadow-soft transition-colors ${
          open ? "bg-clay-200 text-clay-800" : "bg-card text-sand-700"
        }`}
      >
        <MenuIcon size={17} />
      </button>
      {/* Rendered closed, so the slot is there when the reader mounts. */}
      <div
        role="menu"
        className={`${open ? "menu-in flex" : "hidden"} absolute top-full right-0 z-40 mt-2 w-48 origin-top-right flex-col rounded-2xl bg-card p-1.5 shadow-float`}
      >
        <div data-top-menu-slot className="flex flex-col" />
        {children}
      </div>
    </div>
  );
}

/** The reader's rows of the top menu. Draws nothing at md and up. */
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
