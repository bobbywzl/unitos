"use client";

import { NoteSelectionLink } from "@/components/links/note-link-start";
import Link, { useLinkStatus } from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { FullReading } from "@/components/reader/full-reading";
import { useUnderDocsHeader } from "@/components/reader/under-docs-header";
import type {
  CorpusDistillationView,
  GraphEdge,
  GraphNode,
  AwayChange,
  HistoryEntry,
  GeneratedDocumentView,
  NotebookView,
  NoteView,
  RecommendedLinkView,
} from "@/lib/types";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CommentIcon,
  EditsIcon,
  GraphIcon,
  ThumbsUpIcon,
  NotesIcon,
  DownloadIcon,
  OfflineIcon,
  PlusIcon,
  QuestionIcon,
  QuoteIcon,
  ShareIcon,
  SparkleIcon,
} from "@/components/icons";
import { ClickTracker } from "@/components/click-tracker";
import { FunnelStepMark } from "@/components/funnel-step";
import { CollabProvider, type CollabState } from "@/components/collab/collab-context";
import { AwayBars } from "@/components/collab/away-bars";
import { HistoryPanel } from "@/components/collab/history-control";
import { FEEDBACK_OPEN_EVENT } from "@/components/feedback-button";
import { ShareControl } from "@/components/collab/share-control";
import { ADD_DOCUMENT_OPEN_EVENT, SHARE_OPEN_EVENT, TOP_ROW, TopMenu, type PhoneMenuState } from "@/components/reader/top-menu";
import { OfflineStatus } from "@/components/offline-status";
import { useNotebookSync } from "@/components/collab/use-sync";
import { GraphOverlay } from "@/components/graph/graph-overlay";
import type { SharedShape } from "@/lib/graph/shared-shape";
import { OPEN_GRAPH_EVENT } from "@/lib/links/pick";
import { StitchBox } from "@/components/graph/stitch-box";
import { VisualizationViewer } from "@/components/reader/visualization-viewer";
import { CorpusDistillPage } from "@/components/reader/corpus-distill-page";
import { GuideDialog } from "@/components/guide-dialog";
import { useT } from "@/components/lang-provider";
import { NotebookTitle } from "@/components/notebook-title";
import { BOTTOM_STATUS, ProgressBar } from "@/components/progress-bar";
import { LoadingDots } from "@/components/thinking";
import { SaveIndicator } from "@/components/save-indicator";
import { OpenDocumentProvider } from "@/components/reader/open-document-context";
import {
  listSaved,
  noSaves,
  offlineSupported,
  removeSaved,
  runningSaves,
  startSave,
  subscribeRunning,
  subscribeSaved,
} from "@/lib/offline/saved";
import { saveAudio } from "@/lib/offline/audio-save";
import { ACCOUNT_HEADER } from "@/lib/constants";
import { tabAccount } from "@/lib/tab-account";
import { escapeLayerOpen, focusWhenDrawn, useEscapeLayer } from "@/lib/escape-layers";
import { FloatingNoteEditor } from "@/components/outline/floating-note-editor";
import { OPEN_CONVERSATION_EVENT } from "@/lib/assistant/open-conversation";
import { readOpenExtract, readOpenFlag, writeOpenExtract, writeOpenFlag } from "@/lib/open-cards";
import { readTrayFold, subscribeTrayFold } from "@/lib/assistant/side-chat-open";
import { NotesTray } from "@/components/outline/notes-tray";
import { useSidebarScope } from "@/lib/sidebar-scope";
import { Presence } from "@/components/presence";
import { flattenNotes, noteInDocument, useOutline } from "@/components/outline/use-outline";
import { MergeUndoBar } from "@/components/outline/merge-undo";
import { DocumentBar, type AttachedDocument } from "@/components/reader/document-bar";
import { actionClass, useDocumentActionsSlot } from "@/components/reader/document-actions";
import { DOWNLOAD_OPEN_EVENT, DownloadMenu } from "@/components/reader/download-menu";
import type { DocumentFolderView } from "@/components/reader/document-folders";
import { useDrawnView, type ReaderViewKind } from "@/components/reader/reader-panes";
import type { DriveConfig } from "@/lib/drive/config";
import type { TKey } from "@/lib/i18n/dictionaries";
import {
  RESTORE_STYLE_ID,
  RESTORE_STYLE_MS,
  restoreScript,
  trayFoldsByDefault,
  trayStateKey,
} from "@/lib/reading-position";

// History (SPEC.md §12) is a tab of the tray, opened from the header's
// History button (below md, from the phone menu); it took in the rail's
// Edits tab, whose rows are its This document.
type Tab = "notes" | "assistant" | "distill" | "annotations" | "history";

/** The back arrow, and three dots in a wave while the dashboard opens: the
    press answers at once, and the dashboard lands half a second later. */
function BackArrow() {
  const { pending } = useLinkStatus();
  return pending ? <LoadingDots /> : <ArrowLeftIcon size={18} />;
}

const TAB_TITLES: Record<Tab, TKey> = {
  notes: "panes.notes",
  assistant: "panes.assistant",
  distill: "panes.distill",
  annotations: "panes.annotations",
  history: "panes.history",
};

const RAIL_BUTTON =
  "relative flex size-[38px] items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800";
const RAIL_BUTTON_ON = "relative flex size-[38px] items-center justify-center rounded-full bg-clay-200 text-clay-800";
// The peek (md+): how long the pointer rests on the rail before the folded
// tray draws, how long off the rail and the tray before it folds, and the
// tray column's slide (globals.css .tray-column). The column lies over the
// reader, its right edge at the rail's left (the rail is 52px wide), one
// layer over the page editor's header (z-index 35, docs/css/page.css) and
// under the app's menus (40) and dialogs (50).
const PEEK_OPEN_MS = 140;
const PEEK_CLOSE_MS = 260;
const PEEK_SLIDE_MS = 320;
const PEEK_COLUMN = "md:absolute md:inset-y-0 md:right-[52px] md:z-[36] md:shadow-[-14px_0_36px_-14px_rgb(0_0_0/0.22)]";
// The strip's edge buttons (a split view): one scrolls to the tray, one back
// to the documents. md+ only — below md the tray is a sheet, never a screen.
const STRIP_BUTTON =
  "absolute top-1/2 z-30 hidden size-8 -translate-y-1/2 items-center justify-center rounded-full bg-card text-sand-600 shadow-float hover:text-clay-800 md:flex print:hidden";
// The sheet's height below md: 60% of the screen, at least 400px so the assistant's thread keeps a few lines
// above its input, and never so tall that less than 150px of the page shows
// above it. A set height, not a cap: the assistant pins its input to the
// sheet's foot and scrolls its thread, which needs a height to fill.
const SHEET_HEIGHT = "max-md:h-[min(max(60%,400px),calc(100%-150px))]";
// md and up: the tray is the side column; below it, the sheet.
const MD_QUERY = "(min-width: 768px)";
// How long a jump to a tray card waits for the card to show: a note just
// made arrives with the refresh, seconds on a slow network.
const FLASH_WAIT_MS = 15_000;

// Tray width bounds: the bar between the reader and the tray drags within
// these, so it can never overextend — the tray keeps a readable minimum and
// the reader keeps room for the article column.
const TRAY_DEFAULT = 352;
const TRAY_MIN = 280;
const TRAY_MAX = 640;
const READER_MIN = 420;
const RAIL_WIDTH = 52;
const TRAY_WIDTH_STORE = "unitos-tray-width";

function clampTrayWidth(width: number): number {
  const window_ = typeof window !== "undefined" ? window.innerWidth : 1440;
  const max = Math.max(TRAY_MIN, Math.min(TRAY_MAX, window_ - READER_MIN - RAIL_WIDTH));
  return Math.round(Math.max(TRAY_MIN, Math.min(width, max)));
}

