"use client";

import type { Editor } from "@tiptap/core";
import { useMemo, useSyncExternalStore } from "react";
import type { PageSetup } from "@/lib/docs/schema";
import type { TextWidth } from "@/components/docs/page/geometry";
import { MAX_WAIT_MS, SAVE_DELAY_MS, retryWait, saveOnLeave, type SaveState } from "@/components/docs/use-docs-save";

// The page area's state (SPEC.md §29), one store per editor: the ruler
// under the toolbar, the canvas, the dialogs, and the commands Search the
// menus runs all read and change it. The page setup is the document's (saved
// with PATCH /api/documents/[documentId]/rich-text); the ruler, the outline,
// and the text width are the reader's own, kept per browser. A header or
// footer saves as the text does (use-docs-save.ts).
//
// The saved setup and the drawn page are apart: `setup` is only ever the
// saved setup, and `reflowed` says the pages are drawn pageless for this
// browser (a phone, a PDF import read pageless: page/reflow.tsx). What draws
// the page reads drawnSetup / useDrawnSetup; what saves reads `setup`, so a
// page drawn pageless never saves `pageless: true`.

export type HeaderArea = "header" | "footer";

/** The commands reach the page's parts through these events, raised on the
    page's text (fireDocs). */
export const PAGE_EVENT = {
  /** Enter the header or the footer of the page that holds the caret. */
  editHeader: "docs:page-edit-header",
  /** Put the page count at the caret of the header or footer being edited. */
  pageCount: "docs:page-count",
  /** View > Full screen: the page alone, the header hidden (docs-editor.tsx). */
  fullScreen: "docs:full-screen",
  /** Read pageless (true) or Show pages (false): a PDF import's view in
      Viewing (page/reflow.tsx). */
  reflow: "docs:page-reflow",
  /** Original (true) or Text (false): a PDF import's view (page/original.tsx). */
  original: "docs:page-original",
} as const;

export type EditHeaderDetail = { area: HeaderArea };

type PageState = {
  documentId: string;
  /** The document's saved page setup. Every save starts from it. */
  setup: PageSetup;
  /** A paged document drawn pageless in this browser (page/reflow.tsx): a
      view; the setup stays as it is. */
  reflowed: boolean;
  /** The page's zoom as a factor, Fit worked out. */
  scale: number;
  /** The pages the pagination drew. */
  pages: number;
  showRuler: boolean;
  /** Show print layout: off, the pages sit edge to edge without their top
      and bottom margins (Docs' compact view). */
  printLayout: boolean;
  /** The outline panel: open, and its width in px. */
  outlineOpen: boolean;
  outlineWidth: number;
  /** Whether the canvas has the room for the outline button beside the text
      column (SPEC.md §29). With no room the button would stand over the
      first letters of the lines, so the toolbar's row carries it instead
      (areas/page.tsx measures it, toolbar.tsx draws it). */
  outlineRoom: boolean;
  textWidth: TextWidth;
  dialog: "setup" | "pageNumbers" | "headerFormat" | "copy" | "compare" | "watermark" | "details" | "lineNumbers" | "translate" | null;
  /** The header or footer being edited, and on which page. */
  editing: { area: HeaderArea; page: number } | null;
  /** The page setup's save, for the title row's status. */
  setupSave: SaveState;
};

type Listener = () => void;

export type PageStore = {
  get: () => PageState;
  set: (patch: Partial<PageState>) => void;
  subscribe: (listener: Listener) => () => void;
  /** Change the page setup and save it. */
  saveSetup: (next: PageSetup) => Promise<void>;
  /** Change the page setup and save it after a pause (header typing). */
  editSetup: (next: PageSetup) => void;
  /** Change DocsEditor's zoom. */
  zoomTo: (zoom: number | "fit") => void;
  /** The canvas hands in DocsEditor's zoom setter. */
  bindZoom: (zoomTo: (zoom: number | "fit") => void) => void;
  /** While printing, layout changes are not the reader's choice. */
  setPrinting: (on: boolean) => void;
  /** The canvas hands in what runs after a setup is saved: the page's
      props refresh, so every area reads the new setup. */
  bindSaved: (fn: () => void) => void;
  /** Saves waiting or not answered yet. */
  pendingSaves: () => number;
};

