"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { api } from "@/lib/api";
import { dropEarlyKeys, earlyKeysFor, keepEarlyKeys } from "@/lib/docs/early-keys";
import type { DriveConfig } from "@/lib/drive/config";
import { pickDriveFiles } from "@/lib/drive/picker-client";
import { parseDriveFileId, type DrivePickedFile } from "@/lib/drive/types";
import { IMAGE_ACCEPT, isImageFile } from "@/lib/handwritten/image";
import { useEscapeLayer } from "@/lib/escape-layers";
import { useCollab } from "@/components/collab/collab-context";
import { reportError } from "@/lib/error-log";
import { ChevronDownIcon, MoreIcon, SpinnerIcon, StopIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { useRouter } from "@/lib/held-router";
import { clipWords } from "@/lib/markdown-preview";
import { Logo } from "@/components/logo";
import { Collapse, Presence } from "@/components/presence";
import { ADD_DOCUMENT_OPEN_EVENT } from "@/components/reader/top-menu";
import { usePhone } from "@/lib/use-phone";
import { LoadingDots, ThinkingIndicator } from "@/components/thinking";
import { usePageFileDrop } from "@/components/reader/use-page-file-drop";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { readNdjson } from "@/lib/ndjson";
import { isOffline, offlinePremium, queueUpload, queueWrite } from "@/lib/offline/queue";
import { PARSER_VERSION } from "@/lib/parse/types";
import { MEDIA_EXTENSIONS, isMediaUrl } from "@/lib/video/types";
import { parseYouTubeId } from "@/lib/video/youtube";
import {
  AddDocumentDialog,
  type LibraryDocument,
} from "@/components/reader/add-document-dialog";
import {
  DocumentTree,
  FolderPicker,
  folderPath,
  LIST_ROWS,
  tipWhenCut,
  type DocumentFolderView,
  FolderNameInput,
} from "@/components/reader/document-folders";
import { DocumentsSort, useDocumentSort, useSortReversed } from "@/components/reader/document-organize";
import {
  DocumentDeleteConfirm,
  useDocumentReach,
} from "@/components/reader/document-delete";
import { SelectBar, SelectButton, SelectCircle } from "@/components/reader/document-select";
import { ReparseLossList, useReparseLosses } from "@/components/reader/reparse-losses";
import type { DocumentKind } from "@/lib/document-order";
import { DocumentKindIcon } from "@/components/reader/document-kind-icon";
import type { SameFileIn } from "@/lib/parse/attach";
import {
  IngestProgress,
  advanceIngestSteps,
  completeIngestSteps,
  initialIngestSteps,
  type IngestKind,
  type IngestStep,
  formatElapsed,
  useElapsed,
} from "@/components/reader/ingest-progress";
import {
  MovingFigureIcon,
  registerFigureCaptureHandler,
  setFigureCapture,
  useFigureCapture,
} from "@/components/reader/figure-capture";
import { setRevealFlag } from "@/components/reader/reveal";
import {
  blockDocumentLine,
  keptBlockDocument,
  SameFileLine,
  UploadAssistant,
  uploadItemTitle,
  type OpenTarget,
  type UploadItem,
  type UploadRequest,
  type UploadStatus,
} from "@/components/reader/upload-assistant";
import { throwIfDuplicate, useDuplicateAsk } from "@/components/reader/duplicate-ask";
import { DuplicateDocumentError, type DuplicateMatch } from "@/lib/documents/duplicate-answer";
import { isMarkdownFile, MARKDOWN_ACCEPT } from "@/lib/markdown-file";
import { isSheetsFile, isSlidesFile, isWordFile, SHEETS_ACCEPT, SLIDES_ACCEPT, WORD_ACCEPT } from "@/lib/office-file";
import { focusMenuIfKey, menuButtonKeys, menuKeys } from "@/lib/menu-keys";

export type AttachedDocument = {
  id: string;
  title: string;
  sourceUrl: string | null;
  parserVersion: number;
  hasFile: boolean;
  pdf: boolean; // the stored file is a PDF: Re-parse asks which shape (SPEC.md §16)
  hasVideo: boolean; // re-parses by transcribing again (SPEC.md §11)
  handwritten: boolean; // pages, not text blocks; the menu flips the shape (SPEC.md §16)
  // The browser render for scripted figures (Document.figureRenderAt,
  // figureRenderError): none has run, or when the last ran and why it did
  // not deliver (SPEC.md §15).
  figureRenderAt: string | null;
  figureRenderError: string | null;
  // The folder the document sits in within this project (SPEC.md §6); null
  // = the project itself.
  folderId: string | null;
  // Its place in its list under Sort by Custom order (SPEC.md §6); null =
  // never placed by a drag.
  position: number | null;
  // An import edited since it was imported (SPEC.md §29): Re-parse asks
  // before it replaces the edits. Absent: the server's 409 "edited" asks.
  importEdited?: boolean;
  // The document list's Sort by (SPEC.md §6; lib/document-order.ts): what
  // the document was made from, when it was added, and its last edit in
  // this project (documentEditedAt).
  kind: DocumentKind;
  addedAt: string;
  editedAt: string;
};
type IngestPhase = { fileLabel: string; steps: IngestStep[] };
// Wire format from /api/documents: a stage event per line, then one terminal line.
// reason "edited": a re-parse would replace an import's edits (SPEC.md §29).
type IngestEvent =
  | { stage: string; detail?: string }
  | { id: string; title: string; deduped: boolean; sameFileIn?: SameFileIn }
  | { error: string; reason?: string; duplicate?: unknown };

// The re-parse route's answer when a re-parse would replace an import's
// edits: the document menu shows it as its question, never as an error.
class EditedImportAnswer extends Error {}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The automatic upgrade re-parse runs once per document per parser version
// per browser in this window. Each run is a full parse on the server, so a
// reload while one runs, or after one failed, must not start another; the
// document's actions in the list still re-parse on demand.
const REPARSE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
// How long the pointer rests on the document pill before the list opens.
const LIST_HOVER_MS = 300;
function reparseKey(documentId: string): string {
  return `unitos:reparse:${documentId}:${PARSER_VERSION}`;
}
function reparseDue(documentId: string): boolean {
  try {
    const at = Number(localStorage.getItem(reparseKey(documentId)) ?? 0);
    return !(at > 0 && Date.now() - at < REPARSE_COOLDOWN_MS);
  } catch {
    return true;
  }
}
function markReparse(documentId: string): void {
  try {
    localStorage.setItem(reparseKey(documentId), String(Date.now()));
  } catch {
    // storage unavailable: the next page load may try again
  }
}

// The save stage's figure check ({figures, captionsWithoutFigure,
// scriptedFigures, renderError, media, mediaLost}; lib/parse/ingest.ts
// saveDetail): the captions left without their figure, the media the parse
// did not load, and why.
type FigureOutcome = {
  captions: string[];
  scriptedFigures: boolean;
  renderError: string | null;
  mediaLost: string[];
};

function figureOutcome(detail: string): FigureOutcome | null {
  if (!detail.startsWith("{")) return null;
  try {
    const raw = JSON.parse(detail) as {
      captionsWithoutFigure?: unknown;
      scriptedFigures?: unknown;
      renderError?: unknown;
      mediaLost?: unknown;
    };
    return {
      captions: Array.isArray(raw.captionsWithoutFigure)
        ? raw.captionsWithoutFigure.filter((c): c is string => typeof c === "string")
        : [],
      scriptedFigures: raw.scriptedFigures === true,
      renderError: typeof raw.renderError === "string" && raw.renderError ? raw.renderError : null,
      mediaLost: Array.isArray(raw.mediaLost) ? raw.mediaLost.filter((n): n is string => typeof n === "string") : [],
    };
  } catch {
    return null;
  }
}

// The figure check as one line, or null when every caption has its figure,
// every media of the page loaded, and the browser render, if one ran,
// delivered. A render that failed with every caption beside a figure is
// worth the line too: the chart the scripts animate stayed as the page's
// static drawing.
function figureNotice(t: TFunc, detail: string): string | null {
  const outcome = figureOutcome(detail);
  if (!outcome) return null;
  if (outcome.captions.length === 0) {
    if (outcome.mediaLost.length > 0) return t("panes.reparseMediaLost", { names: outcome.mediaLost.join(", ") });
    return outcome.renderError ? t("panes.reparseRenderFailed", { reason: outcome.renderError }) : null;
  }
  const labels = outcome.captions.map((c) => c.split(/[.:]\s/)[0].slice(0, 24)).join(", ");
  return [
    t("panes.reparseCaptionsWithoutFigure", { labels }),
    ...(outcome.mediaLost.length > 0 ? [t("panes.reparseMediaLost", { names: outcome.mediaLost.join(", ") })] : []),
    ...(outcome.scriptedFigures ? [t("panes.uploadScriptedFigures")] : []),
    ...(outcome.renderError ? [t("panes.reparseRenderFailed", { reason: outcome.renderError })] : []),
  ].join(" ");
}

// Platform errors (Vercel 413, crashed function) return empty or non-JSON bodies.
async function readJson<T>(res: Response): Promise<T | null> {
  return res.json().catch(() => null) as Promise<T | null>;
}

function statusMessage(t: TFunc, status: number): string {
  if (status === 413) return t("panes.uploadTooLarge");
  return t("panes.requestFailedStatus", { status });
}

// Video and audio files share one path: chunked upload, sniffed server-side,
// stored as a media document with the transcript machinery (SPEC.md §11).
function isMediaFile(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    file.type.startsWith("audio/") ||
    MEDIA_EXTENSIONS.test(file.name)
  );
}

