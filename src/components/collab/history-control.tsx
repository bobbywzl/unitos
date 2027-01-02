"use client";

import { useParams } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "@/lib/held-router";
import type { AnnotationItem, HistoryEntry, HistoryPart } from "@/lib/types";
import type { Person } from "@/lib/person";
import { CollabProvider, useCollab } from "@/components/collab/collab-context";
import { PersonBadge } from "@/components/collab/person-badge";
import { ReplyThread } from "@/components/collab/reply-thread";
import { useLang, useT } from "@/components/lang-provider";
import type { TFunc, TKey } from "@/lib/i18n/dictionaries";
import { markdownPreview } from "@/lib/markdown-preview";
import { api } from "@/lib/api";
import { refreshWhenOnline } from "@/lib/offline/queue";
import { tellNoteBack } from "@/lib/notes/undo-pill";
import { ANNOTATION_KIND_KEY, LINK_KIND_VAR, annotationKindColor } from "@/lib/annotations/kind";
import { editDiff } from "@/lib/history/diff";
import { AnnotationKindIcon } from "@/components/annotation-kind-icon";
import { ChevronDownIcon, ChevronRightIcon, CommentIcon, EditsIcon, FolderIcon, GraphIcon, LinkIcon, NotesIcon, PageIcon } from "@/components/icons";

// One page of History rows (lib/history/list.ts HISTORY_PAGE): a first page
// this long may have older rows under it.
const HISTORY_PAGE = 100;

// What an entry's head says: what it is about, then what was done to it.
// The action's words and its tone: red for what went, sage for what came.
type Tone = "gone" | "new" | "plain";
const ACTION: Record<HistoryEntry["kind"], { key: TKey; tone: Tone }> = {
  TEXT_EDIT: { key: "panes.historyDidEdit", tone: "plain" },
  BLOCK_ADD: { key: "panes.historyDidAdd", tone: "new" },
  BLOCK_REMOVE: { key: "panes.historyDidRemove", tone: "gone" },
  BLOCK_MOVE: { key: "panes.historyDidMove", tone: "plain" },
  FORMAT: { key: "panes.historyDidFormat", tone: "plain" },
  STYLE: { key: "panes.historyDidStyle", tone: "plain" },
  LINE_JOIN: { key: "panes.historyDidJoin", tone: "plain" },
  LINE_SPLIT: { key: "panes.historyDidSplit", tone: "plain" },
  SPEAKER: { key: "panes.historyDidSpeaker", tone: "plain" },
  LINK_ADD: { key: "panes.historyDidAdd", tone: "new" },
  LINK_REMOVE: { key: "panes.historyDidRemove", tone: "gone" },
  LINK_EDIT: { key: "panes.historyDidEdit", tone: "plain" },
  GRAPH_ARRANGE: { key: "panes.historyDidArrange", tone: "plain" },
  NOTE_REMOVE: { key: "panes.historyDidDelete", tone: "gone" },
  SECTION_REMOVE: { key: "panes.historyDidDelete", tone: "gone" },
  DOCUMENT_DETACH: { key: "panes.historyDidRemove", tone: "gone" },
  NOTE_MERGE: { key: "panes.historyDidMerge", tone: "plain" },
  REPARSE: { key: "panes.historyDidReparse", tone: "plain" },
};
const TONE_CLASS: Record<Tone, string> = {
  gone: "history-did history-did-gone",
  new: "history-did history-did-new",
  plain: "history-did",
};

const PART_KEY: Record<HistoryPart, TKey> = {
  paragraph: "panes.historyPartParagraph",
  heading: "panes.historyPartHeading",
  listItem: "panes.historyPartListItem",
  tableCell: "panes.historyPartTableCell",
  table: "panes.historyPartTable",
  figure: "panes.historyPartFigure",
  equation: "panes.historyPartEquation",
  code: "panes.historyPartCode",
  divider: "panes.historyPartDivider",
  line: "panes.historyPartLine",
  slide: "panes.historyPartSlide",
  sheet: "panes.historyPartSheet",
  page: "panes.historyPartPage",
  blankLine: "panes.historyPartBlankLine",
};

