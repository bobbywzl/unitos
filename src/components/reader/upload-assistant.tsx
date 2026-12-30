"use client";

import { useEffect, useRef, useState } from "react";
import { isImeKey } from "@/lib/ime";
import { useModalFocus } from "@/lib/escape-layers";
import { useT } from "@/components/lang-provider";
import { CheckIcon, SpinnerIcon } from "@/components/icons";
import { MediaRange, type MediaClip } from "@/components/reader/media-range";
import { DuplicateAsk, throwIfDuplicate, type DuplicateChoice } from "@/components/reader/duplicate-ask";
import { SplitAsk } from "@/components/reader/split-ask";
import { DuplicateDocumentError, type DuplicateMatch } from "@/lib/documents/duplicate-answer";
import type { TFunc, TKey } from "@/lib/i18n/dictionaries";
import { readNdjson } from "@/lib/ndjson";
import { guardStall } from "@/lib/derive/stages";
import { ADD_ID_HEADER } from "@/lib/add-cancel";
import { type FinishPlan, warmImages } from "@/lib/finish";
import { classifyDriveFile, type DrivePickedFile } from "@/lib/drive/types";
import { isImageFile } from "@/lib/handwritten/image";
import { isMarkdownFile } from "@/lib/markdown-file";
import { isSheetsFile, isSlidesFile, isWordFile } from "@/lib/office-file";
import type { SameFileIn } from "@/lib/parse/attach";
import { pageRangesLabel, type PageRange } from "@/lib/pdf-pages";
import { readPageCount } from "@/lib/pdf-page-count";
import { sliceFilename, SPLIT_MIN_PAGES, splitRanges, type SplitPlan } from "@/lib/pdf-split";
import { isMediaUrl, MAX_VIDEO_BYTES, MEDIA_EXTENSIONS, UPLOAD_CHUNK_BYTES } from "@/lib/video/types";
import { parseYouTubeId } from "@/lib/video/youtube";
import {
  IngestProgress,
  advanceIngestSteps,
  captionsWithoutFigureText,
  mediaLostText,
  completeIngestSteps,
  ingestCounts,
  initialIngestSteps,
  type IngestStep,
} from "@/components/reader/ingest-progress";
import { BlockGame } from "@/components/reader/block-game";

// The upload box: files or a URL are the only two ways in (SPEC.md §15). It
// takes what it is given and imports it right away — no kind to pick, no
// format to choose, no review before anything is saved. It shows the
// progress in place and ends on the final figure check. An add that lands
// two or more documents shows what it will add and waits for Add; each
// document opens on its own page.

// One item of a batch add (SPEC.md §22): the add dialog queues links and
// files of every kind together, and the box adds them one after another.
// pdfPages: a PDF's pages the reader chose in the queue (SPEC.md §15);
// absent, every page. splitAt: the cuts the reader wrote in the queue's
// Split at field (lib/pdf-split.ts): the PDF adds as one document per slice.
export type UploadItem =
  | { kind: "url"; url: string }
  | { kind: "video-url"; url: string }
  // An article pasted into the dialog (SPEC.md §15): the words, the rich
  // text when the clipboard held it, the page's address and title when the
  // reader gave them.
  | { kind: "paste"; text: string; html: string | null; url: string | null; title: string | null }
  | { kind: "file"; file: File; pdfPages?: PageRange[]; splitAt?: number[] }
  // A file picked in the Google Drive picker (SPEC.md §14), with the token
  // its import spends. Picks queue beside files and links.
  | { kind: "drive-file"; token: string; file: DrivePickedFile; pdfPages?: PageRange[] };

/** What a queued item is called in the list: the file's name, or the link. */
export function uploadItemTitle(item: UploadItem): string {
  if (item.kind === "file" || item.kind === "drive-file") return item.file.name;
  if (item.kind === "paste") return item.title || item.url || item.text.trim().slice(0, 60);
  return item.url;
}

export type UploadRequest = (
  | { kind: "url"; url: string }
  | { kind: "video-url"; url: string }
  | { kind: "files"; files: File[] }
  // Files picked in the Google Drive picker (SPEC.md §14): the box imports
  // each pick with the token.
  | { kind: "drive"; token: string; files: DrivePickedFile[] }
  | { kind: "batch"; items: UploadItem[] }
) & {
  // The folder of the project the added documents land in (SPEC.md §6);
  // absent = the project itself.
  folderId?: string | null;
  // The reader already said go for this list: Continue in Add a document.
  // Files dropped on the page are not: two or more wait for Add.
  confirmed?: boolean;
};

// What the box opens when it is done: the first added document, or the
// document a repeat add's Open the one I have named (SPEC.md §15), or the
// edited import an add made a new copy of (kind "existing"), which opens
// plainly. notebookId: absent, this project; a project's id, that project;
// null, the document is in no project (the Library), and opening it attaches
// it here.
export type OpenTarget = { kind: "document" | "existing"; id: string; notebookId?: string | null };

// What an add that failed hands back when the box closes (CLAUDE.md rule
// zero 6): the links and files the server could not take go back into Add a
// document, the link in the field, so the reader edits it and adds it
// again. edit: the reader pressed Edit the link, and the dialog opens with
// the error under the field; else they wait there for the next +.
// blocked: a site turned the add away (the stream's code "blocked"): the
// dialog opens on the ways in (SPEC.md §15).
export type ReturnedAdd = { items: UploadItem[]; error: string; edit: boolean; blocked: boolean };

// range: a video or audio file is uploaded and the reader picks the part to
// import (components/reader/media-range.tsx) before the add completes.
// duplicate: the account already has this file or this source, and the add
// waits for the reader's word (components/reader/duplicate-ask.tsx).
// split: a long PDF's bytes are up and its structure says it holds several
// documents: the add waits for Split or Keep one (components/reader/split-ask.tsx).
type Phase = "ready" | "adding" | "range" | "duplicate" | "split" | "done";
/** The add is under way: ✕, Escape, and a click outside hide the box, and
    the add runs on (a range pick waits for the box to come back). An ask's
    ✕, Escape, and click outside are its Cancel (see `dismiss`). */
function runs(phase: Phase): boolean {
  return phase === "adding" || phase === "range" || phase === "duplicate" || phase === "split";
}
type Added = { id: string; title: string };
export type UploadStatus = { position: number; total: number; startedAt: number };
type IngestEvent =
  | { stage: string; detail?: string }
  | { id: string; title: string; deduped: boolean; documents?: Added[]; sameFileIn?: SameFileIn }
  | { error: string; code?: string; duplicate?: unknown };
type IngestResult = Extract<IngestEvent, { id: string }>;

/** The reader pressed Stop (SPEC.md §15): the add ends, and nothing of it
    is reported as failed. */
class AddStoppedError extends Error {}

const MAX_PDF_BYTES = 50 * 1024 * 1024;
const SINGLE_REQUEST_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = UPLOAD_CHUNK_BYTES;

function isMediaFile(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    file.type.startsWith("audio/") ||
    MEDIA_EXTENSIONS.test(file.name)
  );
}