const RULER_KEY = "unitos-docs-ruler";
const PRINT_LAYOUT_KEY = "unitos-docs-print-layout";
// The reader's own open or close of the outline. The key before it
// ("unitos-docs-outline") also held the opens a new, empty document made by
// itself, so it is not read: those were not the reader's choice.
const OUTLINE_KEY = "unitos-docs-outline-choice";
const OUTLINE_WIDTH_KEY = "unitos-docs-outline-width";
const TEXT_WIDTH_KEY = "unitos-docs-text-width";

/** The panel's width bounds, Docs': 163 to 280 px. */
export const OUTLINE_MIN = 163;
export const OUTLINE_MAX = 280;

export function readPref(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice holds for this page only.
  }
}

const stores = new WeakMap<Editor, PageStore>();

function createStore(editor: Editor, documentId: string, setup: PageSetup): PageStore {
  const width = readPref(TEXT_WIDTH_KEY);
  const outlineWidth = Number(readPref(OUTLINE_WIDTH_KEY));
  // The outline is closed until the reader opens it; the reader's choice is
  // kept per document.
  const outlinePref = readPref(`${OUTLINE_KEY}:${documentId}`);
  let state: PageState = {
    documentId,
    setup,
    reflowed: false,
    scale: 1,
    pages: 1,
    showRuler: readPref(RULER_KEY) !== "0",
    printLayout: readPref(PRINT_LAYOUT_KEY) !== "0",
    outlineOpen: outlinePref === "1",
    outlineWidth: Number.isFinite(outlineWidth) && outlineWidth >= OUTLINE_MIN && outlineWidth <= OUTLINE_MAX ? outlineWidth : 240,
    // Full until the reader picks a width: the text fills the pane.
    textWidth: width === "narrow" || width === "medium" || width === "wide" ? width : "full",
    dialog: null,
    editing: null,
    setupSave: "saved",
    outlineRoom: true,
  };
  const listeners = new Set<Listener>();
  let saving: Promise<void> = Promise.resolve();
  let zoomSetter: (zoom: number | "fit") => void = () => {};
  let savedHook: () => void = () => {};
  let pending = 0;
  // The save a change waits for, since when changes wait, the failed saves
  // in a row, and whether the editor went away.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstChangeAt: number | null = null;
  let retries = 0;
  let closed = false;
  const saveLater = (wait: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void store.saveSetup(state.setup), wait);
  };
  const url = `/api/documents/${documentId}/rich-text`;
  // Leaving with a change not saved: one last save, and the browser's warning.
  const onLeave = (e: BeforeUnloadEvent) => saveOnLeave(e, url, "PATCH", { pageSetup: state.setup });
  // The editor goes away: what waits is saved once, with no try after it and
  // no warning on leaving.
  editor.on("destroy", () => {
    closed = true;
    if (timer) void store.saveSetup(state.setup);
    window.removeEventListener("beforeunload", onLeave);
  });
  // Printing turns the print layout on for the length of the print.
  let printing = false;
  const store: PageStore = {
    get: () => state,
    set: (patch) => {
      const next = { ...state, ...patch };
      if (patch.showRuler !== undefined && patch.showRuler !== state.showRuler) writePref(RULER_KEY, patch.showRuler ? "1" : "0");
      if (patch.printLayout !== undefined && patch.printLayout !== state.printLayout && !printing) {
        writePref(PRINT_LAYOUT_KEY, patch.printLayout ? "1" : "0");
      }
      if (patch.outlineOpen !== undefined && patch.outlineOpen !== state.outlineOpen) {
        writePref(`${OUTLINE_KEY}:${state.documentId}`, patch.outlineOpen ? "1" : "0");
      }
      if (patch.outlineWidth !== undefined && patch.outlineWidth !== state.outlineWidth) writePref(OUTLINE_WIDTH_KEY, String(patch.outlineWidth));
      if (patch.textWidth !== undefined && patch.textWidth !== state.textWidth) writePref(TEXT_WIDTH_KEY, patch.textWidth);
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    saveSetup: async (next) => {
      // This save carries every change made so far.
      if (timer) clearTimeout(timer);
      timer = null;
      firstChangeAt = null;
      store.set({ setup: next, setupSave: "saving" });
      window.addEventListener("beforeunload", onLeave);
      pending += 1;
      // Saves run one after another, so the last change is the one stored.
      saving = saving.then(async () => {
        let result: SaveState = "offline";
        try {
          const res = await fetch(url, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pageSetup: next }),
          });
          result = res.ok ? "saved" : res.status >= 500 ? "offline" : "error";
          if (res.ok) savedHook();
        } catch {
          // No connection: tried again below.
        }
        pending -= 1;
        if (pending > 0 || timer) return;
        if (result === "saved" || closed) {
          retries = 0;
          window.removeEventListener("beforeunload", onLeave);
        } else {
          // A failed save tries again, waiting longer each time.
          retries = Math.min(retries + 1, 5);
          saveLater(retryWait(retries));
        }
        store.set({ setupSave: result });
      });
      await saving;
    },
    editSetup: (next) => {
      store.set({ setup: next, setupSave: "saving" });
      window.addEventListener("beforeunload", onLeave);
      firstChangeAt ??= Date.now();
      saveLater(Date.now() - firstChangeAt >= MAX_WAIT_MS ? 0 : SAVE_DELAY_MS);
    },
    pendingSaves: () => pending + (timer ? 1 : 0),
    zoomTo: (zoom) => zoomSetter(zoom),
    bindZoom: (fn) => {
      zoomSetter = fn;
    },
    setPrinting: (on) => {
      printing = on;
    },
    bindSaved: (fn) => {
      savedHook = fn;
    },
  };
  return store;
}

