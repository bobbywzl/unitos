"use client";

import { RegionSpot } from "@/components/region-spot";
import { TOUCH_HIT } from "@/components/outline/touch-hit";
import { useRouter } from "next/navigation";
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isImeKey } from "@/lib/ime";
import { NOTE_DRAFT_CLEARED_EVENT } from "@/lib/note-drafts";
import type { NoteView, SourceChip } from "@/lib/types";
import { useCollab } from "@/components/collab/collab-context";
import { PersonBadge } from "@/components/collab/person-badge";
import { ReplyThread } from "@/components/collab/reply-thread";
import { Highlight } from "@/components/highlight";
import { ChevronDownIcon, ChevronRightIcon, LocateIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { PinButton } from "@/components/pin-button";
import { Markdown } from "@/components/markdown";
import { clipWords, markdownPreview } from "@/lib/markdown-preview";
import { useWrittenGist } from "@/lib/gist-client";
import { LongBody } from "@/components/long-body";
import { useIsMergeTarget, type HandleProps } from "@/components/sortable";
import { quoteLanded, useNoteDrop } from "@/components/use-note-drop";
import { referenceMarkdownForDrop } from "@/components/outline/reference-drop";
import { quoteMarkdown, type QuoteDrag } from "@/lib/quote-drag";
import { useAnnotationSide } from "@/components/outline/annotation-side";
import { imageMarkdown } from "@/lib/images";
import { linkMarkdown } from "@/lib/note-links";
import { setTaskChecked } from "@/lib/note-markup";
import { appendToBody, bodyLineOffset, editDraft, gistAsTitle, splitNote } from "@/lib/note-title";
import { GIST_MAX_CHARS } from "@/lib/prompts/gist";
import { matchLine, searchHit } from "@/lib/search-hits";
import type { CardDragEndDetail } from "@/lib/card-drag";
import { CardDropShown, useCardDropTarget } from "@/components/outline/use-card-drop";
import { ThinkingIndicator } from "@/components/thinking";
import { NoteEditor } from "@/components/outline/note-editor";
import { LinkHere } from "@/components/links/link-here";
import { NoteLinkButton, NoteLinks } from "@/components/links/note-link-start";
import { NoteTitleField, focusBodyEditor, useNoteParts } from "@/components/outline/note-title-field";
import { SaveStateLabel } from "@/components/outline/save-state";
import { carriedNoteText, useNoteDraft } from "@/components/outline/use-note-draft";
import { holdEditing } from "@/components/outline/editing-notes";
import { NoteAssistant } from "@/components/outline/note-assistant";
import { WordLine } from "@/components/outline/word-line";
import { NOTE_ABSORBED_EVENT, type OutlineActions } from "@/components/outline/use-outline";

/** The nearest ancestor that scrolls: the tray's panel. Null on the notes full page, where the window scrolls. */
function scrollPane(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === "auto" || overflowY === "scroll") return p;
  }
  return null;
}

/** Where the card renders: the 352px tray drawer (design 1a), the 760px notes
    full page column (design 2b), or one pane of the compare view, which draws
    the surface around the card itself. */
type Variant = "tray" | "page" | "pane";

// One padding per variant, the same in every state — open, collapsed, editing —
// so the note keeps its shape when the editor opens and when Done closes it.
// A collapsed row in the tray is one line: it keeps the sides and takes less
// height (ROW_PADDING), so more notes fit the tray.
const PADDING: Record<Variant, string> = {
  tray: "p-3.5",
  page: "px-[18px] py-4",
  pane: "px-5 py-4",
};
const ROW_PADDING = "px-3.5 py-2";

function TickIcon({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

// One note. Every state shares one structure: the header row — the collapse
// chevron at the left; jump, pin, select, and delete at the right, one size
// at one gap — then the title and the body. Collapsed, the header row is the
// whole card: the title, or the gist when the note has no title.
//
// A click on a collapsed note opens it in its editor, and the note leaves
// the editor only when it collapses (the chevron, Escape). A note shown
// whole by Expand all, a search, or a jump opens its editor on a click on
// its words. A pending note and a compare pane do not fold: their editor
// keeps Done and Cancel.
//
// A note has two modes (SPEC.md §6):
// - Draggable, the default: a hold anywhere on the card picks the note up
//   (components/hold-sensor.ts) — to reorder it, to move it to another
//   section, to hold it over another note until the ring closes and merge
//   the two, or, in the tray, to drop it on the article and float it there.
// - Editing: the editor opens in place — the title field and the
//   body's editor at the same size. The editor keeps the press (a press in a
//   text field never drags, lib/hold-drag.ts, and neither do its bar and
//   its buttons); a hold on the header row still picks the note up, and the
//   card still takes every drop: an annotation or a quote lands in the
//   draft, a note held over it joins it once its draft is saved
//   (use-note-draft.ts).
// A board draws its items again on every move of a drag (dnd-kit); the
// card is memoized on its props, so a move leaves it alone.
export const NoteCard = memo(function NoteCard({
  note,
  actions,
  handle,
  variant = "page",
  search,
  nudge,
  opened,
}: {
  note: NoteView;
  actions: OutlineActions;
  /** The board's drag listeners: with them, a hold anywhere on the card drags it. */
  handle?: HandleProps;
  variant?: Variant;
  /** The search the note was found by: the note shows whole and the matches light up. */
  search?: string;
  /** The onboarding nudge's target: the first note of the tray. */
  nudge?: boolean;
  /** The board's open note (SPEC.md §6): it opens whole, whatever the
      page's collapsed view says; its chevron folds this card alone. */
  opened?: boolean;
}) {
  // The card is drawn again only when what it shows changes: a selection, a
  // collapse, or a press on one card of a board leaves the other cards alone
  // (a notes full page of 135 notes took 200 ms to draw them all on a click).
  const shared = useCommands(actions);
  const [folded, setFolded] = useState(false);
  const commands = useMemo<NoteCommands>(
    () => (opened ? { ...shared, toggleCollapsed: () => setFolded((f) => !f) } : shared),
    [opened, shared],
  );
  return (
    <NoteCardBody
      note={note}
      commands={commands}
      notebookId={actions.notebookId}
      focusedPending={actions.focusedPendingId === note.id}
      floating={actions.floating.some((f) => f.id === note.id)}
      selected={actions.selected.has(note.id)}
      selecting={actions.selected.size > 0}
      merging={actions.merging.has(note.id)}
      collapsedInView={opened ? folded : actions.isCollapsed(note.id)}
      startEditing={Boolean(opened)}
      viewExpanded={actions.notesView === "expanded"}
      editRequest={actions.editRequest?.id === note.id ? actions.editRequest : null}
      draggableHandle={Boolean(handle)}
      listeners={handle?.listeners}
      variant={variant}
      search={search}
      nudge={nudge}
    />
  );
});

/** After the frame: the focus on `track` in the note's card (else its first
    button), when the focus fell to the page. */
function focusInCard(noteId: string, track: string) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const card = document.querySelector<HTMLElement>(`[data-note-id="${noteId}"]`);
    (card?.querySelector<HTMLElement>(`[data-track="${track}"]`) ?? card?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  });
}