// The kind label of a queued item: a web page, a video link, or the file's kind.
function uploadItemKindKey(item: UploadItem): TKey {
  if (item.kind === "url") return "panes.uploadItemPage";
  if (item.kind === "video-url") return "panes.uploadItemVideoLink";
  if (item.kind === "paste") return "panes.uploadItemPaste";
  if (item.kind === "drive-file") return "panes.uploadItemDrive";
  if (isMediaFile(item.file)) return "panes.uploadItemMediaFile";
  if (isImageFile(item.file)) return "panes.uploadItemImage";
  if (isMarkdownFile(item.file)) return "panes.uploadItemMarkdown";
  if (isWordFile(item.file)) return "panes.uploadItemWord";
  if (isSlidesFile(item.file)) return "panes.uploadItemSlides";
  if (isSheetsFile(item.file)) return "panes.uploadItemSheets";
  return "panes.uploadItemPdf";
}

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

/** How many slices of a split add at the same time. */
const SPLIT_AT_ONCE = 4;

// One slice of a split add (SPEC.md §15): its pages, its steps, and how
// its add ended.
type SliceRun = { pages: string; steps: IngestStep[]; state: "waiting" | "running" | "done" | "failed" };
type Track = (update: (steps: IngestStep[] | null) => IngestStep[] | null) => void;

function megabytes(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1);
}

function statusMessage(t: TFunc, status: number): string {
  if (status === 413) return t("panes.uploadTooLarge");
  return t("panes.requestFailedStatus", { status });
}

// An add that has run this long opens its document as soon as the document
// reads well — saved, with this share of its captions carrying their figure —
// and the finishing step runs on behind the document bar's running pill
// (SPEC.md §15). A shorter add opens complete, as before.
const EARLY_OPEN_MS = 20_000;
const EARLY_OPEN_FIGURE_SHARE = 0.9;

/** The save stage's detail says the size guard kept an import out of the
    page editor (SPEC.md §29; lib/parse/ingest.ts saveDetail): the done line
    says so. */
export function keptBlockDocument(detail: string | null | undefined): boolean {
  if (!detail?.startsWith("{")) return false;
  try {
    return (JSON.parse(detail) as { blockDocument?: unknown }).blockDocument === "size";
  } catch {
    return false;
  }
}

/** The save stage ran the figure check: a PDF's detail carries at most the
    size guard's flag. */
function hasFigureCheck(detail: string): boolean {
  try {
    return "figures" in (JSON.parse(detail) as object);
  } catch {
    return false;
  }
}

/** The size guard's line for an add it kept out of the page editor: a PDF's
    (its detail has no figure check) says how to bring it in, with fewer
    pages (SPEC.md §15). */
export function blockDocumentLine(detail: string): "panes.uploadBlockDocument" | "panes.uploadBlockDocumentPdf" {
  return hasFigureCheck(detail) ? "panes.uploadBlockDocument" : "panes.uploadBlockDocumentPdf";
}

/** The line for an add that made a new copy beside an edited import of the
    same file or page (SPEC.md §30): the import's title opens it. */
export function SameFileLine({ same, onOpen }: { same: SameFileIn; onOpen: (id: string) => void }) {
  const t = useT();
  const mark = "\u0001";
  const [before, after] = t(same.page ? "panes.uploadSamePage" : "panes.uploadSameFile", { title: mark }).split(mark);
  return (
    <>
      {before}
      <button
        onClick={() => onOpen(same.id)}
        data-track="upload-open-same-file"
        className="font-semibold underline decoration-dotted underline-offset-2 hover:text-clay-800"
      >
        {same.title}
      </button>
      {after}
    </>
  );
}

/** The save stage's detail says the document is the pages of a PDF
    (SPEC.md §16; lib/parse/ingest.ts): the pages are its content. */
function pagesDocument(detail: string | null): boolean {
  if (!detail?.startsWith("{")) return false;
  try {
    return typeof (JSON.parse(detail) as { pages?: unknown }).pages === "number";
  } catch {
    return false;
  }
}

// Does the saved document read well enough to open before its finishing
// step is done? The save stage's figure check says: the figures that loaded
// against the captions left without one. No check: nothing speaks against it.
// A document of pages never opens early: until its pages are drawn and
// converted it shows blank pages and no text.
function readsWell(saveDetail: string | null): boolean {
  if (pagesDocument(saveDetail)) return false;
  const counts = saveDetail ? ingestCounts(saveDetail) : null;
  if (!counts) return true;
  if (counts.mediaLost.length > 0) return false;
  const captions = counts.figures + counts.captionsWithoutFigure;
  return captions === 0 || counts.figures / captions >= EARLY_OPEN_FIGURE_SHARE;
}

// The finishing step (SPEC.md §15), after the save: the visuals loaded into
// the browser's cache, so the document opens painted — a handwritten
// document's pages, then its conversion to text (SPEC.md §16).
const FINISH_FIGURES: IngestStep = { key: "figures", labelKey: "panes.stepFigures", status: "pending" };
const FINISH_PAGES: IngestStep = { key: "figures", labelKey: "panes.stepPages", status: "pending" };
const FINISH_CONVERTING: IngestStep = { key: "converting", labelKey: "panes.stepConverting", status: "pending" };

// The box waits on a running conversion this long at most — the window after
// which a run counts as dead (lib/handwritten/convert.ts) — asking every few
// seconds.
const CONVERSION_WAIT_MS = 10 * 60 * 1000;
const CONVERSION_POLL_MS = 3000;

async function fetchFinishPlan(id: string): Promise<FinishPlan | null> {
  try {
    const res = await fetch(`/api/documents/${id}/finish`);
    return res.ok ? ((await res.json()) as FinishPlan) : null;
  } catch {
    return null;
  }
}

