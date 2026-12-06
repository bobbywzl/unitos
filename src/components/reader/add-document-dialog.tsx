"use client";

import { useEffect, useRef, useState } from "react";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { useT } from "@/components/lang-provider";
import { BlankDocumentIcon, CopyIcon, DriveLogo, LibraryIcon, MoreIcon } from "@/components/icons";
import { sendPageBookmarklet } from "@/lib/send-page-bookmarklet";
import { MAX_PASTE_CHARS } from "@/lib/parse/paste-limits";
import { Presence } from "@/components/presence";
import { useModalFocus } from "@/lib/escape-layers";
import { classifyDriveFile, parseDriveFileId, type DriveAccess, type DrivePickedFile } from "@/lib/drive/types";
import { DocumentDeleteConfirm, useDocumentReach } from "@/components/reader/document-delete";
import { IngestProgress, type IngestStep } from "@/components/reader/ingest-progress";
import {
  uploadItemTitle,
  type UploadItem,
  type UploadRequest,
} from "@/components/reader/upload-assistant";
import { readPageCount } from "@/lib/pdf-page-count";
import { readPageRanges } from "@/lib/pdf-pages";
import { isMediaUrl } from "@/lib/video/types";
import { parseYouTubeId } from "@/lib/video/youtube";

export type LibraryDocument = { id: string; title: string; _count: { blocks: number } };

// The links in a typed or pasted text: one per line or per space. A token
// that is not an http(s) link is dropped.
function parseLinks(raw: string): string[] {
  const out: string[] = [];
  for (const token of raw.split(/\s+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (url.protocol === "http:" || url.protocol === "https:") out.push(trimmed);
    } catch {
      // not a link
    }
  }
  return out;
}

// One request for the queue (SPEC.md §22): a lone link, files alone, or
// Drive picks alone go to the box as before; everything else is a batch,
// and so is a queue with a PDF's chosen pages, which ride on its item.
function requestFor(items: UploadItem[]): UploadRequest {
  if (items.length === 1 && (items[0].kind === "url" || items[0].kind === "video-url")) return items[0];
  const chosen = items.some((item) => (item.kind === "file" || item.kind === "drive-file") && item.pdfPages);
  if (!chosen && items.every((item) => item.kind === "file")) {
    return { kind: "files", files: items.flatMap((item) => (item.kind === "file" ? [item.file] : [])) };
  }
  const first = items[0];
  if (
    !chosen &&
    first.kind === "drive-file" &&
    items.every((item) => item.kind === "drive-file" && item.token === first.token)
  ) {
    return {
      kind: "drive",
      token: first.token,
      files: items.flatMap((item) => (item.kind === "drive-file" ? [item.file] : [])),
    };
  }
  return { kind: "batch", items };
}

/** A queued PDF: a PDF file, or a PDF picked in Google Drive. Its queue row
    carries the Pages field (SPEC.md §15). */
function isPdfItem(item: UploadItem): item is Extract<UploadItem, { kind: "file" | "drive-file" }> {
  if (item.kind === "file") return item.file.type === "application/pdf" || /\.pdf$/i.test(item.file.name);
  return item.kind === "drive-file" && classifyDriveFile(item.file.mimeType, item.file.name) === "pdf";
}