const ANNOTATION_KINDS = new Set<string>(["comment", "highlight", "explain", "simplify", "analyze", "visualize", "assistant"]);
const isAnnotationKind = (subject: string | undefined): subject is AnnotationItem["kind"] =>
  !!subject && ANNOTATION_KINDS.has(subject);

// FORMAT and STYLE meta values are wire data; these map them to display
// labels. Unknown values show raw.
const FORMAT_KEY: Record<string, TKey> = {
  paragraph: "panels.formatParagraph",
  h1: "panels.formatH1",
  h2: "panels.formatH2",
  h3: "panels.formatH3",
  list: "panels.formatList",
  numbered: "panels.formatNumbered",
  code: "panels.formatCode",
};
const STYLE_KEY: Record<string, TKey> = {
  bold: "panels.styleBold",
  italic: "panels.styleItalic",
  underline: "panels.styleUnderline",
  "color-ink": "panels.styleColorInk",
  "color-clay": "panels.styleColorClay",
  "color-sage": "panels.styleColorSage",
  "color-gold": "panels.styleColorGold",
  "color-plum": "panels.styleColorPlum",
};

function formatLabel(t: TFunc, kind: string | null | undefined): string {
  if (kind === undefined || kind === null) return "?";
  const key = FORMAT_KEY[kind];
  return key ? t(key) : kind;
}

function styleLabel(t: TFunc, style: string | undefined): string {
  if (style === undefined) return t("panels.styleFallback");
  if (style.startsWith("color:")) return t("panels.styleColorCustom");
  if (style.startsWith("highlight:")) return t("panels.styleHighlight");
  const key = STYLE_KEY[style];
  return key ? t(key) : style;
}

type HistoryItem = { kind: "entry"; entry: HistoryEntry } | { kind: "run"; entries: HistoryEntry[] };

// Consecutive small edits by one person in one document fold into one
// item; a single small edit stands as itself.
function foldRuns(entries: HistoryEntry[]): HistoryItem[] {
  const items: HistoryItem[] = [];
  let run: HistoryEntry[] = [];
  const flush = () => {
    if (run.length > 1) items.push({ kind: "run", entries: run });
    else if (run.length === 1) items.push({ kind: "entry", entry: run[0] });
    run = [];
  };
  for (const entry of entries) {
    const last = run[run.length - 1];
    if (entry.trivial && (!last || (last.userId === entry.userId && last.documentTitle === entry.documentTitle))) {
      run.push(entry);
      continue;
    }
    flush();
    if (entry.trivial) run.push(entry);
    else items.push({ kind: "entry", entry });
  }
  flush();
  return items;
}

/** One hour of the project's changes (SPEC.md §12): the hour's rows, newest
    first, and the people who made them. */
type HistoryHour = { key: string; at: Date; entries: HistoryEntry[] };

/** The rows by the hour they were made in, newest hour first. Before the
    page hydrates the hours are UTC's, so the server's draw and the first
    draw agree; after it, the reader's own. */
function byHour(entries: HistoryEntry[], local: boolean): HistoryHour[] {
  const hours: HistoryHour[] = [];
  for (const entry of entries) {
    const at = new Date(entry.createdAt);
    if (local) at.setMinutes(0, 0, 0);
    else at.setUTCMinutes(0, 0, 0);
    const key = at.toISOString();
    const last = hours[hours.length - 1];
    if (last && last.key === key) last.entries.push(entry);
    else hours.push({ key, at, entries: [entry] });
  }
  return hours;
}

/** An hour's rows by document, in the order the documents first show; the
    rows with no document (a note, a section) stand first, unnamed. */