/** The page store of an editor, made on first use. */
export function pageStore(editor: Editor, documentId: string, setup: PageSetup): PageStore {
  let store = stores.get(editor);
  if (!store) {
    store = createStore(editor, documentId, setup);
    stores.set(editor, store);
  }
  return store;
}

/** The page store, when the page has mounted. */
export function findPageStore(editor: Editor): PageStore | null {
  return stores.get(editor) ?? null;
}

/** The setup the page is drawn with: the saved setup, pageless while the
    pages are drawn pageless. Never saved. */
export function drawnSetup(setup: PageSetup, reflowed: boolean): PageSetup {
  return reflowed && !setup.pageless ? { ...setup, pageless: true } : setup;
}

/** The page is drawn pageless: the document is pageless, or its pages are
    drawn pageless in this browser. */
export const drawnPageless = (state: Pick<PageState, "setup" | "reflowed">): boolean => state.setup.pageless || state.reflowed;

/** The drawn setup, followed. */
export function useDrawnSetup(store: PageStore): PageSetup {
  const setup = usePageState(store, (s) => s.setup);
  const reflowed = usePageState(store, (s) => s.reflowed);
  return useMemo(() => drawnSetup(setup, reflowed), [setup, reflowed]);
}

/** Read one value of the page state and follow it. */
export function usePageState<T>(store: PageStore, select: (state: PageState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(store.get()),
  );
}

const noStore = () => () => {};

/** Whether the outline button fits beside the text column; false puts it in
    the toolbar's row (SPEC.md §29). */
export function useOutlineRoom(editor: Editor | null, documentId: string, setup: PageSetup): boolean {
  const store = editor ? pageStore(editor, documentId, setup) : null;
  return useSyncExternalStore<boolean>(
    store?.subscribe ?? noStore,
    () => store?.get().outlineRoom ?? true,
    () => true,
  );
}

/** The title row's save state: the text's (use-docs-save.ts) until the text
    is saved, then the page setup's. */
export function useSaveState(editor: Editor | null, documentId: string, setup: PageSetup, text: SaveState): SaveState {
  const store = editor ? pageStore(editor, documentId, setup) : null;
  const page = useSyncExternalStore<SaveState>(
    store?.subscribe ?? noStore,
    () => store?.get().setupSave ?? "saved",
    () => "saved",
  );
  return text === "saved" ? page : text;
}
