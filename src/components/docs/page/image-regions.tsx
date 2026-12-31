"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { useSearchParams } from "next/navigation";
import type { ImageMark } from "@/app/api/documents/[documentId]/image-marks/route";
import { OriginalLayer } from "@/components/docs/page/original-select";
import { useRemovedNotes } from "@/lib/notes/undo-pill";

// Regions on the images of a document in the page editor (SPEC.md §30). Each
// image carries a layer for its regions (insert/image.ts), and the layer of
// an Original page draws in it (OriginalLayer), with the image's row in
// place of the page. The cards of a region stand outside the text, in the
// shell, over the image's box: a key typed in a card never reaches the text. The highlighter goes on from
// the figure tools' Highlighter row (IMAGE_HIGHLIGHTER) and off when the
// reader closes the card, saves, presses Escape, or presses outside the image.

/** Sent on the window with `{ blockId }`: the highlighter goes on over that image. */
export const IMAGE_HIGHLIGHTER = "unitos:image-highlighter";

type Host = { blockId: string; regions: Element };
const NO_MARKS: ImageMark[] = [];

function hostsIn(root: Element): Host[] {
  const found: Host[] = [];
  for (const figure of root.querySelectorAll<HTMLElement>("figure.docs-img[data-block-id]")) {
    const regions = figure.querySelector(".docs-img-regions");
    const blockId = figure.dataset.blockId;
    // An image copied in the page carries its row's id twice until the save
    // gives the copy its own: the first stands.
    if (regions && blockId && !found.some((h) => h.blockId === blockId)) found.push({ blockId, regions });
  }
  return found;
}

function sameHosts(a: Host[], b: Host[]): boolean {
  return a.length === b.length && a.every((h, i) => h.blockId === b[i].blockId && h.regions === b[i].regions);
}