/** The card after this one on screen (else the one before) takes the focus
    on `track` (else its first button) once this card has gone: an Accept, a
    reject, or a Delete never drops the focus to the top of the page. */
function focusNextCard(noteId: string, track: string) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.closest(`[data-note-id="${noteId}"]`)) return;
  const cards = [...document.querySelectorAll<HTMLElement>("[data-note-id]")].filter((c) => c.offsetParent !== null && !c.closest("[inert]"));
  const at = cards.findIndex((c) => c.dataset.noteId === noteId);
  const order = [...cards.slice(at + 1), ...cards.slice(0, Math.max(0, at)).reverse()];
  const ids = order.map((c) => c.dataset.noteId).filter((id): id is string => !!id && id !== noteId);
  requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return;
    for (const id of ids) {
      const card = document.querySelector<HTMLElement>(`[data-note-id="${id}"]`);
      if (!card) continue;
      const target = card.querySelector<HTMLElement>(`[data-track="${track}"]`) ?? card.querySelector<HTMLElement>("button");
      if (target) {
        target.focus({ preventScroll: true });
        return;
      }
    }
  });
}

/** Whether the reader's last input was a key rather than a pointer. */
let lastInputWasKey = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", () => void (lastInputWasKey = true), true);
  window.addEventListener("pointerdown", () => void (lastInputWasKey = false), true);
}

/** What a card runs on the outline: the commands of its buttons and drops. */
type NoteCommands = Pick<
  OutlineActions,
  | "attachSource"
  | "appendQuote"
  | "attachAnnotationSources"
  | "appendAnnotation"
  | "dropSources"
  | "mergeNotes"
  | "toggleCollapsed"
  | "saveNote"
  | "stopMerge"
  | "setPinned"
  | "toggleSelect"
  | "dockNote"
  | "acceptNote"
  | "rejectNote"
  | "removeNotes"
  | "editCanceled"
  | "editTaken"
  | "nudgeNote"
>;

/** The outline's commands as one object for the card's life, each calling
    the latest outline's own: a new outline on every change would draw every
    card again. They run from events and effects, never while drawing. */
function useCommands(actions: OutlineActions): NoteCommands {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  return useMemo<NoteCommands>(
    () => ({
      attachSource: (...args) => latest.current.attachSource(...args),
      appendQuote: (...args) => latest.current.appendQuote(...args),
      attachAnnotationSources: (...args) => latest.current.attachAnnotationSources(...args),
      appendAnnotation: (...args) => latest.current.appendAnnotation(...args),
      dropSources: (...args) => latest.current.dropSources(...args),
      mergeNotes: (...args) => latest.current.mergeNotes(...args),
      toggleCollapsed: (...args) => latest.current.toggleCollapsed(...args),
      saveNote: (...args) => latest.current.saveNote(...args),
      stopMerge: (...args) => latest.current.stopMerge(...args),
      setPinned: (...args) => latest.current.setPinned(...args),
      toggleSelect: (...args) => latest.current.toggleSelect(...args),
      dockNote: (...args) => latest.current.dockNote(...args),
      acceptNote: (...args) => latest.current.acceptNote(...args),
      rejectNote: (...args) => latest.current.rejectNote(...args),
      removeNotes: (...args) => latest.current.removeNotes(...args),
      editCanceled: (...args) => latest.current.editCanceled(...args),
      editTaken: (...args) => latest.current.editTaken(...args),
      nudgeNote: (...args) => latest.current.nudgeNote(...args),
    }),
    [],
  );
}

// Expand all on a notes full page of 135 notes drew every body in one frame:
// 260 ms before the press showed anything. Under Expand all, a card in view
// or near it opens at once and a card out of view opens a few frames later,
// the nearest first, CARDS_A_FRAME a frame. In the folded view, a card
// opened by its chevron shows whole at once, wherever it is.
const NEAR_PX = 300;
const CARDS_A_FRAME = 10;
type StagedCard = { distance: number; open: () => void };
let stagedCards: StagedCard[] = [];
let stagedFrame = 0;

function openStagedCards() {
  stagedFrame = 0;
  for (const card of stagedCards.splice(0, CARDS_A_FRAME)) card.open();
  if (stagedCards.length > 0) stagedFrame = requestAnimationFrame(openStagedCards);
}

// A folded card forgets that it was open, so the next Expand all opens it
// in its turn again: all together, a moment after the fold has shown.
let foldedCards: (() => void)[] = [];
let foldedTimer = 0;

function forgetLater(forget: () => void): () => void {
  foldedCards.push(forget);
  if (!foldedTimer) {
    foldedTimer = window.setTimeout(() => {
      foldedTimer = 0;
      const now = foldedCards;
      foldedCards = [];
      for (const f of now) f();
    }, 300);
  }
  return () => {
    foldedCards = foldedCards.filter((f) => f !== forget);
  };
}

function stageCard(distance: number, open: () => void): () => void {
  const card = { distance, open };
  stagedCards.push(card);
  stagedCards.sort((a, b) => a.distance - b.distance);
  if (!stagedFrame) stagedFrame = requestAnimationFrame(openStagedCards);
  return () => {
    stagedCards = stagedCards.filter((c) => c !== card);
  };
}

/** Whether the card shows whole: it folds at once; it opens at once when
    it is in view or the view does not expand every card, and else when its
    turn comes. */
function useStagedOpen(open: boolean, staged: boolean, ref: React.RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open || !shown) return;
    return forgetLater(() => setShown(false));
  }, [open, shown]);
  const waiting = open && !shown;
  useLayoutEffect(() => {
    if (!waiting) return;
    const r = staged ? ref.current?.getBoundingClientRect() : undefined;
    const distance = r ? Math.max(0, r.top - window.innerHeight, -r.bottom) : 0;
    if (distance <= NEAR_PX) {
      setShown(true);
      return;
    }
    return stageCard(distance, () => setShown(true));
  }, [waiting, staged, ref]);
  return open && shown;
}

