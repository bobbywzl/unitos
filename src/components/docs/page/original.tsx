"use client";

import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { OriginalMark } from "@/app/api/documents/[documentId]/original-marks/route";
import { useSearchParams } from "next/navigation";
import { useT } from "@/components/lang-provider";
import { OriginalLayer } from "@/components/docs/page/original-select";
import { pageFrame, scrollParent } from "@/components/docs/page/geometry";
import { PAGE_EVENT } from "@/components/docs/page/store";
import type { PageSetup } from "@/lib/docs/schema";
import { originalPageUrl } from "@/lib/handwritten/page-url";
import { rangePages, type PageRange } from "@/lib/pdf-pages";
import { useRemovedNotes } from "@/lib/notes/undo-pill";
import { READING_LINE_PX } from "@/lib/reading-position";

// The Original view of a PDF import (SPEC.md §30): the PDF's own pages,
// drawn from the stored file, in place of the page editor's text. A view of
// this browser tab, kept per document: the document, its text, and every
// anchor stay as they are, and nothing is saved. The switch (Text, Original)
// stands in the title row after the import line; Search the menus has both.

const originalKey = (documentId: string) => `unitos-docs-original:${documentId}`;

function storedOriginal(documentId: string): boolean {
  try {
    return sessionStorage.getItem(originalKey(documentId)) === "1";
  } catch {
    return false;
  }
}

function storeOriginal(documentId: string, on: boolean): void {
  try {
    if (on) sessionStorage.setItem(originalKey(documentId), "1");
    else sessionStorage.removeItem(originalKey(documentId));
  } catch {
    // Kept for this visit only.
  }
}

/** The page at the reading line: the last element of `selector` whose top
    is at or above it, read from its data attribute `key`. */
function pageAtLine(shell: HTMLElement, selector: string, key: string): number | null {
  const scroller = scrollParent(shell);
  if (!scroller) return null;
  const header = shell.querySelector<HTMLElement>(".docs-header");
  const line = (header?.getBoundingClientRect().bottom ?? scroller.getBoundingClientRect().top) + READING_LINE_PX;
  let found: number | null = null;
  for (const el of shell.querySelectorAll<HTMLElement>(selector)) {
    if (found !== null && el.getBoundingClientRect().top > line) break;
    const page = Number(el.dataset[key]);
    if (Number.isInteger(page) && page >= 1) found = page;
  }
  return found;
}

/** The pane scrolled so the page's first element of `selector` stands under
    the header. */
function scrollToPage(shell: HTMLElement, selector: string): void {
  const scroller = scrollParent(shell);
  const el = shell.querySelector<HTMLElement>(selector);
  if (!scroller || !el) return;
  const header = shell.querySelector<HTMLElement>(".docs-header");
  const under = header?.getBoundingClientRect().bottom ?? scroller.getBoundingClientRect().top;
  scroller.scrollTop += el.getBoundingClientRect().top - under - 12;
}

/** Whether the Original view is on, kept per document for the tab's visit,
    and the switch. A switch keeps the PDF's page at the reading line. */
export function useOriginal(
  editor: Editor | null,
  documentId: string,
  applies: boolean,
  shellRef: RefObject<HTMLDivElement | null>,
): [boolean, (on: boolean) => void] {
  // The page editor draws in the browser only (reader.tsx), so the tab's
  // choice is read at once.
  const [on, setOn] = useState(() => applies && storedOriginal(documentId));
  // The page to stand at after the switch draws.
  const place = useRef<number | null>(null);
  const choose = useCallback(
    (next: boolean) => {
      const shell = shellRef.current;
      if (shell) {
        place.current = next
          ? pageAtLine(shell, ".docs-prose [data-page-start]", "pageStart")
          : pageAtLine(shell, "[data-original-page]", "originalPage");
      }
      setOn(next);
      storeOriginal(documentId, next);
    },
    [documentId, shellRef],
  );
  useLayoutEffect(() => {
    const shell = shellRef.current;
    const page = place.current;
    place.current = null;
    if (!shell || page === null) return;
    scrollToPage(shell, on ? `[data-original-page="${page}"]` : `.docs-prose [data-page-start="${page}"]`);
  }, [on, shellRef]);
  useEffect(() => {
    if (!editor || !applies) return;
    const dom = editor.view.dom;
    const onEvent = (e: Event) => choose((e as CustomEvent<boolean>).detail === true);
    dom.addEventListener(PAGE_EVENT.original, onEvent);
    return () => dom.removeEventListener(PAGE_EVENT.original, onEvent);
  }, [editor, applies, choose]);
  return [applies && on, choose];
}

/** The switch in the title row: Text, the page editor's text, or Original,
    the PDF's own pages. */
export function OriginalSwitch({ on, onChoose }: { on: boolean; onChoose: (on: boolean) => void }) {
  const t = useT();
  return (
    <div className="docs-original-switch" role="group" aria-label={t("docsPage.original")} data-edit-control>
      <button type="button" aria-pressed={!on} data-track="docs:view-text" onClick={() => on && onChoose(false)}>
        <TextViewIcon />
        {t("docsPage.originalText")}
      </button>
      <button type="button" aria-pressed={on} data-track="docs:view-original" onClick={() => !on && onChoose(true)}>
        <OriginalViewIcon />
        {t("docsPage.original")}
      </button>
    </div>
  );
}