// The tray (design 1a): the document owns the page, notes live in a drawer on the
// right, and the drawer folds down to the icon strip. The strip never leaves, so
// notes and the assistant are always one click away.
export function Workspace({
  notebook,
  documents,
  folders,
  readerView,
  activeDocumentId,
  drive,
  figureGaps,
  browserConfigured,
  reader,
  assistant,
  distillPanel,
  annotationsPanel,
  annotationCount,
  distillationCount,
  collab,
  rev,
  graph,
  history,
  documentHistory,
  awayChanges,
  liveBlockIds,
  corpusDistillations,
}: {
  notebook: NotebookView;
  documents: AttachedDocument[];
  // The project's folders (SPEC.md §6): the document list draws them.
  folders: DocumentFolderView[];
  // The reader view (reader-panes.tsx): a split view puts the reader and the
  // tray in the strip below.
  readerView: ReaderViewKind;
  activeDocumentId: string | null;
  drive: DriveConfig | null;
  // The open document's captions left without their figure, and whether a
  // browser is configured to render them (document-bar.tsx; SPEC.md §15).
  figureGaps: string[];
  browserConfigured: boolean;
  reader: React.ReactNode;
  assistant: React.ReactNode;
  distillPanel: React.ReactNode;
  annotationsPanel: React.ReactNode;
  annotationCount: number;
  distillationCount: number;
  collab: CollabState;
  rev: number;
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    recommended: RecommendedLinkView[];
    // The pages Stitch wrote for the project (SPEC.md §22).
    generated: GeneratedDocumentView[];
    // Runs of Recommend links this account has left this month (SPEC.md §13).
    linkScansLeft: number;
    // The shape the project's people share (lib/graph/shared-shape.ts).
    shape: SharedShape | null;
    // The links collaborators changed while the account was away: the
    // link's id and the collaborator's (lib/history/away.ts).
    awayLinks: Record<string, string>;
  };
  history: HistoryEntry[];
  // History's This document: the open document's edits, and its blocks
  // (an edit reverts while its block is there).
  documentHistory: HistoryEntry[];
  // The change bars: what collaborators changed in the open document while
  // the account was away (lib/history/away.ts).
  awayChanges: AwayChange[];
  liveBlockIds: string[];
  corpusDistillations: CorpusDistillationView[];
}) {
  const t = useT();
  const canEdit = collab.canEdit;
  // The open document, when Stitch wrote it and the project has two other
  // documents to read.
  const stitchPage = useMemo(
    () => (graph.nodes.length >= 3 ? (graph.generated.find((g) => g.id === activeDocumentId) ?? null) : null),
    [graph.generated, graph.nodes.length, activeDocumentId],
  );
  // A generated document opens in the page editor: Stitch stands under its
  // header and its Unitos row, not on them.
  const readerScreenRef = useRef<HTMLDivElement>(null);
  const underDocsHeader = useUnderDocsHeader(readerScreenRef, stitchPage !== null);
  // The reader changed width (the tray opened or folded, the window was
  // resized): the article column takes its new place at once (globals.css
  // .pane-resized). Its slide is for a change in the same pane, a card's
  // room; across a width change the slide started from the old place worked
  // out in the new width, so the words moved one way, then back. The
  // observer runs before the frame's paint, so the slide is never drawn.
  useEffect(() => {
    const screen = readerScreenRef.current;
    if (!screen) return;
    let width: number | null = null;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      const next = screen.clientWidth;
      const first = width === null;
      if (next === width) return;
      width = next;
      if (first) return;
      screen.classList.add("pane-resized");
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => screen.classList.remove("pane-resized"));
      });
    });
    observer.observe(screen);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      screen.classList.remove("pane-resized");
    };
  }, []);
  // The tray's notes: the open document's alone, or every note of the
  // project, as the reader picked (lib/sidebar-scope.ts, SPEC.md §6).
  const [noteScope, setNoteScope] = useSidebarScope();
  const { tree, pending, pendingElsewhere, actions, lastRejected, undoReject } = useOutline(
    notebook,
    canEdit,
    activeDocumentId,
    noteScope === "document",
  );
  // The project holds a note, in this document or outside it: the tray
  // shows its scope switch.
  const projectHasNotes = useMemo(() => flattenNotes(notebook.sections).length > 0, [notebook.sections]) || pendingElsewhere > 0;
  // A note the reader asked to see (dissect:show-note) that This document
  // hides, another document's or the project's: the tray goes to All, so
  // the note is there to see.
  const [wantedNoteId, setWantedNoteId] = useState<string | null>(null);
  useEffect(() => {
    const onShow = (e: Event) => setWantedNoteId((e as CustomEvent<{ noteId: string }>).detail.noteId);
    window.addEventListener("dissect:show-note", onShow);
    return () => window.removeEventListener("dissect:show-note", onShow);
  }, []);
  useEffect(() => {
    if (!wantedNoteId) return;
    const note = flattenNotes(notebook.sections).find((n) => n.id === wantedNoteId);
    // Not in the server's tree yet (a new note, a restore): the refresh brings it.
    if (!note) return;
    if (noteScope === "document" && activeDocumentId && !noteInDocument(note, activeDocumentId)) setNoteScope("project");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWantedNoteId(null);
  }, [wantedNoteId, notebook.sections, noteScope, activeDocumentId, setNoteScope]);
  // Live sync: poll the corpus's rev, refresh when another account changes it,
  // and learn who else is here (SPEC.md gained this with sharing).
  const presence = useNotebookSync({
    notebookId: notebook.id,
    documentId: activeDocumentId,
    rev,
    enabled: true,
    accountId: collab.authOn ? collab.myId : null,
  });
  // The open document is the one this project opens next time with no
  // document in its address (SPEC.md §6, LastDocument). Fire and forget, as
  // the reading position's save: a lost save opens the project on an older
  // document, and loses no work. The tab's account rides along, so a tab the
  // browser has since signed into another account saves nothing.
  useEffect(() => {
    if (!activeDocumentId) return;
    const account = tabAccount();
    fetch(`/api/notebooks/${notebook.id}/last-document`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(account ? { [ACCOUNT_HEADER]: account } : {}) },
      body: JSON.stringify({ documentId: activeDocumentId }),
    }).catch(() => {
      // offline, or the network dropped: the project opens the older document
    });
  }, [notebook.id, activeDocumentId]);
  // Each tab keeps its own document. An address with no document (the
  // dashboard's card, Back to the project) opens LastDocument, which every
  // tab of the account moves; the tab's next render (a refresh when the
  // project changes, or when the tab comes back into view) would open
  // another tab's document. So the address names the open document at once.
  // The router must take the new address, or its refresh puts the old one
  // back (next/dist/client/components/app-router.js): the state is null,
  // and the call waits a task, because on the first load this effect runs
  // before the router's own effect starts watching replaceState. The
  // router then renders this same page again, with no request.
  useEffect(() => {
    if (!activeDocumentId) return;
    const timer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      if (url.pathname !== `/n/${notebook.id}` || url.searchParams.has("doc")) return;
      url.searchParams.set("doc", activeDocumentId);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [notebook.id, activeDocumentId]);
  const [collapsed, setCollapsed] = useState(false);
  // Set while the tray is folded for a floating note (below), so that fold is
  // undone when the note docks or closes.
  const foldedForFloat = useRef(false);
  // Below md the tray is a bottom sheet over the reader, opened from the
  // phone menu; mobileTray tracks it. On md+ the md: overrides put the same
  // aside back in the side column, so the flag is inert there.
  const [mobileTray, setMobileTray] = useState(false);
  // A phone's layout (below md): no rail and no bottom bar; the phone menu
  // holds the tray's tabs and what the header has no room for.
  const phone = useSyncExternalStore(subscribeNarrow, readNarrow, () => false);
  // The phone menu (top-menu.tsx): closed, a phone's reader shows the
  // document and the menu's button alone.
  const [phoneMenu, setPhoneMenu] = useState<PhoneMenuState>("closed");
  // Add to notes keeps a closed tray closed, by the tray's state, not the
  // width: a phone's closed sheet, or a folded tray on md+ (EDGE13-08). The
  // Notes button blooms once instead (notesBloom counts the adds, so each
  // one replays it).
  const quietAdd = useRef({ phone, sheetOpen: mobileTray, folded: collapsed });
  useEffect(() => {
    quietAdd.current = { phone, sheetOpen: mobileTray, folded: collapsed };
  }, [phone, mobileTray, collapsed]);
  const [notesBloom, setNotesBloom] = useState(0);
  // A jump opens the sheet below md, as the phone menu's tiles do. On md+ the flag
  // stays as it is: the rail reads it to tell a second press on the open tab.
  const openSheet = useCallback(() => {
    if (!window.matchMedia(MD_QUERY).matches) setMobileTray(true);
  }, []);
  // The tray's aside: a jump looks for its card here, not in the page editor,
  // whose note marks carry the note's id too.
  const trayRef = useRef<HTMLElement>(null);
  // The tray's width on md+: dragged by the bar between the reader and the
  // tray, clamped by clampTrayWidth, remembered per browser.
  const [trayWidth, setTrayWidth] = useState(TRAY_DEFAULT);
  const [tab, setTab] = useState<Tab>("notes");
  // The notes stay mounted, hidden, once shown: a return to Notes draws no
  // card anew (NOTE14-06).
  const [notesShown, setNotesShown] = useState(tab === "notes");
  if (tab === "notes" && !notesShown) setNotesShown(true);
  // The tray per tab and per project: the reader's own open or fold and the
  // tab, saved when the reader makes them (the rail, a jump to a note or an
  // annotation, Show all comments), so a full page load (a new deploy turns
  // the next refresh into one) keeps a tray the reader folded (reader
  // report). Until then each document opens with the tray's default: folded
  // for a blank document in a window without room for its whole toolbar
  // beside the tray (SPEC.md §29). The folds the workspace makes by itself
  // are never saved. The inline restore script (lib/reading-position.ts)
  // folds the tray before the first paint; these set the state after it.
  const trayStoreKey = trayStateKey(notebook.id);
  // Back to Normal draws at the press (reader-panes.tsx): the tray takes its
  // place in the same frame as the panes.
  const drawnView = useDrawnView(readerView);
  const rememberTray = useCallback(
    (next: { collapsed: boolean; tab: Tab }) => {
      try {
        sessionStorage.setItem(trayStoreKey, JSON.stringify(next));
      } catch {
        // storage unavailable: nothing to remember
      }
    },
    [trayStoreKey],
  );
  useLayoutEffect(() => {
    const saved = storedTray(trayStoreKey, canEdit);
    if (!saved) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setCollapsed(saved.collapsed);
    setTab(saved.tab);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [trayStoreKey, canEdit]);
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!storedTray(trayStoreKey, canEdit)) setCollapsed(trayFoldsByDefault(drawnView !== "normal"));
  }, [trayStoreKey, canEdit, activeDocumentId, drawnView]);
  // The script's style rules leave once React owns the tray and the entrance
  // fades are past: the tray can then slide, and the fade cannot start late.
  useEffect(() => {
    const timer = setTimeout(() => document.getElementById(RESTORE_STYLE_ID)?.remove(), RESTORE_STYLE_MS);
    return () => clearTimeout(timer);
  }, []);
  const [guideOpen, setGuideOpen] = useState(false);
  // Save for offline (SPEC.md §17, Unitos Ultra), from the rail: whether this
  // browser already holds a copy, a save under way, and the one-line result.
  // True once this browser is known to hold a cache: set after mount, so the
  // server render and the first client render agree (no window on the server).
  // Null until then: the header keeps the button's place, so History and the
  // icons beside it do not move when it appears.
  const [offlineOn, setOfflineOn] = useState<boolean | null>(null);
  const [offlineSaved, setOfflineSaved] = useState(false);
  // The save under way for this project in this tab, started here or on the
  // dashboard before the reader opened the project (lib/offline/saved.ts).
  const offlineRun = useSyncExternalStore(subscribeRunning, runningSaves, noSaves).get(notebook.id);
  const offlineSaving = offlineRun !== undefined;
  const offlineProgress = offlineRun?.progress ?? null;
  const [offlineToast, setOfflineToast] = useState<{ text: string; plans: boolean } | null>(null);
  // The save's result, whoever started it: the one-line toast.
  const offlinePromise = offlineRun?.promise;
  useEffect(() => {
    if (!offlinePromise) return;
    offlinePromise.then(
      () => setOfflineToast({ text: t("works.offlineSaved"), plans: false }),
      (err: unknown) => {
        const status = (err as { status?: number }).status;
        setOfflineToast({
          text: status === 403 ? t("works.offlineNeedsTier") : t("works.offlineSaveFailed"),
          plans: status === 403 && collab.billing,
        });
      },
    );
  }, [offlinePromise, t, collab.billing]);
  useEffect(() => {
    if (!offlineSupported()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOfflineOn(false);
      return;
    }
    const update = () =>
      void listSaved().then((rows) => {
        setOfflineSaved(rows.some((r) => r.id === notebook.id));
        setOfflineOn(true);
      });
    update();
    return subscribeSaved(update);
  }, [notebook.id]);
  useEffect(() => {
    if (!offlineToast) return;
    const timer = setTimeout(() => setOfflineToast(null), 5000);
    return () => clearTimeout(timer);
  }, [offlineToast]);
  async function toggleOffline() {
    if (offlineSaving) return;
    if (offlineSaved) {
      await removeSaved(notebook.id);
      return;
    }
    // The toast comes from the effect on the running save.
    const saved = await startSave(notebook.id).then(
      () => true,
      () => false,
    );
    // The open document's audio goes with the copy (SPEC.md §17). The Save
    // audio button beside Read aloud shows how far it is.
    if (!saved || !activeDocumentId) return;
    saveAudio(notebook.id, activeDocumentId).then(
      (count) => {
        if (!count.has) return;
        const text =
          count.limit === null ? t("works.audioSaved") : t("works.audioSavedLeft", { n: Math.max(0, count.limit - count.used) });
        setOfflineToast({ text, plans: false });
      },
      (err: unknown) => {
        const limit = (err as { status?: number }).status === 403;
        setOfflineToast({ text: limit && err instanceof Error ? err.message : t("works.audioFailed"), plans: limit && collab.billing });
      },
    );
  }
  // The ? nudge for a new reader (the welcome flow points here): a pulsing
  // dot on the guide button until the guide is opened once on this browser.
  // Revealed a frame after hydration, so server and client render alike.
  const [guideNudge, setGuideNudge] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        setGuideNudge(localStorage.getItem("unitos-guide-seen") === null);
      } catch {
        // storage unavailable: no nudge
      }
    });
    return () => cancelAnimationFrame(id);
  }, []);
  function openGuide() {
    setGuideOpen(true);
    setGuideNudge(false);
    try {
      localStorage.setItem("unitos-guide-seen", "1");
    } catch {
      // storage unavailable: the nudge returns next visit
    }
  }
  const [graphOpen, setGraphOpen] = useState(false);
  // Full reading (SPEC.md §6): one document open in Normal view, the graph
  // closed, and the document read, not written. A document written in
  // Unitos opens in Editing, so it starts as written; the page editor's mode
  // says the rest once it stands (full-reading.tsx).
  const [writingSeen, setWritingSeen] = useState<{ id: string; writing: boolean } | null>(null);
  const activeKind = documents.find((d) => d.id === activeDocumentId)?.kind;
  const writing =
    writingSeen && writingSeen.id === activeDocumentId ? writingSeen.writing : activeKind === "blank" || activeKind === "generated";
  // The QA scripts written before full reading press the rail where it
  // stood: this browser key keeps the bars as they were (scripts/qa).
  const [fullKept, setFullKept] = useState(false);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem("unitos-full-reading") === "0") setFullKept(true);
    } catch {
      // storage unavailable: full reading as usual
    }
  }, []);
  const fullOn = Boolean(activeDocumentId) && drawnView === "normal" && !graphOpen && !fullKept;
  const fullReading = fullOn && !writing;
  // The graph across a full page load (lib/open-cards.ts): a Stitch answer
  // that draws links or writes a page refreshes the page, and a new deploy
  // turns that refresh into a full page load, which closed the graph.
  const graphLoadedRef = useRef(false);
  useEffect(() => {
    if (!graphLoadedRef.current) {
      graphLoadedRef.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the kept graph lives in sessionStorage
      if (readOpenFlag(`graph:${notebook.id}`)) setGraphOpen(true);
      return;
    }
    writeOpenFlag(`graph:${notebook.id}`, graphOpen);
  }, [graphOpen, notebook.id]);
  // The graph opens on a pair's links when the reader picked a quote for a
  // link's end (lib/links/pick.ts): back where Specific quote was pressed.
  const [graphInitial, setGraphInitial] = useState<{ a: string; b: string; linkId: string } | null>(null);
  useEffect(() => {
    const onOpenGraph = (e: Event) => {
      setGraphInitial((e as CustomEvent<{ a: string; b: string; linkId: string } | null>).detail ?? null);
      setGraphOpen(true);
    };
    window.addEventListener(OPEN_GRAPH_EVENT, onOpenGraph);
    return () => window.removeEventListener(OPEN_GRAPH_EVENT, onOpenGraph);
  }, []);
  // The corpus distilled page: null = closed; { shownId } open (null = ask view).
  const [corpusDistill, setCorpusDistill] = useState<{ shownId: string | null } | null>(null);
  // The project's Extract page across a full page load (lib/open-cards.ts):
  // a new deploy turns the refresh after a run into one, and the page with
  // the result closed under the reader.
  const corpusDistillLoadedRef = useRef(false);
  useEffect(() => {
    if (!corpusDistillLoadedRef.current) {
      corpusDistillLoadedRef.current = true;
      const kept = readOpenExtract(`project:${notebook.id}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the kept page lives in sessionStorage
      if (kept !== undefined) setCorpusDistill({ shownId: kept });
      return;
    }
    writeOpenExtract(`project:${notebook.id}`, corpusDistill ? corpusDistill.shownId : undefined);
  }, [corpusDistill, notebook.id]);

  const noteCount = countNotes(tree);

  // The strip (SPEC.md §6). In a split view on md+ the reader keeps the width
  // it has with the tray folded — the two panes fill the browser exactly —
  // and the tray is a screen past the reader's right edge: the reader and
  // the tray column sit in a strip that scrolls sideways and snaps to one of
  // two rests, the documents or the tray. Opening a tab scrolls to the tray;
  // the edge buttons and a sideways scroll move between the two; folding the
  // tray scrolls back to the documents first, then the column closes.
  const split = drawnView !== "normal";
  const stripRef = useRef<HTMLDivElement>(null);
  const trayColumnRef = useRef<HTMLDivElement>(null);
  // Which edge the strip rests at; the edge buttons show for the other one.
  const [stripEdge, setStripEdge] = useState({ start: true, end: true });
  // Scroll the strip to the tray. The column has its width the moment it
  // opens (its width changes at once), so the next frame reaches it.
  const revealTray = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    requestAnimationFrame(() =>
      strip.scrollTo({ left: strip.scrollWidth - strip.clientWidth, behavior: "smooth" }),
    );
  }, []);
  // The strip's scroll position, read once per frame: the edge it rests at,
  // and --strip-cut for the panes — how much of the reader's left is hidden
  // behind the strip's edge (globals.css .reader-column). While the strip
  // moves, the columns follow the cut without their transition.
  useEffect(() => {
    const strip = stripRef.current;
    const column = trayColumnRef.current;
    if (!strip || !split) return;
    let raf = 0;
    let settle = 0;
    const measure = () => {
      raf = 0;
      const max = strip.scrollWidth - strip.clientWidth;
      const left = strip.scrollLeft;
      strip.style.setProperty("--strip-cut", `${Math.round(left)}px`);
      const next = { start: left <= 2, end: left >= max - 2 };
      setStripEdge((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    const onScroll = () => {
      strip.classList.add("strip-scrolling");
      window.clearTimeout(settle);
      settle = window.setTimeout(() => strip.classList.remove("strip-scrolling"), 160);
      schedule();
    };
    // The strip opens on the documents. A card in the tray that asks for
    // focus as it mounts (the pending queue) has scrolled the tray into view
    // by now — child effects run first — so this puts the documents back.
    strip.scrollLeft = 0;
    schedule();
    strip.addEventListener("scroll", onScroll);
    const observer = new ResizeObserver(schedule);
    observer.observe(strip);
    if (column) observer.observe(column);
    return () => {
      strip.removeEventListener("scroll", onScroll);
      observer.disconnect();
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      strip.classList.remove("strip-scrolling");
      strip.style.removeProperty("--strip-cut");
    };
  }, [split]);
  // Folding in a split view: the column keeps its width while the strip
  // scrolls back to the documents, then closes. Opening: the strip scrolls to
  // the tray. In Normal view the column changes width at once. Before
  // the paint, so the folded column never shows for a frame.
  const wasCollapsed = useRef(collapsed);
  useLayoutEffect(() => {
    const was = wasCollapsed.current;
    wasCollapsed.current = collapsed;
    const strip = stripRef.current;
    const column = trayColumnRef.current;
    if (!split || !strip || !column || was === collapsed) return;
    if (!collapsed) {
      revealTray();
      return;
    }
    if (strip.scrollLeft <= 2) return;
    column.style.width = column.style.getPropertyValue("--tray-w");
    strip.scrollTo({ left: 0, behavior: "smooth" });
    const timer = window.setTimeout(() => {
      column.style.width = "";
    }, 420);
    return () => {
      window.clearTimeout(timer);
      column.style.width = "";
    };
  }, [collapsed, split, revealTray]);

  const floatAddedRef = useRef(actions.floatAddedNote);
  useEffect(() => {
    floatAddedRef.current = actions.floatAddedNote;
  });
  // Issue cards jump to their note: open the tray on notes (below md, the
  // sheet), open the note if it is collapsed (the card listens for
  // dissect:open-note), scroll, flash.
  useEffect(() => {
    // Scroll to the tray's card and flash it. The card may not be there
    // yet, on every width: the sheet that holds it is opening (below md), a
    // folded tray or section is unfolding, or the note was just made and
    // comes with the refresh. The flash waits for the card to show, a frame
    // at a time, FLASH_WAIT_MS at most; onFound runs first, the frame the
    // card shows.
    const flash = (selector: string, onFound?: () => void, until = Date.now() + FLASH_WAIT_MS) => {
      const el = trayRef.current?.querySelector<HTMLElement>(selector);
      if (el && el.getClientRects().length > 0) {
        onFound?.();
        // The next frame: an opened card has its full height to center on.
        requestAnimationFrame(() => {
          const card = trayRef.current?.querySelector<HTMLElement>(selector) ?? el;
          card.scrollIntoView({ behavior: "smooth", block: "center" });
          card.classList.add("anchor-flash");
          setTimeout(() => card.classList.remove("anchor-flash"), 2000);
        });
      } else if (Date.now() < until) {
        requestAnimationFrame(() => flash(selector, onFound, until));
      }
    };
    const onShowNote = (e: Event) => {
      const { noteId, quiet } = (e as CustomEvent<{ noteId: string; quiet?: boolean }>).detail;
      const closed = quietAdd.current.phone ? !quietAdd.current.sheetOpen : quietAdd.current.folded;
      if (quiet === true && closed) {
        setNotesBloom((n) => n + 1);
        return;
      }
      setCollapsed(false);
      setTab("notes");
      rememberTray({ collapsed: false, tab: "notes" });
      openSheet();
      revealTray();
      setTimeout(() => {
        flash(`[data-note-id="${noteId}"]`, () =>
          window.dispatchEvent(new CustomEvent("dissect:open-note", { detail: { noteId } })),
        );
      }, 100);
    };
    // A note Add to notes just made (SPEC.md §6): it opens in a floating
    // card, as a note dragged out of the tray does, its editor open under
    // the quote. On a phone, and for a note still in the offline queue, the
    // tray shows it as before: a closed tray stays closed and the Notes
    // button blooms.
    const onFloatNote = (e: Event) => {
      const { noteId, sectionId, content, row, queued } = (
        e as CustomEvent<{ noteId: string; sectionId: string; content: string; row?: Partial<NoteView>; queued?: boolean }>
      ).detail;
      if (quietAdd.current.phone || queued === true || !canEdit) {
        window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId, quiet: true } }));
        return;
      }
      floatAddedRef.current(sectionId, noteId, content, row);
    };
    // A mark the reader has no card for focuses its card in the Annotations
    // tab, opening the card if it is collapsed (dissect:open-annotation).
    // The reader answers that open-annotation with focus-annotation again,
    // since it still has no card: the answer is ignored, or the two events
    // would go back and forth for as long as the mark is there.
    let reopening: string | null = null;
    const onFocusAnnotation = (e: Event) => {
      const { sourceId } = (e as CustomEvent<{ sourceId: string }>).detail;
      if (sourceId === reopening) return;
      setCollapsed(false);
      setTab("annotations");
      rememberTray({ collapsed: false, tab: "annotations" });
      openSheet();
      revealTray();
      setTimeout(() => {
        reopening = sourceId;
        window.dispatchEvent(new CustomEvent("dissect:open-annotation", { detail: { sourceId } }));
        reopening = null;
        flash(`[data-annotation-source-id="${sourceId}"]`);
      }, 150);
    };
    // The page editor's Show all comments opens the Annotations tab. With a
    // note named (the assistant's line for the comments on its answers), the
    // tab opens on that conversation's card: the card opens if it is
    // collapsed, and its comments come into view and flash.
    const onShowAnnotations = (e: Event) => {
      const noteId = (e as CustomEvent<{ noteId?: string } | null>).detail?.noteId;
      setCollapsed(false);
      setTab("annotations");
      rememberTray({ collapsed: false, tab: "annotations" });
      openSheet();
      revealTray();
      if (!noteId) return;
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent("dissect:open-annotation-note", { detail: { noteId } }));
        flash(`[data-annotation-id="${CSS.escape(noteId)}"] [data-reply-thread]`);
      }, 150);
    };
    // A sidebar conversation's card in the Annotations tab leads back to the
    // assistant (lib/assistant/open-conversation.ts): the tray opens on it,
    // and the panel opens the conversation.
    const onOpenConversation = () => {
      if (!canEdit) return;
      setCollapsed(false);
      setTab("assistant");
      rememberTray({ collapsed: false, tab: "assistant" });
      openSheet();
      revealTray();
    };
    // The Extract tab opens the corpus extract page (SPEC.md §13).
    const onOpenCorpusDistillation = (e: Event) => {
      const { distillationId } = (e as CustomEvent<{ distillationId: string | null }>).detail;
      setCorpusDistill({ shownId: distillationId });
    };
    window.addEventListener("dissect:show-note", onShowNote);
    window.addEventListener("dissect:float-note", onFloatNote);
    window.addEventListener("dissect:focus-annotation", onFocusAnnotation);
    window.addEventListener("dissect:show-annotations", onShowAnnotations);
    window.addEventListener(OPEN_CONVERSATION_EVENT, onOpenConversation);
    window.addEventListener("dissect:open-corpus-distillation", onOpenCorpusDistillation);
    return () => {
      window.removeEventListener("dissect:show-note", onShowNote);
      window.removeEventListener("dissect:float-note", onFloatNote);
      window.removeEventListener("dissect:focus-annotation", onFocusAnnotation);
      window.removeEventListener("dissect:show-annotations", onShowAnnotations);
      window.removeEventListener(OPEN_CONVERSATION_EVENT, onOpenConversation);
      window.removeEventListener("dissect:open-corpus-distillation", onOpenCorpusDistillation);
    };
  }, [revealTray, rememberTray, openSheet, canEdit]);

  // Post-hydration restore on purpose: localStorage is client-only, so the
  // SSR pass must render the default width. Window resizes re-clamp, so the
  // bar never rests past its bounds.
  useEffect(() => {
    const stored = Number(localStorage.getItem(TRAY_WIDTH_STORE));
    if (Number.isFinite(stored) && stored > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTrayWidth(clampTrayWidth(stored));
    }
    const onResize = () => setTrayWidth((w) => clampTrayWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  function applyTrayWidth(width: number) {
    const next = clampTrayWidth(width);
    setTrayWidth(next);
    localStorage.setItem(TRAY_WIDTH_STORE, String(next));
  }

  function startTrayResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const fromX = e.clientX;
    const fromWidth = trayWidth;
    let latest = fromWidth;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    const onMove = (ev: PointerEvent) => {
      latest = clampTrayWidth(fromWidth + (fromX - ev.clientX));
      setTrayWidth(latest);
    };
    // A held-down drag that never gets a clean pointerup — the pointer is
    // canceled by the browser, or the window loses focus while the button is
    // still down (alt-tab, a native dialog) — left the whole page unable to
    // select or copy text: nothing else ever cleared body.style.userSelect.
    // pointercancel and blur are both a release too.
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      localStorage.setItem(TRAY_WIDTH_STORE, String(latest));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  function show(next: Tab) {
    if (mobileTray && tab === next) {
      setMobileTray(false);
      return;
    }
    setTab(next);
    setCollapsed(false);
    rememberTray({ collapsed: false, tab: next });
    setMobileTray(true);
    revealTray();
  }
  // A tab is the open one: below md while the sheet shows it, on md+ while
  // the tray is open on it. The bar's button for it reads pressed then only.
  const isOpen = (which: Tab) => tab === which && (phone ? mobileTray : !collapsed);
  // The header's History: opens the tray on History; a second press, History
  // open, folds the tray as the rail's chevron does.
  // Opened from the header, History is a layer: Escape folds it (closes
  // the sheet on a phone) and the focus goes back to History. Opened by a
  // key, the focus moves into the panel.
  const [historyLayer, setHistoryLayer] = useState(false);
  function toggleHistory(e: React.MouseEvent) {
    if (!phone && isOpen("history")) {
      setCollapsed(true);
      rememberTray({ collapsed: true, tab });
      return;
    }
    show("history");
    setHistoryLayer(true);
    if (e.detail === 0) focusWhenDrawn("[data-history-panel] :is(button, a[href], [tabindex='0'])");
  }
  useEscapeLayer(historyLayer && isOpen("history"), () => {
    setHistoryLayer(false);
    // The sheet's flag too: show() reads it as open and would close it.
    setMobileTray(false);
    if (!phone) {
      setCollapsed(true);
      rememberTray({ collapsed: true, tab });
    }
  });
  // The rail's Notes and Annotations by a key, as History by a key: the
  // focus moves into the panel, and Escape on a control there (with no menu
  // or card open) gives it back to the rail's button. A press leaves the
  // focus where it was.
  const railOpener = useRef<HTMLElement | null>(null);
  // first: where the focus goes when it is drawn (the pending note's
  // Accept), else the panel's first control.
  function intoPanel(e: React.MouseEvent<HTMLElement>, first?: string) {
    if (e.detail !== 0) {
      railOpener.current = null;
      return;
    }
    railOpener.current = e.currentTarget;
    const panel = "[data-track-surface='tray'] .panel-in :is(button, a[href], input, textarea, [tabindex='0'])";
    focusWhenDrawn(first ? [first, panel] : panel);
  }
  function backToRail(e: React.KeyboardEvent) {
    const opener = railOpener.current;
    if (e.key !== "Escape" || e.defaultPrevented || !opener?.isConnected || escapeLayerOpen()) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")) return;
    railOpener.current = null;
    opener.focus();
  }
  // The Notes button with notes waiting for Accept: the tray opens on notes
  // with the first pending note in view and flashed, as the header's
  // pending count did; with the notes open, a press is the tab's own.
  function showNotes(e: React.MouseEvent<HTMLElement>) {
    if (pending.length > 0 && !isOpen("notes")) {
      const noteId = actions.focusedPendingId ?? pending[0].id;
      window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId } }));
      // By a key, the focus goes to that note's Accept.
      intoPanel(e, `[data-track-surface='tray'] [data-note-id="${CSS.escape(noteId)}"] [data-track="note-accept"]`);
      return;
    }
    show("notes");
    intoPanel(e);
  }

  // A note floats over the article (dragged out of the tray), or version
  // history is open in the reader (SPEC.md §7, §29); a side chat no longer
  // folds it (it stays in its card's place): the tray
  // folds so they have the room, and unfolds when the card docks or closes
  // and they are gone. Docking opens the tray on notes on its own (onDock
  // below); this undoes only the fold it made, so a tray the reader had
  // folded stays folded.
  // Several notes can float: the reader opens the tray again to take the
  // next one out, and it folds again as that one lands. A note that docks
  // folds nothing: docking opens the tray on the note.
  const floatCount = actions.floating.length;
  const trayFold = useSyncExternalStore(subscribeTrayFold, readTrayFold, () => false);
  const needsRoom = floatCount > 0 || trayFold;
  const collapsedRef = useRef(collapsed);
  useEffect(() => {
    collapsedRef.current = collapsed;
  }, [collapsed]);
  const roomFor = useRef({ floatCount: 0, trayFold: false });
  useEffect(() => {
    const more = floatCount > roomFor.current.floatCount || (trayFold && !roomFor.current.trayFold);
    roomFor.current = { floatCount, trayFold };
    if (needsRoom) {
      if (!more) return;
      setMobileTray(false);
      if (!collapsedRef.current) {
        foldedForFloat.current = true;
        setCollapsed(true);
      }
    } else if (foldedForFloat.current) {
      foldedForFloat.current = false;
      setCollapsed(false);
    }
  }, [needsRoom, floatCount, trayFold]);

  // The peek (SPEC.md §6), md+: the pointer on the rail of a folded tray
  // draws the tray over the reader, on the tab it was left on, and the
  // reader keeps its width. The pointer off the rail and the tray folds it
  // again. A press or the focus in the tray, or a press on a rail button,
  // opens the tray for good, as the chevron does. "closing": the tray is
  // sliding shut, still over the reader. No peek while a button is held (a
  // drag across the rail) or while the tray is folded for a floating note.
  const [peek, setPeek] = useState<"open" | "closing" | null>(null);
  if (!collapsed && peek !== null) setPeek(null);
  const peekTimer = useRef<number | null>(null);
  const clearPeekTimer = () => {
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    peekTimer.current = null;
  };
  useEffect(
    () => () => {
      if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    },
    [],
  );
  function peekEnter(e: React.PointerEvent) {
    if (e.pointerType !== "mouse" || phone) return;
    clearPeekTimer();
    if (!collapsed || needsRoom || peek === "open" || e.buttons !== 0) return;
    peekTimer.current = window.setTimeout(() => setPeek("open"), PEEK_OPEN_MS);
  }
  function peekLeave(e: React.PointerEvent) {
    if (e.pointerType !== "mouse" || phone) return;
    clearPeekTimer();
    if (peek === null) return;
    // A press held as the pointer leaves is a drag out of the tray (the
    // resize bar, a note): the press opened the tray already.
    peekTimer.current = window.setTimeout(
      () => {
        setPeek((now) => (now === null ? null : "closing"));
        peekTimer.current = window.setTimeout(() => setPeek((now) => (now === "closing" ? null : now)), PEEK_SLIDE_MS);
      },
      peek === "open" ? PEEK_CLOSE_MS : 0,
    );
  }
  function pinPeek() {
    if (peek !== "open" || !collapsed) return;
    clearPeekTimer();
    setPeek(null);
    setCollapsed(false);
    rememberTray({ collapsed: false, tab });
  }
  const peekOpen = collapsed && peek === "open";
  // The rail's button for the tab a peek shows reads pressed, as for an open tray.
  const railButton = (which: Tab) => (isOpen(which) || (peekOpen && tab === which) ? RAIL_BUTTON_ON : RAIL_BUTTON);

  // Download (SPEC.md §15): the open document as a file. History (SPEC.md
  // §12): opens the tray on History. Below md each is a tile of the
  // phone menu, which opens the same list.
  const actionsSlot = useDocumentActionsSlot(activeDocumentId);
  const documentActions = (
    <div className="doc-actions md:[&_[role=menu]]:right-auto md:[&_[role=menu]]:left-0">
      <DownloadMenu document={documents.find((d) => d.id === activeDocumentId) ?? null} notebookId={notebook.id} />
      <button
        onClick={toggleHistory}
        data-track="history"
        aria-expanded={isOpen("history")}
        aria-label={t("panes.history")}
        data-tip={t("panes.historyTitle")}
        className={actionClass(isOpen("history"))}
      >
        <EditsIcon size={17} />
        <span className="doc-action-label">{t("panes.history")}</span>
      </button>
    </div>
  );

  return (
    // print: the shell flattens to plain flow so the whole document prints,
    // not one screen of the scroll pane; chrome and trays hide.
    <CollabProvider value={collab}>
      <AwayBars changes={awayChanges} />
    <OpenDocumentProvider value={activeDocumentId}>
    {/* Click telemetry (SPEC.md §7): the header, the rail, and the tray are
        the surfaces; every control in them carries data-track. */}
    <ClickTracker notebookId={notebook.id} />
    {/* The onboarding funnel (lib/funnel.ts): the reader step. */}
    <FunnelStepMark step="reader" />
    <div
      data-workspace
      // Full reading (globals.css, full-reading.tsx): one document open in
      // Normal view, the graph closed. The bars are away until the pointer
      // is at the window's top edge.
      data-full-reading={fullReading ? "" : undefined}
      data-tray-folded={collapsed ? "" : undefined}
      style={{ "--full-tray-w": `${trayWidth}px` } as React.CSSProperties}
      // A note floats over the article: the article column moves left (globals.css, .reader-column).
      data-note-floating={actions.floating.length > 0 ? "" : undefined}
      // The sheet is open (below md): the Reader view button moves to the
      // reader's bottom right (reader-panes.tsx).
      data-sheet-open={mobileTray ? "" : undefined}
      // The phone menu (below md): open, the header and the pane's own
      // controls show; at rest they are away (globals.css).
      data-phone-menu={phoneMenu === "closed" ? undefined : phoneMenu}
      data-phone-rest={phoneMenu === "closed" ? "" : undefined}
      // One column that can never grow past the browser: a pane's widest
      // line stays inside its pane instead of pushing the rail off screen.
      // Below md the height is the visible screen's (dvh), so the sheet,
      // which sits in the layout, ends at the screen's foot even while a
      // phone browser shows its toolbar; the header is out of the layout
      // there, so the reader takes the whole screen.
      className="content-in grid h-screen grid-cols-[minmax(0,1fr)] grid-rows-[68px_1fr] bg-paper max-md:h-dvh max-md:grid-rows-[minmax(0,1fr)] print:block print:h-auto"
    >
      {/* Below md the header lies over the reader's top and shows only with
          the phone menu. Closed it has no height and clips what stands in
          its row; a dialog it holds is fixed to the window, so it still
          shows. */}
      <FullReading on={fullOn} documentId={activeDocumentId} onWriting={setWritingSeen} />
      <header
        data-track-surface="topbar"
        data-full-bar="top"
        className={`flex min-w-0 items-center gap-2 border-b border-line px-3 max-md:fixed max-md:inset-x-0 max-md:top-0 max-md:z-[45] max-md:bg-paper sm:gap-3.5 sm:px-5 print:hidden ${
          phoneMenu === "closed"
            ? "max-md:h-0 max-md:overflow-hidden max-md:border-b-0"
            : "max-md:h-[calc(68px+env(safe-area-inset-top))] max-md:pt-[env(safe-area-inset-top)] max-md:shadow-soft"
        }`}
      >

        <Link
          href="/"
          data-track="back"
          aria-label={t("panes.allCorpora")}
          data-tip={t("panes.allCorporaTitle")}
          className="flex size-[38px] shrink-0 items-center justify-center rounded-full text-sand-700 hover:bg-clay-100 hover:text-clay-800"
        >
          <BackArrow />
        </Link>
        {/* Below sm the document pill takes the title's room: a title cut
            to two letters names nothing, and Rename stays on the
            dashboard card's menu. */}
        <div className="hidden min-w-0 sm:flex">
          <NotebookTitle id={notebook.id} title={notebook.title} />
        </div>
        <span aria-hidden className="hidden size-[5px] shrink-0 rounded-full bg-sand-400 sm:block" />
        {/* No overflow clipping here: the document list and the + menu drop
            below the header. The one pill truncates instead of scrolling. */}
        <div className="flex min-w-0">
          <DocumentBar
            notebookId={notebook.id}
            title={notebook.title}
            documents={documents}
            folders={folders}
            activeId={activeDocumentId}
            drive={drive}
            figureGaps={figureGaps}
            browserConfigured={browserConfigured}
          />
        </div>
        {/* Download and History act on the document: they stand on its own
            row (the page editor's toolbar, the reader's band), drawn into
            the open document's slot. A document with no slot keeps them
            here, beside its title. The menu drops from the button's left
            edge. */}
        {actionsSlot && !phone ? createPortal(documentActions, actionsSlot) : documentActions}
        <span className="mr-auto" />
        <OfflineStatus />
        <SaveIndicator />
        <ShareControl notebookId={notebook.id} presence={presence} />
        {/* Save for offline (SPEC.md §17, Unitos Ultra): an icon in the
            header with its name from lg up; saved, it is filled and a press removes the copy. Below md it is a tile of the phone menu.
            Until the browser's copy is known, its place stands empty. */}
        {offlineOn === null && <span aria-hidden className="hidden h-[38px] w-[42px] shrink-0 md:block" />}
        {offlineOn && (
          <button
            onClick={() => void toggleOffline()}
            disabled={offlineSaving}
            data-track="offline-save"
            aria-label={t(offlineSaved ? "works.removeOffline" : "works.saveOffline")}
            data-tip={t(offlineSaved ? "works.removeOffline" : "works.saveOffline")}
            className={`head-action relative hidden md:flex ${offlineSaved ? "head-action-saved" : ""}`}
          >
            <OfflineIcon size={17} />
            <span className="max-lg:hidden">{t(offlineSaved ? "works.offlineBadge" : "works.saveOffline")}</span>
          </button>
        )}
        <button
          onClick={openGuide}
          data-track="guide"
          data-nudge="guide"
          aria-label={t("panes.guide")}
          data-tip={t("panes.guideTitle")}
          className="relative hidden size-[38px] shrink-0 items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800 md:flex"
        >
          <QuestionIcon size={18} />
          {guideNudge && (
            <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-clay">
              <span className="absolute inset-0 motion-safe:animate-ping rounded-full bg-clay" />
            </span>
          )}
        </button>
      </header>

      {/* The notes taken out of the tray, over the article, one card each.
          Docking one opens the tray on notes, where the note's card takes
          it back. */}
      {actions.floating.map((edit) => (
        <FloatingNoteEditor
          key={edit.id}
          edit={edit}
          note={flattenNotes(tree).find((n) => n.id === edit.id) ?? null}
          actions={actions}
          onDock={() => show("notes")}
        />
      ))}

      {/* Below md, with the phone menu open, the reader starts under the
          header, so the header covers none of its controls. */}
      <div
        className={`relative flex min-h-0 min-w-0 print:block ${
          phoneMenu === "closed" ? "" : "max-md:pt-[calc(68px+env(safe-area-inset-top))]"
        }`}
      >
        {/* The strip: in a split view (globals.css .reader-strip) the reader
            keeps the strip's full width and the tray column follows past its
            right edge; in Normal view it is a plain row, reader then tray.
            Below md it is a column: the reader, then the tray's sheet under
            it, so the reader ends where the sheet starts and every line of
            the document can scroll into view above it. It clips the sheet
            while it slides up from the bar. */}
        <div
          ref={stripRef}
          className={`flex min-h-0 min-w-0 flex-1 max-md:flex-col max-md:overflow-clip max-md:print:overflow-visible print:block ${
            split ? "reader-strip" : ""
          }`}
        >
        <div
          ref={readerScreenRef}
          className={`relative min-w-0 flex-1 overflow-hidden print:overflow-visible ${
            split ? "reader-screen" : ""
          }`}
        >
          {reader}
          {/* On a page Stitch wrote, Stitch stands at the top right (SPEC.md
              §22): the graph's conversation, about this page. */}
          {stitchPage && !graphOpen && canEdit && (
            <StitchBox
              key={stitchPage.id}
              notebookId={notebook.id}
              nodes={graph.nodes}
              selectedIds={NO_PICK}
              picking={false}
              onPickingChange={noop}
              onUnpick={noop}
              onClearPick={noop}
              onOpenDocument={noop}
              page={stitchPage}
              top={underDocsHeader}
            />
          )}
          <div
            aria-hidden
            className="reader-fade pointer-events-none absolute inset-x-0 bottom-0 h-[72px] bg-gradient-to-b from-transparent to-paper print:hidden"
          />
        </div>

        {/* The tray column: on md+ it has zero width when collapsed
            and the reader takes the room; a peek draws it over the reader,
            beside the rail, and the reader keeps its width; below md it is the bottom sheet's
            row under the reader, SHEET_HEIGHT tall while mobileTray is set
            and empty otherwise. In the layout its width changes at once, so
            the reader takes its new width in one frame: a width that slid
            made the page fit itself again at each frame, and the words moved
            left, then right. Only the peek slides (globals.css
            .tray-column-peek); it lies over the reader and moves nothing. */}
        <div
          ref={trayColumnRef}
          style={{ "--tray-w": `${trayWidth}px` } as React.CSSProperties}
          inert={(collapsed && !peekOpen && !mobileTray) || undefined}
          onPointerEnter={peekEnter}
          onPointerLeave={peekLeave}
          onPointerDownCapture={pinPeek}
          onFocusCapture={pinPeek}
          className={`tray-column flex min-h-0 shrink-0 md:overflow-hidden ${
            collapsed && peek !== null ? "tray-column-peek" : ""
          } ${collapsed && !peekOpen ? "md:w-0" : "md:w-[var(--tray-w)]"} ${
            collapsed && peek !== null ? PEEK_COLUMN : ""
          } ${mobileTray ? SHEET_HEIGHT : ""}`}
        >
          {/* The bar between the reader and the tray: drag to resize, arrow
              keys nudge, double-click resets. It floats over the tray's left
              border, so the layout gains no width. */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("panes.resizeTray")}
            data-tip={t("panes.resizeTrayTitle")}
            tabIndex={0}
            onPointerDown={startTrayResize}
            onDoubleClick={() => applyTrayWidth(TRAY_DEFAULT)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                applyTrayWidth(trayWidth + 16);
              }
              if (e.key === "ArrowRight") {
                e.preventDefault();
                applyTrayWidth(trayWidth - 16);
              }
            }}
            className="group relative z-10 -mr-[10px] hidden w-[10px] shrink-0 cursor-col-resize outline-none md:block print:hidden"
          >
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 w-[3px] rounded-full bg-transparent transition-colors group-hover:bg-clay-300 group-focus-visible:bg-clay-400"
            />
          </div>
          <aside
            ref={trayRef}
            onKeyDown={backToRail}
            data-track-surface="tray"
            className={`${
              mobileTray
                ? `sheet-in z-30 flex rounded-t-[24px] border-t shadow-float md:z-auto md:rounded-none md:border-t-0 md:shadow-none ${
                    // Below md the assistant takes the whole screen, edge to
                    // edge, over the reader; ✕ closes it.
                    tab === "assistant"
                      ? "max-md:fixed max-md:inset-0 max-md:z-40 max-md:rounded-none max-md:border-t-0 max-md:px-4 max-md:pt-[calc(12px+env(safe-area-inset-top))] max-md:pb-[calc(12px+env(safe-area-inset-bottom))] max-md:shadow-none"
                      : ""
                  }`
                : "hidden md:flex"
            } min-h-0 w-full min-w-0 shrink flex-col gap-3.5 border-line bg-sand-100 p-[18px] pb-4 md:w-[var(--tray-w)] md:shrink-0 md:border-l print:hidden`}
          >
            {/* The rail's chevron collapses the tray; the header stays clean. */}
            <div className="flex items-center gap-2.5">
              <span className="font-display text-[18px]">{t(TAB_TITLES[tab])}</span>
              {tab === "notes" && noteCount > 0 && <span className="text-[13px] text-sand-600">{noteCount}</span>}
              {tab === "distill" && distillationCount > 0 && (
                <span className="text-[13px] text-sand-600">{distillationCount}</span>
              )}
              {tab === "annotations" && annotationCount > 0 && (
                <span className="text-[13px] text-sand-600">{annotationCount}</span>
              )}
              {/* A panel's own head controls (the assistant's Conversations)
                  stand here, in the tray's head row. */}
              <span data-tray-head-slot className="ml-auto flex min-w-0 items-center gap-1.5" />
              <button
                onClick={() => setMobileTray(false)}
                data-track="close"
                aria-label={t("common.close")}
                data-tip={t("common.close")}
                className={`rounded-full px-2 text-sand-500 hover:text-clay-800 md:hidden ${
                  tab === "assistant" ? "flex size-10 items-center justify-center text-[18px]" : ""
                }`}
              >
                ✕
              </button>
            </div>

            {notesShown && (
              <div
                hidden={tab !== "notes"}
                className={tab === "notes" ? "panel-in min-h-0 flex-1 overflow-y-auto" : undefined}
              >
                <NoteSelectionLink notebookId={notebook.id} />
                <NotesTray
                  tree={tree}
                  pending={pending}
                  pendingElsewhere={pendingElsewhere}
                  actions={actions}
                  documents={notebook.documents}
                  scope={noteScope}
                  onScope={setNoteScope}
                  projectHasNotes={projectHasNotes}
                  visible={isOpen("notes") || (peekOpen && tab === "notes")}
                />
              </div>
            )}
            {/* Keyed by tab: switching remounts the panel, and it rises in. */}
            <div key={tab} hidden={tab === "notes"} className="panel-in min-h-0 flex-1 overflow-y-auto">
              {tab === "assistant" && assistant}
              {tab === "distill" && distillPanel}
              {tab === "annotations" && annotationsPanel}
              {tab === "history" && (
                <HistoryPanel
                  history={history}
                  documentHistory={documentHistory}
                  documentId={activeDocumentId}
                  liveBlockIds={liveBlockIds}
                />
              )}
            </div>

            {/* One Undo pill on the body for a merge, a delete, and a
                reject, the newest taking it: it shows with the tray open on
                any tab or folded (SPEC.md §6). */}
            <MergeUndoBar actions={actions} rejected={lastRejected} onUndoReject={() => void undoReject()} />

          </aside>
        </div>
        </div>

        {/* The strip's edges: a button to scroll to the tray, one to scroll
            back to the documents — for a mouse with no sideways scroll. Only
            the edge with a screen past it shows one. */}
        {split && !collapsed && !stripEdge.start && (
          <button
            onClick={() => stripRef.current?.scrollTo({ left: 0, behavior: "smooth" })}
            data-track="strip-documents"
            aria-label={t("panes.stripToDocuments")}
            data-tip={t("panes.stripToDocuments")}
            className={`${STRIP_BUTTON} left-2`}
          >
            <ChevronLeftIcon size={16} />
          </button>
        )}
        {split && !collapsed && !stripEdge.end && (
          <button
            onClick={revealTray}
            data-track="strip-tray"
            aria-label={t("panes.stripToTray")}
            data-tip={t("panes.stripToTray")}
            className={`${STRIP_BUTTON} right-[60px]`}
          >
            <ChevronRightIcon size={16} />
          </button>
        )}

        <nav
          data-track-surface="sidebar"
          data-full-bar="rail"
          data-nudge="rail"
          aria-label={t("panes.workspace")}
          onPointerEnter={peekEnter}
          onPointerLeave={peekLeave}
          // md and up. Below md the phone menu holds the tabs.
          className="relative hidden w-[52px] shrink-0 flex-col items-center gap-1.5 border-l border-line bg-sand-100 pt-2.5 pb-2.5 md:flex print:hidden"
        >
          <button
            onClick={() => {
              setCollapsed(!collapsed);
              rememberTray({ collapsed: !collapsed, tab });
              setMobileTray(false);
            }}
            data-track="collapse-tray"
            aria-label={collapsed ? t("panes.expandTray") : t("panes.collapseTray")}
            data-tip={collapsed ? t("panes.expandTray") : t("panes.collapseTray")}
            className={RAIL_BUTTON}
          >
            {collapsed ? <ChevronLeftIcon /> : <ChevronRightIcon />}
          </button>

          {canEdit && (
            <button
              onClick={() => show("assistant")}
              data-track="assistant"
              aria-label={t("panes.assistant")}
              data-tip={t("panes.assistantTabTitle")}
              aria-current={isOpen("assistant")}
              className={railButton("assistant")}
            >
              <SparkleIcon />
            </button>
          )}

          {/* The graph is for md and up: a phone's reader has no room for it. */}
          <button
            onClick={() => setGraphOpen(true)}
            data-track="graph"
            aria-label={t("panes.graph")}
            data-tip={t("panes.graphTitle")}
            className={RAIL_BUTTON}
          >
            <GraphIcon />
          </button>

          <button
            onClick={showNotes}
            data-track="notes"
            aria-label={t("panes.notes")}
            data-tip={pending.length > 0 ? t("panes.pendingCountTitle") : t("panes.notesTabTitle")}
            aria-current={isOpen("notes")}
            className={railButton("notes")}
          >
            <NotesIcon />
            {notesBloom > 0 && (
              <span key={notesBloom} aria-hidden className="note-absorb pointer-events-none absolute inset-0 rounded-full" />
            )}
            {pending.length > 0 && (
              <span className="absolute -top-[3px] -right-[3px] flex size-4 items-center justify-center rounded-full bg-clay text-[10px] font-bold text-clay-fg">
                {pending.length}
              </span>
            )}
          </button>

          <button
            onClick={(e) => {
              show("annotations");
              intoPanel(e);
            }}
            data-track="annotations"
            aria-label={t("panes.annotations")}
            data-tip={t("panes.annotationsTabTitle")}
            aria-current={isOpen("annotations")}
            className={railButton("annotations")}
          >
            <CommentIcon />
          </button>

          <button
            onClick={() => show("distill")}
            data-track="distill"
            aria-label={t("panes.distill")}
            data-tip={t("panes.distillTabTitle")}
            aria-current={isOpen("distill")}
            className={railButton("distill")}
          >
            <QuoteIcon />
          </button>
        </nav>

        {/* Below md: the phone menu, the reader's one button (top-menu.tsx).
            Its tiles: the tray's tabs, the reader's own tile in its slot
            (Contents), the header's (Add, Share), then History, Download,
            Save for offline, the guide, and Feedback. No graph: a phone's
            reader has no room for it. */}
        <TopMenu
          state={phoneMenu}
          onState={setPhoneMenu}
          away={mobileTray}
          views={split}
          nudge={documents.length > 0 && canEdit ? "document" : undefined}
        >
          {canEdit && (
            <button data-top-row role="menuitem" onClick={() => show("assistant")} data-track="assistant" className={TOP_ROW}>
              <SparkleIcon />
              {t("panes.assistant")}
            </button>
          )}
          <button data-top-row role="menuitem" onClick={showNotes} data-track="notes" className={TOP_ROW}>
            <NotesIcon />
            {t("panes.notes")}
            {pending.length > 0 && (
              <span className="absolute top-1 right-3 flex size-4 items-center justify-center rounded-full bg-clay text-[10px] font-bold text-clay-fg">
                {pending.length}
              </span>
            )}
          </button>
          <button data-top-row role="menuitem" onClick={() => show("annotations")} data-track="annotations" className={TOP_ROW}>
            <CommentIcon />
            {t("panes.annotations")}
          </button>
          <button data-top-row role="menuitem" onClick={() => show("distill")} data-track="distill" className={TOP_ROW}>
            <QuoteIcon />
            {t("panes.distill")}
          </button>
          <div data-top-menu-slot className="contents" />
          {canEdit && (
            <button
              data-top-row
              role="menuitem"
              onClick={() => window.dispatchEvent(new Event(ADD_DOCUMENT_OPEN_EVENT))}
              data-track="top-menu:add-document"
              className={TOP_ROW}
            >
              <PlusIcon />
              {t("common.add")}
            </button>
          )}
          {collab.authOn && (
            <button
              data-top-row
              role="menuitem"
              onClick={() => window.dispatchEvent(new Event(SHARE_OPEN_EVENT))}
              data-track="top-menu:share"
              className={TOP_ROW}
            >
              <ShareIcon />
              {t("panes.share")}
            </button>
          )}
          <button
            data-top-row
            role="menuitem"
            onClick={() => {
              show("history");
              setHistoryLayer(true);
            }}
            data-track="more:history"
            className={TOP_ROW}
          >
            <EditsIcon />
            {t("panes.history")}
          </button>
          {activeDocumentId && (
            <button
              data-top-row="bar"
              role="menuitem"
              onClick={() => window.dispatchEvent(new Event(DOWNLOAD_OPEN_EVENT))}
              data-track="more:download"
              className={TOP_ROW}
            >
              <DownloadIcon />
              {t("panes.download")}
            </button>
          )}
          {offlineOn && (
            <button
              data-top-row
              role="menuitem"
              onClick={() => void toggleOffline()}
              disabled={offlineSaving}
              data-track="more:offline-save"
              className={`${TOP_ROW} ${offlineSaved ? "bg-clay-200 font-semibold text-clay-800" : ""}`}
            >
              <OfflineIcon />
              {t("works.offlineBadge")}
            </button>
          )}
          <button data-top-row role="menuitem" onClick={openGuide} data-track="more:guide" className={TOP_ROW}>
            <QuestionIcon />
            {t("panes.guide")}
            {guideNudge && <span aria-hidden className="absolute top-1.5 right-4 size-2 rounded-full bg-clay" />}
          </button>
          {/* A phone's reader has no floating Feedback pill, which would
              lie on the article's last lines (feedback-button.tsx). */}
          <button
            data-top-row
            role="menuitem"
            onClick={() => window.dispatchEvent(new Event(FEEDBACK_OPEN_EVENT))}
            data-track="feedback-open"
            className={TOP_ROW}
          >
            <ThumbsUpIcon />
            {t("works.feedback")}
          </button>
        </TopMenu>
      </div>

      {offlineSaving && offlineProgress && (
        <ProgressBar
          label={t(offlineProgress.stage === "pages" ? "works.savingOfflinePages" : "works.savingOfflineFiles")}
          title={notebook.title}
          done={offlineProgress.done}
          total={offlineProgress.total}
        />
      )}
      {offlineToast && !offlineSaving && (
        <div className={`${BOTTOM_STATUS} z-40 flex w-max max-w-[calc(100vw-32px)] items-center gap-2 rounded-full bg-ink/90 px-3 py-1.5 text-xs text-paper`}>
          {offlineToast.text}
          {offlineToast.plans && (
            <button
              onClick={() => window.open("/billing", "_blank", "noopener")}
              className="rounded-full bg-paper/20 px-2.5 py-0.5 font-semibold hover:bg-paper/30"
            >
              {t("billing.plans")}
            </button>
          )}
        </div>
      )}
      <GuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
      <Presence show={corpusDistill !== null} exit="fade">
      {corpusDistill && (
        <CorpusDistillPage
          notebookId={notebook.id}
          activeDocumentId={activeDocumentId}
          distillations={corpusDistillations}
          shownId={corpusDistill.shownId}
          sectionChoices={actions.sectionChoices}
          onClose={() => setCorpusDistill(null)}
        />
      )}
      </Presence>
      <VisualizationViewer />
      <Presence show={graphOpen} exit="fade">
      {graphOpen && (
        <GraphOverlay
          notebookId={notebook.id}
          activeDocumentId={activeDocumentId}
          nodes={graph.nodes}
          edges={graph.edges}
          recommended={graph.recommended}
          generated={graph.generated}
          shape={graph.shape}
          awayLinks={graph.awayLinks}
          initial={graphInitial}
          onClose={() => {
            setGraphOpen(false);
            setGraphInitial(null);
          }}
        />
      )}
      </Presence>
      {/* Last in the workspace, so every pane and the tray are parsed when it
          runs: the reading position and the folded tray are back before the
          first paint of a full page load. Server render only — the browser
          does not run a script React inserts. */}
      <script dangerouslySetInnerHTML={{ __html: restoreScript(notebook.id, split) }} />
    </div>
    </OpenDocumentProvider>
    </CollabProvider>
  );
}

/** The tray the reader left in this tab for the project, if any. */
const NO_PICK = new Set<string>();
const noop = () => {};

function storedTray(key: string, canEdit: boolean): { collapsed: boolean; tab: Tab } | null {
  try {
    const raw = sessionStorage.getItem(key);
    const stored = raw ? (JSON.parse(raw) as { collapsed?: unknown; tab?: unknown }) : null;
    if (!stored || typeof stored.collapsed !== "boolean") return null;
    const tab =
      // The Edits tab folded into History: a tray left on it opens on History.
      stored.tab === "edits"
        ? "history"
        : typeof stored.tab === "string" && stored.tab in TAB_TITLES && (stored.tab !== "assistant" || canEdit)
          ? (stored.tab as Tab)
          : "notes";
    return { collapsed: stored.collapsed, tab };
  } catch {
    return null; // storage unavailable: the tray's default
  }
}

// Below md (Tailwind's md): a phone's layout, with the phone menu.
function subscribeNarrow(onChange: () => void) {
  const query = window.matchMedia(MD_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function readNarrow() {
  return !window.matchMedia(MD_QUERY).matches;
}

function countNotes(sections: NotebookView["sections"]): number {
  // Accepted notes only, as every other note count: pending notes have their own count on Notes.
  return sections.reduce(
    (sum, s) => sum + s.notes.filter((n) => n.status === "ACCEPTED").length + countNotes(s.children),
    0,
  );
}