// Every file the add-document dialog's drop zone takes: PDF, image, video and
// audio, Markdown, Word, slides and sheets (SPEC.md §27, §30) — one accept
// list, since the dialog does not ask which kind is coming in.
const VIDEO_ACCEPT =
  "video/mp4,video/webm,video/ogg,video/quicktime,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/flac,audio/ogg,.mp4,.m4v,.webm,.ogv,.ogg,.mov,.mp3,.m4a,.m4b,.aac,.wav,.flac,.oga,.opus";
const UPLOAD_FILE_ACCEPT = `application/pdf,.pdf,${IMAGE_ACCEPT},${MARKDOWN_ACCEPT},${WORD_ACCEPT},${SLIDES_ACCEPT},${SHEETS_ACCEPT},${VIDEO_ACCEPT}`;

// Documents in the header: one pill showing the open document, expanding a
// vertical document list on hover or click. The list draws the project's
// folders as rows, each opening its own list (document-folders.tsx).
// Everything that adds one opens from the dashed + as the add-document
// dialog.
/** The running add's step and time on the running pill: "2/7 · 0:14". */
function RunningCount({ status }: { status: UploadStatus }) {
  const elapsed = useElapsed(status.startedAt, true);
  return (
    <span className="shrink-0 tabular-nums text-sand-500">
      {status.position}/{status.total} · {formatElapsed(elapsed)}
    </span>
  );
}