/** Lines of text: the Text view. */
function TextViewIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  );
}

/** A sheet with a folded corner: the PDF's own page. */
function OriginalViewIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

/** One page of the PDF. It keeps the first page's shape until its image
    arrives, so the pages after it hold their place. */
function OriginalPage({
  documentId,
  page,
  eager,
  aspect,
  label,
  children,
}: {
  documentId: string;
  page: number;
  eager: boolean;
  aspect: number;
  label: string;
  // The page's layer: the stored regions and the tools (original-select.tsx).
  children: React.ReactNode;
}) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const ref = useRef<HTMLImageElement>(null);
  // An image the browser kept is complete before React listens.
  useEffect(() => {
    const img = ref.current;
    if (img?.complete) setState(img.naturalWidth > 0 ? "loaded" : "failed");
  }, []);
  return (
    <div
      className="docs-original-page"
      data-original-page={page}
      data-page-loading={state === "loading" || undefined}
      style={state === "loaded" ? undefined : { aspectRatio: String(aspect) }}
    >
      {state !== "failed" && (
        // eslint-disable-next-line @next/next/no-img-element -- a render of the reader's own file, behind the session
        <img
          ref={ref}
          src={originalPageUrl(documentId, page)}
          alt={label}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onLoad={() => setState("loaded")}
          onError={() => setState("failed")}
        />
      )}
      {state === "loaded" && children}
    </div>
  );
}

const NO_MARKS: OriginalMark[] = [];

/** The PDF's pages, top to bottom: the pages the reader chose at the add,
    or every page. */
export function OriginalPages({
  documentId,
  notebookId,
  canEdit,
  refreshKey,
  pages,
  pdfPages,
  setup,
}: {
  documentId: string;
  notebookId: string;
  // An editor of the project draws regions; a viewer reads them.
  canEdit: boolean;
  // Changes when the page's data arrives again: the regions are read again.
  refreshKey: unknown;
  pages: number | null;
  pdfPages: PageRange[] | null;
  setup: PageSetup;
}) {
  const t = useT();
  const list = useMemo(
    () => (pdfPages ? rangePages(pdfPages) : Array.from({ length: pages ?? 1 }, (_, i) => i + 1)),
    [pdfPages, pages],
  );
  const frame = pageFrame(setup);
  // The regions drawn on the pages, and where Add to notes lands.
  const [stored, setStored] = useState<{ marks: OriginalMark[]; sectionId: string | null }>({ marks: [], sectionId: null });
  const [saves, setSaves] = useState(0);
  useEffect(() => {
    let stale = false;
    fetch(`/api/documents/${documentId}/original-marks?notebookId=${encodeURIComponent(notebookId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { marks: OriginalMark[]; sectionId: string | null } | null) => {
        if (data && !stale) setStored(data);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [documentId, notebookId, refreshKey, saves]);
  // A mark whose note this tab deleted goes at once.
  const removed = useRemovedNotes();
  const marksByPage = useMemo(() => {
    const by = new Map<number, OriginalMark[]>();
    for (const mark of stored.marks) {
      if (removed.has(mark.noteId)) continue;
      by.set(mark.page, [...(by.get(mark.page) ?? []), mark]);
    }
    return by;
  }, [stored.marks, removed]);
  // A jump to a region (?src=, a quote symbol's press): its page comes into
  // view and the region pulses. After the reader's own scroll to the row.
  const src = useSearchParams().get("src");
  const rootRef = useRef<HTMLDivElement>(null);
  const known = src !== null && stored.marks.some((m) => m.sourceId === src);
  useEffect(() => {
    if (!src || !known) return;
    let el: Element | null = null;
    const timer = setTimeout(() => {
      el = rootRef.current?.querySelector(`[data-source-id="${CSS.escape(src)}"]`) ?? null;
      el?.scrollIntoView({ block: "center" });
      el?.classList.add("docs-original-flash");
    }, 250);
    return () => {
      clearTimeout(timer);
      el?.classList.remove("docs-original-flash");
    };
  }, [src, known]);
  // The page that holds the region being drawn or asked about.
  const [active, setActive] = useState<number | null>(null);
  const saved = useCallback(() => setSaves((n) => n + 1), []);
  return (
    <div ref={rootRef} className="docs-original" data-docs-original style={{ "--docs-original-width": `${Math.round(frame.width)}px` } as React.CSSProperties}>
      {list.map((page, i) => (
        <OriginalPage
          key={page}
          documentId={documentId}
          page={page}
          eager={i < 2}
          aspect={frame.width / frame.height}
          label={t("docsInsert.pageStart", { page: String(page) })}
        >
          <OriginalLayer
            documentId={documentId}
            notebookId={notebookId}
            page={page}
            marks={marksByPage.get(page) ?? NO_MARKS}
            canEdit={canEdit}
            sectionId={stored.sectionId}
            active={active === page}
            onActive={() => setActive(page)}
            onSaved={saved}
          />
        </OriginalPage>
      ))}
    </div>
  );
}