function byDocument(entries: HistoryEntry[]): { title: string | null; entries: HistoryEntry[] }[] {
  const groups = new Map<string, { title: string | null; entries: HistoryEntry[] }>();
  for (const entry of entries) {
    const key = entry.documentId ?? "";
    const group = groups.get(key) ?? { title: entry.documentId ? entry.documentTitle : null, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()].sort((x, y) => Number(x.title !== null) - Number(y.title !== null));
}

const noSubscribe = () => () => {};

type OlderPages = {
  rows: HistoryEntry[];
  people: Record<string, Person>;
  more: boolean | null;
  loading: boolean;
  error: boolean;
};
const NO_OLDER: OlderPages = { rows: [], people: {}, more: null, loading: false, error: false };

// History (SPEC.md §12), a tab of the tray opened from the header's History
// button: every edit and deletion in the project, by the hour, newest hour
// first. An hour's row shows the hour, how many changes, and the people who
// made them; a press opens the hour's rows, by document, each row signed by
// the account that did it. A person's badge narrows the rows to their
// actions. An edit's row locates the edit, keeps its replies, and, in the
// open document, its Revert or Restore.
export function HistoryPanel({
  history,
  documentHistory,
  documentId,
  liveBlockIds,
}: {
  history: HistoryEntry[];
  documentHistory: HistoryEntry[];
  /** The open document, or null when the project has none. */
  documentId: string | null;
  /** The open document's blocks: an edit there reverts while its block is. */
  liveBlockIds: string[];
}) {
  const t = useT();
  const lang = useLang();
  const collab = useCollab();
  const { authOn, people, canEdit } = collab;
  const router = useRouter();
  const { notebookId } = useParams<{ notebookId: string }>();
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  // The hours the reader opened or folded; the newest hour starts open.
  const [hourOpen, setHourOpen] = useState<Record<string, boolean>>({});
  const [personFilter, setPersonFilter] = useState<string | null>(null);
  // The folded runs of small edits the reader opened, by their first entry.
  const [openRuns, setOpenRuns] = useState<Set<string>>(new Set());
  // One action in flight at a time (Restore, Add back, Revert, Restore a
  // paragraph): the row's id, the rows done in this visit, and the last
  // failure, by row.
  const [working, setWorking] = useState<string | null>(null);
  const [doneHere, setDoneHere] = useState<Set<string>>(new Set());
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  // Show older (SPEC.md §12): the pages read under the first one.
  const [older, setOlder] = useState<OlderPages>(NO_OLDER);

  const live = new Set(liveBlockIds);
  const first = history;
  // Every row the panel holds: the first page as the server last drew it,
  // then the older pages, each row once.
  const firstIds = new Set(first.map((e) => e.id));
  const all = [...first, ...older.rows.filter((e) => !firstIds.has(e.id))];
  const more = older.more ?? first.length >= HISTORY_PAGE;
  // A removed paragraph that was restored is back: its Restore hides.
  const restoredParagraphs = new Set(
    [...documentHistory, ...all]
      .map((e) => (e.kind === "BLOCK_ADD" ? e.edit?.meta?.restoredFrom : undefined))
      .filter((id): id is string => !!id),
  );

  async function act(entry: HistoryEntry, run: () => Promise<unknown>, failed: TKey) {
    if (working) return;
    setWorking(entry.id);
    setRowError(null);
    try {
      await run();
      setDoneHere((prev) => new Set(prev).add(entry.id));
    } catch (err) {
      setRowError({ id: entry.id, message: err instanceof Error ? err.message : t(failed) });
    } finally {
      setWorking(null);
    }
  }

  // Restore of a removed note (lib/notes/removed.ts).
  const restoreNote = (entry: HistoryEntry) =>
    act(
      entry,
      async () => {
        const done = await api<unknown>(`/api/notebooks/${notebookId}/history/${entry.id}`, "POST");
        // A note: the restore's answer carries it, so the notes put it in
        // its section at once and refresh in the background, the reader
        // repaints its marks, and the tray shows it. A section: the
        // refresh brings it.
        const noteId = tellNoteBack(done);
        // A merge's Restore brings back each note the merge took.
        const more = (done as { notes?: unknown } | null)?.notes;
        if (Array.isArray(more)) for (const back of more.slice(1)) tellNoteBack(back);
        if (noteId) window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId } }));
        else router.refresh();
      },
      "panes.historyRestoreFailed",
    );

  // Add back (SPEC.md §12): the removed document returns to the project
  // with the project's work on it (lib/documents/detach.ts), as Library does.
  const addBack = (entry: HistoryEntry) =>
    act(
      entry,
      async () => {
        await api(`/api/notebooks/${notebookId}/documents`, "POST", { documentId: entry.addBackDocumentId });
        router.refresh();
      },
      "panes.historyRestoreFailed",
    );

  // Revert an edit of the open document: the paragraph takes its words from
  // before the edit.
  const revert = (entry: HistoryEntry) =>
    act(
      entry,
      async () => {
        await api(`/api/blocks/${entry.blockId}`, "PATCH", { text: entry.edit?.before });
        refreshWhenOnline(router);
      },
      "panels.revertFailed",
    );

  // Restore a removed paragraph of the open document, into its place.
  const restoreParagraph = (entry: HistoryEntry) =>
    act(
      entry,
      async () => {
        await api("/api/blocks/restore", "POST", { editId: entry.id });
        router.refresh();
      },
      "panels.restoreFailed",
    );

  const loadOlder = async () => {
    if (!notebookId || older.loading) return;
    const last = all[all.length - 1];
    if (!last) return;
    setOlder((prev) => ({ ...prev, loading: true, error: false }));
    try {
      const q = new URLSearchParams({ beforeAt: last.createdAt, beforeId: last.id });
      const res = await fetch(`/api/notebooks/${notebookId}/history?${q}`);
      if (!res.ok) throw new Error(String(res.status));
      const page = (await res.json()) as { entries: HistoryEntry[]; more: boolean; people: Record<string, Person> };
      setOlder((prev) => ({
        rows: [...prev.rows, ...page.entries],
        people: { ...prev.people, ...page.people },
        more: page.more,
        loading: false,
        error: false,
      }));
    } catch {
      setOlder((prev) => ({ ...prev, loading: false, error: true }));
    }
  };

  const dateLocale = lang === "zh" ? "zh-CN" : undefined;
  // A row says its minute: its hour's row says the day and the hour.
  const when = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale, { hour: "numeric", minute: "2-digit" });
  const hourLabel = (at: Date) => {
    const day = new Date(at);
    day.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
    const date =
      days === 0
        ? t("assistant.conversationsToday")
        : days === 1
          ? t("assistant.conversationsYesterday")
          : at.toLocaleDateString(dateLocale, {
              month: "short",
              day: "numeric",
              ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
            });
    return `${date} · ${at.toLocaleTimeString(dateLocale, { hour: "numeric" })}`;
  };
  const olderPeople = older.people;
  const personOf = (id: string | null): Person | undefined => (id ? (people[id] ?? olderPeople[id]) : undefined);
  const nameOf = (id: string | null) => personOf(id)?.name ?? (authOn ? "?" : t("panes.historyYou"));
  const authors = [...new Set(all.map((e) => e.userId).filter((id): id is string => !!id))]
    .map((id) => personOf(id))
    .filter((p) => p !== undefined);
  const shown = personFilter ? all.filter((e) => e.userId === personFilter) : all;

  // Locate: an edit in the open document whose block is there flashes the
  // block in place; any other edit opens its document at the block (the
  // block of a removal is gone: the document opens). A removed note,
  // section, or document has nowhere to go.
  const locateOf = (entry: HistoryEntry): (() => void) | null => {
    if (!entry.documentId || !notebookId) return null;
    const blockId = entry.blockId ?? null;
    if (entry.documentId === documentId && blockId && live.has(blockId) && entry.kind !== "BLOCK_REMOVE") {
      return () => window.dispatchEvent(new CustomEvent("dissect:flash-block", { detail: { blockId } }));
    }
    const block = blockId && entry.kind !== "BLOCK_REMOVE" ? `&block=${blockId}` : "";
    const href = `/n/${notebookId}?doc=${entry.documentId}${block}`;
    return () => router.push(href);
  };

  // What an edit changed, as the panel's words: the change alone, what
  // went struck on red and what came on sage, with a few words each side; a
  // format's two names, a style and its words, a move's new place. A
  // deleted note or annotation shows the words it was anchored to, then its
  // text, as the reader sees the text (markdown markers off).
  const words = (entry: HistoryEntry): React.ReactNode => {
    const edit = entry.edit;
    const meta = edit?.meta ?? null;
    if (edit) {
      switch (entry.kind) {
        case "TEXT_EDIT": {
          // The change alone, with a few words each side to place it.
          const parts = editDiff(markdownPreview(edit.before ?? ""), markdownPreview(edit.after ?? ""));
          if (parts.length === 0) return markdownPreview(edit.after ?? edit.before ?? "") || null;
          return parts.map((part, n) =>
            part.kind === "removed" ? (
              <del key={n} className="history-del">
                {part.text}
              </del>
            ) : part.kind === "added" ? (
              <ins key={n} className="history-ins">
                {part.text}
              </ins>
            ) : (
              part.text
            ),
          );
        }
        case "LINE_JOIN":
        case "LINE_SPLIT":
          return (
            <>
              {edit.before && <del className="history-del">{markdownPreview(edit.before)}</del>}
              {edit.before && edit.after ? " " : null}
              {edit.after && <ins className="history-ins">{markdownPreview(edit.after)}</ins>}
            </>
          );
        case "FORMAT":
          return `${meta?.quotedText ? `${meta.quotedText} · ` : ""}${formatLabel(t, meta?.from)} → ${formatLabel(t, meta?.to)}`;
        case "STYLE":
          return t(meta?.on === false ? "panels.styleRemoved" : "panels.styleApplied", {
            style: styleLabel(t, meta?.style),
            text: meta?.quotedText ?? "",
          });
        case "SPEAKER":
          return `${meta?.quotedText ?? ""} · ${meta?.from || t("panels.speakerNone")} → ${meta?.to || t("panels.speakerNone")}`;
        case "BLOCK_MOVE":
          return `${markdownPreview(edit.after ?? "")} · ${
            meta?.movedAfter ? t("panels.movedAfter", { text: meta.movedAfter }) : t("panels.movedToStart")
          }`;
        case "LINK_ADD":
        case "LINK_REMOVE":
          return (
            <>
              <span className="history-quote">{meta?.quotedText ?? ""}</span>
              {` → ${meta?.toTitle ?? t("panels.documentFallback")}`}
            </>
          );
        case "LINK_EDIT":
          return (
            <>
              <span className="history-quote">{meta?.quotedText ?? ""}</span>
              {` → ${meta?.toTitle ?? t("panels.documentFallback")}`}
              {(edit.before || edit.after) && (
                <span className="block">
                  {edit.before && <del className="history-del">{edit.before}</del>}
                  {edit.before && edit.after ? " " : null}
                  {edit.after && <ins className="history-ins">{edit.after}</ins>}
                </span>
              )}
            </>
          );
        case "REPARSE":
          return t("panels.reparseKeptText");
        default:
          break;
      }
    }
    // A visualization's text is its drawing's code: the quote says it.
    const snippet = entry.content && entry.subject !== "visualize" ? markdownPreview(entry.content) : "";
    // A deleted note or annotation: the words it was anchored to, then its text.
    const quote = entry.kind === "NOTE_REMOVE" && entry.quote ? markdownPreview(entry.quote) : "";
    if (!snippet && !quote) return null;
    return (
      <>
        {quote && <span className="history-quote">{quote}</span>}
        {snippet && snippet !== quote && (quote ? <span className="block">{snippet}</span> : snippet)}
      </>
    );
  };

  // The head of a panel: what the entry is about — its symbol and its name,
  // in its color — then what was done. A deleted annotation names itself an
  // annotation and its kind, in the kind color; a note is a note.
  const subjectOf = (entry: HistoryEntry): { icon: React.ReactNode; name: string; color?: string } => {
    switch (entry.kind) {
      case "NOTE_REMOVE": {
        const subject = entry.subject ?? "note";
        if (subject === "note") return { icon: <NotesIcon size={12} />, name: t("panes.historyNote") };
        if (subject === "conversation") {
          return { icon: <AnnotationKindIcon kind="assistant" size={12} />, name: t("panes.historyConversation"), color: annotationKindColor("assistant", null) };
        }
        if (!isAnnotationKind(subject)) return { icon: <CommentIcon size={12} />, name: t("panes.historyAnnotation") };
        return {
          icon: subject === "highlight" ? <span className="size-2 rounded-full bg-current" /> : <AnnotationKindIcon kind={subject} size={12} />,
          name: `${t("panes.historyAnnotation")} · ${t(ANNOTATION_KIND_KEY[subject])}`,
          color: annotationKindColor(subject, entry.color ?? null),
        };
      }
      case "NOTE_MERGE":
        return {
          icon: <NotesIcon size={12} />,
          name: entry.noteCount ? t("panes.historyNotesCount", { n: entry.noteCount }) : t("panes.historyNotes"),
        };
      case "SECTION_REMOVE":
        return { icon: <FolderIcon size={12} />, name: t("panes.historySection") };
      case "DOCUMENT_DETACH":
      case "REPARSE":
        return { icon: <PageIcon size={12} />, name: t("panes.historyDocument") };
      case "LINK_ADD":
      case "LINK_REMOVE":
      case "LINK_EDIT":
        return { icon: <LinkIcon size={12} />, name: t("panes.historyLink"), color: LINK_KIND_VAR };
      case "GRAPH_ARRANGE":
        return { icon: <GraphIcon size={12} />, name: t("panes.historyGraph") };
      case "LINE_JOIN":
        return { icon: <EditsIcon size={12} />, name: t("panes.historyLines") };
      default:
        return { icon: <EditsIcon size={12} />, name: t(PART_KEY[entry.part ?? "paragraph"]) };
    }
  };
  const NEUTRAL = "var(--sand-500)";

  const actionButton =
    "shrink-0 rounded-full bg-clay-100 px-3 py-1 text-[11.5px] font-semibold text-clay-800 hover:bg-clay-200 disabled:opacity-60 pointer-coarse:px-3.5 pointer-coarse:py-2";
  const doneLabel = "shrink-0 rounded-full bg-sage-100 px-2.5 py-1 text-[11px] font-semibold text-sage-700";

  // The one action a row carries, at the right of its name line: Restore a
  // removed note or section, Add back a removed document, and — in the open document,
  // for editors — Revert an edit or Restore a removed paragraph.
  const actionOf = (entry: HistoryEntry): React.ReactNode => {
    const busy = working === entry.id;
    if (entry.restorable) {
      if (entry.restored || doneHere.has(entry.id)) {
        return <span className={doneLabel}>{t("panes.historyRestoredLabel")}</span>;
      }
      if (!canEdit) return null;
      return (
        <button
          type="button"
          onClick={() => void restoreNote(entry)}
          disabled={working !== null}
          data-track="history-restore"
          data-tip={t(
            entry.kind === "SECTION_REMOVE"
              ? "panes.historyRestoreSectionTitle"
              : entry.kind === "NOTE_MERGE"
                ? "outline.historyRestoreMergeTitle"
                : "panes.historyRestoreTitle",
          )}
          className={actionButton}
        >
          {busy ? t("common.loading") : t("panes.historyRestore")}
        </button>
      );
    }
    if (entry.addBackDocumentId) {
      if (doneHere.has(entry.id)) return <span className={doneLabel}>{t("panes.historyAddedBack")}</span>;
      if (!canEdit) return null;
      return (
        <button
          type="button"
          onClick={() => void addBack(entry)}
          disabled={working !== null}
          data-track="history-add-back"
          data-tip={t("panes.historyAddBackTitle")}
          className={actionButton}
        >
          {busy ? t("common.loading") : t("panes.historyAddBack")}
        </button>
      );
    }
    if (!entry.edit || entry.documentId !== documentId || !canEdit) return null;
    const blockLive = !!entry.blockId && live.has(entry.blockId);
    if (entry.kind === "TEXT_EDIT" && entry.edit.before !== null && blockLive) {
      return (
        <button
          type="button"
          onClick={() => void revert(entry)}
          disabled={working !== null}
          data-track="edit-revert"
          data-tip={t("panels.revertTitle")}
          className={actionButton}
        >
          {busy ? t("panels.reverting") : t("panels.revert")}
        </button>
      );
    }
    if (entry.kind === "BLOCK_REMOVE" && !blockLive && !restoredParagraphs.has(entry.id) && !doneHere.has(entry.id)) {
      return (
        <button
          type="button"
          onClick={() => void restoreParagraph(entry)}
          disabled={working !== null}
          data-track="edit-restore"
          data-tip={t("panels.restoreTitle")}
          className={actionButton}
        >
          {busy ? t("panels.restoring") : t("panels.restore")}
        </button>
      );
    }
    return null;
  };

  // The foot of a panel: who, when, and (when the rows span the project)
  // the document, on one line; the panel's one action at its right.
  const footLine = (entry: HistoryEntry, action: React.ReactNode) => (
    <div className="flex min-h-6 items-center gap-1.5 text-[11px] text-sand-600">
      {badge(entry.userId)}
      {/* Without sign-in every entry is the local reader's. */}
      <span className="shrink-0 font-semibold text-sand-800">{nameOf(entry.userId)}</span>
      <span suppressHydrationWarning className="shrink-0">
        {when(entry.createdAt)}
      </span>
      {action && <span className="ml-auto flex shrink-0 pl-1">{action}</span>}
    </div>
  );
  const badge = (id: string | null) => {
    const person = personOf(id);
    return person ? (
      <PersonBadge person={person} size={18} />
    ) : (
      <span className="size-[18px] shrink-0 rounded-full bg-sand-200" />
    );
  };

  // One entry as a panel of its own (the kind box, globals.css): the head
  // band says what the entry is about and what was done; the body holds the
  // words; the foot says who and when, with the one action at the right;
  // under an edit, its replies. A panel with a place locates it on a press.
  const row = (entry: HistoryEntry) => {
    const locate = locateOf(entry);
    const text = words(entry);
    const subject = subjectOf(entry);
    const action = ACTION[entry.kind] ?? ACTION.TEXT_EDIT;
    // A section's or a document's title is its panel's words, in bold.
    const titled = entry.kind === "SECTION_REMOVE" || entry.kind === "DOCUMENT_DETACH";
    const body = text && (
      <span
        className={`line-clamp-4 text-[12.5px] leading-relaxed break-words ${titled ? "font-semibold text-sand-900" : "text-sand-800"}`}
      >
        {text}
        {entry.kind === "SECTION_REMOVE" && typeof entry.noteCount === "number" && (
          <span className="font-normal text-sand-600"> · {t("panes.historyNotesCount", { n: entry.noteCount })}</span>
        )}
      </span>
    );
    // An edit's discussion: every edit that has one, and every edit of the
    // open document, where the Edits tab offered Reply.
    const thread =
      entry.edit && (entry.edit.replies.length > 0 || entry.documentId === documentId) ? (
        <ReplyThread target={{ blockEditId: entry.id }} replies={entry.edit.replies} />
      ) : null;
    return (
      <div
        key={entry.id}
        data-history-row={entry.id}
        data-history-subject={entry.subject ?? entry.part ?? entry.kind}
        className="kind-box shadow-soft"
        style={{ "--kind": subject.color ?? NEUTRAL } as React.CSSProperties}
      >
        <div className="kind-box-head">
          <span className="kind-box-name min-w-0">
            <span className="kind-box-icon">{subject.icon}</span>
            <span className="truncate">{subject.name}</span>
          </span>
          <span className={`ml-auto ${TONE_CLASS[action.tone]}`}>{t(action.key)}</span>
        </div>
        <div className="kind-box-body flex flex-col gap-1.5">
          {body &&
            (locate ? (
              <button
                type="button"
                onClick={locate}
                data-track="history-open"
                data-tip={t("panes.historyOpenTitle")}
                className="-mx-1.5 -my-0.5 rounded-lg px-1.5 py-0.5 text-left hover:bg-[color-mix(in_srgb,var(--kind)_10%,transparent)]"
              >
                {body}
              </button>
            ) : (
              body
            ))}
          {footLine(entry, actionOf(entry))}
          {rowError?.id === entry.id && <p className="text-[11px] text-clay-700">{rowError.message}</p>}
          {thread}
        </div>
      </div>
    );
  };

  return (
    // Older pages' people sign their rows and their replies too.
    <CollabProvider value={{ ...collab, people: { ...olderPeople, ...people } }}>
      <div data-history-panel className="flex flex-col gap-3">
        {authors.length > 1 && (
          <div className="flex flex-wrap items-center justify-end gap-1">
            {authors.map((p) => (
              <button
                key={p.id}
                onClick={() => setPersonFilter(personFilter === p.id ? null : p.id)}
                data-track="history-person"
                aria-pressed={personFilter === p.id}
                aria-label={p.name}
                data-tip={p.name}
                className={`rounded-full ${personFilter === p.id ? "ring-2 ring-clay-500" : "opacity-70 hover:opacity-100"}`}
              >
                <PersonBadge person={p} size={20} />
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          {shown.length === 0 && <p className="text-[13px] text-sand-600">{t("panes.historyEmpty")}</p>}
          {byHour(shown, hydrated).map((hour, n) => {
            const opened = hourOpen[hour.key] ?? n === 0;
            const who = [...new Set(hour.entries.map((e) => e.userId))];
            return (
              <section key={hour.key} data-history-hour={hour.key} className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={() => setHourOpen((prev) => ({ ...prev, [hour.key]: !opened }))}
                  data-track="history-hour"
                  aria-expanded={opened}
                  className="history-hour shadow-soft pointer-coarse:py-2.5"
                >
                  <span className="shrink-0 text-sand-500">
                    {opened ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                  </span>
                  <span suppressHydrationWarning className="min-w-0 truncate text-[13px] font-semibold text-sand-900">
                    {hydrated ? hourLabel(hour.at) : ""}
                  </span>
                  <span className="shrink-0 text-[11.5px] text-sand-600">
                    {t(hour.entries.length === 1 ? "panes.historyChange" : "panes.historyChanges", { n: hour.entries.length })}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center -space-x-1.5">
                    {who.map((id) => (
                      <span key={id ?? "none"} className="rounded-full ring-2 ring-card">
                        {badge(id)}
                      </span>
                    ))}
                  </span>
                </button>
                {opened &&
                  byDocument(hour.entries).map((group) => (
                    <div key={group.title ?? ""} className="flex flex-col gap-2.5 pl-3">
                      {group.title !== null && (
                        <p className="flex items-center gap-1.5 truncate text-[11.5px] font-semibold text-sand-600">
                          <PageIcon size={12} />
                          <span className="truncate">{group.title}</span>
                        </p>
                      )}
                      {foldRuns(group.entries).map((item) => {
                        if (item.kind === "entry") return row(item.entry);
                        // A run of small edits by one person in one document, folded
                        // into one row (SPEC.md §12); Show opens it.
                        const head = item.entries[0];
                        const runOpened = openRuns.has(head.id);
                        return (
                          <div key={`run-${head.id}`} className="flex flex-col gap-2.5">
                            <div className="kind-box shadow-soft" style={{ "--kind": NEUTRAL } as React.CSSProperties}>
                              <div className="kind-box-head">
                                <span className="kind-box-name min-w-0">
                                  <span className="kind-box-icon">
                                    <EditsIcon size={12} />
                                  </span>
                                  <span className="truncate">{t("panes.historySmallEdits", { n: item.entries.length })}</span>
                                </span>
                              </div>
                              <div className="kind-box-body">
                                {footLine(
                                  head,
                                  <button
                                    onClick={() =>
                                      setOpenRuns((prev) => {
                                        const next = new Set(prev);
                                        if (runOpened) next.delete(head.id);
                                        else next.add(head.id);
                                        return next;
                                      })
                                    }
                                    data-track="history-small-edits"
                                    aria-expanded={runOpened}
                                    className={actionButton}
                                  >
                                    {t(runOpened ? "panes.historyHideSmall" : "panes.historyShowSmall")}
                                  </button>,
                                )}
                              </div>
                            </div>
                            {runOpened && <div className="flex flex-col gap-2.5 pl-3">{item.entries.map(row)}</div>}
                          </div>
                        );
                      })}
                    </div>
                  ))}
              </section>
            );
          })}
          {more && (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void loadOlder()}
                disabled={older.loading}
                data-track="history-older"
                className="rounded-full border border-line px-3 py-1 text-[11.5px] font-semibold text-clay-800 hover:bg-clay-100 disabled:opacity-60"
              >
                {older.loading ? t("common.loading") : t("panes.historyOlder")}
              </button>
              {older.error && <span className="text-[11px] text-clay-700">{t("panes.historyOlderFailed")}</span>}
            </div>
          )}
        </div>
      </div>
    </CollabProvider>
  );
}