export function UploadAssistant({
  notebookId,
  request,
  hidden,
  stopRef,
  ...callbacks
}: {
  notebookId: string;
  request: UploadRequest;
  // Hidden while its add runs on (SPEC.md §15): the box keeps its state and
  // its work; the document bar shows the running pill instead.
  hidden: boolean;
  onHide: () => void;
  // The box asks to be shown again: the add ended with something to read.
  onShow: () => void;
  // How far the running add is, for the running pill: the step's place, the
  // steps, and when the add started; null when no add runs.
  onStatus: (status: UploadStatus | null) => void;
  // The add has run EARLY_OPEN_MS and its first document reads well: open it
  // now and hide the box; the finishing step runs on. onClose follows with
  // the same id once the box is done.
  onOpenEarly: (docId: string) => void;
  // The bar's Stop on the running pill calls what the box puts here.
  stopRef: React.RefObject<(() => void) | null>;
  // A stopped add has ended behind the closed box: the document list reads
  // again, without what the stop took out.
  onRefresh: () => void;
  // Called once the box is done: the first added document to open, or null,
  // and what failed, to go back into Add a document.
  onClose: (target: OpenTarget | null, back?: ReturnedAdd) => void;
}) {
  const t = useT();
  // The add runs on in the render it started in, and the bar's callbacks
  // read the bar's state (the adds waiting their turn): the box calls the
  // latest ones, so an add queued while this one ran is not dropped.
  const latest = useRef(callbacks);
  useEffect(() => {
    latest.current = callbacks;
  });
  const onHide = () => latest.current.onHide();
  const onShow = () => latest.current.onShow();
  const onStatus = (status: UploadStatus | null) => latest.current.onStatus(status);
  const onOpenEarly = (docId: string) => latest.current.onOpenEarly(docId);
  const onClose = (target: OpenTarget | null, back?: ReturnedAdd) => latest.current.onClose(target, back);
  const onRefresh = () => latest.current.onRefresh();
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, !hidden);
  // Stop (SPEC.md §15). stoppedRef: the reader pressed it, and the add ends
  // at its next step. addIdRef: the id of the request that runs now, which
  // the server reads Stop by (lib/add-cancel.ts).
  const stoppedRef = useRef(false);
  // A split runs several requests at the same time: Stop tells each.
  const addIdRef = useRef<string | null>(null);
  const splitAddIdsRef = useRef<string[]>([]);
  function newAddId(): Record<string, string> {
    const id = crypto.randomUUID();
    addIdRef.current = id;
    splitAddIdsRef.current.push(id);
    return { [ADD_ID_HEADER]: id };
  }
  function tellStop() {
    const addIds = new Set([...(addIdRef.current ? [addIdRef.current] : []), ...splitAddIdsRef.current]);
    for (const addId of addIds) {
      void fetch("/api/documents/stop-add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addId }),
        keepalive: true,
      }).catch(() => {});
    }
  }
  // A document the add saved before the stop reached it: it goes, as the
  // reader asked. Only a document this add made: one that dedupe handed out
  // stays.
  async function undoAdded(result: IngestResult) {
    if (result.deduped) return;
    for (const doc of result.documents ?? [{ id: result.id, title: result.title }]) {
      await fetch(`/api/documents/${doc.id}`, { method: "DELETE" }).catch(() => {});
    }
  }
  const hiddenRef = useRef(hidden);
  useEffect(() => {
    hiddenRef.current = hidden;
  }, [hidden]);
  const items: UploadItem[] = request.kind === "batch" ? request.items : [];
  const files = request.kind === "files" ? request.files : [];
  const driveFiles = request.kind === "drive" ? request.files : [];
  const driveKindOf = (f: DrivePickedFile) => classifyDriveFile(f.mimeType, f.name);
  // What this add creates: one document per file, Drive pick, or queued
  // item, one for a URL.
  const itemCount =
    request.kind === "drive"
      ? Math.max(1, driveFiles.length)
      : request.kind === "files"
        ? Math.max(1, files.length)
        : request.kind === "batch"
          ? Math.max(1, items.length)
          : 1;
  // Two or more documents dropped on the page wait for Add before anything
  // imports; one imports right away, and so does a list the dialog's
  // Continue sent (the reader said go once already).
  const [phase, setPhase] = useState<Phase>(itemCount > 1 && !request.confirmed ? "ready" : "adding");
  const [steps, setSteps] = useState<IngestStep[] | null>(null);
  const [headline, setHeadline] = useState<string | null>(null);
  const [added, setAdded] = useState<Added[]>([]);
  // What Close opens once the add is done: the first document.
  const [openTarget, setOpenTarget] = useState<OpenTarget | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  // The items behind the failures: they go back to Add a document on close.
  const [failedItems, setFailedItems] = useState<UploadItem[]>([]);
  function finish(target: OpenTarget | null, edit = false) {
    onClose(
      target,
      failedItems.length > 0 ? { items: failedItems, error: failures.join(" "), edit, blocked: blockedRef.current } : undefined,
    );
  }
  // A site turned the add away (the stream's code "blocked", SPEC.md §15).
  const blockedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // The range step (SPEC.md §15): a media file's bytes are up, and the add
  // waits for the part to import. The resolver ends the wait.
  const [rangePick, setRangePick] = useState<{ file: File; resolve: (clip: MediaClip | null) => void } | null>(null);
  // The ask before a repeat add (SPEC.md §15): the add waits for Add again,
  // Open the one I have, or Cancel. A hidden box comes back to ask.
  const [duplicateAsk, setDuplicateAsk] = useState<{
    documents: DuplicateMatch[];
    resolve: (choice: DuplicateChoice) => void;
  } | null>(null);
  // One ask at a time: a split's slices can each come back as a repeat.
  const askQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  function askDuplicate(documents: DuplicateMatch[]): Promise<DuplicateChoice> {
    const ask = askQueueRef.current.then(() => askOneDuplicate(documents));
    askQueueRef.current = ask.catch(() => {});
    return ask;
  }
  function askOneDuplicate(documents: DuplicateMatch[]): Promise<DuplicateChoice> {
    return new Promise((resolve) => {
      setDuplicateAsk({
        documents,
        resolve: (choice) => {
          setDuplicateAsk(null);
          setPhase("adding");
          resolve(choice);
        },
      });
      setPhase("duplicate");
      if (hiddenRef.current) onShow();
    });
  }
  // The first match whose Open the one I have the reader pressed: the box
  // opens it when it is done.
  const chosenOpenRef = useRef<DuplicateMatch | null>(null);
  // The split ask (SPEC.md §15): the add waits for the cuts, or null: one
  // document. A hidden box comes back to ask. slices: a running split's
  // slices, each with its own steps.
  const [splitAsk, setSplitAsk] = useState<{ plan: SplitPlan; resolve: (cuts: number[] | null) => void } | null>(null);
  const [slices, setSlices] = useState<SliceRun[] | null>(null);
  const wasSplitRef = useRef(false);
  function askSplit(plan: SplitPlan): Promise<number[] | null> {
    return new Promise((resolve) => {
      setSplitAsk({
        plan,
        resolve: (cuts) => {
          setSplitAsk(null);
          setPhase("adding");
          resolve(cuts);
        },
      });
      setPhase("split");
      if (hiddenRef.current) onShow();
    });
  }
  function pickRange(file: File): Promise<MediaClip | null> {
    return new Promise((resolve) => {
      setRangePick({
        file,
        resolve: (clip) => {
          setRangePick(null);
          setPhase("adding");
          resolve(clip);
        },
      });
      setPhase("range");
    });
  }
  const subject =
    request.kind === "files"
      ? files.map((f) => f.name).join(" · ")
      : request.kind === "drive"
        ? driveFiles.map((f) => f.name).join(" · ")
        : request.kind === "batch"
          ? items.map(uploadItemTitle).join(" · ")
          : request.url;
  // The save stage detail of the last add — the final figure check (SPEC.md
  // §15) — read at the end of the add: a lost figure keeps the box open.
  const saveDetailRef = useRef<string | null>(null);
  // When the running add started: the progress card's elapsed time, and the
  // early open's mark. The early open is pending until the add's first
  // document either opens early or finishes in time — never a later one.
  const [addStartedAt, setAddStartedAt] = useState(0);
  const addStartedAtRef = useRef(0);
  const earlyOpenRef = useRef<"pending" | "opened" | "off">("off");
  const [openedEarly, setOpenedEarly] = useState(false);
  // A single add's pages that did not convert to text (SPEC.md §16): the
  // reason, which keeps the box open until Close.
  const conversionFailedRef = useRef<string | null>(null);
  const [conversionFailed, setConversionFailed] = useState<string | null>(null);
  // The edited imports this add made new copies beside (SPEC.md §30): one
  // line each, which keeps the box open until Close.
  const sameFilesRef = useRef<SameFileIn[]>([]);
  const [sameFiles, setSameFiles] = useState<SameFileIn[]>([]);

  // The running pill carries the step's place and the time (SPEC.md §15).
  const stepPosition = steps
    ? Math.min(steps.filter((s) => s.status === "done").length + 1, steps.length)
    : 0;
  const stepTotal = steps?.length ?? 0;
  useEffect(() => {
    onStatus(
      phase === "adding" && stepTotal > 0 && addStartedAt > 0
        ? { position: stepPosition, total: stepTotal, startedAt: addStartedAt }
        : null,
    );
  }, [phase, stepPosition, stepTotal, addStartedAt]);

  // ── The adds: one streamed request per file or Drive pick, progress in the box ──
  // track: where the request's steps go: the box's card, or one slice's row.
  async function streamIngest(res: Response, track: Track = setSteps): Promise<IngestResult> {
    if (!res.ok) {
      const detail = (await res.json().catch(() => null)) as { error?: string } | null;
      throwIfDuplicate(detail, t("panes.duplicateTitle"));
      throw new Error(detail?.error ?? statusMessage(t, res.status));
    }
    let result: IngestEvent | null = null;
    // A stream with no byte for a while is a dropped connection: the add
    // ends with the line that says so (lib/derive/stages.ts).
    for await (const event of readNdjson<IngestEvent>(guardStall(res))) {
      if ("stage" in event) {
        if (event.stage === "save" && event.detail) saveDetailRef.current = event.detail;
        track((s) => (s ? advanceIngestSteps(s, event.stage, event.detail) : s));
      } else result = event;
    }
    if (stoppedRef.current) {
      if (result && "id" in result) await undoAdded(result);
      throw new AddStoppedError();
    }
    if (result && "error" in result) throwIfDuplicate(result, t("panes.duplicateTitle"));
    if (!result || "error" in result) {
      if (result && "error" in result && result.code === "blocked") blockedRef.current = true;
      throw new Error(result && "error" in result ? result.error : t("panes.uploadCutOff"));
    }
    track((s) => (s ? completeIngestSteps(s) : s));
    return result;
  }

  // ── The finishing step (SPEC.md §15): the document opens complete ─────────
  // Every visual the reader will request loads once into the browser's cache,
  // so the page paints whole instead of filling in. Nothing else is left: the
  // glossary is built when the reader opens it and links when the reader asks
  // for them in the graph (SPEC.md §13).
  async function finishDocument(id: string, track: Track = setSteps) {
    const plan = await fetchFinishPlan(id);
    if (!plan) return;
    const converting = plan.conversion.state === "running";
    const finishSteps = [
      ...(plan.images.length > 0 ? [plan.pages > 0 ? FINISH_PAGES : FINISH_FIGURES] : []),
      ...(converting ? [FINISH_CONVERTING] : []),
    ];
    // The first finishing step runs from the start, so the card names it.
    if (finishSteps.length > 0) {
      track((s) => [
        ...completeIngestSteps(s ?? []),
        ...finishSteps.map((step, i): IngestStep => (i === 0 ? { ...step, status: "active" } : step)),
      ]);
    }
    if (plan.images.length > 0) {
      let done = 0;
      await warmImages(plan.images, () => {
        done++;
        track((s) =>
          s
            ? advanceIngestSteps(s, "figures", `${done}/${plan.images.length}`)
            : s,
        );
      });
    }
    // A handwritten document's pages convert to text after the add (SPEC.md
    // §16): the box says so and waits, so the document opens with its text.
    let conversion = plan.conversion;
    if (converting) {
      track((s) => (s ? advanceIngestSteps(s, "converting") : s));
      const started = Date.now();
      while (conversion.state === "running" && Date.now() - started < CONVERSION_WAIT_MS && !stoppedRef.current) {
        await new Promise((resolve) => setTimeout(resolve, CONVERSION_POLL_MS));
        conversion = (await fetchFinishPlan(id))?.conversion ?? conversion;
      }
    }
    if (conversion.state === "failed") conversionFailedRef.current = conversion.error ?? t("panes.convertFailedPlain");
  }

  async function ingestAndFinish(res: Response, track: Track = setSteps): Promise<IngestResult> {
    const result = await streamIngest(res, track);
    if (result.sameFileIn) sameFilesRef.current.push(result.sameFileIn);
    const documents = result.documents ?? [{ id: result.id, title: result.title }];
    // The document is saved and reads well: past the mark it opens now; before
    // it, a timer opens it at the mark should the finishing step still run.
    let earlyTimer: ReturnType<typeof setTimeout> | null = null;
    if (earlyOpenRef.current === "pending") {
      const first = documents[0];
      if (first && readsWell(saveDetailRef.current)) {
        const openEarly = () => {
          if (earlyOpenRef.current !== "pending" || stoppedRef.current) return;
          earlyOpenRef.current = "opened";
          setOpenedEarly(true);
          onOpenEarly(first.id);
        };
        const left = EARLY_OPEN_MS - (Date.now() - addStartedAtRef.current);
        if (left <= 0) openEarly();
        else earlyTimer = setTimeout(openEarly, left);
      } else earlyOpenRef.current = "off";
    }
    try {
      for (const doc of documents) {
        if (!stoppedRef.current) await finishDocument(doc.id, track);
      }
    } finally {
      if (earlyTimer) clearTimeout(earlyTimer);
      if (earlyOpenRef.current === "pending") earlyOpenRef.current = "off";
    }
    // Stop during the finishing step: the document is saved, and it goes.
    if (stoppedRef.current) {
      await undoAdded(result);
      throw new AddStoppedError();
    }
    return result;
  }

  // One add that asks first when the account already has the file or the
  // source (SPEC.md §15): send(false) adds; a repeat answers with the ask,
  // and Add again sends once more with confirmDuplicate. Open the one I have
  // and Cancel add nothing (null); Open records the match for the box to
  // open when it is done.
  async function addAsking(
    send: (confirmDuplicate: boolean) => Promise<Response>,
    track: Track = setSteps,
  ): Promise<IngestResult | null> {
    try {
      return await ingestAndFinish(await send(false), track);
    } catch (err) {
      if (!(err instanceof DuplicateDocumentError)) throw err;
      if (stoppedRef.current) throw new AddStoppedError();
      const choice = await askDuplicate(err.documents);
      if (choice === "again") return ingestAndFinish(await send(true), track);
      if (choice === "open") chosenOpenRef.current ??= err.documents[0];
      return null;
    }
  }

  // A big file's bytes, sent in chunks (the request cap): the upload's id,
  // which /api/uploads/complete assembles. The chunks stay staged until the
  // add completes, so a repeat add's Add again completes the same upload.
  async function stageChunks(file: File): Promise<string> {
    const uploadId = crypto.randomUUID();
    const totalLabel = megabytes(file.size);
    for (let sent = 0; sent < file.size; sent += CHUNK_BYTES) {
      if (stoppedRef.current) throw new AddStoppedError();
      const index = Math.floor(sent / CHUNK_BYTES);
      const res = await fetch(`/api/uploads?uploadId=${uploadId}&index=${index}`, {
        method: "POST",
        body: file.slice(sent, sent + CHUNK_BYTES),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? statusMessage(t, res.status));
      }
      setSteps((s) =>
        s
          ? advanceIngestSteps(
              s,
              "receive",
              t("panes.uploadProgress", {
                sent: megabytes(Math.min(sent + CHUNK_BYTES, file.size)),
                total: totalLabel,
              }),
            )
          : s,
      );
    }
    return uploadId;
  }

  // part: the part of a recording to import, asked for once the bytes are
  // up and before the add completes (the range step); null = the whole.
  // pdfPages: a PDF's chosen pages (SPEC.md §15).
  function completeChunked(
    uploadId: string,
    file: File,
    kind: "pdf" | "video",
    part: MediaClip | null,
    pdfPages: PageRange[] | undefined,
    confirmDuplicate: boolean,
    // A split's slices each complete the same staged chunks (SPEC.md §15).
    slice?: { filename: string; title?: string },
  ): Promise<Response> {
    return fetch("/api/uploads/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...newAddId() },
      body: JSON.stringify({
        uploadId,
        filename: slice?.filename ?? file.name,
        notebookId,
        ...(request.folderId ? { folderId: request.folderId } : {}),
        kind,
        ...(part ? { clipStart: part.start, clipEnd: part.end } : {}),
        ...(pdfPages ? { pdfPages } : {}),
        ...(confirmDuplicate ? { confirmDuplicate } : {}),
        ...(slice ? { keepStaged: true, ...(slice.title ? { title: slice.title } : {}) } : {}),
      }),
    });
  }

  // The split plan of a staged PDF (lib/pdf-split.ts), or null when the
  // server has none: the PDF adds as one document.
  async function fetchSplitPlan(uploadId: string): Promise<SplitPlan | null> {
    try {
      const res = await fetch("/api/uploads/split-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId, notebookId }),
      });
      if (!res.ok) return null;
      const plan = (await res.json()) as SplitPlan;
      return plan.pageCount > 0 ? plan : null;
    } catch {
      return null;
    }
  }

  // A split add (SPEC.md §15): one document per slice, each its own
  // request on the same staged chunks, SPLIT_AT_ONCE at the same time. A
  // slice that fails goes back to Add a document with its pages; the
  // others stay. The chunks clear when the last request ends.
  async function addSlices(
    uploadId: string,
    file: File,
    parts: PageRange[][],
    // The name the PDF's outline gives a slice, by the slice's first page.
    names: Map<number, string>,
    out: { failed: string[]; back: UploadItem[] },
  ): Promise<Added[]> {
    wasSplitRef.current = true;
    earlyOpenRef.current = "off";
    const added: (Added | null)[] = parts.map(() => null);
    const runs: SliceRun[] = parts.map((ranges) => ({
      pages: pageRangesLabel(ranges),
      steps: completeIngestSteps(initialIngestSteps("pdf")).map((step) => (step.key === "receive" ? step : { ...step, status: "pending" })),
      state: "waiting",
    }));
    setSlices(runs);
    const update = (k: number, change: (run: SliceRun) => SliceRun) =>
      setSlices((current) => (current ? current.map((run, i) => (i === k ? change(run) : run)) : current));
    let ended = 0;
    const count = () =>
      setSteps((s) => (s ? advanceIngestSteps(s, "parse", t("panes.splitProgress", { done: ended, total: parts.length })) : s));
    count();
    let next = 0;
    async function worker() {
      while (next < parts.length && !stoppedRef.current) {
        const k = next++;
        const ranges = parts[k];
        const filename = sliceFilename(file.name, ranges);
        const track: Track = (change) => update(k, (run) => ({ ...run, steps: change(run.steps) ?? run.steps }));
        update(k, (run) => ({ ...run, state: "running", steps: advanceIngestSteps(run.steps, "parse") }));
        try {
          const title = names.get(ranges[0][0]);
          const result = await addAsking(
            (confirm) => completeChunked(uploadId, file, "pdf", null, ranges, confirm, { filename, title }),
            track,
          );
          if (result) added[k] = { id: result.id, title: result.title };
          update(k, (run) => ({ ...run, state: "done", steps: completeIngestSteps(run.steps) }));
        } catch (err) {
          if (err instanceof AddStoppedError) return;
          out.back.push({ kind: "file", file, pdfPages: ranges });
          out.failed.push(
            t("panes.uploadPageFailed", {
              title: t("panes.splitSliceTitle", { title: file.name, pages: pageRangesLabel(ranges) }),
              reason: err instanceof Error ? err.message : t("panes.uploadFailed"),
            }),
          );
          update(k, (run) => ({ ...run, state: "failed" }));
        }
        ended++;
        count();
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(SPLIT_AT_ONCE, parts.length) }, worker));
    } finally {
      void fetch(`/api/uploads?uploadId=${uploadId}`, { method: "DELETE", keepalive: true }).catch(() => {});
    }
    if (stoppedRef.current) throw new AddStoppedError();
    saveDetailRef.current = null;
    conversionFailedRef.current = null;
    return added.flatMap((one) => (one ? [one] : []));
  }

  // One file's add: a media file uploads in chunks as a video; a PDF over
  // the single-request size uploads in chunks; anything else goes in one
  // multipart request, sent again whole when the reader says Add again.
  // Every path lands one document, or none when a repeat add's ask ends
  // without Add again. pdfPages: a PDF's chosen pages (SPEC.md §15).
  // A long PDF's bytes go up in chunks whatever its size, so its split plan
  // reads them before the add completes: with a plan of two slices or more
  // the box asks (Split, other cuts, Keep one), and the cuts the reader
  // wrote in the queue split it without the ask. out: where a split's
  // failed slices go.
  async function addFile(
    file: File,
    pdfPages?: PageRange[],
    splitAt?: number[],
    out: { failed: string[]; back: UploadItem[] } = { failed: [], back: [] },
  ): Promise<Added[]> {
    const media = isMediaFile(file);
    if (media && file.size > MAX_VIDEO_BYTES) {
      throw new Error(t("panes.fileTooLarge", { name: file.name, mb: 200 }));
    }
    if (!media && file.size > MAX_PDF_BYTES) {
      throw new Error(t("panes.fileTooLarge", { name: file.name, mb: 50 }));
    }
    setSteps(initialIngestSteps(media ? "video" : "pdf"));
    setSlices(null);
    const pdf = !media && isPdfFile(file);
    const pageCount = pdf ? await readPageCount(file) : null;
    const cutsGiven = pdf && splitAt !== undefined && splitAt.length > 0;
    const mayPropose = pdf && !cutsGiven && !pdfPages && pageCount !== null && pageCount >= SPLIT_MIN_PAGES;
    let send: (confirmDuplicate: boolean) => Promise<Response>;
    if (media || file.size > SINGLE_REQUEST_BYTES || cutsGiven || mayPropose) {
      const uploadId = await stageChunks(file);
      const part = media ? await pickRange(file) : null;
      if (stoppedRef.current) throw new AddStoppedError();
      if (cutsGiven || mayPropose) {
        setSteps((s) => (s ? advanceIngestSteps(s, "parse") : s));
        // The plan names the slices too, so the reader's own cuts read it.
        const plan = await fetchSplitPlan(uploadId);
        if (stoppedRef.current) throw new AddStoppedError();
        // pdf.js counted the plan's pages: its count stands before the browser's.
        const count = plan?.pageCount ?? pageCount;
        const cuts = cutsGiven ? splitAt : plan && plan.slices.length > 1 ? await askSplit(plan) : null;
        if (stoppedRef.current) throw new AddStoppedError();
        const parts = cuts && count !== null ? splitRanges(pdfPages, cuts.filter((page) => page <= count), count) : [];
        const names = new Map((plan?.slices ?? []).flatMap((slice) => (slice.name ? [[slice.from, slice.name] as const] : [])));
        if (parts.length > 1) return addSlices(uploadId, file, parts, names, out);
      }
      send = (confirm) => completeChunked(uploadId, file, media ? "video" : "pdf", part, media ? undefined : pdfPages, confirm);
    } else {
      send = (confirm) => {
        const form = new FormData();
        form.set("file", file);
        form.set("notebookId", notebookId);
        if (request.folderId) form.set("folderId", request.folderId);
        if (pdfPages) form.set("pdfPages", JSON.stringify(pdfPages));
        if (confirm) form.set("confirmDuplicate", "1");
        return fetch("/api/documents", { method: "POST", headers: newAddId(), body: form });
      };
    }
    const result = await addAsking(send);
    return result ? [{ id: result.id, title: result.title }] : [];
  }

  // One link's add: the server routes YouTube links and direct media links
  // to video documents, everything else to the article parse.
  async function addLink(url: string): Promise<Added[]> {
    const video = parseYouTubeId(url) || isMediaUrl(url);
    setSteps(initialIngestSteps(video ? (parseYouTubeId(url) ? "youtube" : "media") : "url"));
    const result = await addAsking((confirmDuplicate) =>
      fetch("/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...newAddId() },
        body: JSON.stringify({
          url,
          notebookId,
          folderId: request.folderId ?? undefined,
          ...(confirmDuplicate ? { confirmDuplicate } : {}),
        }),
      }),
    );
    if (!result) return [];
    return result.documents ?? [{ id: result.id, title: result.title }];
  }

  // A pasted article's add (SPEC.md §15): the rich text parses as a page,
  // the words alone go through the tidy pass; either lands as one document.
  async function addPaste(item: UploadItem & { kind: "paste" }): Promise<Added | null> {
    setSteps(initialIngestSteps("url"));
    const result = await addAsking((confirmDuplicate) =>
      fetch("/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...newAddId() },
        body: JSON.stringify({
          ...(item.html ? { html: item.html } : { text: item.text }),
          ...(item.url ? { url: item.url } : {}),
          ...(item.title ? { title: item.title } : {}),
          notebookId,
          folderId: request.folderId ?? undefined,
          ...(confirmDuplicate ? { confirmDuplicate } : {}),
        }),
      }),
    );
    return result ? { id: result.id, title: result.title } : null;
  }

  // What keeps a Drive pick from importing, before any request: a type the
  // app cannot read, or a size past the ceiling. null = it can import.
  function driveProblem(file: DrivePickedFile): string | null {
    const kind = driveKindOf(file);
    if (kind === "unsupported") return t("panes.driveUnsupportedFile", { name: file.name });
    if (kind === "media" && file.sizeBytes !== null && file.sizeBytes > MAX_VIDEO_BYTES) {
      return t("panes.fileTooLarge", { name: file.name, mb: 200 });
    }
    if (
      (kind === "pdf" || kind === "docx-file" || kind === "slides-file" || kind === "sheets-file") &&
      file.sizeBytes !== null &&
      file.sizeBytes > MAX_PDF_BYTES
    ) {
      return t("panes.fileTooLarge", { name: file.name, mb: 50 });
    }
    return null;
  }

  // One Drive pick's add (SPEC.md §14): the server fetches the file with the
  // token and ingests it like an upload, a PDF's chosen pages alone.
  async function addDriveFile(file: DrivePickedFile, token: string, pdfPages?: PageRange[]): Promise<Added | null> {
    setSteps(initialIngestSteps(driveKindOf(file) === "media" ? "media" : "drive"));
    const result = await addAsking((confirmDuplicate) =>
      fetch("/api/drive/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...newAddId(),
        },
        body: JSON.stringify({
          notebookId,
          ...(request.folderId ? { folderId: request.folderId } : {}),
          fileId: file.id,
          name: file.name,
          mimeType: file.mimeType,
          ...(pdfPages ? { pdfPages } : {}),
          ...(confirmDuplicate ? { confirmDuplicate } : {}),
        }),
      }),
    );
    return result ? { id: result.id, title: result.title } : null;
  }

  // ── The add itself: runs at once for one document or a confirmed list;
  // after Add for two or more dropped ─────────────────────────────────────
  const startedRef = useRef(false);
  async function runAdd() {
    setError(null);
    setPhase("adding");
    const collected: Added[] = [];
    const failed: string[] = [];
    const back: UploadItem[] = [];
    // An add a repeat add's ask ended without Add again adds nothing and
    // fails nothing.
    const keep = (one: Added | null) => {
      if (one) collected.push(one);
    };
    saveDetailRef.current = null;
    conversionFailedRef.current = null;
    sameFilesRef.current = [];
    wasSplitRef.current = false;
    splitAddIdsRef.current = [];
    blockedRef.current = false;
    addStartedAtRef.current = Date.now();
    setAddStartedAt(addStartedAtRef.current);
    earlyOpenRef.current = "pending";

    if (request.kind === "url" || request.kind === "video-url") {
      try {
        collected.push(...(await addLink(request.url)));
      } catch (err) {
        back.push({ kind: request.kind, url: request.url });
        failed.push(
          t("panes.uploadPageFailed", {
            title: request.url,
            reason: err instanceof Error ? err.message : t("panes.ingestFailed"),
          }),
        );
      }
    } else if (request.kind === "batch") {
      // A batch (SPEC.md §22): links and files of every kind, one request
      // each, in the order the dialog queued them.
      for (let i = 0; i < items.length; i++) {
        if (stoppedRef.current) break;
        const item = items[i];
        const title = uploadItemTitle(item);
        setHeadline(
          items.length > 1 ? t("panes.uploadFileProgress", { i: i + 1, total: items.length, title }) : null,
        );
        if (item.kind === "drive-file") {
          const problem = driveProblem(item.file);
          if (problem) {
            failed.push(problem);
            continue;
          }
        }
        try {
          if (item.kind === "file") collected.push(...(await addFile(item.file, item.pdfPages, item.splitAt, { failed, back })));
          else if (item.kind === "drive-file") keep(await addDriveFile(item.file, item.token, item.pdfPages));
          else if (item.kind === "paste") keep(await addPaste(item));
          else collected.push(...(await addLink(item.url)));
        } catch (err) {
          back.push(item);
          failed.push(
            t("panes.uploadPageFailed", {
              title,
              reason: err instanceof Error ? err.message : t("panes.uploadFailed"),
            }),
          );
        }
      }
    } else if (request.kind === "drive") {
      // One import per pick, like multiple local files (SPEC.md §14). The
      // token rides each request.
      for (let i = 0; i < driveFiles.length; i++) {
        if (stoppedRef.current) break;
        const file = driveFiles[i];
        setHeadline(
          driveFiles.length > 1
            ? t("panes.uploadFileProgress", { i: i + 1, total: driveFiles.length, title: file.name })
            : null,
        );
        const problem = driveProblem(file);
        if (problem) {
          failed.push(problem);
          continue;
        }
        try {
          keep(await addDriveFile(file, request.token));
        } catch (err) {
          back.push({ kind: "drive-file", token: request.token, file });
          failed.push(
            t("panes.uploadPageFailed", {
              title: file.name,
              reason: err instanceof Error ? err.message : t("panes.uploadFailed"),
            }),
          );
        }
      }
    } else {
      for (let i = 0; i < files.length; i++) {
        if (stoppedRef.current) break;
        const file = files[i];
        setHeadline(
          files.length > 1
            ? t("panes.uploadFileProgress", { i: i + 1, total: files.length, title: file.name })
            : null,
        );
        try {
          collected.push(...(await addFile(file, undefined, undefined, { failed, back })));
        } catch (err) {
          back.push({ kind: "file", file });
          failed.push(
            t("panes.uploadPageFailed", {
              title: file.name,
              reason: err instanceof Error ? err.message : t("panes.uploadFailed"),
            }),
          );
        }
      }
    }

    // Stop: the box is closed already, and what the add left unfinished is
    // not a failure. The documents added before the stop stay; the list
    // reads again.
    if (stoppedRef.current) {
      onRefresh();
      return;
    }
    setAdded(collected);
    setFailures(failed);
    setFailedItems(back);
    setSameFiles(sameFilesRef.current);
    setHeadline(null);
    // Open the one I have: that document opens when the box is done, in the
    // project that holds it.
    const chosen = chosenOpenRef.current;
    const chosenTarget: OpenTarget | null = chosen
      ? { kind: "document", id: chosen.id, notebookId: chosen.notebookId }
      : null;
    if (collected.length === 0 && failed.length === 0) {
      // Every add ended at its ask: nothing to show, the box goes.
      onClose(chosenTarget);
      return;
    }
    if (collected.length === 0) {
      setPhase("done");
      setSteps(null);
      setOpenTarget(chosenTarget);
      setError(failed.join(" ") || t("panes.uploadFailed"));
      if (hiddenRef.current) onShow();
      return;
    }
    setPhase("done");
    const target: OpenTarget = chosenTarget ?? { kind: "document", id: collected[0].id };
    setOpenTarget(target);
    // Clean adds close themselves; failures stay visible until Close, and so
    // does a new copy beside an edited import, and a lost figure: a single
    // add whose figure check found a caption without a figure, and an import the size guard kept out of the page
    // editor, and pages that did not convert to text. A clean figure check
    // line shows long enough to read.
    const single = itemCount === 1 && !wasSplitRef.current;
    const failedConversion = single ? conversionFailedRef.current : null;
    setConversionFailed(failedConversion);
    const lost =
      single &&
      ((ingestCounts(saveDetailRef.current ?? "")?.captionsWithoutFigure ?? 0) > 0 ||
        keptBlockDocument(saveDetailRef.current) ||
        failedConversion !== null);
    if (failed.length === 0 && !lost && sameFilesRef.current.length === 0) {
      setTimeout(() => onClose(target), collected.length > 1 || saveDetailRef.current ? 900 : 300);
    } else if (hiddenRef.current) {
      // A hidden box comes back with the failure or the lost figure to read.
      onShow();
    }
  }

  useEffect(() => {
    if (startedRef.current || (itemCount > 1 && !request.confirmed)) return;
    startedRef.current = true;
    void runAdd();
    // Runs once, for the request this box was opened with; two or more
    // documents dropped on the page wait for Add.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape and the backdrop close the box; while an add runs they hide it
  // instead — the add runs on, the document bar shows it running.
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKey(e)) return;
      e.stopPropagation();
      dismiss();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, hidden, duplicateAsk, splitAsk]);

  // Stop (SPEC.md §15): the add ends where it is. The server is told, the
  // box closes at once, and the request that runs is read to its end behind
  // it, so a document it saved anyway is taken out. The documents an
  // earlier step of a list added stay. Not once the document is open.
  const canStop = runs(phase) && !openedEarly;
  function stopAdd() {
    if (stoppedRef.current || !startedRef.current) return;
    stoppedRef.current = true;
    tellStop();
    rangePick?.resolve(null);
    duplicateAsk?.resolve("cancel");
    splitAsk?.resolve(null);
    onClose(null);
  }
  useEffect(() => {
    stopRef.current = canStop ? stopAdd : null;
    return () => {
      stopRef.current = null;
    };
  });

  // ✕, Escape, and a click outside: a repeat add's ask is cancelled, as the
  // offline add's ask dialog is; a running add hides; a done box closes.
  function dismiss() {
    if (phase === "duplicate" && duplicateAsk) duplicateAsk.resolve("cancel");
    // The split ask's ✕ is Keep one: the PDF adds as one document.
    else if (phase === "split" && splitAsk) splitAsk.resolve(null);
    else if (runs(phase)) onHide();
    else finish(null);
  }

  // The final figure check (SPEC.md §15): the save step's counts of a single
  // add. A batch's last page would stand for the whole batch, so none shows.
  const saveDetail = steps?.find((s) => s.key === "save")?.detail;
  const singleDetail = phase === "done" && itemCount === 1 && !slices && saveDetail ? saveDetail : null;
  const verification = singleDetail && hasFigureCheck(singleDetail) ? ingestCounts(singleDetail) : null;
  // The check's line: the figures and their captions when the document has
  // either, and the page's images and videos when it has any; none for a
  // document with neither.
  const verificationLine = verification
    ? [
        ...(verification.figures > 0 || verification.captionsWithoutFigure > 0
          ? [
              t(verification.figures === 1 ? "panes.uploadFiguresLoaded1" : "panes.uploadFiguresLoaded", { n: verification.figures }),
              verification.captionsWithoutFigure > 0
                ? captionsWithoutFigureText(t, verification.captionsWithoutFigure)
                : t("panes.uploadEveryCaptionHasFigure"),
            ]
          : []),
        ...(verification.mediaLost.length > 0
          ? [mediaLostText(t, verification)]
          : verification.media > 0
            ? [t("panes.uploadEveryMediaLoaded", { n: verification.media })]
            : []),
      ]
    : [];
  const lostFigures =
    (verification?.captionsWithoutFigure ?? 0) > 0 || (verification?.mediaLost.length ?? 0) > 0;
  const blockDocument = keptBlockDocument(singleDetail);

  const amberNote =
    "rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200";

  if (hidden) return null;
  const asking = phase === "duplicate" && duplicateAsk !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
      onClick={dismiss}
      role="dialog"
      aria-modal
      aria-label={t("panes.uploadAssistant")}
    >
      <div
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-[480px] max-w-full flex-col gap-3 overflow-y-auto rounded-[24px] bg-card p-5 shadow-float"
      >
        <div className="flex items-center gap-2">
          {/* A repeat add's ask (duplicate-ask.tsx) heads the box with its
              own title, and the ✕ is its Cancel. */}
          <span className="font-display text-[17px]">
            {t(asking ? "panes.duplicateTitle" : "panes.uploadAssistant")}
          </span>
          <button
            onClick={dismiss}
            data-track={asking ? "duplicate-cancel" : runs(phase) ? "upload-hide" : "upload-close"}
            aria-label={t(asking ? "common.cancel" : runs(phase) ? "panes.uploadHide" : "common.close")}
            data-tip={t(asking ? "common.cancel" : runs(phase) ? "panes.uploadHide" : "common.close")}
            className="ml-auto flex size-8 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-700"
          >
            ✕
          </button>
        </div>
        {/* A failed add's lines name what failed: no line above them. */}
        {failures.length === 0 && (
          <p className="truncate text-xs text-sand-500" data-tip={subject}>
            {subject}
          </p>
        )}

        {phase === "ready" && (
          <div className="flex flex-col gap-3">
            {request.kind === "batch" && (
              <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-2xl bg-sand-100 p-2">
                {items.map((item, i) => (
                  <li key={i} className="truncate px-2 py-1 text-[13px] text-sand-800">
                    <span className="mr-2 rounded-full bg-sand-200 px-2 py-0.5 text-[11px] font-semibold text-sand-600">
                      {t(uploadItemKindKey(item))}
                    </span>
                    {uploadItemTitle(item)}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  startedRef.current = true;
                  void runAdd();
                }}
                data-track="upload-add"
                className="rounded-full bg-clay px-5 py-2 text-xs font-semibold text-clay-fg hover:bg-clay-600"
              >
                {t("panes.uploadAddCount", { n: itemCount })}
              </button>
              <button
                onClick={() => onClose(null)}
                data-track="upload-cancel"
                className="ml-auto rounded-full px-3.5 py-1.5 text-xs text-sand-600 hover:bg-clay-100 hover:text-clay-800"
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        )}

        {phase === "adding" && (
          <div className="flex flex-col gap-2.5">
            {steps && (
              <IngestProgress
                inline
                fileLabel={headline ?? subject}
                steps={steps}
                startedAt={addStartedAt}
                onStop={canStop ? stopAdd : undefined}
              />
            )}
            {/* A split's slices (SPEC.md §15): each adds on its own, several
                at the same time. */}
            {slices && (
              <ul className="flex max-h-44 flex-col gap-0.5 overflow-y-auto rounded-2xl bg-sand-100 p-2" data-split-slices>
                {slices.map((slice, i) => {
                  const active = slice.steps.find((step) => step.status === "active");
                  return (
                    <li key={i} className="flex items-center gap-2 px-2 py-1 text-[13px] text-sand-800" data-split-run={slice.state}>
                      <span className="w-16 shrink-0 tabular-nums text-sand-500">{slice.pages}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-sand-600">
                        {slice.state === "failed" ? t("panes.queueNotAdded") : slice.state === "running" && active ? t(active.labelKey) : ""}
                      </span>
                      {slice.state === "done" && <CheckIcon size={14} className="shrink-0 text-sage" />}
                      {slice.state === "running" && <SpinnerIcon size={14} className="shrink-0 text-clay" />}
                    </li>
                  );
                })}
              </ul>
            )}
            {steps && <BlockGame />}
          </div>
        )}

        {phase === "split" && splitAsk && <SplitAsk plan={splitAsk.plan} onChoose={splitAsk.resolve} />}

        {phase === "range" && rangePick && <MediaRange file={rangePick.file} onDone={rangePick.resolve} />}

        {phase === "duplicate" && duplicateAsk && (
          <DuplicateAsk documents={duplicateAsk.documents} onChoose={duplicateAsk.resolve} inBox />
        )}

        {phase === "done" && (
          <div className="flex flex-col gap-2.5">
            {/* The headline: what was added; nothing added is not Done. */}
            {added.length === 0 ? (
              <p className="text-[13px] font-semibold text-sand-800">{t("panes.uploadNothingAdded")}</p>
            ) : (
              <p className="flex items-center gap-2 text-[13px] font-semibold text-sand-800">
                <CheckIcon size={14} className="text-sage" />
                {added.length > 1 ? t("panes.uploadAddedCount", { n: added.length }) : added[0].title}
              </p>
            )}
            {verificationLine.length > 0 && (
              <p className={lostFigures ? amberNote : "text-xs text-sand-500"}>{verificationLine.join(" · ")}</p>
            )}
            {blockDocument && singleDetail && <p className="text-xs text-sand-600">{t(blockDocumentLine(singleDetail))}</p>}
            {conversionFailed !== null && (
              <p className={amberNote}>{t("panes.uploadConvertFailed", { reason: conversionFailed })}</p>
            )}
            {sameFiles.map((same) => (
              <p key={same.id} className="text-xs text-sand-600">
                <SameFileLine same={same} onOpen={(id) => finish({ kind: "existing", id })} />
              </p>
            ))}
            {(failures.length > 0 || lostFigures || blockDocument || conversionFailed !== null || sameFiles.length > 0) && (
              <>
                {failures.length > 0 && (
                  <ul className="flex flex-col gap-1 text-xs text-red-500">
                    {failures.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                )}
                {/* What failed has one action in place of Close: back into
                    Add a document, to edit it and add it again; the added
                    document opens behind. A lost figure alone keeps Close,
                    which opens the document. */}
                <button
                  onClick={() => finish(openTarget, failedItems.length > 0)}
                  data-track={failedItems.length > 0 ? "upload-edit" : "upload-done"}
                  className="self-start rounded-full bg-clay px-5 py-2 text-xs font-semibold text-clay-fg hover:bg-clay-600"
                >
                  {failedItems.length === 0
                    ? t("common.close")
                    : t(
                        failedItems.length === 1 && (failedItems[0].kind === "url" || failedItems[0].kind === "video-url")
                          ? "panes.uploadEditLink"
                          : "panes.uploadEditQueue",
                      )}
                </button>
              </>
            )}
            {error && failures.length === 0 && <p className="text-xs text-red-500">{error}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