export function DocumentBar({
  notebookId,
  title,
  documents,
  folders,
  activeId,
  drive,
  figureGaps,
  browserConfigured,
}: {
  notebookId: string;
  // The project's title: a project with no document yet asks for it in the
  // add-document dialog (SPEC.md §15).
  title: string;
  documents: AttachedDocument[];
  // The project's folders (SPEC.md §6).
  folders: DocumentFolderView[];
  activeId: string | null;
  drive: DriveConfig | null;
  // The open document's captions left without their figure, by label
  // (lib/parse/figure-audit.ts captionGaps), and whether this deployment
  // has a browser to render them with (SPEC.md §15).
  figureGaps: string[];
  browserConfigured: boolean;
}) {
  const { canEdit } = useCollab();
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  // The list's Sort by (SPEC.md §6): one choice per project in this browser.
  // It orders every list, folders among the documents, and every sort but
  // Added puts them in categories.
  const [documentSort, setDocumentSort] = useDocumentSort(notebookId);
  const [sortReversed, reverseSort] = useSortReversed(notebookId, documentSort);
  const [phase, setPhase] = useState<IngestPhase | null>(null);
  const [dialog, setDialog] = useState(false);
  // The folder the add-document dialog adds to (SPEC.md §6): the + of a
  // folder's list sets it; the header's + and a page drop add to the
  // project itself.
  const [addFolder, setAddFolder] = useState<string | null>(null);
  function openAddDialog(folderId: string | null) {
    setError(null);
    setAddFolder(folderId);
    setDialog(true);
  }
  // Below md the + is the Add row of the top menu (top-menu.tsx).
  const phone = usePhone();
  useEffect(() => {
    const onOpen = () => {
      setError(null);
      setAddFolder(null);
      setDialog(true);
    };
    window.addEventListener(ADD_DOCUMENT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ADD_DOCUMENT_OPEN_EVENT, onOpen);
  }, []);
  // The document list: opens on hover or click, closes on leave (after a
  // grace period), outside click, Escape, or opening a document.
  const listRef = useRef<HTMLDivElement>(null);
  // The list's own element: a folder's fly-out opens from its edge.
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  // On a narrow screen the list opens from a button right of the middle and
  // ran past the window's right edge: it moves left to stay in view. Measured
  // from its untransformed box, since it opens with a small scale.
  const placeList = useCallback((el: HTMLDivElement | null) => {
    setListEl(el);
    if (!el) return;
    const left = (el.offsetParent?.getBoundingClientRect().left ?? 0) + el.offsetLeft;
    // The page's own width, not innerWidth: a phone's browser widens the
    // window to the list's overflow before this runs.
    const over = left + el.offsetWidth - (document.documentElement.clientWidth - 8);
    if (over > 0) el.style.left = `${el.offsetLeft - Math.min(over, left - 8)}px`;
  }, []);
  const listCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [listOpen, setListOpen] = useState(false);
  // The tree opens a document's folders and focuses its row (type-ahead).
  const revealRef = useRef<((id: string) => void) | null>(null);
  // Per-document actions, expanded inline under the document's row; Move to
  // folder opens its picker under them.
  const [pillMenu, setPillMenu] = useState<string | null>(null);
  const [moveChoice, setMoveChoice] = useState<string | null>(null);
  // Rename, from a row's actions: the row's title becomes a name box. A new
  // title shows until the refreshed list carries it.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  // Re-parse on an import edited since it was imported asks first (SPEC.md
  // §29): the row folds open to the question, with the shape a PDF's choice
  // picked.
  const [editedAsk, setEditedAsk] = useState<{ id: string; as?: "article" | "handwritten" } | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  // Delete document opens its confirm under the row (document-delete.tsx).
  // Where the document is — this project, its other projects — is read when
  // the row's actions open, so the confirm knows it, and offers Remove from
  // this project beside Delete document when another project holds it. The
  // actions themselves never depend on it: they draw at the press.
  const [deleteAsk, setDeleteAsk] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Select (document-select.tsx): the rows are picks, and the bar at the
  // list's foot deletes the picked documents after one confirm.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selectAsk, setSelectAsk] = useState(false);
  const [selectError, setSelectError] = useState<string | null>(null);
  // The documents a delete took, until the refreshed list drops them: their
  // rows fold away at once.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  if (gone.size > 0 && !documents.some((d) => gone.has(d.id))) setGone(new Set());
  const { reach: menuReach, loading: menuReachLoading } = useDocumentReach(canEdit ? pillMenu : null);
  // The ask before Replace the edits names the quotes it costs.
  const { losing: reparseLosing, loading: reparseLosingLoading } = useReparseLosses(
    canEdit ? (editedAsk?.id ?? null) : null,
  );
  const [library, setLibrary] = useState<LibraryDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Every error the bar shows also lands in the error log, on the open
  // document: the reader lists them under Extract
  // (article-errors.tsx).
  useEffect(() => {
    if (error) reportError(error, activeId);
  }, [error, activeId]);
  // Opening a document is a server round trip; the pill shows it is on its way.
  const [opening, startOpening] = useTransition();

  // A press on the pill opens the list and a second press closes it. A
  // pointer that rests on the pill opens it too, once it has stood still for
  // a beat (LIST_HOVER_MS), so a pointer passing over on its way to + opens
  // nothing. Hover keeps the list open across the gap between pill and list;
  // leaving both closes it after a grace period.
  const listOpenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // When a hover opened the list: a press that lands right after is the same
  // intent to open, not a second press that closes.
  const hoverOpenedAt = useRef(0);
  function clearListTimers() {
    if (listCloseTimer.current) clearTimeout(listCloseTimer.current);
    if (listOpenTimer.current) clearTimeout(listOpenTimer.current);
    listCloseTimer.current = null;
    listOpenTimer.current = null;
  }
  // How the list opened: a list the reader pressed open (the pill, or a
  // press inside a list the hover opened) closes on a press outside or
  // Escape only; a list the hover opened closes when the pointer leaves.
  const listPressed = useRef(false);
  function openList() {
    clearListTimers();
    listPressed.current = true;
    setListOpen(true);
  }
  function hoverList() {
    if (listCloseTimer.current) {
      clearTimeout(listCloseTimer.current);
      listCloseTimer.current = null;
    }
    if (listOpen) return;
    // The pointer still moves: the beat starts over, so the list opens only
    // where the pointer comes to rest.
    if (listOpenTimer.current) clearTimeout(listOpenTimer.current);
    listOpenTimer.current = setTimeout(() => {
      listOpenTimer.current = null;
      hoverOpenedAt.current = Date.now();
      listPressed.current = false;
      setListOpen(true);
    }, LIST_HOVER_MS);
  }
  function pressList() {
    if (listOpen && Date.now() - hoverOpenedAt.current > LIST_HOVER_MS * 2) closeList();
    else openList();
  }
  function closeList() {
    clearListTimers();
    // Focus inside the list goes back to the pill, not to the page.
    if (listRef.current?.contains(document.activeElement) || document.activeElement?.closest("[data-document-flyout]")) {
      listRef.current?.querySelector<HTMLElement>('[data-track="document-list"]')?.focus();
    }
    setListOpen(false);
    setPillMenu(null);
    setMoveChoice(null);
    setEditedAsk(null);
    setDeleteAsk(null);
    endSelect();
  }
  function endSelect() {
    setSelecting(false);
    setSelected(new Set());
    setSelectAsk(false);
    setSelectError(null);
  }
  function toggleSelect() {
    if (selecting) {
      endSelect();
      return;
    }
    // A row's open actions and its name box close: the rows are picks now.
    setPillMenu(null);
    setMoveChoice(null);
    setEditedAsk(null);
    setDeleteAsk(null);
    setRenaming(null);
    setSelecting(true);
  }
  function pick(documentId: string) {
    setSelectAsk(false);
    setSelectError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(documentId)) next.add(documentId);
      return next;
    });
  }
  // A row of the list is being dragged (document-folders.tsx): the list
  // stays open while the pointer is outside it, until the drop.
  const listDragging = useRef(false);
  function scheduleCloseList() {
    if (listOpenTimer.current) {
      clearTimeout(listOpenTimer.current);
      listOpenTimer.current = null;
    }
    if (!listOpen || listPressed.current) return;
    // Picked rows are kept: the list stays until a press outside or Done.
    if (listDragging.current || selecting) return;
    if (listCloseTimer.current) clearTimeout(listCloseTimer.current);
    listCloseTimer.current = setTimeout(closeList, 220);
  }
  // Type-ahead in the open list: the letters typed within a moment of each
  // other, and when they started.
  const typeAhead = useRef({ text: "", at: 0 });
  // ArrowDown and ArrowUp move between the rows of the list the focus is
  // in (the root list, or a folder's fly-out: document-folders.tsx takes
  // Enter, →, ← and Escape there); from the pill, ArrowDown opens the list
  // and goes to the first row. Typed letters go to the first row whose
  // title starts with them, as a listbox does: a big project's document
  // without scrolling. A document in a folder is found too: its folder's
  // list opens and the focus goes to its row. A space while letters are
  // being typed is part of the title, not a press of the row.
  function moveInList(e: React.KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    const panel = target.closest<HTMLElement>("[data-document-flyout]") ?? listRef.current;
    const rows = [...(panel?.querySelectorAll<HTMLElement>(LIST_ROWS) ?? [])].filter((el) => el.getClientRects().length > 0);
    const now = Date.now();
    const typing = now - typeAhead.current.at < 800 && typeAhead.current.text !== "";
    if (
      listOpen &&
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      (e.key.trim() !== "" || (e.key === " " && typing))
    ) {
      const text = (typing ? typeAhead.current.text : "") + e.key.toLocaleLowerCase();
      typeAhead.current = { text, at: now };
      if (e.key === " ") e.preventDefault();
      const starts = (title: string) => title.trim().toLocaleLowerCase().startsWith(text);
      // The rows in view first, then every document of the project.
      const shown = [
        ...(listRef.current?.querySelectorAll<HTMLElement>(LIST_ROWS) ?? []),
        ...document.querySelectorAll<HTMLElement>(`[data-document-flyout] :is(${LIST_ROWS})`),
      ].filter((el) => el.getClientRects().length > 0);
      const hit = shown.find((row) => starts(row.textContent ?? ""));
      if (hit) {
        e.preventDefault();
        hit.focus();
        hit.scrollIntoView({ block: "nearest" });
        return;
      }
      const doc = documents.find((d) => starts(d.title));
      if (doc) {
        e.preventDefault();
        revealRef.current?.(doc.id);
      }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const onPill = target.getAttribute("data-track") === "document-list";
    if (onPill && !listOpen) {
      if (e.key !== "ArrowDown") return;
      e.preventDefault();
      openList();
      setTimeout(() => {
        listRef.current
          ?.querySelector<HTMLElement>('[data-track="document-open"], [data-track="folder-open"]')
          ?.focus();
      }, 0);
      return;
    }
    if (rows.length === 0) return;
    e.preventDefault();
    // From a row's ⋯ (its menu closed), the rows go on from that row.
    const from = rows.includes(target)
      ? target
      : target.closest<HTMLElement>("[data-tree-row]")?.querySelector<HTMLElement>(LIST_ROWS) ?? null;
    const at = from ? rows.indexOf(from) : -1;
    const next = at < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : at + (e.key === "ArrowDown" ? 1 : -1);
    rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
  }
  useEffect(() => () => {
    if (listCloseTimer.current) clearTimeout(listCloseTimer.current);
    if (listOpenTimer.current) clearTimeout(listOpenTimer.current);
  }, []);

  useEffect(() => {
    if (!listOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      // A folder's fly-out list renders in a portal (document-folders.tsx):
      // a press in one is a press in the list.
      if (!listRef.current?.contains(target) && !target?.closest("[data-document-flyout]")) closeList();
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [listOpen]);
  // Escape closes the list as one layer (lib/escape-layers.ts), and a row's
  // open actions as one more, first.
  useEscapeLayer(listOpen, closeList);
  useEscapeLayer(listOpen && selecting, endSelect);
  useEscapeLayer(listOpen && pillMenu !== null, () => {
    setPillMenu(null);
    setMoveChoice(null);
    setEditedAsk(null);
    setDeleteAsk(null);
  });

  // The open document's row is the visible one when the list opens.
  useEffect(() => {
    if (!listOpen) return;
    listRef.current
      ?.querySelector<HTMLElement>("[data-active-row]")
      ?.scrollIntoView({ block: "nearest" });
  }, [listOpen]);

  // Opening a document keeps the reader view: view and doc2 ride along.
  function open(docId: string) {
    const params = new URLSearchParams();
    params.set("doc", docId);
    const view = searchParams.get("view");
    const doc2 = searchParams.get("doc2");
    if (view) params.set("view", view);
    if (doc2) params.set("doc2", doc2);
    startOpening(() => router.push(`/n/${notebookId}?${params.toString()}`));
  }

  // A blank document (SPEC.md §15): created with one empty paragraph and
  // opened in the page editor (§29). No box: there is nothing to import or
  // finish.
  async function createBlank() {
    if (isOffline()) {
      setError(t("common.offlineReadOnly"));
      return;
    }
    setError(null);
    // The keys typed until the new page takes the caret go into it.
    keepEarlyKeys();
    try {
      const created = await api<{ id: string; title: string }>("/api/documents/blank", "POST", {
        notebookId,
        title: t("panes.untitledDocument"),
        ...(addFolder ? { folderId: addFolder } : {}),
      });
      earlyKeysFor(created.id);
      setDialog(false);
      const params = new URLSearchParams();
      params.set("doc", created.id);
      startOpening(() => router.push(`/n/${notebookId}?${params.toString()}`));
      router.refresh();
    } catch (err) {
      dropEarlyKeys();
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  // A document just added opens with the reveal (reveal.tsx): the flag is
  // set before the open, the reader takes it on mount.
  function openAdded(docId: string) {
    setRevealFlag(docId);
    open(docId);
    router.refresh();
  }

  // Re-parse with the current parser: the reader asks for it, from the
  // document's actions in the document list. A document parsed by an older
  // pipeline is marked in the list and left as it is until then — a re-parse
  // is a full import on the import's model, and a parser release would
  // otherwise re-import the whole library as the reader opened it, at no
  // request of theirs.
  const reparseAttempted = useRef(new Set<string>());
  const active = documents.find((d) => d.id === activeId) ?? null;
  // While the next document loads after a removal, the pill names it
  // (leaveDocument).
  const [leftFor, setLeftFor] = useState<string | null>(null);
  if (leftFor !== null && !opening) setLeftFor(null);
  // An empty leftFor: the last document left, and the pill reads Documents.
  const pillDoc = opening && leftFor !== null ? (documents.find((d) => d.id === leftFor) ?? null) : active;
  const isStale = (d: AttachedDocument) =>
    !d.hasVideo && !d.handwritten && (d.sourceUrl !== null || d.hasFile) && d.parserVersion < PARSER_VERSION;
  // The open document's figures a browser render can bring over: captions
  // left without their figure on a page, while a browser is configured. One
  // run on open when no render has run for the document yet — a browser
  // configured after the add brings the figures over on the next open; Try
  // again in the reader runs another (figure-capture.tsx).
  const activeGap =
    active !== null &&
    !active.hasVideo &&
    !active.handwritten &&
    active.sourceUrl !== null &&
    figureGaps.length > 0;
  const activeNeedsCapture = activeGap && browserConfigured && active.figureRenderAt === null;
  const capture = useFigureCapture(active?.id);
  const captureRunning = useRef(false);

  // The bar's passing notice: a comparison filed, an add queued offline.
  const [notice, setNotice] = useState<string | null>(null);
  // Compare two documents (SPEC.md §4): the open document against this one.
  // One PENDING note of agreements, disagreements, and what only one covers
  // lands in the notes tray; the notice says where.
  // A video or audio document re-parses by transcribing again (SPEC.md
  // §11): the lines are replaced. The pane shows the run once the refresh
  // lands; a 409 is a run already going.
  const [transcribing, setTranscribing] = useState<string | null>(null);
  async function transcribeAgain(doc: AttachedDocument) {
    if (transcribing) return;
    setTranscribing(doc.id);
    setError(null);
    try {
      const res = await fetch(`/api/documents/${doc.id}/transcribe`, { method: "POST" });
      if (!res.ok && res.status !== 409) {
        const detail = await readJson<{ error?: string }>(res);
        throw new Error(detail?.error ?? statusMessage(t, res.status));
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("panes.reparseFailed"));
    } finally {
      setTranscribing(null);
    }
  }

  // What a re-parse can read again: the video, the stored file, or the URL.
  function canReparse(doc: AttachedDocument): boolean {
    return doc.hasVideo || doc.hasFile || doc.sourceUrl !== null;
  }

  // Re-parse on a PDF asks which shape first (SPEC.md §16): the row folds
  // open to the two choices for this document.
  const [reparseChoice, setReparseChoice] = useState<string | null>(null);
  // The bar's passing notice, for `ms`.
  function showNotice(text: string, ms = 4000) {
    setNotice(text);
    setTimeout(() => setNotice(null), ms);
  }

  // An add from the bar made a new copy beside an edited import of the same
  // file or page (SPEC.md §30): a passing notice whose title opens the import.
  const [sameFile, setSameFile] = useState<SameFileIn | null>(null);
  function showSameFile(same: SameFileIn | undefined) {
    if (!same) return;
    setSameFile(same);
    setTimeout(() => setSameFile((shown) => (shown === same ? null : shown)), 10000);
  }

  // The question comes back where Re-parse is: the document's actions open
  // with it, when the server answers that the import was edited.
  function askEdited(doc: AttachedDocument, as?: "article" | "handwritten") {
    setReparseChoice(null);
    setMoveChoice(null);
    setEditedAsk({ id: doc.id, as });
    setPillMenu(doc.id);
    setListOpen(true);
  }

  // Manual re-parse: in the document's own shape, or as the shape the reader
  // chose for a PDF (`as`). The progress card shows, errors show; an import
  // edited since it was imported asks first, and replaceEdits is the
  // reader's yes.
  async function reparse(doc: AttachedDocument, as?: "article" | "handwritten", replaceEdits = false) {
    setError(null);
    // The figure's place in the reader moves while the re-parse runs; the
    // refresh brings the outcome the document stores.
    const figures = activeGap && doc.id === active?.id;
    if (figures) setFigureCapture({ documentId: doc.id, status: "running", error: null });
    try {
      const body = { ...(as ? { as } : {}), ...(replaceEdits ? { replaceEdits } : {}) };
      // A stored file uploads nothing: the card starts at Parsing.
      const result = await runIngest(doc.title, doc.sourceUrl ? "url" : "reparse", () =>
        fetch(`/api/documents/${doc.id}/reparse`, {
          method: "POST",
          ...(as || replaceEdits
            ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
            : {}),
        }),
      );
      router.refresh();
      if (result.blockDocument) showNotice(t(result.blockDocument), 8000);
      if (figures) setFigureCapture(null);
    } catch (err) {
      if (err instanceof EditedImportAnswer) {
        if (figures) setFigureCapture(null);
        askEdited(doc, as);
        // The page's data catches up: the next Re-parse asks at once.
        router.refresh();
        return;
      }
      const message = err instanceof Error ? err.message : t("panes.reparseFailed");
      setError(message);
      if (figures) setFigureCapture({ documentId: doc.id, status: "failed", error: message });
    } finally {
      setPhase(null);
    }
  }

  // Automatic upgrade re-parse: the document already reads fine, so no
  // progress card — the reader never waits on it. Success swaps the upgraded
  // blocks in with a refresh; failure goes to the error log and leaves the
  // old parse standing until the cooldown passes.
  //
  // `figures`: the run is bringing a figure over (activeGap) — the figure's
  // place in the reader moves while it runs, and says why when the figure
  // still did not come through (figure-capture.tsx).
  async function reparseSilently(doc: AttachedDocument, figures = false) {
    if (figures) {
      if (captureRunning.current) return;
      captureRunning.current = true;
      setFigureCapture({ documentId: doc.id, status: "running", error: null });
    }
    const failed = (detail: string | null) => {
      reportError(
        detail ? `${t("panes.reparseFailed")}: ${detail}` : t("panes.reparseFailed"),
        doc.id,
      );
      if (figures) setFigureCapture({ documentId: doc.id, status: "failed", error: detail });
    };
    try {
      const res = await fetch(`/api/documents/${doc.id}/reparse`, { method: "POST" });
      // 409: another tab or a reload is already running this re-parse, and
      // its outcome reaches this tab with the refresh; or the document is an
      // import edited since it was imported, whose edits a silent run never
      // replaces (SPEC.md §29).
      if (res.status === 409) {
        if (figures) setFigureCapture(null);
        return;
      }
      if (!res.ok || !res.body) {
        const detail = await readJson<{ error?: string }>(res);
        failed(detail?.error ?? statusMessage(t, res.status));
        return;
      }
      let result: IngestEvent | null = null;
      let saveDetail: string | null = null;
      for await (const event of readNdjson<IngestEvent>(res)) {
        if ("stage" in event) {
          if (event.stage === "save" && event.detail) saveDetail = event.detail;
        } else result = event;
      }
      // Edited while the parse ran: nothing was written.
      if (result && "error" in result && result.reason === "edited") {
        if (figures) setFigureCapture(null);
        return;
      }
      if (result && "id" in result) {
        router.refresh();
        // A figure the re-parse could not load is worth a line: the caption
        // stands alone, and when the page draws it with scripts, the fix is
        // a browser for the deployment — or the render's own error says
        // what went wrong (SPEC.md §15).
        const notice = saveDetail ? figureNotice(t, saveDetail) : null;
        if (notice) reportError(notice, doc.id);
        if (figures) {
          const outcome = saveDetail ? figureOutcome(saveDetail) : null;
          if (outcome && outcome.captions.length > 0) {
            setFigureCapture({ documentId: doc.id, status: "failed", error: outcome.renderError });
          } else setFigureCapture(null);
        }
      } else failed(result && "error" in result ? result.error : t("panes.uploadCutOff"));
    } catch (err) {
      failed(err instanceof Error ? err.message : null);
    } finally {
      if (figures) captureRunning.current = false;
    }
  }

  useEffect(() => {
    if (active === null || phase !== null) return;
    if (!activeNeedsCapture) return;
    // An edited import: the run would stop at the server's 409 (SPEC.md §29).
    if (active.importEdited) return;
    if (reparseAttempted.current.has(active.id)) return;
    if (isOffline() || !reparseDue(active.id)) {
      // A figure run held back: the figure's place says so, with Try again.
      setFigureCapture({ documentId: active.id, status: "failed", error: null });
      return;
    }
    reparseAttempted.current.add(active.id);
    markReparse(active.id);
    void reparseSilently(active, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, activeNeedsCapture]);

  // The reader's Try again, at the figure's place.
  useEffect(() => {
    if (active === null || !activeGap) return;
    return registerFigureCaptureHandler(active.id, () => {
      markReparse(active.id);
      void reparseSilently(active, true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, activeGap]);

  // Drives one ingest call: seeds the progress card, streams stage events into it,
  // and resolves with the terminal result. Shared by PDF upload and URL ingestion below.
  // send gets an emit callback so a chunked upload can report progress before the
  // server response starts streaming.
  // blockDocument: the size guard kept the document out of the page editor
  // (SPEC.md §29): its line, which the bar shows once the document opens.
  async function runIngest(
    fileLabel: string,
    kind: IngestKind,
    send: (emit: (stage: string, detail?: string) => void) => Promise<Response>,
  ): Promise<{
    id: string;
    title: string;
    deduped: boolean;
    sameFileIn?: SameFileIn;
    blockDocument: ReturnType<typeof blockDocumentLine> | null;
  }> {
    setPhase({ fileLabel, steps: initialIngestSteps(kind) });
    const emit = (stage: string, detail?: string) =>
      setPhase((p) => (p ? { ...p, steps: advanceIngestSteps(p.steps, stage, detail) } : p));
    const res = await send(emit);
    if (!res.ok) {
      const detail = await readJson<{ error?: string; reason?: string }>(res);
      if (detail?.reason === "edited") throw new EditedImportAnswer(detail.error);
      throwIfDuplicate(detail, t("panes.duplicateTitle"));
      throw new Error(detail?.error ?? statusMessage(t, res.status));
    }
    let result: IngestEvent | null = null;
    let blockDocument: ReturnType<typeof blockDocumentLine> | null = null;
    for await (const event of readNdjson<IngestEvent>(res)) {
      if ("stage" in event) {
        emit(event.stage, event.detail);
        if (event.stage === "save" && event.detail) blockDocument = keptBlockDocument(event.detail) ? blockDocumentLine(event.detail) : null;
      } else {
        result = event;
      }
    }
    if (result && "error" in result && result.reason === "edited") throw new EditedImportAnswer(result.error);
    if (result && "error" in result) throwIfDuplicate(result, t("panes.duplicateTitle"));
    if (!result || "error" in result) {
      throw new Error(result && "error" in result ? result.error : t("panes.uploadCutOff"));
    }
    setPhase((p) => (p ? { ...p, steps: completeIngestSteps(p.steps) } : p));
    await sleep(250); // let the last checkmark register before the pill clears
    return { ...result, blockDocument };
  }

  // Every add opens the upload assistant (SPEC.md §15): the box reviews a URL
  // in a private sandbox, takes upload instructions, and drives the add
  // itself. Google Drive picks open it too — the server fetches those files
  // at import time, so only the sandbox review has nothing to read.
  const [assistant, setAssistant] = useState<UploadRequest | null>(null);
  // The ask before a repeat add from a pasted link (SPEC.md §15); the upload
  // box asks in place.
  const { ask: askDuplicate, dialog: duplicateDialog } = useDuplicateAsk();
  // One box at a time: an add that arrives while one runs waits here and
  // starts when the running one closes, so neither replaces the other. The
  // run counter keys the box, so each request mounts a fresh one.
  const pendingRef = useRef<UploadRequest[]>([]);
  const [assistantRun, setAssistantRun] = useState(0);
  // The box hidden while its add runs on (SPEC.md §15): the header shows the
  // running pill instead, and clicking the pill brings the box back.
  const [assistantHidden, setAssistantHidden] = useState(false);
  // The running add's Stop, set by the upload box while an add can stop.
  const assistantStopRef = useRef<(() => void) | null>(null);
  // The document the box opened before its finishing step was done (SPEC.md
  // §15): the pill says the add is finishing, and the close that ends the
  // add refreshes the open document instead of opening it again.
  const [assistantOpened, setAssistantOpened] = useState<string | null>(null);
  // How far the running add is: the running pill says it.
  const [assistantStatus, setAssistantStatus] = useState<UploadStatus | null>(null);
  // What the last failed add handed back to Add a document.
  const [returned, setReturned] = useState<{ items: UploadItem[]; seq: number; blocked?: boolean; edit?: boolean } | null>(null);
  // The links of an add stay in the browser until the add lands, so a
  // reload while it runs, while it waits its turn, or after it failed puts
  // them back in Add a document's field (CLAUDE.md rule zero 6). Files
  // cannot be kept. The store holds the links that failed, the running
  // add's, and every waiting add's.
  const linksKey = `unitos:add-links:${notebookId}`;
  const linksRef = useRef<{ back: UploadItem[]; running: UploadItem[] }>({ back: [], running: [] });
  const requestItems = (request: UploadRequest): UploadItem[] =>
    request.kind === "batch" ? request.items : request.kind === "url" || request.kind === "video-url" ? [request] : [];
  const keepLinks = () => {
    const items = [
      ...linksRef.current.back,
      ...linksRef.current.running,
      ...pendingRef.current.flatMap(requestItems),
    ];
    const links = items.filter((i) => i.kind === "url" || i.kind === "video-url").map((i) => ({ kind: i.kind, url: i.url }));
    try {
      if (links.length > 0) localStorage.setItem(linksKey, JSON.stringify({ at: Date.now(), links }));
      else localStorage.removeItem(linksKey);
    } catch {
      // Storage off: the links live as long as the page.
    }
  };
  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(linksKey) ?? "null") as { at: number; links: UploadItem[] } | null;
      if (!kept || Date.now() - kept.at > 86_400_000) return;
      linksRef.current.back = kept.links;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReturned({ items: kept.links, seq: 1 });
    } catch {
      // Nothing kept, or storage off.
    }
  }, [linksKey]);
  const assistantSubject = !assistant
    ? ""
    : assistant.kind === "files" || assistant.kind === "drive"
      ? assistant.files.map((f) => f.name).join(" · ")
      : assistant.kind === "batch"
        ? assistant.items.map(uploadItemTitle).join(" · ")
        : assistant.url;

  function startAssistant(request: UploadRequest) {
    linksRef.current.running = requestItems(request);
    keepLinks();
    setAssistant(request);
    setAssistantRun((n) => n + 1);
    setAssistantHidden(false);
  }

  function openAssistant(request: UploadRequest) {
    setError(null);
    // Offline (SPEC.md §17, Unitos Premium): the box's review needs the
    // server, so the add queues instead — files by their bytes, URLs as the
    // plain ingest request — and syncs when the browser is back online.
    if (isOffline()) {
      // A Drive pick cannot queue: its token expires before any sync.
      if (
        request.kind === "drive" ||
        (request.kind === "batch" && request.items.some((item) => item.kind === "drive-file"))
      ) {
        setError(t("panes.driveOffline"));
        return;
      }
      if (!offlinePremium()) {
        setError(t("common.offlineReadOnly"));
        return;
      }
      // A batch queues item by item; every item opens on its own page after
      // the sync.
      const items =
        request.kind === "files"
          ? request.files.map((file) => ({ kind: "file" as const, file }))
          : request.kind === "batch"
            ? request.items
            : [request];
      // The offline pill counts the queued add; no second notice. A queue
      // that cannot store the add says so.
      void Promise.all(
        items.map((item) =>
          item.kind === "file"
            ? queueUpload(item.file, notebookId)
            : item.kind === "drive-file"
              ? Promise.resolve()
              : queueWrite("/api/documents", "POST", { url: item.url, notebookId, ...(request.folderId ? { folderId: request.folderId } : {}) }),
        ),
      ).catch(() => setError(t("common.offline")));
      setDialog(false);
      return;
    }
    setDialog(false);
    if (assistant) {
      // A box is running: this add waits its turn (one box at a time).
      pendingRef.current = [...pendingRef.current, request];
      keepLinks();
      setNotice(t("panes.uploadQueuedBehind"));
      setTimeout(() => setNotice(null), 4000);
      return;
    }
    startAssistant(request);
  }

  // A pasted Google Drive link is not a readable page: with Drive linked it
  // imports server-side through the linked grant; otherwise the reader is
  // pointed at Add from Google Drive (SPEC.md §14). Every other link goes
  // through the dialog's queue and the upload assistant box.
  async function driveLinkFromUrl(raw: string): Promise<boolean> {
    const driveFileId = parseDriveFileId(raw.trim());
    if (!driveFileId) return false;
    if (drive?.linked) return importDriveLink(driveFileId);
    setError(t("panes.driveLinkUseDrive"));
    return false;
  }

  // A pasted Drive link on a linked account: no picker, no token in the
  // browser — the server mints one from the stored grant and reads the file's
  // facts from Drive metadata. An all-files grant reaches any file the
  // account can read; a picked-files grant reaches picked files only, and the
  // server says so.
  // A file the account already has asks first (SPEC.md §15): Add again
  // imports it once more with confirmDuplicate.
  async function importDriveLink(fileId: string, confirmDuplicate = false): Promise<boolean> {
    setError(null);
    let repeat: DuplicateMatch[] | null = null;
    try {
      const result = await runIngest(t("panes.addFromDrive"), "drive", () =>
        fetch("/api/drive/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            notebookId,
            fileId,
            ...(addFolder ? { folderId: addFolder } : {}),
            ...(confirmDuplicate ? { confirmDuplicate } : {}),
          }),
        }),
      );
      setDialog(false);
      openAdded(result.id);
      if (result.blockDocument) showNotice(t(result.blockDocument), 8000);
      showSameFile(result.sameFileIn);
      return true;
    } catch (err) {
      if (err instanceof DuplicateDocumentError) repeat = err.documents;
      else {
        setError(err instanceof Error ? err.message : t("panes.uploadFailed"));
        return false;
      }
    } finally {
      setPhase(null);
    }
    if (!repeat) return false;
    return answerDuplicate(repeat, () => importDriveLink(fileId, true));
  }

  // The reader's word on a repeat add (SPEC.md §15): Add again runs the add
  // once more, confirmed; Open the one I have opens the first match; Cancel
  // adds nothing and leaves the dialog as it was. True: something opened.
  async function answerDuplicate(documents: DuplicateMatch[], again: () => Promise<boolean>): Promise<boolean> {
    const choice = await askDuplicate(documents);
    if (choice === "again") return again();
    if (choice === "cancel") return false;
    setDialog(false);
    openTarget({ kind: "document", id: documents[0].id, notebookId: documents[0].notebookId });
    return true;
  }

  // Google Drive upload (SPEC.md §14): get a token and open the picker
  // (client-only; a linked account's token comes from the server, no consent
  // popup). The picks and the token come back for the dialog's queue; null
  // = nothing picked, or a failure the dialog shows.
  async function pickFromDrive(): Promise<{ token: string; files: DrivePickedFile[] } | null> {
    if (!drive) return null;
    setError(null);
    // The picker and the imports need the server; Drive adds do not queue.
    if (isOffline()) {
      setError(t("panes.driveOffline"));
      return null;
    }
    // A signed-in account that can link but has not: link first. The consent
    // returns through the sign-in redirect URI — the one Google accepts — to
    // this page with ?drive=linked, and the picker opens then, with a token
    // minted from the stored grant: no popup, nothing else to register.
    if (drive.canLink && !drive.linked) {
      const next = window.location.pathname + window.location.search;
      // A document navigation on purpose: the route answers with a redirect
      // to Google's consent page, which the client router cannot follow.
      window.location.href = new URL(
        `/api/drive/link?next=${encodeURIComponent(next)}`,
        window.location.origin,
      ).toString();
      return null;
    }
    try {
      const result = await pickDriveFiles({
        clientId: drive.clientId,
        apiKey: drive.apiKey,
        linked: drive.linked,
        access: drive.access,
      });
      // Closed the picker without choosing a file: nothing to queue.
      return result.files.length > 0 ? result : null;
    } catch (err) {
      setError(err instanceof Error ? err.message : t("panes.driveAuthFailed"));
      return null;
    }
  }

  // Back from Link Google Drive: the picker opens on its own, and the picks
  // go straight to the box (the dialog's queue is gone with the page load).
  async function importFromDrive() {
    const picked = await pickFromDrive();
    if (picked) openAssistant({ kind: "drive", token: picked.token, files: picked.files, folderId: addFolder });
  }

  // Back from Link Google Drive: the callback returns here with ?drive=linked
  // or ?drive=link-failed. Linked, the picker opens at once — the add the
  // reader started; failed, the dialog opens with the reason. The param
  // leaves the URL so a reload does not repeat it.
  const driveResult = searchParams.get("drive");
  const driveResultHandled = useRef(false);
  useEffect(() => {
    if (!driveResult || driveResultHandled.current) return;
    driveResultHandled.current = true;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("drive");
    router.replace(`/n/${notebookId}${params.size > 0 ? `?${params}` : ""}`);
    /* eslint-disable react-hooks/set-state-in-effect */
    if (driveResult === "linked") void importFromDrive();
    else {
      setDialog(true);
      setError(t("panes.driveAuthFailed"));
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    // importFromDrive and t are stable for the life of this mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveResult]);

  // A new project opens on the add-document dialog: New project on the
  // dashboard pushes ?add=1, so the first thing the project asks for is a
  // document. The param leaves the URL so a reload does not repeat it.
  const addParam = searchParams.get("add");
  const addParamHandled = useRef(false);
  useEffect(() => {
    if (addParam !== "1" || addParamHandled.current || !canEdit) return;
    addParamHandled.current = true;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("add");
    router.replace(`/n/${notebookId}${params.size > 0 ? `?${params}` : ""}`);
    setError(null);
    setDialog(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addParam, canEdit]);

  // Drag-and-drop upload — PDFs, images, Markdown, Word, slides, sheets,
  // video and audio files: dropping anywhere on the page adds to this work
  // (use-page-file-drop.ts).
  // A drop of files the work cannot take opens the add-document dialog with
  // the reason: the error shows there, and the dialog's drop zone is where
  // the next try goes.
  const dragging = usePageFileDrop({
    enabled: canEdit,
    onDrop: (files) => {
      const accepted = files.filter(
        (f) =>
          f.type === "application/pdf" ||
          f.name.toLowerCase().endsWith(".pdf") ||
          isImageFile(f) ||
          isMarkdownFile(f) ||
          isWordFile(f) ||
          isSlidesFile(f) ||
          isSheetsFile(f) ||
          isMediaFile(f),
      );
      if (accepted.length === 0) {
        setError(t("panes.dropPdfOrVideo"));
        setDialog(true);
        return;
      }
      openAssistant({ kind: "files", files: accepted });
    },
  });

  // One ingest path for every link: the server routes YouTube links and
  // direct media file links to video documents, everything else to the
  // article parse; this only picks the matching progress steps. Returns
  // whether the document was added and opened.
  // A link the account already has asks first (SPEC.md §15).
  async function ingestFromUrl(raw: string, confirmDuplicate = false): Promise<boolean> {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    setError(null);
    let repeat: DuplicateMatch[] | null = null;
    try {
      const kind = parseYouTubeId(trimmed) ? "youtube" : isMediaUrl(trimmed) ? "media" : "url";
      const result = await runIngest(trimmed, kind, () =>
        fetch("/api/documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: trimmed,
            notebookId,
            ...(addFolder ? { folderId: addFolder } : {}),
            ...(confirmDuplicate ? { confirmDuplicate } : {}),
          }),
        }),
      );
      setDialog(false);
      openAdded(result.id);
      if (result.blockDocument) showNotice(t(result.blockDocument), 8000);
      showSameFile(result.sameFileIn);
      return true;
    } catch (err) {
      if (err instanceof DuplicateDocumentError) repeat = err.documents;
      else {
        setError(err instanceof Error ? err.message : t("panes.ingestFailed"));
        return false;
      }
    } finally {
      setPhase(null);
    }
    if (!repeat) return false;
    return answerDuplicate(repeat, () => ingestFromUrl(raw, true));
  }

  // The reader's media-figure toast sends its player link here: same ingest
  // path, same progress card, wherever the link comes from.
  useEffect(() => {
    const onAddUrl = (e: Event) => {
      const { url: raw } = (e as CustomEvent<{ url: string }>).detail;
      if (typeof raw === "string" && phase === null) void ingestFromUrl(raw);
    };
    window.addEventListener("dissect:add-document-url", onAddUrl);
    return () => window.removeEventListener("dissect:add-document-url", onAddUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId, phase]);

  // Fetches the library once; the dialog's Library tab calls this when it opens.
  async function openLibrary() {
    if (library) return;
    const res = await fetch("/api/documents");
    const json = await readJson<LibraryDocument[]>(res);
    if (res.ok && json) setLibrary(json);
    else setError(statusMessage(t, res.status));
  }

  async function attach(documentId: string) {
    await api(`/api/notebooks/${notebookId}/documents`, "POST", { documentId, ...(addFolder ? { folderId: addFolder } : {}) });
    setDialog(false);
    open(documentId);
    router.refresh();
  }

  // A document a repeat add's Open the one I have named (SPEC.md §15): in
  // this project it opens here; in another project, there; in no project
  // (the Library), it attaches here the way a Library pick does, and opens.
  function openTarget(target: OpenTarget) {
    if (target.notebookId === undefined || target.notebookId === notebookId) {
      open(target.id);
      router.refresh();
    } else if (target.notebookId !== null) {
      startOpening(() => router.push(`/n/${target.notebookId}?doc=${encodeURIComponent(target.id)}`));
    } else {
      attach(target.id).catch((err: unknown) => setError(err instanceof Error ? err.message : t("common.requestFailed")));
    }
  }

  // Delete document, after its confirm under the row: the document leaves
  // the library and every project that holds it (DELETE
  // /api/documents/[documentId]; its annotations go with it, and notes that
  // quote it keep their quotes). The confirm named every project first.
  async function deleteDocument(documentId: string) {
    setError(null);
    setDeleting(true);
    try {
      await api(`/api/documents/${documentId}`, "DELETE");
      closeList();
      leaveDocument(documentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("panes.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }

  // Delete, in the Select bar, after its confirm: each picked document goes
  // through Delete document's own route, one at a time, so a document
  // another account's project holds only leaves the reader's projects. A
  // document the route refuses stays picked, with the reason in the bar.
  async function deleteSelected() {
    const ids = documents.filter((d) => selected.has(d.id)).map((d) => d.id);
    if (ids.length === 0) return;
    setSelectError(null);
    setDeleting(true);
    const done: string[] = [];
    let failed: string | null = null;
    for (const id of ids) {
      try {
        await api(`/api/documents/${id}`, "DELETE");
        done.push(id);
        setGone((prev) => new Set(prev).add(id));
      } catch (err) {
        failed = err instanceof Error ? err.message : t("panes.deleteFailed");
      }
    }
    setDeleting(false);
    if (failed) {
      setSelected(new Set(ids.filter((id) => !done.includes(id))));
      setSelectAsk(false);
      setSelectError(failed);
    } else if (activeId && done.includes(activeId)) {
      closeList();
    } else {
      endSelect();
    }
    if (done.length === 0) return;
    if (!activeId || !done.includes(activeId)) {
      router.refresh();
      return;
    }
    // The open document went: the next one still in the list opens.
    const left = new Set(done);
    const at = documents.findIndex((d) => d.id === activeId);
    const next =
      documents.slice(at + 1).find((d) => !left.has(d.id)) ??
      documents.slice(0, at).reverse().find((d) => !left.has(d.id)) ??
      null;
    if (next) {
      setLeftFor(next.id);
      open(next.id);
    } else {
      setLeftFor("");
      startOpening(() => router.push(`/n/${notebookId}`));
    }
  }

  // The open document left the project (deleted or removed): the next one
  // in the list opens at once, in place of a round trip to the project's
  // page, which then picked one (NAV13-18); the pill reads the next title
  // while it loads. The last one leaves the empty project. Another row:
  // the list refreshes.
  function leaveDocument(documentId: string) {
    if (documentId !== activeId) {
      router.refresh();
      return;
    }
    const at = documents.findIndex((d) => d.id === documentId);
    const next = documents[at + 1] ?? documents[at - 1] ?? null;
    if (next) {
      setLeftFor(next.id);
      open(next.id);
    } else {
      setLeftFor("");
      startOpening(() => router.push(`/n/${notebookId}`));
    }
  }

  // Remove from this project: only this project's attachment goes. The
  // document stays in the library and its other projects, every annotation
  // with it, and Library adds it back.
  async function removeFromProject(documentId: string) {
    setError(null);
    setDeleting(true);
    try {
      await api(`/api/documents/${documentId}?scope=project&notebookId=${notebookId}`, "DELETE");
      closeList();
      showNotice(t("panes.removeFromProjectDone"));
      leaveDocument(documentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("panes.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }

  // Move to folder (SPEC.md §6): the document's row moves under the folder;
  // null = the project itself. The row's picker shows a failure.
  async function moveDocument(documentId: string, folderId: string | null) {
    setMoveError(null);
    try {
      await api(`/api/notebooks/${notebookId}/documents/${documentId}`, "PATCH", { folderId });
      closeList();
      router.refresh();
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  // The library's delete: the dialog's own confirm under the row named the
  // projects it leaves.
  async function removeFromLibrary(documentId: string) {
    setError(null);
    try {
      await api(`/api/documents/${documentId}`, "DELETE");
      setLibrary((prev) => (prev ? prev.filter((d) => d.id !== documentId) : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("panes.deleteFailed"));
    }
  }

  // The document's title (SPEC.md §6): the same save as a click on the
  // title in the reader. A failed save puts the old title back and says why.
  async function renameDocument(d: AttachedDocument, title: string) {
    setError(null);
    setRenamed((prev) => ({ ...prev, [d.id]: title }));
    try {
      await api(`/api/documents/${d.id}`, "PATCH", { title });
      router.refresh();
    } catch (err) {
      setRenamed((prev) => {
        const next = { ...prev };
        delete next[d.id];
        return next;
      });
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  const attachedIds = new Set(documents.map((d) => d.id));
  const rowAction =
    "px-4 py-1.5 text-left text-[12.5px] text-sand-600 hover:bg-clay-100 hover:text-clay-800";

  // A row's actions open under the row, at the foot of a list that may
  // scroll: once they have unfolded, they scroll into view.
  const revealActions = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    window.setTimeout(() => el.scrollIntoView({ block: "nearest", behavior: "smooth" }), 220);
  }, []);

  // One document's row and its actions. The tree (document-folders.tsx)
  // places it under its folder.
  const renderDocumentRow = (listed: AttachedDocument) => {
    // The title a rename just saved, until the list carries it.
    const kept = renamed[listed.id];
    const d = kept !== undefined && kept !== listed.title ? { ...listed, title: kept } : listed;
    const picked = selected.has(d.id);
    const left = gone.has(d.id);
    return (
    // A deleted row folds away.
    <div
      // One column no wider than the list: a long title is cut with "…",
      // and the list never scrolls sideways.
      className={`grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        left ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"
      }`}
      inert={left || undefined}
    >
    <div className={`flex min-h-0 min-w-0 flex-col ${left ? "overflow-hidden" : ""}`}>
      <div className={`flex items-center transition-colors duration-200 ${selecting && picked ? "bg-clay-100/70" : ""}`}>
        {renaming === d.id ? (
          <div className="flex min-w-0 flex-1 flex-col" data-no-drag>
            <FolderNameInput
              initial={d.title}
              placeholder={t("panes.documentNamePlaceholder")}
              label={t("panes.renameDocument")}
              maxLength={200}
              onKeep={(title) => {
                setRenaming(null);
                void renameDocument(d, title);
              }}
              onDrop={() => setRenaming(null)}
              escapeTo={`[data-doc-row="${d.id}"]`}
            />
          </div>
        ) : (
        <button
          onClick={() => {
            if (selecting) {
              pick(d.id);
              return;
            }
            closeList();
            open(d.id);
          }}
          data-track="document-open"
          role={selecting ? "checkbox" : undefined}
          aria-checked={selecting ? picked : undefined}
          // A pick is a press, never the start of a drag.
          data-no-drag={selecting || undefined}
          data-doc-row={d.id}
          data-active-row={d.id === activeId || undefined}
          className={`flex min-w-0 flex-1 items-center gap-2 overflow-hidden px-4 py-2 text-left text-[13px] whitespace-nowrap ${
            d.id === activeId
              ? "font-semibold text-ink"
              : "text-sand-700 hover:bg-clay-100 hover:text-clay-800"
          }`}
          // The title as a tooltip only when the row cuts it (tipWhenCut).
          data-tip={isStale(d) ? t("panes.reparseStaleTitle") : d.title}
          onPointerEnter={isStale(d) ? undefined : (e) => tipWhenCut(e.currentTarget, d.title, 44)}
        >
          {canEdit && <SelectCircle shown={selecting} on={picked} />}
          <DocumentKindIcon kind={d.kind} className="shrink-0" />
          {/* A title wider than the row ends in "…" (tipWhenCut reads data-row-title). */}
          <span className="min-w-0 truncate" data-row-title>
            {clipWords(d.title, 44)}
          </span>
          {isStale(d) && (
            <span className="shrink-0 text-[11px] font-normal text-sand-500">{t("panes.reparseStale")}</span>
          )}
        </button>
        )}
        <button
          onClick={(e) => {
            setMoveChoice(null);
            setDeleteAsk(null);
            if (pillMenu !== d.id) focusMenuIfKey(e, `[data-row-menu="${d.id}"]`);
            setPillMenu(pillMenu === d.id ? null : d.id);
          }}
          onKeyDown={(e) => menuButtonKeys(e, pillMenu === d.id, `[data-row-menu="${d.id}"]`)}
          data-track="document-actions"
          aria-label={t("panes.documentActionsFor", { title: d.title })}
          aria-expanded={pillMenu === d.id}
          data-tip={t("panes.documentActions")}
          // Away while the rows are picks.
          disabled={selecting}
          className={`mr-2 flex size-6 shrink-0 items-center justify-center rounded-full text-sand-500 transition-[opacity,scale] duration-200 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:size-9 ${
            selecting ? "scale-75 opacity-0" : ""
          }`}
        >
          <MoreIcon size={13} />
        </button>
      </div>
      <Collapse open={pillMenu === d.id}>
      {pillMenu === d.id && (
        <div
          ref={revealActions}
          data-no-drag
          data-row-menu={d.id}
          onKeyDown={menuKeys}
          className="mx-2 mb-1.5 flex flex-col rounded-xl bg-sand-100 py-1"
        >
          {canEdit && (
            <button
              onClick={() => {
                setPillMenu(null);
                setRenaming(d.id);
              }}
              data-track="document-rename"
              className={rowAction}
            >
              {t("panes.renameDocument")}
            </button>
          )}
          {/* A row's actions list only what can run on this document. Re-parse:
              a video or audio document transcribes again, a handwritten one
              re-makes its pages and converts again, a text one parses its
              file or URL again; a document with no source (a blank
              document, pasted text, a generated document) has nothing to
              parse again, and the row is not there. */}
          {canEdit && canReparse(d) && (
            <button
              onClick={() => {
                // A PDF asks which shape first: the row opens
                // the two choices instead of running.
                if (d.pdf && !d.hasVideo) {
                  setEditedAsk(null);
                  setReparseChoice(reparseChoice === d.id ? null : d.id);
                  return;
                }
                // An edited import asks before its edits go.
                if (d.importEdited) {
                  setEditedAsk(editedAsk?.id === d.id ? null : { id: d.id });
                  return;
                }
                closeList();
                void (d.hasVideo ? transcribeAgain(d) : reparse(d));
              }}
              data-track="document-reparse"
              disabled={phase !== null || transcribing !== null}
              aria-expanded={
                d.pdf && !d.hasVideo ? reparseChoice === d.id : d.importEdited ? editedAsk?.id === d.id : undefined
              }
              className={`${rowAction} disabled:opacity-40`}
              data-tip={d.hasVideo ? t("panes.reparseVideoTitle") : t("panes.reparseDocumentTitle")}
            >
              {t("panes.reparseDocument")}
            </button>
          )}
          {canEdit && d.pdf && !d.hasVideo && reparseChoice === d.id && (
            <div className="flex flex-col border-y border-line bg-sand-50/60 py-1">
              <p className="px-4 pb-0.5 text-[11px] text-sand-500">{t("panes.reparseChoose")}</p>
              {(["handwritten", "article"] as const).map((as) => {
                const current = as === "handwritten" ? d.handwritten : !d.handwritten;
                return (
                  <button
                    key={as}
                    onClick={() => {
                      setReparseChoice(null);
                      if (d.importEdited) {
                        setEditedAsk({ id: d.id, as });
                        return;
                      }
                      closeList();
                      void reparse(d, as);
                    }}
                    data-track={`document-reparse-${as}`}
                    disabled={phase !== null || transcribing !== null}
                    className={`${rowAction} flex items-center gap-2 pl-6 disabled:opacity-40`}
                    data-tip={t(
                      as === "handwritten" ? "panes.reparseAsHandwrittenTitle" : "panes.reparseAsArticleTitle",
                    )}
                  >
                    <span>{t(as === "handwritten" ? "panes.reparseAsHandwritten" : "panes.reparseAsArticle")}</span>
                    {current && (
                      <span className="rounded-full border border-line px-1.5 text-[10px] text-sand-500">
                        {t("panes.reparseCurrentShape")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {/* An import edited since it was imported (SPEC.md §29): the
              re-parse replaces the edits only on the reader's yes, and
              Version history keeps them either way. */}
          {canEdit && editedAsk?.id === d.id && (
            <div role="group" className="flex flex-col gap-1.5 border-y border-line bg-sand-50/60 px-4 py-2">
              <p className="text-[11.5px] leading-snug text-sand-600">{t("panes.reparseEditedAsk")}</p>
              {reparseLosing && reparseLosing.length > 0 && <ReparseLossList losing={reparseLosing} />}
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => {
                    const shape = editedAsk.as;
                    setEditedAsk(null);
                    closeList();
                    void reparse(d, shape, true);
                  }}
                  data-track="document-reparse-replace"
                  // Not before the ask can say what the replace costs.
                  disabled={phase !== null || transcribing !== null || reparseLosingLoading}
                  className="rounded-full bg-clay px-3 py-1 text-[12px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
                >
                  {t("panes.reparseReplaceEdits")}
                </button>
                <button
                  onClick={() => setEditedAsk(null)}
                  data-track="document-reparse-keep"
                  className="rounded-full px-3 py-1 text-[12px] text-sand-600 hover:bg-clay-100 hover:text-clay-800"
                >
                  {t("panes.reparseKeepEdits")}
                </button>
              </div>
            </div>
          )}
          {canEdit && folders.length > 0 && (
            <button
              onClick={() => {
                setMoveError(null);
                setMoveChoice(moveChoice === d.id ? null : d.id);
              }}
              data-track="document-move"
              aria-expanded={moveChoice === d.id}
              className={rowAction}
              data-tip={t("panes.moveToFolderTitle")}
            >
              {t("panes.moveToFolder")}
            </button>
          )}
          {canEdit && moveChoice === d.id && (
            <>
              <FolderPicker
                folders={folders}
                current={d.folderId}
                onPick={(folderId) => void moveDocument(d.id, folderId)}
              />
              {moveError && <p className="px-4 py-1 text-[11.5px] text-red-600">{moveError}</p>}
            </>
          )}
          {/* Print: the open document (the page editor's toolbar prints it
              too). */}
          {d.id === activeId && (
            <button
              onClick={() => {
                closeList();
                window.print();
              }}
              data-track="document-print"
              className={rowAction}
              data-tip={t("panes.printDocumentTitle")}
            >
              {t("panes.printDocument")}
            </button>
          )}
          {/* Remove from this project is in Delete document's confirm,
              beside Delete document, while another project holds it. */}
          {canEdit && (
            <button
              onClick={() => setDeleteAsk(deleteAsk === d.id ? null : d.id)}
              data-track="document-delete"
              aria-expanded={deleteAsk === d.id}
              className="px-4 py-1.5 text-left text-[12.5px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
              data-tip={t("panes.deleteDocumentTitle")}
            >
              {t("panes.deleteDocument")}
            </button>
          )}
          {canEdit && deleteAsk === d.id && (
            <DocumentDeleteConfirm
              reach={menuReach}
              loading={menuReachLoading}
              notebookId={notebookId}
              busy={deleting}
              onDelete={() => void deleteDocument(d.id)}
              onRemove={() => void removeFromProject(d.id)}
              onCancel={() => setDeleteAsk(null)}
            />
          )}
        </div>
      )}
      </Collapse>
    </div>
    </div>
    );
  };

  return (
    <div className="flex min-w-0 items-center gap-2">
      {documents.length > 0 && (
        <div
          ref={listRef}
          // A flex box, so the pill shrinks with it: a narrow header (a
          // phone) truncates the title instead of laying the pill over the +.
          className="relative flex min-w-0"
          onMouseEnter={hoverList}
          onMouseMove={listOpen ? undefined : hoverList}
          onMouseLeave={scheduleCloseList}
          onPointerDown={() => {
            // A press in the list keeps it open while the pointer moves away.
            if (listOpen) listPressed.current = true;
          }}
          onKeyDown={moveInList}
        >
          <button
            onClick={pressList}
            data-track="document-list"
            aria-expanded={listOpen}
            aria-label={t("panes.documentList")}
            data-tip={active?.title ?? t("panes.documentList")}
            // Below sm the pill takes the project title's room (workspace.tsx).
            className="flex max-w-[min(68vw,32rem)] min-w-0 items-center gap-1.5 rounded-full bg-ink py-[7px] pr-3 pl-[15px] text-[13px] font-semibold text-paper sm:max-w-[min(50vw,32rem)]"
          >
            <span className="overflow-hidden whitespace-nowrap">{pillDoc ? clipWords(pillDoc.title, 56) : t("panes.documentList")}</span>
            <span className="shrink-0 rounded-full bg-paper/20 px-1.5 text-[11px] tabular-nums">
              {opening ? <LoadingDots /> : documents.length - gone.size}
            </span>
            <ChevronDownIcon
              size={13}
              className={`shrink-0 text-sand-400 transition-transform duration-150 ${
                listOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {/* Over the reading pane, the page editor's header and the Extract page too. */}
          <Presence show={listOpen} exit="menu">
          {listOpen && (
            <div
              ref={placeList}
              className="menu-in absolute top-full left-0 z-40 mt-2 flex max-h-[calc(100dvh-160px)] w-80 md:max-h-[calc(100dvh-96px)] max-w-[calc(100vw-96px)] flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl bg-card py-1.5 shadow-float"
            >
              <DocumentTree
                header={
                  <DocumentsSort
                    sort={documentSort}
                    onSort={setDocumentSort}
                    reversed={sortReversed}
                    onReverse={reverseSort}
                    end={canEdit ? <SelectButton selecting={selecting} onToggle={toggleSelect} /> : undefined}
                  />
                }
                notebookId={notebookId}
                folders={folders}
                documents={documents}
                sort={documentSort}
                reversed={sortReversed}
                activeId={activeId}
                canEdit={canEdit}
                panelEl={listEl}
                renderDocument={renderDocumentRow}
                onAddIn={(folderId) => {
                  closeList();
                  openAddDialog(folderId);
                }}
                revealRef={revealRef}
                onSort={setDocumentSort}
                onDragging={(dragging) => {
                  listDragging.current = dragging;
                  if (dragging) {
                    setPillMenu(null);
                    openList();
                  }
                }}
              />
              <Collapse open={selecting} className="sticky -bottom-1.5 z-10 shrink-0 bg-card">
                {selecting && (
                  <SelectBar
                    notebookId={notebookId}
                    ids={documents.filter((d) => selected.has(d.id)).map((d) => d.id)}
                    allIds={documents.filter((d) => d.folderId === null && !gone.has(d.id)).map((d) => d.id)}
                    asking={selectAsk}
                    busy={deleting}
                    error={selectError}
                    onAll={(ids) => {
                      setSelectAsk(false);
                      setSelectError(null);
                      setSelected(new Set(ids));
                    }}
                    onAsk={setSelectAsk}
                    onDelete={() => void deleteSelected()}
                  />
                )}
              </Collapse>
            </div>
          )}
          </Presence>
        </div>
      )}

      <div className={`shrink-0 max-md:hidden ${canEdit ? "" : "hidden"}`}>
        <button
          onClick={() => openAddDialog(null)}
          data-track="add-document"
          // The onboarding nudge on + waits for the first document: a new
          // project opens on the dialog, so the nudge would sit behind it.
          data-nudge={documents.length > 0 && !dialog && !phone ? "document" : undefined}
          aria-label={t("panes.addDocument")}
          data-tip={t("panes.addDocumentTitle")}
          aria-haspopup="dialog"
          aria-expanded={dialog}
          className="flex size-8 items-center justify-center rounded-full bg-card text-sand-700 shadow-soft transition-colors hover:bg-clay-100 hover:text-clay-800"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12h14" />
            <path d="M12 5v14" />
          </svg>
        </button>
      </div>

      <AddDocumentDialog
        open={dialog}
        onClose={() => setDialog(false)}
        busy={phase !== null}
        phase={phase}
        error={error}
        onError={setError}
        onSubmit={(request) => {
          // The field's links are in this add now: what failed before is
          // sent again with it, or the reader took it out.
          linksRef.current.back = [];
          openAssistant({ ...request, folderId: addFolder, confirmed: true });
        }}
        onCreateBlank={() => void createBlank()}
        fileAccept={UPLOAD_FILE_ACCEPT}
        projectTitle={
          documents.length === 0
            ? {
                title,
                untitled: t("works.untitledProject"),
                onSave: async (next) => {
                  await api(`/api/notebooks/${notebookId}`, "PATCH", { title: next });
                  router.refresh();
                },
              }
            : null
        }
        onImportDrive={drive ? pickFromDrive : null}
        driveLink={
          drive
            ? { linked: drive.linked, canLink: drive.canLink, access: drive.access, grant: drive.grant }
            : null
        }
        onDriveLink={driveLinkFromUrl}
        library={library}
        attachedIds={attachedIds}
        onOpenLibrary={() => void openLibrary()}
        onAttach={(id) => void attach(id)}
        folderPath={addFolder ? folderPath(folders, addFolder).map((id) => folders.find((f) => f.id === id)?.title ?? "") : null}
        onRemoveFromLibrary={(id) => void removeFromLibrary(id)}
        returned={returned}
        onForget={(item) => {
          // Taken out by the reader: not kept for the next open or a reload.
          linksRef.current.back = linksRef.current.back.filter(
            (kept) =>
              kept !== item &&
              !(
                (kept.kind === "url" || kept.kind === "video-url") &&
                (item.kind === "url" || item.kind === "video-url") &&
                kept.url === item.url
              ),
          );
          keepLinks();
        }}
      />

      {/* The add running on behind a hidden box (SPEC.md §15). */}
      {assistant && assistantHidden && (
        <span className="flex shrink-0 items-center gap-1">
        <button
          onClick={() => setAssistantHidden(false)}
          data-track="upload-running"
          data-tip={t(assistantOpened ? "panes.uploadFinishingTip" : "panes.uploadRunningTip")}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-card px-3 py-1 text-xs font-medium text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
        >
          <SpinnerIcon size={12} className="shrink-0 text-clay motion-safe:animate-spin" />
          <span className="max-w-[14rem] truncate">
            {t(assistantOpened ? "panes.uploadFinishing" : "panes.uploadRunning", { title: assistantSubject })}
          </span>
          {assistantStatus && <RunningCount status={assistantStatus} />}
        </button>
        {/* Stop on the running add (SPEC.md §15); not once its document is open. */}
        {!assistantOpened && (
          <button
            onClick={() => assistantStopRef.current?.()}
            data-track="upload-stop"
            aria-label={t("common.stop")}
            data-tip={t("common.stop")}
            className="flex size-6 items-center justify-center rounded-full bg-card text-sand-600 shadow-soft hover:bg-clay-100 hover:text-clay-800"
          >
            <StopIcon size={9} />
          </button>
        )}
        </span>
      )}
      {/* While the dialog is open it shows the progress and the error itself. */}
      {phase && !dialog && <IngestProgress fileLabel={phase.fileLabel} steps={phase.steps} />}
      {transcribing && (
        <span className="shrink-0 rounded-full bg-card px-3 py-1 text-xs shadow-soft">
          <ThinkingIndicator label={t("video.transcribing")} />
        </span>
      )}
      {notice && capture?.status !== "running" && (
        <span data-tip={notice} className="min-w-0 truncate rounded-full bg-sage-200 px-3 py-1 text-xs font-semibold text-sage-800">
          {notice}
        </span>
      )}
      {sameFile && (
        <span className="shrink-0 rounded-full bg-sage-200 px-3 py-1 text-xs text-sage-800">
          <SameFileLine
            same={sameFile}
            onOpen={(id) => {
              setSameFile(null);
              open(id);
            }}
          />
        </span>
      )}
      {capture?.status === "running" && (
        <span
          role="status"
          aria-live="polite"
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-sage-200 px-3 py-1 text-xs font-semibold text-sage-800"
        >
          <MovingFigureIcon size={14} />
          <span className="thinking-label">{t("panes.figureMoving", { label: figureGaps.join(", ") })}</span>
        </span>
      )}

      {assistant && (
        <UploadAssistant
          key={assistantRun}
          notebookId={notebookId}
          request={assistant}
          hidden={assistantHidden}
          onHide={() => setAssistantHidden(true)}
          onShow={() => setAssistantHidden(false)}
          onStatus={setAssistantStatus}
          stopRef={assistantStopRef}
          onRefresh={() => router.refresh()}
          onOpenEarly={(docId) => {
            setAssistantOpened(docId);
            setAssistantHidden(true);
            openAdded(docId);
          }}
          onClose={(target, back) => {
            const opened = assistantOpened;
            // What failed goes back into Add a document (rule zero 6);
            // Edit the link opens it there with the error under the field.
            linksRef.current.back = back ? [...linksRef.current.back, ...back.items] : linksRef.current.back;
            linksRef.current.running = [];
            keepLinks();
            if (back) {
              setReturned((was) => ({ items: back.items, seq: (was?.seq ?? 0) + 1, blocked: back.blocked, edit: back.edit }));
              if (back.edit) {
                setError(back.error);
                setDialog(true);
              }
            }
            setAssistantOpened(null);
            // The next add waiting its turn starts now; none: the box goes.
            const [next, ...rest] = pendingRef.current;
            pendingRef.current = rest;
            if (next) startAssistant(next);
            else {
              setAssistant(null);
              setAssistantHidden(false);
              setAssistantStatus(null);
            }
            // A repeat add's Open the one I have opens where that document
            // is; the edited import an add made a new copy of opens plainly
            // here (openTarget: no notebookId), and the refresh brings the
            // new copy into the list.
            if (target && (target.kind === "existing" || target.notebookId !== undefined)) openTarget(target);
            else if (target && target.id !== opened) openAdded(target.id);
            // Opened early: the glossary and links the finishing step wrote
            // arrive with a refresh.
            else if (target) router.refresh();
          }}
        />
      )}

      {duplicateDialog}

      {/* No backdrop blur: a blur over the whole page re-draws on every
          drag frame, and the drag stutters. A tint is enough. */}
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-paper/85">
          <div className="pop-in flex flex-col items-center gap-3 rounded-[28px] border-2 border-dashed border-clay bg-card px-14 py-10 shadow-float">
            <Logo size={72} className="text-clay" />
            <p className="text-sm font-semibold text-sand-800">
              {t("panes.dropToAdd")}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