const NoteCardBody = memo(function NoteCardBody({
  note,
  commands,
  notebookId,
  focusedPending,
  floating,
  selected: isSelected,
  selecting,
  merging,
  collapsedInView,
  startEditing,
  viewExpanded,
  editRequest,
  draggableHandle,
  listeners,
  variant,
  search,
  nudge,
}: {
  note: NoteView;
  commands: NoteCommands;
  notebookId: string;
  /** The keyboard queue's pending note. */
  focusedPending: boolean;
  /** This note is out in the floating card (floating-note-editor.tsx). */
  floating: boolean;
  /** Selected on the ticker. */
  selected: boolean;
  /** Some note is selected: every card shows its select circle. */
  selecting: boolean;
  /** The AI is writing the note that takes this one and the merged notes'
      place (the ticker's Merge with AI). The card blooms as the merge
      starts and settles as the text lands (globals.css .note-absorb /
      .note-merging / .note-merged). */
  merging: boolean;
  /** The notes view folds this note to one line. */
  collapsedInView: boolean;
  /** The note opens in its editor: the board's open note. */
  startEditing: boolean;
  /** The notes view shows every note whole (Expand all). */
  viewExpanded: boolean;
  /** Open the editor: the keyboard queue's `e`, or the floating card docking. */
  editRequest: { id: string; draft?: string } | null;
  draggableHandle: boolean;
  listeners: HandleProps["listeners"];
  variant: Variant;
  search?: string;
  nudge?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit, premium, shared, people } = useCollab();
  // The notes full page: an annotation reference opens the annotation beside
  // the note (annotation-side.tsx). Elsewhere it opens the reader.
  const annotationSide = useAnnotationSide();
  // A new Group by drew this card in place of one whose editor was open:
  // the editor goes on here, on its text (use-note-draft.ts carryNoteEditors).
  const [carried] = useState(() => (canEdit && !floating ? carriedNoteText(note.id) : undefined));
  // The board's open note opens in its editor (SPEC.md §6): the click on
  // its tile is the click into the note.
  const [opensEditing] = useState(() => startEditing && canEdit && !floating && note.status === "ACCEPTED");
  const [editing, setEditing] = useState(carried !== undefined || opensEditing);
  // An open editor keeps its note in a list a search filters (editing-notes.ts).
  useEffect(() => (editing ? holdEditing(note.id) : undefined), [editing, note.id]);
  // A pending note's body opened whole in the tray, and whether its three
  // lines cut it (the fade then says there is more).
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  // The error under the header came from Done's save: it clears when the
  // words reach the server (the retry in use-outline.ts clears the draft).
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    if (!saveFailed) return;
    const onCleared = (e: Event) => {
      if ((e as CustomEvent<{ noteId?: unknown }>).detail?.noteId !== note.id) return;
      setSaveFailed(false);
      setDropError(null);
    };
    window.addEventListener(NOTE_DRAFT_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(NOTE_DRAFT_CLEARED_EVENT, onCleared);
  }, [saveFailed, note.id]);
  const [handledEdit, setHandledEdit] = useState<{ id: string } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const isCovered = useIsMergeTarget(note.id);
  const pending = note.status === "PENDING";
  const focused = pending && focusedPending;
  const tray = variant === "tray";
  const pane = variant === "pane";
  // The ticker: accepted notes can be selected for bulk delete, merge, pin, and compare.
  const selectable = note.status === "ACCEPTED" && canEdit && !pane;
  // The dragged card covers this one: the ring says a hold here merges them.
  const isMergeTarget = isCovered && note.status === "ACCEPTED";
  // The note's title and body (SPEC.md §6, lib/note-title.ts).
  const parts = useMemo(() => splitNote(note.content), [note.content]);
  // The search the note was found by: the note shows whole, and the words
  // the search found light up (lib/search-hits.ts).
  const searching = Boolean(search?.trim());
  const hit = searchHit(search);

  // An annotation dragged out of the Annotations tab, or off its card over the
  // article, lands here as an annotation reference at the end of the note
  // (lib/annotation-reference.ts), and it stays painted in the article
  // (SPEC.md §6). A highlight held in the reader's text lands as a quote at
  // the end of the note, its anchor a source (lib/card-drag.ts). A note the
  // reader cannot edit, and one not accepted yet, take no drop: the merge is
  // for the notes being kept.
  const takesDrop = canEdit && note.status === "ACCEPTED" && !floating;
  async function takeDrop(end: CardDragEndDetail) {
    if (!takesDrop) return;
    try {
      const { drag } = end;
      if (drag.kind === "quote") {
        if (!drag.quote) return;
        quoteLanded();
        await addQuote(drag.quote);
        return;
      }
      if (drag.kind === "annotation") {
        if (!drag.reference) return;
        const markdown = await referenceMarkdownForDrop(notebookId, drag.reference, t);
        // The quote it landed points back to the reader: the annotation's
        // anchors become sources of the note — in the same write as the
        // reference when the note is not open, so no tab closed between two
        // writes leaves the quote without them.
        if (drag.reference.quote && !editing) {
          await commands.appendAnnotation(note.id, markdown, drag.reference.annotationId);
          return;
        }
        await addToNote(markdown);
        if (drag.reference.quote) await commands.attachAnnotationSources(note.id, drag.reference.annotationId);
        return;
      }
      await commands.mergeNotes(note.id, drag.ids, "join");
    } catch (err) {
      setDropError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }
  const dropShown = useContext(CardDropShown);
  const cardDrop = useCardDropTarget(note.id, (end) => void takeDrop(end), takesDrop, dropShown);
  const [wasMerging, setWasMerging] = useState(false);
  const [merged, setMerged] = useState(false);
  if (merging !== wasMerging) {
    setWasMerging(merging);
    setMerged(!merging);
  }
  useEffect(() => {
    if (!merged) return;
    const timer = setTimeout(() => setMerged(false), 500);
    return () => clearTimeout(timer);
  }, [merged]);
  // This note took other notes in (a join): it blooms once as they land.
  const [absorbed, setAbsorbed] = useState(false);
  useEffect(() => {
    const onAbsorbed = (e: Event) => {
      if ((e as CustomEvent<{ noteId: string }>).detail.noteId === note.id) setAbsorbed(true);
    };
    window.addEventListener(NOTE_ABSORBED_EVENT, onAbsorbed);
    return () => window.removeEventListener(NOTE_ABSORBED_EVENT, onAbsorbed);
  }, [note.id]);
  useEffect(() => {
    if (!absorbed) return;
    const timer = setTimeout(() => setAbsorbed(false), 600);
    return () => clearTimeout(timer);
  }, [absorbed]);

  // Accepted notes collapse to one line; pending notes are read before they are
  // accepted, and a compare pane exists to show the note whole. A search
  // keeps a row a row: it shows the line the search found (matchLine).
  const foldable = note.status === "ACCEPTED" && !pane;
  const collapsed = !useStagedOpen(!(foldable && collapsedInView), viewExpanded, cardRef);
  // The collapsed row's line (SPEC.md §6): the note's title; without one,
  // the gist, its first words until the gist arrives. The floating
  // placeholder shows the same line.
  const preview = useMemo(() => markdownPreview(note.content), [note.content]);
  // An accepted note with no title of its own shows its gist as its title,
  // open as well as collapsed, so an open one asks for it too. Not while its
  // editor is open: every save is a new text, and each would ask.
  const written = useWrittenGist(
    note.id,
    note.gist,
    preview,
    !parts.title && !editing && (collapsed || floating || note.status === "ACCEPTED"),
  );
  const line = parts.title || written || clipWords(preview, GIST_MAX_CHARS);
  // The open note's title row: its own title, else its gist (gistAsTitle).
  // The gist is drawn there, never written into the note.
  const gistTitle = !parts.title && note.status === "ACCEPTED" ? gistAsTitle(written, preview) : "";
  const title = parts.title || gistTitle;
  // The title field of a note with no title of its own shows the gist the
  // editor opened on as its placeholder: a title typed there is the note's own.
  const [openedGist, setOpenedGist] = useState(gistTitle);
  if (gistTitle && gistTitle !== openedGist) setOpenedGist(gistTitle);
  // Under a search, the row shows the line that holds the first match,
  // with the match lit, in place of the title or the gist.
  const found = useMemo(() => (hit ? matchLine(note.content, hit) : null), [hit, note.content]);
  // The source the card jumps to: the reader opens on the document and
  // flashes the quote — the exact position the note came from.
  const jumpSource = note.sources.find((s) => !s.orphaned) ?? null;

  // A pending note in the tray shows three lines until the reader opens it
  // whole: a click on it, or the keyboard queue landing on it.
  const clamp = pending && tray && !focused && !whole && !searching && !collapsed;
  useLayoutEffect(() => {
    const el = bodyRef.current;
    setCut(clamp && el !== null && el.scrollHeight > el.clientHeight + 1);
  }, [clamp, note.content]);

  // A jump to this note (an issue card, the workspace's show-note choreography)
  // opens a collapsed note, so the jump lands on the note whole.
  useEffect(() => {
    if (!collapsed) return;
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<{ noteId: string }>).detail.noteId === note.id) commands.toggleCollapsed(note.id);
    };
    window.addEventListener("dissect:open-note", onOpen);
    return () => window.removeEventListener("dissect:open-note", onOpen);
  }, [collapsed, note.id, commands]);

  // Auto-save while the editor is open (SPEC.md §6); Cancel restores the
  // content from before this edit.
  const { draft, setDraft, cancel: cancelDraft, markSaved, confirmSaved, saveState, getOriginal } = useNoteDraft({
    noteId: note.id,
    original: note.content,
    initial: carried ?? (opensEditing ? editDraft(note.content) : note.content),
    active: editing,
    canEdit,
  });
  // The draft as the editor holds it: the title field and the body's editor
  // each edit their own part (note-title-field.tsx).
  const { parts: edit, setTitle: editTitle, setBody: editBody } = useNoteParts(draft, setDraft);

  // Keyboard queue: `e` on the focused pending note opens the editor; the
  // floating card docking reopens it on the card's draft. Adjust-during-render;
  // each request is a new object. An editor already open keeps its text: a
  // note kept as a new note asks its own card, whose editor holds every key
  // typed (use-outline.ts).
  if (editRequest && handledEdit !== editRequest) {
    setHandledEdit(editRequest);
    if (!floating && !editing) {
      setDraft(editRequest.draft ?? editDraft(note.content));
      setEditing(true);
    }
  }
  // Taken: the request goes, so this card drawn anew (a new Group by)
  // never opens it again on the text it carried then.
  useEffect(() => {
    if (handledEdit) commands.editTaken(handledEdit);
  }, [handledEdit, commands]);

  // The pending note the keys act on comes into view only when a key moved
  // there (j, k, Enter, Notes by a key): a press, an Accept with the mouse,
  // or the page opening leaves the page where the reader has it.
  useEffect(() => {
    if (focused && lastInputWasKey) cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);

  // The editor shows as much of the note as it can (SPEC.md §6): the card
  // grows with the text, capped at the height of the pane it scrolls in, and
  // past the cap the text scrolls inside the card while the bar and the
  // buttons stay. The pane is the tray's panel; on the notes full page it is
  // the window.
  const editCardRef = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!editing) return;
    const card = editCardRef.current;
    if (!card) return;
    const measure = () => {
      const pane = scrollPane(card);
      setLimit(pane ? pane.clientHeight - 8 : window.innerHeight - 48);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      setLimit(null);
    };
  }, [editing]);
  // Sized: the whole card comes into view.
  const sized = editing && limit !== null;
  useEffect(() => {
    if (sized) editCardRef.current?.scrollIntoView({ block: "nearest" });
  }, [sized]);

  // After the editor closes the focus goes to the note's chevron, not to
  // whatever control comes first in the card.
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    cardRef.current?.querySelector<HTMLElement>('[data-track="note-collapse"]')?.focus({ preventScroll: true });
  }, [editing]);

  // Sources a quote dropped into the open editor attached in this sitting:
  // Cancel takes the quote's words back out, so it gives them up too.
  const sitting = useRef<string[]>([]);

  // Cancel takes the words typed in this editor out of the note; words
  // another writer added meanwhile stay. The pill offers the typed words
  // back (SPEC.md §6).
  function cancel() {
    const typed = draft.trim();
    const back = cancelDraft();
    if (typed && typed !== back.trim()) commands.editCanceled(note.id, typed, back);
    refocus.current = true;
    setEditing(false);
    const ids = sitting.current;
    sitting.current = [];
    if (ids.length > 0) void commands.dropSources(note.id, ids).catch(() => {});
  }

  // Done closes the editor; the content is already saved by then.
  async function done() {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === getOriginal()) {
      cancel();
      return;
    }
    markSaved(trimmed);
    refocus.current = true;
    setEditing(false);
    sitting.current = [];
    try {
      await commands.saveNote(note.id, trimmed);
      confirmSaved(trimmed);
    } catch (err) {
      // The words stay on the card, marked Not saved (use-outline.ts), and
      // the local draft keeps them for the next load.
      setDropError(err instanceof Error ? err.message : t("common.requestFailed"));
      setSaveFailed(true);
    }
  }

  function openEditor() {
    setDraft(editDraft(note.content));
    setEditing(true);
  }

  // An accepted note an editor opens is in its editor (SPEC.md §6): the
  // click that opens the row opens the editor, and the note leaves it only
  // when it collapses. A pending note and a compare pane keep Done and Cancel.
  const opensInEditor = canEdit && foldable && !merging;
  // Collapse: the words are saved, as Done saves them, and the note folds.
  function collapseEditor() {
    void done();
    if (!collapsedInView) commands.toggleCollapsed(note.id);
    focusInCard(note.id, "note-collapse");
  }
  // Delete from the open editor: the words typed are saved first, so Undo
  // brings back the note as it stood.
  // Escape and Cmd+Enter in the editor: the note collapses; a pending note
  // and a compare pane, which do not fold, close the editor as Done does.
  function closeEditor() {
    if (opensInEditor) collapseEditor();
    else void done();
  }
  async function removeNote() {
    focusNextCard(note.id, "note-collapse");
    if (editing) await done();
    commands.removeNotes([note.id]);
  }

  // An image or a link dropped on the note goes into the note (SPEC.md §6,
  // §16): into the draft while the editor is open, else added and saved.
  async function addToNote(markdown: string) {
    setDropError(null);
    if (editing) {
      const base = edit.body.replace(/\s+$/, "");
      editBody(base ? `${base}\n\n${markdown}\n` : `${markdown}\n`);
      return;
    }
    await commands.saveNote(note.id, appendToBody(note.content, markdown));
  }
  // A quote dropped on the note: into the draft while the editor is open,
  // its source attached at once; else its words and its source in one write.
  async function addQuote(drag: QuoteDrag) {
    setDropError(null);
    if (editing) {
      await addToNote(quoteMarkdown(drag.text));
      sitting.current.push(...(await commands.attachSource(note.id, drag)));
      return;
    }
    await commands.appendQuote(note.id, quoteMarkdown(drag.text), drag);
  }
  const noteDrop = useNoteDrop({
    premium,
    enabled: canEdit && !floating,
    t,
    onError: setDropError,
    onImages: (images) => addToNote(images.map((i) => imageMarkdown(i.id, i.name)).join("\n\n")),
    onLinks: (links) => addToNote(links.map(linkMarkdown).join("\n\n")),
    // A quote dropped on the card outside its editor: added at the end, its
    // source attached, so it points back (lib/quote-drag.ts). Inside the
    // editor the text takes the drop itself, at the caret.
    onQuote: async (drag) => {
      quoteLanded();
      await addQuote(drag);
    },
  });
  const dropRing = noteDrop.over ? " outline-2 outline-dashed outline-clay-400" : "";
  const dropTip =
    noteDrop.over === "images"
      ? t("panes.dropImageIntoNote")
      : noteDrop.over === "links"
        ? t("outline.dropLinkIntoNote")
        : noteDrop.over === "quote"
          ? t("outline.dropQuoteIntoNote")
          : undefined;

  // Who wrote the note, on a shared project (SPEC.md §12): every note says
  // it, one's own included, so a collaborator reads the author at a glance.
  const author = shared && note.createdById ? people[note.createdById] : undefined;

  // Jump to the source: the reader opens on the document and flashes the
  // quote — the link between note and quote works both ways.
  function jumpTo(source: SourceChip) {
    window.getSelection()?.removeAllRanges();
    router.push(`/n/${notebookId}?doc=${source.documentId}&src=${source.id}`);
    // Already on that document with ?src set: the push changes nothing, so
    // flash the mark directly.
    window.dispatchEvent(
      new CustomEvent("dissect:flash-source", { detail: { sourceId: source.id } }),
    );
  }

  // The highlighted part of an image or a page a source of the note is a
  // region on: the picture, and a press jumps to the region.
  const spotSources = note.sources.filter((s) => s.spot);
  const spots =
    spotSources.length > 0 ? (
      <div className="mt-1.5 flex shrink-0 flex-wrap gap-1.5" data-no-drag>
        {spotSources.map((s) => (
          <RegionSpot key={s.id} src={s.spot!} onJump={s.orphaned || !s.documentId ? undefined : () => jumpTo(s)} />
        ))}
      </div>
    ) : null;

  // Draggable mode: the board's listeners on the whole card, so a hold
  // anywhere picks the note up — while editing, a hold on the header row,
  // since the editor's fields, its bar, and its buttons keep their press.
  // Never while the AI is merging into it, never while it floats, and never
  // for a viewer.
  const draggable = draggableHandle && canEdit && !merging && !floating;
  const dragProps = draggable
    ? {
        ...(listeners ?? {}),
        // The browser's own drag of a link or a picture in the note would
        // take the hold.
        onDragStart: (e: React.DragEvent) => e.preventDefault(),
        style: { touchAction: "pan-y" as const },
      }
    : {};

  // The header row. Open, it holds the collapse chevron at the left; jump,
  // pin, select, and delete at the right. Collapsed, the row is its line:
  // the chevron and the title (or the gist) across the whole width, so the
  // reader reads as much of the title as fits. A click opens the note and a
  // hold drags it. The row keeps only what says a state or must be answered:
  // the author on a shared project, not saved, pinned, a pending note's
  // Accept and Reject, and the select circle once some note is selected.
  const row = collapsed && !editing;
  // The open note's controls are one size, 28px with a 16px mark, at one
  // gap; a row keeps its small ones.
  const big = "flex size-7 shrink-0 items-center justify-center rounded-full";
  const header = (
    <div className={`flex items-center ${row ? "min-h-[18px] gap-1.5" : "min-h-7 gap-2"}`}>
      {foldable && !merging && !row && (
        <button
          onClick={() => {
            if (editing) {
              collapseEditor();
              return;
            }
            commands.toggleCollapsed(note.id);
            // The row and the open header are two buttons: the focus stays
            // on the note, not on the page.
            focusInCard(note.id, "note-collapse");
          }}
          data-no-drag
          data-track="note-collapse"
          aria-expanded
          aria-label={t("outline.collapseNote")}
          data-tip={t("outline.collapseNote")}
          className={`-ml-1 ${big} text-sand-600 hover:bg-clay-100 hover:text-clay-800`}
        >
          <ChevronDownIcon size={16} />
        </button>
      )}
      {/* The AI is writing the note that takes this one and the merged notes'
          place (SPEC.md §6). It takes the row: the line is about to be
          rewritten, and every control here acts on a note still being
          written. */}
      {merging && (
        <ThinkingIndicator
          label={t("outline.merging")}
          className="min-w-0 flex-1 text-[11px]"
          onStop={() => commands.stopMerge(note.id)}
          stopTitle={t("outline.mergeStopTitle")}
        />
      )}
      {/* The line ends at the last whole word that fits (word-line.tsx). A
          press opens the note, in its editor for an editor (SPEC.md §6). */}
      {/* One control opens the row: its chevron and its line. */}
      {row && !merging && (
        <button
          onClick={() => {
            commands.toggleCollapsed(note.id);
            if (opensInEditor) {
              openEditor();
              return;
            }
            // The row and the open header are two buttons: the focus stays
            // on the note, not on the page.
            focusInCard(note.id, "note-collapse");
          }}
          data-track="note-collapse"
          aria-expanded={false}
          data-tip={t("outline.expandNote")}
          className={`note-merging-under flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] leading-[18px] hover:text-clay-800 ${
            parts.title || written ? "font-semibold text-ink" : "text-sand-800"
          }`}
        >
          {foldable && (
            <span aria-hidden className="-ml-0.5 flex size-[18px] shrink-0 items-center justify-center text-sand-400">
              <ChevronRightIcon size={11} />
            </span>
          )}
          <span className="min-w-0 flex-1">
            {found ? (
              <span className="block truncate">
                <Highlight text={found} needle={hit} />
              </span>
            ) : (
              <WordLine text={line} />
            )}
          </span>
        </button>
      )}
      {/* While a link is pending, the note can be its other end. */}
      {canEdit && !merging && !pending && <LinkHere notebookId={notebookId} noteId={note.id} />}
      {row && author && <PersonBadge person={author} size={14} />}
      <span className={`ml-auto flex shrink-0 items-center ${row ? "gap-1.5" : "gap-2"}`}>
        {/* The save state, while editing (SPEC.md §6). */}
        {editing && <SaveStateLabel state={saveState} />}
        {/* Saved offline, waiting for the queue (lib/offline/queued-notes.ts). */}
        {!editing && note.queued && <SaveStateLabel state="offline" compact={collapsed} />}
        {/* Words a local draft keeps that no save has landed (use-outline.ts). */}
        {!editing && !note.queued && note.unsaved && (
          <SaveStateLabel state="failed" compact={collapsed} tip={canEdit ? undefined : t("common.notSavedNoEdit")} />
        )}
        {jumpSource && !merging && !row && (
          <button
            onClick={() => jumpTo(jumpSource)}
            data-no-drag
            data-track="note-jump"
            aria-label={t("panels.jumpToAnchor")}
            data-tip={t("panels.jumpToAnchor")}
            className={`${big} text-sand-700 hover:bg-clay-100 hover:text-clay-800`}
          >
            <LocateIcon size={16} />
          </button>
        )}
        {/* The pin (SPEC.md §6): on every accepted note; a pinned note
            stands first in its section. */}
        {!pending && !merging && !note.queued && (
          <PinButton
            pinned={note.pinned}
            canEdit={canEdit}
            onChange={(pinned) => void commands.setPinned(note.id, pinned)}
            track="note"
            size={row ? 13 : 16}
            className={row ? TOUCH_HIT : `size-7! ${note.pinned ? "" : "text-sand-700!"}`}
          />
        )}
        {/* A pending note's Accept and Reject sit in its header row (SPEC.md
            §6); Enter and Backspace do the same from the keyboard queue. */}
        {pending && canEdit && !editing && (
          <>
            <button
              onClick={() => {
                // The focus goes on to the next pending note's Accept.
                focusNextCard(note.id, "note-accept");
                void commands.acceptNote(note.id);
              }}
              data-track="note-accept"
              className={`rounded-full bg-sage-600 px-2.5 py-1 text-[11.5px] leading-none font-semibold text-sage-fg hover:bg-sage-700 ${TOUCH_HIT}`}
              data-tip={t("outline.acceptTitle")}
            >
              {t("common.accept")}
            </button>
            <button
              onClick={() => {
                focusNextCard(note.id, "note-reject");
                void commands.rejectNote(note.id);
              }}
              data-track="note-reject"
              aria-label={t("common.reject")}
              className={`flex size-6 items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:ml-1 ${TOUCH_HIT}`}
              data-tip={t("outline.rejectTitle")}
            >
              ✕
            </button>
          </>
        )}
        {selectable && !merging && (!row || isSelected || selecting) && (
          <button
            onClick={() => commands.toggleSelect(note.id)}
            data-no-drag
            data-track="note-select"
            role="checkbox"
            aria-checked={isSelected}
            aria-label={t("outline.selectNote")}
            data-tip={t(tray ? "outline.selectNoteTitle" : "outline.selectNoteTitleCompare")}
            className={row ? `flex h-[18px] w-[18px] items-center justify-center ${TOUCH_HIT}` : `group/select ${big}`}
          >
            <span
              className={`flex items-center justify-center rounded-full border transition-colors ${row ? "size-[18px]" : "size-5 border-[1.5px]"} ${
                isSelected
                  ? "border-clay bg-clay text-clay-fg"
                  : row
                    ? "border-sand-400 bg-card text-transparent opacity-50 hover:border-clay-500 hover:opacity-100"
                    : "border-sand-600 bg-card text-transparent group-hover/select:border-clay-500"
              }`}
            >
              <TickIcon />
            </span>
          </button>
        )}
        {/* Delete: the red ✕ at the top right of the open note. No confirm:
            the note leaves at once, and the Undo pill offers it back
            (SPEC.md §6). */}
        {canEdit && !row && !merging && !pending && (
          <button
            onClick={() => void removeNote()}
            data-no-drag
            data-track="note-delete"
            aria-label={t("common.delete")}
            data-tip={t("common.delete")}
            className={`${big} text-red-500 transition-colors hover:bg-red-50 hover:text-red-700`}
          >
            <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </span>
    </div>
  );

  // The link button at the card's top left corner, on hover (SPEC.md §13):
  // the note becomes a pending link's first end.
  const linkButton =
    canEdit && !pending && !merging && !pane && !note.queued ? (
      <NoteLinkButton notebookId={notebookId} noteId={note.id} words={clipWords(line, 80)} />
    ) : null;

  if (floating) {
    return (
      <div
        data-note-id={note.id}
        data-note-status={note.status}
        className="rounded-2xl border border-dashed border-clay-300 bg-card/60 p-3.5 text-[13px]"
      >
        <div className="flex items-center gap-2">
          <span className="text-sand-600">{t("outline.floatingLabel")}</span>
          <button
            onClick={() => commands.dockNote(note.id, true)}
            data-track="note-dock"
            data-tip={t("outline.dockBackTitle")}
            className="ml-auto shrink-0 text-xs text-sand-600 hover:text-clay-700"
          >
            {t("outline.dockBack")}
          </button>
        </div>
        <p className={`mt-1 leading-[18px] ${parts.title ? "font-semibold text-ink" : "text-sand-500"}`}>
          <WordLine text={line} />
        </p>
      </div>
    );
  }

  if (editing) {
    // The editing card takes the same drops as the card at rest (SPEC.md
    // §6): an annotation or a quote lands in the draft (addToNote), a note
    // joins once the draft is saved (use-outline.ts mergeNotes). The ring
    // turns sage while a card is held over it. The same hold drags it, on
    // the header row.
    return (
      <div
        ref={editCardRef}
        data-note-id={note.id}
        data-note-status={note.status}
        data-note-editing=""
        data-note-drop-target={takesDrop ? note.id : undefined}
        {...noteDrop.handlers}
        {...dragProps}
        style={{
          ...(draggable ? { touchAction: "pan-y" as const } : {}),
          // The assistant reads the card's height (note-assistant.tsx).
          ...(limit !== null ? ({ maxHeight: limit, "--note-edit-limit": `${limit}px` } as React.CSSProperties) : {}),
        }}
        data-tip={
          dropTip ??
          (cardDrop.over
            ? t(
                cardDrop.drag?.kind === "annotation"
                  ? "outline.dropAnnotation"
                  : cardDrop.drag?.kind === "quote"
                    ? "outline.dropQuoteIntoNote"
                    : "outline.dropNote",
              )
            : isMergeTarget
              ? t("outline.holdToMerge")
              : undefined)
        }
        className={`group/edit relative flex flex-col pointer-coarse:has-[[data-note-assistant]]:overflow-y-auto ${pane ? "outline-2 -outline-offset-2" : "rounded-2xl bg-card shadow-soft outline-2 -outline-offset-2"} ${
          cardDrop.over || isMergeTarget ? "outline-sage-500" : note.pinned ? "outline-clay" : "outline-clay-400"
        } ${PADDING[variant]}${dropRing}`}
      >
        {linkButton}
        {header}
        {dropError && <p className="mt-1 text-[11px] text-red-500">{dropError}</p>}
        {noteDrop.reading && <p className="mt-1 text-[11px] text-sand-600">{t("api.imageReading", { name: noteDrop.reading })}</p>}
        {/* The bar, then the title field, then the body (SPEC.md §6). On a
            touch screen with the note's assistant open, the card scrolls as
            one column and nothing shrinks under its words, so the
            assistant never lies over the note; the assistant takes at most
            the card's lower half (note-assistant.tsx). */}
        <NoteEditor
          className="mt-2 min-h-0 flex-1 pointer-coarse:group-has-[[data-note-assistant]]/edit:shrink-0"
          value={edit.body}
          onChange={editBody}
          onKeyDown={(e) => {
            if (isImeKey(e)) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) closeEditor();
            // Escape closes the editor keeping the words, as Done does.
            if (e.key === "Escape") closeEditor();
          }}
          onQuoteDrop={(drag) =>
            commands.attachSource(note.id, drag).then((ids) => {
              sitting.current.push(...ids);
            })
          }
          title={
            <NoteTitleField
              value={edit.title}
              onChange={editTitle}
              onEnter={() => focusBodyEditor(editCardRef.current)}
              onEscape={closeEditor}
              placeholder={openedGist || undefined}
              className="shrink-0"
            />
          }
        />
        {/* The note's assistant (SPEC.md §6) at the row's end; opened, its
            panel takes a row of its own, and a change it proposes lands in
            the draft on Apply. A note that does not fold — a pending note,
            a compare pane — keeps Cancel beside Done: no collapse closes its
            editor. */}
        <div className="mt-2 flex shrink-0 flex-wrap items-center gap-2">
          {/* Done on a note that folds: the words are saved and the note
              collapses, as the chevron does. */}
          <button
            data-no-drag
            onClick={() => (opensInEditor ? collapseEditor() : void done())}
            data-track="note-save"
            className="rounded-full bg-sage-600 px-3.5 py-1 text-xs font-semibold text-sage-fg hover:bg-sage-700"
          >
            {t("common.done")}
          </button>
          {!opensInEditor && (
            <>
              <button
                data-no-drag
                onClick={cancel}
                data-track="note-cancel"
                className="rounded-full border border-line px-3 py-1 text-xs text-sand-700 hover:bg-clay-100 hover:text-clay-800"
              >
                {t("common.cancel")}
              </button>
            </>
          )}
          {canEdit && (
            <NoteAssistant
              notebookId={notebookId}
              noteId={note.id}
              draft={draft}
              onApply={(next, quotes) => {
                setDraft(next);
                // The change's new quotes become sources of the note, as a
                // quote dropped into the open editor does (takeQuote).
                for (const quote of quotes ?? []) {
                  void commands
                    .attachSource(note.id, quote)
                    .then((ids) => sitting.current.push(...ids))
                    .catch(() => {});
                }
              }}
              className="ml-auto [&.flex-col]:mt-0.5 [&.flex-col]:basis-full"
            />
          )}
        </div>
        {/* The author and the replies stay under the open note: the editor
            is the open note for an editor. */}
        {spots}
        <NoteLinks links={note.links} className="mt-2 shrink-0" />
        {opensInEditor && (
          <div data-no-drag className="mt-1.5 shrink-0">
            {author && (
              <span className="inline-flex max-w-40 items-center gap-1 text-[11px] text-sand-600" data-tip={author.name}>
                <PersonBadge person={author} size={15} />
                <span className="truncate">{author.name}</span>
              </span>
            )}
            <ReplyThread target={{ noteId: note.id }} replies={note.replies} />
          </div>
        )}
      </div>
    );
  }

  // Pending notes are outlined when focused and dimmed when they are further down
  // the queue, so the one the keyboard acts on is unmistakable (design 1a).
  const surface = [
    "group/note relative",
    pane ? "" : "rounded-2xl bg-card shadow-soft",
    collapsed && tray ? ROW_PADDING : PADDING[variant],
    focused ? "outline-2 outline-clay-400" : "",
    pending && !focused ? (tray ? "opacity-82" : "opacity-85") : "",
    isMergeTarget ? "outline-2 outline-sage-500" : isSelected ? "outline-2 outline-clay-300" : "",
    merging ? "note-merging note-absorb" : "",
    absorbed ? "note-absorb note-merged" : merged ? "note-merged" : "",
    noteDrop.over ? "outline-2 outline-dashed outline-clay-400" : "",
    cardDrop.over ? "outline-2 outline-sage-500" : "",
    // A pinned note carries a border in the pin's own orange (SPEC.md §6);
    // every other outline above wins while it shows.
    note.pinned && !focused && !isMergeTarget && !isSelected && !noteDrop.over && !cardDrop.over
      ? "outline-2 -outline-offset-2 outline-clay"
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  // Double-click the card opens its editor (SPEC.md §6). Clicks on controls
  // and text selection inside fields stay theirs.
  function editOnDoubleClick(e: React.MouseEvent) {
    if ((e.target as Element).closest("button, a, textarea, input, select")) return;
    if (canEdit) openEditor();
  }
  // One click on the words of an open note opens its editor (SPEC.md §6): a
  // note shown whole by Expand all, a search, or a jump. A control, a link,
  // a checklist box, and a selection keep their click.
  function editOnClick(e: React.MouseEvent) {
    if (!opensInEditor || (e.target as Element).closest("button, a, textarea, input, select, [role=button]")) return;
    if (!window.getSelection()?.isCollapsed) return;
    openEditor();
  }

  // The body's line a checklist item is on, counted in the whole note: the
  // title and its blank line come before the body.
  const lineOffset = bodyLineOffset(note.content);

  return (
    <div
      ref={cardRef}
      data-note-id={note.id}
      data-note-status={note.status}
      data-note-drop-target={takesDrop ? note.id : undefined}
      // The onboarding nudges on the first note (components/nudges.tsx): a
      // ghost card slides onto the note below and joins it, then one slides
      // out of the tray onto the article.
      data-nudge={nudge && draggable ? "merge float" : undefined}
      onDoubleClick={editOnDoubleClick}
      onKeyDown={(e) => {
        // Alt+↑ and Alt+↓ move the note, as a hold does (use-outline.ts
        // nudgeNote); the focus stays on the control it was on.
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        const target = e.target as HTMLElement;
        if (target.closest("input, textarea, select, [contenteditable=true], [role=menu]")) return;
        // ↑ and ↓ on a note's control: the same control on the note above
        // or below, so the list reads by arrows, not by every control's Tab.
        if (!e.altKey) {
          if (e.shiftKey || e.metaKey || e.ctrlKey || target.tagName !== "BUTTON") return;
          const cards = [...document.querySelectorAll<HTMLElement>("[data-note-id]")].filter(
            (c) => c.offsetParent !== null && !c.closest("[inert]"),
          );
          const next = cards[cards.findIndex((c) => c.dataset.noteId === note.id) + (e.key === "ArrowUp" ? -1 : 1)];
          if (!next) return;
          e.preventDefault();
          const track = target.getAttribute("data-track");
          ((track && next.querySelector<HTMLElement>(`[data-track="${track}"]`)) || next.querySelector<HTMLElement>("button"))?.focus();
          return;
        }
        if (!canEdit || !draggable) return;
        e.preventDefault();
        const track = target.getAttribute("data-track");
        commands.nudgeNote(note.id, e.key === "ArrowUp" ? -1 : 1);
        requestAnimationFrame(() => {
          const card = document.querySelector<HTMLElement>(`[data-note-id="${note.id}"]`);
          const back = (track && card?.querySelector<HTMLElement>(`[data-track="${track}"]`)) || card?.querySelector<HTMLElement>("button");
          if (back && document.activeElement !== back) back.focus({ preventScroll: false });
        });
      }}
      {...noteDrop.handlers}
      {...dragProps}
      className={surface}
      data-tip={
        dropTip ??
        (cardDrop.over
          ? t(
              cardDrop.drag?.kind === "annotation"
                ? "outline.dropAnnotation"
                : cardDrop.drag?.kind === "quote"
                  ? "outline.dropQuoteIntoNote"
                  : "outline.dropNote",
            )
          : isMergeTarget
            ? t("outline.holdToMerge")
            : draggable
              ? t(tray ? "outline.holdToDrag" : "outline.holdToDragPage")
              : undefined)
      }
    >
      {linkButton}
      {header}
      {dropError && <p className="mt-1 text-[11px] text-red-500">{dropError}</p>}
      {noteDrop.reading && <p className="mt-1 text-[11px] text-sand-600">{t("api.imageReading", { name: noteDrop.reading })}</p>}

      {!collapsed && (
        <div
          ref={bodyRef}
          className={`note-body mt-1.5${clamp ? " max-h-[4.5em] cursor-pointer overflow-hidden" : ""}`}
          style={clamp && cut ? { maskImage: "linear-gradient(to bottom, black 55%, transparent)" } : undefined}
          onClick={clamp ? () => setWhole(true) : editOnClick}
          data-tip={clamp && cut ? t("outline.expandNote") : undefined}
        >
          {title && (
            <h3 className="note-title mb-1" data-gist-title={gistTitle ? "" : undefined} data-tip={gistTitle ? t("outline.gistTitleTip") : undefined}>
              <Highlight text={title} needle={hit} />
            </h3>
          )}
          {/* A checklist item's box ticks without opening the editor. A long
              body opens on a preview with More (long-body.tsx); a pending
              note in the tray keeps its own three lines. */}
          {parts.body.trim() !== "" && (
            <LongBody whole={Boolean(hit) || clamp}>
            <Markdown
              breaks
              highlight={hit}
              sources={note.sources}
              notebookId={notebookId}
              onAnnotationReference={
                annotationSide
                  ? (ref) => {
                      // The row pressed (it has the focus), else the note: the
                      // annotation opens level with it.
                      const pressed = document.activeElement;
                      const card = cardRef.current;
                      annotationSide.open({ ...ref, anchor: pressed && card?.contains(pressed) ? pressed : card });
                    }
                  : undefined
              }
              onToggleTask={
                canEdit
                  ? (line, checked) =>
                      void commands.saveNote(note.id, setTaskChecked(note.content, line + lineOffset, checked))
                  : undefined
              }
            >
              {parts.body}
            </Markdown>
            </LongBody>
          )}
          {spots}
          <NoteLinks links={note.links} className="mt-1.5" />
          {author && (
            <div className="mt-1.5">
              <span className="inline-flex max-w-40 items-center gap-1 text-[11px] text-sand-600" data-tip={author.name}>
                <PersonBadge person={author} size={15} />
                <span className="truncate">{author.name}</span>
              </span>
            </div>
          )}
          <ReplyThread target={{ noteId: note.id }} replies={note.replies} />
        </div>
      )}
    </div>
  );
});