export function ImageRegions({
  editor,
  documentId,
  notebookId,
  canEdit,
  refreshKey,
}: {
  editor: Editor;
  documentId: string;
  notebookId: string;
  // An editor of the project draws regions; a viewer reads them.
  canEdit: boolean;
  // Changes when the page's data arrives again: the regions are read again.
  refreshKey: unknown;
}) {
  const [hosts, setHosts] = useState<Host[]>([]);
  useEffect(() => {
    const read = () => {
      if (editor.isDestroyed) return;
      const next = hostsIn(editor.view.dom);
      setHosts((held) => (sameHosts(held, next) ? held : next));
    };
    read();
    editor.on("transaction", read);
    return () => {
      editor.off("transaction", read);
    };
  }, [editor]);

  const [stored, setStored] = useState<{ marks: ImageMark[]; sectionId: string | null }>({ marks: [], sectionId: null });
  const [saves, setSaves] = useState(0);
  const any = hosts.length > 0;
  useEffect(() => {
    if (!any) return;
    let stale = false;
    fetch(`/api/documents/${documentId}/image-marks?notebookId=${encodeURIComponent(notebookId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { marks: ImageMark[]; sectionId: string | null } | null) => {
        if (data && !stale) setStored(data);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [any, documentId, notebookId, refreshKey, saves]);
  const removed = useRemovedNotes();
  const marksByBlock = useMemo(() => {
    const by = new Map<string, ImageMark[]>();
    for (const mark of stored.marks) {
      if (removed.has(mark.noteId)) continue;
      by.set(mark.blockId, [...(by.get(mark.blockId) ?? []), mark]);
    }
    return by;
  }, [stored.marks, removed]);

  // A jump to a region (?src=, a quote symbol's press, a note's picture):
  // its image comes into view and the region pulses, as on an Original page.
  const src = useSearchParams().get("src");
  const [flashed, setFlashed] = useState<string | null>(null);
  useEffect(() => {
    const onFlash = (event: Event) => {
      const sourceId = (event as CustomEvent<{ sourceId?: string }>).detail?.sourceId;
      if (typeof sourceId === "string") setFlashed(`${sourceId}:${Date.now()}`);
    };
    window.addEventListener("dissect:flash-source", onFlash);
    return () => window.removeEventListener("dissect:flash-source", onFlash);
  }, []);
  const target = flashed?.split(":")[0] ?? src;
  const known = target !== null && stored.marks.some((m) => m.sourceId === target);
  useEffect(() => {
    if (!target || !known || editor.isDestroyed) return;
    let el: Element | null = null;
    const timer = setTimeout(() => {
      el = editor.view.dom.querySelector(`.docs-img-regions [data-source-id="${CSS.escape(target)}"]`);
      el?.scrollIntoView({ block: "center" });
      el?.classList.add("docs-original-flash");
    }, 250);
    return () => {
      clearTimeout(timer);
      el?.classList.remove("docs-original-flash");
    };
  }, [target, known, flashed, editor]);

  // The image the highlighter is on over, and the image whose region the
  // card is about.
  const [armed, setArmed] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const disarm = useCallback(() => setArmed(null), []);
  useEffect(() => {
    const onArm = (event: Event) => {
      const blockId = (event as CustomEvent<{ blockId?: string }>).detail?.blockId;
      if (typeof blockId === "string") setArmed(blockId);
    };
    window.addEventListener(IMAGE_HIGHLIGHTER, onArm);
    return () => window.removeEventListener(IMAGE_HIGHLIGHTER, onArm);
  }, []);
  useEffect(() => {
    if (!armed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setArmed(null);
    };
    const onDown = (e: PointerEvent) => {
      const on = (e.target as Element | null)?.closest?.<HTMLElement>("figure.docs-img, .docs-img-cards");
      if (!on || on.dataset.blockId !== armed) setArmed(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [armed]);

  return (
    <div className="docs-img-card-layer" data-anchor-skip>
      {hosts.map((host) => (
    <ImageLayer
      key={host.blockId}
      host={host}
      editor={editor}
      documentId={documentId}
      notebookId={notebookId}
      marks={marksByBlock.get(host.blockId) ?? NO_MARKS}
      canEdit={canEdit}
      sectionId={stored.sectionId}
      highlighter={armed === host.blockId}
      active={active === host.blockId}
      onActive={setActive}
      onSaved={() => {
        setSaves((n) => n + 1);
        setArmed(null);
      }}
      onDismiss={disarm}
    />
      ))}
    </div>
  );
}

function ImageLayer({
  host,
  editor,
  documentId,
  notebookId,
  marks,
  canEdit,
  sectionId,
  highlighter,
  active,
  onActive,
  onSaved,
  onDismiss,
}: {
  host: Host;
  editor: Editor;
  documentId: string;
  notebookId: string;
  marks: ImageMark[];
  canEdit: boolean;
  sectionId: string | null;
  highlighter: boolean;
  active: boolean;
  onActive: (blockId: string) => void;
  onSaved: () => void;
  onDismiss: () => void;
}) {
  // The cards stand over the image's box, in the shell: placed where the
  // regions' layer is from the start (a card that mounts with no place
  // stands at the shell's foot, and its box's focus scrolls the page
  // there), and again when the page's layout changes.
  const [cards, setCards] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const shown = active || highlighter;
  useLayoutEffect(() => {
    if (!cards) return;
    const origin = cards.parentElement;
    if (!origin) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const at = host.regions.getBoundingClientRect();
      const from = origin.getBoundingClientRect();
      setBox((held) => {
        const next = { left: at.left - from.left, top: at.top - from.top, width: at.width, height: at.height };
        return held && held.left === next.left && held.top === next.top && held.width === next.width && held.height === next.height ? held : next;
      });
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(later);
    observer?.observe(host.regions);
    observer?.observe(editor.view.dom);
    window.addEventListener("resize", later);
    // Words typed above the image move it with no change of size.
    if (shown) editor.on("transaction", later);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", later);
      editor.off("transaction", later);
    };
  }, [cards, shown, host.regions, editor]);
  const image = useMemo(
    () => (cards ? { blockId: host.blockId, tool: highlighter ? ("highlighter" as const) : null, cardsIn: cards, onDismiss } : null),
    [host.blockId, cards, highlighter, onDismiss],
  );
  return (
    <>
      <div ref={setCards} className="docs-img-cards" data-block-id={host.blockId} style={box ?? undefined} />
      {image &&
        createPortal(
          <OriginalLayer
            documentId={documentId}
            notebookId={notebookId}
            page={0}
            marks={marks}
            canEdit={canEdit}
            sectionId={sectionId}
            active={active}
            onActive={() => onActive(host.blockId)}
            onSaved={onSaved}
            image={image}
          />,
          host.regions,
        )}
    </>
  );
}