// The add-document dialog: one centered window for everything that adds a
// document, opened by the dashed +. Files and a URL are the only two ways
// in — a big drop-or-choose space for files, a box for a URL beneath it —
// so the dialog never asks what kind of thing is coming in. Links, files,
// and Drive picks queue together (SPEC.md §22): Enter after a link queues
// it, dropping or choosing files queues them, picking in Google Drive queues
// the picks, and Continue hands the queue to the upload box, which imports
// it. A PDF in the queue has a Pages field (SPEC.md §15): empty imports every
// page, "45–60" or "3, 7–9" those pages alone; the PDF's page count stands
// after it once the file's bytes say it. Under the queue one row holds Blank
// document, Add from Google Drive, and Library, each a button with its
// symbol, and Continue at its end. A new project (no document yet) asks for
// its title at the top.
export function AddDocumentDialog({
  open,
  onClose,
  busy,
  phase,
  error,
  onError,
  onSubmit,
  onCreateBlank,
  fileAccept,
  projectTitle,
  onImportDrive,
  driveLink,
  onDriveLink,
  library,
  attachedIds,
  onOpenLibrary,
  onAttach,
  onRemoveFromLibrary,
  folderPath,
  returned,
  onForget,
}: {
  open: boolean;
  onClose: () => void;
  busy: boolean; // an ingest is running
  phase: { fileLabel: string; steps: IngestStep[] } | null;
  error: string | null;
  onError: (message: string | null) => void;
  // The queue goes to the upload box.
  onSubmit: (request: UploadRequest) => void;
  // A blank document (SPEC.md §15): created at once, opened in the page editor.
  onCreateBlank: () => void;
  fileAccept: string;
  // A new project's title (SPEC.md §15): the current title and its default.
  // Set on a project with no document yet; the dialog shows a title field
  // above the drop zone, saved on blur, Enter, and Continue. null: none.
  projectTitle: { title: string; untitled: string; onSave: (title: string) => Promise<void> } | null;
  // Open the Google Drive picker: the picks and the token their imports
  // spend, or null (nothing picked, or the pick failed and the document bar
  // showed why). null: Google Drive is not configured.
  onImportDrive: (() => Promise<{ token: string; files: DrivePickedFile[] } | null>) | null;
  // Link Google Drive (SPEC.md §14): linked shows the state — the grant's
  // access, and Link again when it reaches picked files only while the
  // deployment asks for all; canLink offers the link flow. null when Drive is
  // not configured.
  driveLink: { linked: boolean; canLink: boolean; access: DriveAccess; grant: DriveAccess | null } | null;
  // A pasted Google Drive link imports on its own, outside the queue
  // (SPEC.md §14). Returns whether the import started.
  onDriveLink: (url: string) => Promise<boolean>;
  library: LibraryDocument[] | null;
  attachedIds: Set<string>;
  onOpenLibrary: () => void;
  onAttach: (documentId: string) => void;
  onRemoveFromLibrary: (documentId: string) => void;
  // The folder the documents land in (SPEC.md §6), as its path of titles;
  // null = the project itself.
  folderPath?: string[] | null;
  // What an add could not take, back from the upload box (CLAUDE.md rule
  // zero 6): it goes into the queue, each row marked Not added, so the
  // reader sees what Continue will send again and takes out what they no
  // longer want. edit (the reader pressed Edit the link): a lone link goes
  // into the field instead. seq tells one return from the next.
  returned?: { items: UploadItem[]; seq: number; blocked?: boolean; edit?: boolean } | null;
  // The reader took a returned item out (its ✕, or the link edited away
  // in the field): it is not kept for the next open or a reload.
  onForget?: (item: UploadItem) => void;
}) {
  const t = useT();
  const ime = useImeGuard();
  const [url, setUrl] = useState("");
  const [over, setOver] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // The library row whose delete confirm is open, and where that document is.
  const [deleteAsk, setDeleteAsk] = useState<string | null>(null);
  // The Library's search, and the row whose ⋯ is open.
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryMenu, setLibraryMenu] = useState<string | null>(null);
  const libraryNeedle = libraryQuery.trim().toLowerCase();
  const libraryRows = (library ?? []).filter(
    (d) => !attachedIds.has(d.id) && d.title.toLowerCase().includes(libraryNeedle),
  );
  const { reach: deleteReach, loading: deleteReachLoading } = useDocumentReach(deleteAsk);
  // The queue: what Continue hands to the box, in the order it was added.
  const [items, setItems] = useState<UploadItem[]>([]);
  // Each queued PDF's Pages field, and each queued PDF file's page count
  // once its bytes are read (null: they do not say).
  const [pageText, setPageText] = useState<Map<UploadItem, string>>(new Map());
  const [pageCounts, setPageCounts] = useState<Map<File, number | null>>(new Map());
  const countOf = (item: UploadItem) => (item.kind === "file" ? (pageCounts.get(item.file) ?? null) : null);
  const pagesOf = (item: UploadItem) => readPageRanges(pageText.get(item) ?? "", countOf(item));
  const pagesInvalid = items.some((item) => isPdfItem(item) && "error" in pagesOf(item));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  // The project title field: empty while the project carries the default
  // title, which stands as the placeholder.
  const titleOf = (p: { title: string; untitled: string } | null) =>
    p && p.title !== p.untitled ? p.title : "";
  const [titleDraft, setTitleDraft] = useState(titleOf(projectTitle));
  const [titleSaving, setTitleSaving] = useState(false);

  // Blank document, Continue, and a Library pick open something: the focus
  // goes there, not back to + (a new blank document takes the caret).
  // ✕, Escape, and a click outside open nothing: the focus goes back.
  const handedOff = useRef(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isImeKey(e)) {
        e.stopPropagation();
        handedOff.current = false;
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  // An open shows the library list collapsed. The queue and the URL box
  // stay as the reader left them: Escape, ✕, or a closed dialog never throw
  // away a queued file or link (CLAUDE.md rule 6). Continue empties the
  // queue, and each item's ✕ takes it out.
  // A failed add's links and files come back: a lone link into the field
  // (when the field is empty), the rest into the queue.
  // The ways into a site that turns Unitos away (SPEC.md §15): the panel,
  // and the paste view with what the reader pasted.
  const [waysIn, setWaysIn] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  // The rich text the clipboard held with the words, when it did.
  const [pasteHtml, setPasteHtml] = useState<string | null>(null);
  const [pasteUrl, setPasteUrl] = useState("");
  const [pasteTitle, setPasteTitle] = useState("");
  // The returned items in the queue: their rows say Not added. The returned
  // link in the field, until the reader edits it away.
  const [notAdded, setNotAdded] = useState<Set<UploadItem>>(new Set());
  const [fieldReturned, setFieldReturned] = useState<UploadItem | null>(null);
  const [prevReturned, setPrevReturned] = useState(0);
  if (returned && returned.seq !== prevReturned) {
    setPrevReturned(returned.seq);
    // A link the queue or the field already holds comes back once.
    const held = new Set(items.flatMap((item) => (item.kind === "url" || item.kind === "video-url" ? [item.url] : [])));
    const back = returned.items.filter(
      (item) => !((item.kind === "url" || item.kind === "video-url") && (held.has(item.url) || url.trim() === item.url)),
    );
    const lone =
      returned.edit && back.length === 1 && (back[0].kind === "url" || back[0].kind === "video-url") ? back[0] : null;
    if (lone && !url.trim()) {
      setUrl(lone.url);
      setFieldReturned(lone);
    } else if (back.length > 0) {
      setItems((current) => [...current, ...back]);
      setNotAdded((current) => new Set([...current, ...back]));
    }
    // A site turned the add away: the ways in open (SPEC.md §15).
    if (returned.blocked) setWaysIn(true);
  }
  function openPaste() {
    setPasteOpen(true);
    setWaysIn(false);
  }
  // The paste goes into the queue as one item (SPEC.md §22): the rich text
  // when the clipboard held it, else the words.
  function queuePaste() {
    const text = pasteText.trim();
    if (!text) {
      onError(t("panes.pasteEmpty"));
      return;
    }
    if (text.length > MAX_PASTE_CHARS) {
      onError(t("panes.pasteTooLong", { n: MAX_PASTE_CHARS.toLocaleString() }));
      return;
    }
    const link = parseLinks(pasteUrl)[0] ?? null;
    onError(null);
    setItems((current) => [
      ...current,
      { kind: "paste", text, html: pasteHtml, url: link, title: pasteTitle.trim() || null },
    ]);
    setPasteText("");
    setPasteHtml(null);
    setPasteUrl("");
    setPasteTitle("");
    setPasteOpen(false);
  }
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setLibraryOpen(false);
      setDeleteAsk(null);
      setTitleDraft(titleOf(projectTitle));
    }
  }
  // The focus goes into the dialog on open and back to + on close; Tab
  // stays in it (lib/escape-layers.ts). An open on a project that has its
  // title puts the caret in the link field, so a link is paste and
  // Continue; a new project's in its title field, which comes first. Not
  // with a touch screen, where the keyboard would cover the dialog.
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, open, handedOff);
  const dismiss = () => {
    handedOff.current = false;
    onClose();
  };
  const caret = open && typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;

  // Save the title field when it changed: on blur, Enter, and Continue. An
  // empty field keeps the title as it is.
  async function saveTitle() {
    if (!projectTitle) return;
    const next = titleDraft.trim();
    if (!next || next === projectTitle.title) return;
    setTitleSaving(true);
    try {
      await projectTitle.onSave(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : t("panes.titleSaveFailed"));
    } finally {
      setTitleSaving(false);
    }
  }

  function queue(next: UploadItem[]) {
    if (next.length === 0) return;
    onError(null);
    setItems((current) => [...current, ...next]);
  }

  function removeItem(index: number) {
    const item = items[index];
    if (item && notAdded.has(item)) onForget?.(item);
    setItems((current) => current.filter((_, i) => i !== index));
  }

  // The field's text: a returned link edited away is forgotten.
  function typeUrl(text: string) {
    setUrl(text);
    if (fieldReturned && (fieldReturned.kind === "url" || fieldReturned.kind === "video-url") && !text.includes(fieldReturned.url)) {
      onForget?.(fieldReturned);
      setFieldReturned(null);
    }
  }

  function queueFiles(files: File[]) {
    const next = files.map((file) => ({ kind: "file" as const, file }));
    queue(next);
    // A PDF's page count, read from its bytes: the Pages field says it.
    for (const item of next) {
      if (!isPdfItem(item) || pageCounts.has(item.file)) continue;
      void readPageCount(item.file).then((count) => setPageCounts((current) => new Map(current).set(item.file, count)));
    }
  }

  // The links in the field, as queue items: a video link as a video.
  const linkItems = (links: string[]): UploadItem[] =>
    links.map((link) =>
      parseYouTubeId(link) || isMediaUrl(link)
        ? { kind: "video-url" as const, url: link }
        : { kind: "url" as const, url: link },
    );
  // What Continue sends: the queue and the links still in the field.
  const typedLinks = parseLinks(url);
  const typedDrive = typedLinks.length === 1 && parseDriveFileId(typedLinks[0]) !== null;

  // Enter after a link queues it (several links at once queue each), for a
  // list of more. A Google Drive link imports on its own.
  async function addUrl(e: React.FormEvent) {
    e.preventDefault();
    const links = parseLinks(url);
    if (links.length === 0) {
      if (url.trim()) onError(t("panes.notLink"));
      return;
    }
    if (links.length === 1 && parseDriveFileId(links[0])) {
      if (await onDriveLink(links[0])) setUrl("");
      return;
    }
    queue(linkItems(links));
    setUrl("");
  }

  // Continue: the queue and a link still in the field go together, so one
  // link is paste and Continue. Words in the field that are not a link stay
  // there with the message, and nothing goes.
  async function submit() {
    if (pagesInvalid) return;
    if (url.trim() && typedLinks.length === 0) {
      onError(t("panes.notLink"));
      return;
    }
    if (typedDrive) {
      if (await onDriveLink(typedLinks[0])) setUrl("");
      if (items.length === 0) return;
    }
    const all = [...items, ...(typedDrive ? [] : linkItems(typedLinks))];
    if (all.length === 0) return;
    await saveTitle();
    handedOff.current = true;
    // A PDF goes with its chosen pages; every page needs none.
    onSubmit(
      requestFor(
        all.map((item) => {
          if (!isPdfItem(item)) return item;
          const read = pagesOf(item);
          return "ranges" in read && read.ranges ? { ...item, pdfPages: read.ranges } : item;
        }),
      ),
    );
    setItems([]);
    setNotAdded(new Set());
    setFieldReturned(null);
    setUrl("");
  }

  // Add from Google Drive: the picks queue like files (SPEC.md §14, §22),
  // so a pick never drops what the queue already holds.
  async function pickDrive() {
    if (!onImportDrive) return;
    const picked = await onImportDrive();
    if (!picked) return;
    queue(picked.files.map((file) => ({ kind: "drive-file" as const, token: picked.token, file })));
  }

  function hasFiles(e: React.DragEvent): boolean {
    return e.dataTransfer?.types.includes("Files") ?? false;
  }

  // Blank document, Add from Google Drive, and Library: one look, a pill with
  // the symbol and the label, as tall as Continue. The focus ring in
  // globals.css sets a 2px radius outside Tailwind's layers, which beats
  // rounded-full; the important radius keeps the pill round under it.
  const secondaryButton =
    "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-sand-100 px-3 text-xs font-semibold text-sand-700 hover:border-clay-300 hover:bg-clay-100 hover:text-clay-800 focus-visible:rounded-full! disabled:opacity-40";
  const submitButton =
    "shrink-0 rounded-full bg-clay px-4 py-2 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40";

  return (
    <Presence show={open} exit="dialog">
    {open && (
    <div
      className="dialog-in fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
      onClick={dismiss}
      role="dialog"
      aria-modal
      aria-label={t("panes.addDocument")}
      data-nudge-pause
    >
      <div
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-[600px] max-w-full flex-col gap-4 overflow-y-auto rounded-[24px] bg-card p-6 shadow-float"
      >
        <div className="flex items-center gap-2">
          <span className="font-display text-[20px]">{t("panes.addDocument")}</span>
          {folderPath && folderPath.length > 0 && (
            <span className="min-w-0 truncate rounded-full bg-clay-100 px-2.5 py-0.5 text-[12px] font-semibold text-clay-800">
              {t("panes.addInFolder", { folder: folderPath.join(" / ") })}
            </span>
          )}
          <button
            onClick={dismiss}
            data-track="add-dialog-close"
            aria-label={t("common.close")}
            data-tip={t("common.close")}
            className="ml-auto flex size-8 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-700"
          >
            ✕
          </button>
        </div>

        {phase ? (
          <div className="flex min-h-[220px] flex-1 items-center justify-center">
            <IngestProgress inline fileLabel={phase.fileLabel} steps={phase.steps} />
          </div>
        ) : (
          <>
            {projectTitle && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[13px] font-semibold text-sand-800">{t("panes.projectTitle")}</span>
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void saveTitle()}
                  {...ime.props}
                  onKeyDown={(e) => {
                    if (ime.isImeEnter(e) || isImeKey(e)) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveTitle();
                    }
                  }}
                  placeholder={projectTitle.untitled}
                  data-autofocus={caret ? "" : undefined}
                  disabled={titleSaving}
                  maxLength={200}
                  data-track="add-project-title"
                  className="min-w-0 rounded-full bg-sand-100 px-4 py-2 font-display text-lg outline-none placeholder:text-sand-500"
                />
                <span className="text-[11px] text-sand-500">{t("panes.projectTitleHint")}</span>
              </label>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                if (!hasFiles(e)) return;
                e.preventDefault();
                e.stopPropagation();
                setOver(true);
              }}
              onDragLeave={(e) => {
                if (hasFiles(e)) setOver(false);
              }}
              onDrop={(e) => {
                if (!hasFiles(e)) return;
                e.preventDefault();
                e.stopPropagation();
                setOver(false);
                queueFiles([...(e.dataTransfer?.files ?? [])]);
              }}
              disabled={busy}
              data-track="add-drop-zone"
              className={`flex min-h-[170px] flex-col items-center justify-center gap-1.5 rounded-[20px] border-2 border-dashed px-6 py-8 text-center text-sm font-semibold disabled:opacity-40 ${
                over
                  ? "border-clay bg-clay-100/40 text-clay-800"
                  : "border-sand-300 text-sand-800 hover:border-clay hover:bg-clay-100/40 hover:text-clay-800"
              }`}
            >
              {t("panes.dropOrChoose")}
              <span className="text-xs font-normal text-sand-500">{t("panes.dropZoneHint")}</span>
            </button>

            {/* A link: Continue takes it from the field; Enter queues it
                for a list of more. What a link becomes is the tooltip. */}
            <form className="flex" onSubmit={(e) => void addUrl(e)}>
              <input
                ref={urlRef}
                value={url}
                onChange={(e) => typeUrl(e.target.value)}
                placeholder="https://…"
                data-autofocus={caret && !projectTitle ? "" : undefined}
                aria-label={t("panes.documentUrl")}
                data-track="add-url"
                data-tip={t("panes.urlHint")}
                className="min-w-0 flex-1 rounded-full bg-sand-100 px-4 py-2 text-sm outline-none placeholder:text-sand-500"
              />
            </form>

            {/* A site that turns Unitos away (SPEC.md §15): the three ways in. */}
            <button
              type="button"
              onClick={() => setWaysIn((v) => !v)}
              data-track="add-ways-in"
              aria-expanded={waysIn}
              className="self-start text-xs text-sand-600 underline-offset-2 hover:text-clay-800 hover:underline"
            >
              {t("panes.waysInToggle")}
            </button>
            {waysIn && (
              <div className="flex flex-col gap-2 rounded-2xl bg-sand-100 p-3 text-xs text-sand-800">
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    // React refuses a javascript: href as a prop; the link is
                    // a bookmarklet, so the attribute is set on the element.
                    ref={(el) => el?.setAttribute("href", sendPageBookmarklet(window.location.origin))}
                    onClick={(e) => e.preventDefault()}
                    draggable
                    data-track="add-send-page-bookmarklet"
                    data-tip={t("panes.waysInSend")}
                    className={secondaryButton}
                  >
                    {t("panes.waysInSendButton")}
                  </a>
                  <span className="min-w-0 flex-1">{t("panes.waysInSend")}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={openPaste} data-track="add-ways-in-paste" className={secondaryButton}>
                    <CopyIcon size={14} />
                    {t("panes.waysInPasteButton")}
                  </button>
                  <span className="min-w-0 flex-1">{t("panes.waysInPaste")}</span>
                </div>
                <span>{t("panes.waysInPdf")}</span>
              </div>
            )}

            {/* The paste view (SPEC.md §15): the article's words, the rich
                text the clipboard carried with them, the address and the
                title when the reader has them. */}
            {pasteOpen && (
              <div className="flex flex-col gap-2 rounded-2xl border border-line p-3">
                <span className="text-[13px] font-semibold text-sand-800">{t("panes.pasteTitle")}</span>
                <textarea
                  value={pasteText}
                  onChange={(e) => {
                    setPasteText(e.target.value);
                    // Typing after a paste changes the words: the rich text no
                    // longer says the same, so the words stand alone.
                    setPasteHtml(null);
                  }}
                  onPaste={(e) => {
                    const html = e.clipboardData.getData("text/html");
                    const plain = e.clipboardData.getData("text/plain");
                    if (!html.trim() || !plain.trim()) return;
                    e.preventDefault();
                    setPasteText(plain);
                    setPasteHtml(html);
                  }}
                  placeholder={t("panes.pastePlaceholder")}
                  data-track="add-paste-text"
                  rows={8}
                  className="min-h-[120px] w-full resize-y rounded-2xl bg-sand-100 px-4 py-3 text-sm outline-none placeholder:text-sand-500"
                />
                <input
                  value={pasteUrl}
                  onChange={(e) => setPasteUrl(e.target.value)}
                  placeholder={t("panes.pasteUrlPlaceholder")}
                  data-track="add-paste-url"
                  className="min-w-0 rounded-full bg-sand-100 px-4 py-2 text-sm outline-none placeholder:text-sand-500"
                />
                <input
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  placeholder={t("panes.pasteTitlePlaceholder")}
                  data-track="add-paste-title"
                  className="min-w-0 rounded-full bg-sand-100 px-4 py-2 text-sm outline-none placeholder:text-sand-500"
                />
                <div className="flex items-center gap-2">
                  <button type="button" onClick={queuePaste} data-track="add-paste-queue" className={submitButton}>
                    {t("panes.pasteQueue")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPasteOpen(false)}
                    data-track="add-paste-cancel"
                    className={secondaryButton}
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              </div>
            )}

            {/* The queue (SPEC.md §22): every link and file waiting for Continue. */}
            {items.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-semibold text-sand-800">
                  {t("panes.queuedCount", { n: items.length })}
                </span>
                <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto rounded-2xl bg-sand-100 p-2">
                  {items.map((item, i) => {
                    const pdf = isPdfItem(item);
                    const count = countOf(item);
                    const read = pdf ? pagesOf(item) : null;
                    const problem = read && "error" in read ? read.error : null;
                    return (
                      <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 text-[13px] text-sand-800">
                        <span className="min-w-0 grow basis-40 truncate">{uploadItemTitle(item)}</span>
                        {notAdded.has(item) && (
                          <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-600 dark:bg-red-950 dark:text-red-300">
                            {t("panes.queueNotAdded")}
                          </span>
                        )}
                        {/* A PDF's Pages field (SPEC.md §15): empty is every page. */}
                        {pdf && (
                          <label className="flex shrink-0 items-center gap-1.5 text-xs text-sand-600">
                            {t("panes.pdfPages")}
                            <input
                              value={pageText.get(item) ?? ""}
                              onChange={(e) => {
                                const text = e.target.value;
                                setPageText((current) => new Map(current).set(item, text));
                              }}
                              placeholder={t("panes.pdfPagesAll")}
                              data-track="add-queue-pages"
                              aria-invalid={problem !== null}
                              maxLength={200}
                              className={`h-7 w-24 rounded-full border bg-card px-3 text-xs text-sand-800 outline-none placeholder:text-sand-500 ${
                                problem ? "border-red-400" : "border-line focus:border-clay"
                              }`}
                            />
                            {count !== null && <span>{t("panes.pdfPagesOf", { n: count })}</span>}
                          </label>
                        )}
                        <button
                          onClick={() => removeItem(i)}
                          data-track="add-queue-remove"
                          aria-label={t("common.remove")}
                          data-tip={t("common.remove")}
                          className="shrink-0 rounded-full px-2 py-0.5 text-xs text-sand-400 hover:text-red-500"
                        >
                          ✕
                        </button>
                        {problem && (
                          <p role="alert" className="basis-full text-[11px] text-red-500">
                            {problem === "past" ? t("panes.pdfPagesPast", { n: count ?? 0 }) : t("panes.pdfPagesFormat")}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <span className="text-[11px] text-sand-500">{t("panes.queueHint")}</span>
                {items.some(isPdfItem) && <span className="-mt-1 text-[11px] text-sand-500">{t("panes.pdfPagesHint")}</span>}
              </div>
            )}

            {/* One row: at the dialog's 600px the three buttons and Continue
                fit side by side. Continue carries no count: the queue's
                head says how many are queued, and a link in the field
                goes with them. On a narrow
                screen the row wraps onto more lines and Continue stays at
                its end. */}
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <button
                onClick={() => {
                  handedOff.current = true;
                  onCreateBlank();
                }}
                data-track="add-blank"
                data-tip={t("panes.blankDocumentTitle")}
                disabled={busy}
                className={secondaryButton}
              >
                <BlankDocumentIcon size={14} />
                {t("panes.blankDocument")}
              </button>
              <button
                type="button"
                onClick={openPaste}
                data-track="add-paste"
                data-tip={t("panes.waysInPaste")}
                disabled={busy}
                className={secondaryButton}
              >
                <CopyIcon size={14} />
                {t("panes.waysInPasteButton")}
              </button>
              {onImportDrive && (
                <button
                  onClick={() => void pickDrive()}
                  data-track="add-drive"
                  disabled={busy}
                  className={secondaryButton}
                >
                  <DriveLogo size={14} />
                  {t("panes.addFromDrive")}
                </button>
              )}
              <button
                onClick={() => {
                  const next = !libraryOpen;
                  setLibraryOpen(next);
                  if (next) onOpenLibrary();
                }}
                data-track="add-library-toggle"
                aria-expanded={libraryOpen}
                className={secondaryButton}
              >
                <LibraryIcon size={14} />
                {t("panes.library")}
              </button>
              <button
                onClick={() => void submit()}
                data-track="add-continue"
                disabled={busy || (items.length === 0 && !url.trim()) || pagesInvalid}
                className={`ml-auto ${submitButton}`}
              >
                {t("panes.continue")}
              </button>
            </div>
            {onImportDrive && driveLink && (driveLink.linked || driveLink.canLink) && (
              <p className="-mt-2 text-[11px] text-sand-500">
                {driveLink.linked
                  ? t(
                      driveLink.grant === "all"
                        ? "panes.driveLinkedAll"
                        : driveLink.access === "all"
                          ? "panes.driveLinkedPickedRelink"
                          : "panes.driveLinkedPicked",
                    )
                  : t("panes.driveLinkFirstHint")}
              </p>
            )}

            {libraryOpen && (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                {/* A search over the titles: a library runs to dozens of documents. */}
                <input
                  type="search"
                  value={libraryQuery}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                  placeholder={t("panes.librarySearch")}
                  aria-label={t("panes.librarySearch")}
                  data-track="add-library-search"
                  className="rounded-full border border-line bg-card px-3.5 py-1.5 text-sm outline-none placeholder:text-sand-500 focus:border-clay"
                />
                <ul className="max-h-[min(18rem,40dvh)] flex-1 overflow-y-auto rounded-2xl bg-sand-100 p-1">
                  {library === null && (
                    <li className="px-3 py-2 text-sm text-sand-500">{t("common.loading")}</li>
                  )}
                  {library !== null && libraryRows.length === 0 && (
                    <li className="px-3 py-2 text-sm text-sand-500">
                      {libraryQuery.trim() ? t("panes.librarySearchNone") : t("panes.libraryEmpty")}
                    </li>
                  )}
                  {libraryRows.map((d) => (
                    <li key={d.id} className="flex flex-col">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            handedOff.current = true;
                            onAttach(d.id);
                          }}
                          data-track="add-library-attach"
                          data-tip={t("panes.attachTitle")}
                          className="min-w-0 flex-1 truncate rounded-full px-3 py-2 text-left text-sm text-sand-700 hover:bg-clay-100 hover:text-clay-800"
                        >
                          {d.title}{" "}
                          <span className="text-xs text-sand-500">
                            {t(d._count.blocks === 1 ? "panes.blockCountOne" : "panes.blockCount", { n: d._count.blocks })}
                          </span>
                        </button>
                        {/* Delete sits behind the row's ⋯, not on every row. */}
                        <button
                          onClick={() => {
                            setDeleteAsk(null);
                            setLibraryMenu(libraryMenu === d.id ? null : d.id);
                          }}
                          data-track="add-library-actions"
                          aria-expanded={libraryMenu === d.id}
                          aria-label={t("panes.libraryActionsFor", { title: d.title })}
                          className="flex size-7 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-800"
                        >
                          <MoreIcon size={14} />
                        </button>
                      </div>
                      {libraryMenu === d.id && deleteAsk !== d.id && (
                        <div className="mx-2 mb-1 flex flex-col rounded-xl bg-card py-1">
                          <button
                            onClick={() => setDeleteAsk(d.id)}
                            data-track="add-library-delete"
                            className="px-4 py-1.5 text-left text-[12.5px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                            data-tip={t("panes.deleteFromLibrary")}
                          >
                            {t("panes.deleteFromLibrary")}
                          </button>
                        </div>
                      )}
                      {deleteAsk === d.id && (
                        <DocumentDeleteConfirm
                          reach={deleteReach}
                          loading={deleteReachLoading}
                          notebookId={null}
                          busy={false}
                          onDelete={() => {
                            setDeleteAsk(null);
                            setLibraryMenu(null);
                            onRemoveFromLibrary(d.id);
                          }}
                          onCancel={() => {
                            setDeleteAsk(null);
                            setLibraryMenu(null);
                          }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {error && <p className="text-xs text-red-500">{error}</p>}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={fileAccept}
          className="hidden"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = "";
            queueFiles(picked);
          }}
        />
      </div>
    </div>
    )}
    </Presence>
  );
}
