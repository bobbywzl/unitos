"use client";

import type { Editor } from "@tiptap/core";
import { stripBlockTags } from "@/lib/block-tags";
import { stripCiteTags } from "@/lib/cite-tags";
import { useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { api } from "@/lib/api";
import { useRouter } from "@/lib/held-router";
import { askSimilarLinks } from "@/lib/links/similar-ask";
import { formatKind, type BlockKind, type FormatKind } from "@/lib/block-kind";
import { defineKey, defineWord, definableSelection } from "@/lib/define";
import { useStitchLinksShown } from "@/lib/links/stitch-links-shown";
import { MARK_SWEPT_EVENT, type MarkSweptDetail } from "@/lib/mark-sweep";
import {
  ACCOUNT_SAVE_MAX_MS,
  ACCOUNT_SAVE_SETTLE_MS,
  applyReadingPosition,
  atReadingPosition,
  chooseReadingPosition,
  LEFT_OFF_MIN_SHARE,
  parseReadingPosition,
  POSITION_HOLD_MS,
  READING_LINE_PX,
  readingPositionKey,
  readingPositionScroll,
  readReadingPosition,
  type BlockPosition,
  type ReadingPosition,
} from "@/lib/reading-position";
import { ACCOUNT_HEADER } from "@/lib/constants";
import { tabAccount } from "@/lib/tab-account";
import type { SourceInput } from "@/lib/anchors/input";
import { anchorableOffset, anchorablePieces, anchorableText } from "@/lib/anchors/dom";
import {
  parseSimplified,
  splitSentences,
  stripSimplifyMarkers,
  type SentenceSpan,
  type SimplifiedSentence,
} from "@/lib/sentences";
import type {
  AnnotationItem,
  AssistantAction,
  AssistantPlan,
  Distillation,
  DistillationView,
  ExtractionView,
  NoteView,
  ReplyView,
  SectionView,
} from "@/lib/types";
import type { DocumentReference } from "@/lib/parse/types";
import { splitStreamError, splitStreamNote } from "@/lib/derive/config";
import { readStaged } from "@/lib/derive/stages";
import { advanceIngestSteps, initialIngestSteps, type IngestStep } from "@/components/reader/ingest-progress";
import {
  type ChatTurn,
  type ConversationLog,
  parseTranscript,
  type ToolKind,
} from "@/lib/conversation";
import { TranslationBar } from "@/components/reader/translation-bar";
import type { TextStyle, ToggleStyle } from "@/lib/text-style";
import { findWeblinks } from "@/lib/weblinks";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { isHeicFile } from "@/lib/image-jpeg";
import { speakText } from "@/lib/voice/browser-voice";
import { fetchSpeech, pcmRate, PcmVoice, voiceContext } from "@/lib/voice/pcm";
import { imageFigureHtml, isImageFile } from "@/lib/images";
import { markdownStyleKey } from "@/lib/markdown-style";
import { reportError } from "@/lib/error-log";
import { isOffline, refreshWhenOnline } from "@/lib/offline/queue";
import { REPLICA_NOTICE_EVENT, REPLICA_SAVE_EVENT, type ReplicaNotice, type ReplicaSave } from "@/components/reader/replica-edit";
import { addEscapeSource, nextLayerSeq } from "@/lib/escape-layers";
import { rememberCollapsedDocument } from "@/lib/collapse-memory";
import { parseYouTubeId, youtubeWatchUrl } from "@/lib/video/youtube";
import type { TFunc, TKey } from "@/lib/i18n/dictionaries";
import {
  ANSWER_MARK,
  AnswerTint,
  AnswerToolbar,
  CommentBox,
  CommentsPointer,
  QuoteChip,
  quoteMessage,
  shownComments,
  SideChatChips,
  SideChatHeader,
  useAnswerSelection,
  type AnswerComment,
} from "@/components/assistant/answer-tools";
import { changeWindow } from "@/lib/assistant/diff-window";
import { useThinking } from "@/components/assistant/thinking-chips";
import { useWeb } from "@/components/assistant/web-chip";
import { SaveAsNote } from "@/components/assistant/save-as-note";
import { QueuedList, queuedKey, type QueuedText } from "@/components/assistant/queued-list";
import { useLang, useT } from "@/components/lang-provider";
import { clipWords, markdownPreview } from "@/lib/markdown-preview";
import { noteTitle } from "@/lib/note-title";
import { useCardDropOpen } from "@/components/outline/use-card-drop";
import {
  ChevronDownIcon,
  CheckIcon,
  CollapseIcon,
  ContentsIcon,
  CommentIcon,
  DefineIcon,
  ExpandIcon,
  TrashIcon,
  ExtractIcon,
  LinkIcon,
  NotesIcon,
  QuestionIcon,
  QuoteIcon,
  ChartIcon,
  RegenerateIcon,
  VisualizeIcon,
  SparkleIcon,
  SpinnerIcon,
  StopIcon,
  SummaryIcon,
  UnlinkIcon,
  VolumeIcon,
  PlayIcon,
  PauseIcon,
  PlusIcon,
} from "@/components/icons";
import { Markdown } from "@/components/markdown";
import { RatingButtons } from "@/components/rating-buttons";
import { Collapse, Presence } from "@/components/presence";
import { StopPill, ThinkingIndicator } from "@/components/thinking";
import { type BlockData, type Highlight, ToolSymbol } from "@/components/reader/block-view";
import { useUnderDocsHeader } from "@/components/reader/under-docs-header";
import { FingerSelect } from "@/components/reader/finger-select";
import { JottingLayer } from "@/components/reader/jotting-layer";
import { fetchSpeakerVoices, hasReadableBlocks, ReadAloudMark, ReadAloudSpeed, useReadAloud } from "@/components/reader/read-aloud";
import { setAudioSpeed, subscribeVoiceSpeed } from "@/lib/voice/speed";
import { piecesFromWord, ReadAloudPick } from "@/components/reader/read-aloud-pick";
import { ArticleErrors } from "@/components/reader/article-errors";
import { Bibliography, referenceCard, setReferenceCards } from "@/components/reader/bibliography";
import type { ConversionInfo } from "@/components/reader/conversion-strip";
import { HIGHLIGHT_HUES, HUE_DOT, HUE_KEY } from "@/components/reader/hues";
import { HueLabelBox, hueLabelWanted, type HueLabelAsk } from "@/components/panels/hue-label";
import { useAnnotationSections } from "@/lib/annotations/sections-store";
import type { PageMark } from "@/components/reader/page-block";
import type { PageSize } from "@/lib/handwritten/pages";
import { useCollab } from "@/components/collab/collab-context";
import { TierMark } from "@/components/tier-mark";
import { QUOTE_LANDED_EVENT, useNoteDrop, type DroppedImage } from "@/components/use-note-drop";
import { AuthorChip } from "@/components/collab/person-badge";
import { ConversationView } from "@/components/reader/conversation-view";
import { DistillPage } from "@/components/reader/distill-page";
import { ContentsMenu } from "@/components/reader/contents-menu";
import { DocumentActionsSlot } from "@/components/reader/document-actions";
import { TOP_ROW, TopMenuRows } from "@/components/reader/top-menu";
import { NotePicker } from "@/components/reader/note-picker";
import { PANE_HEADER } from "@/components/reader/reader-panes";
import type { FigureRenderInfo } from "@/components/reader/figure-capture";
import { Reader, type TranscriptVariant } from "@/components/reader/reader";
import { readOpenCards, readOpenExtract, writeOpenCards, writeOpenExtract, type OpenCardKind, type OpenCards } from "@/lib/open-cards";
import { focusQuietly } from "@/lib/quiet-focus";
import { quoteMarkdown, setQuoteDragImage, writeQuoteDrag, type QuoteDrag } from "@/lib/quote-drag";
import { blockIdOfKey, coreKey, isCoreKey } from "@/lib/anchors/core-key";
import { MAX_SEGMENTS } from "@/lib/anchors/passage-limit";
import { collapseUnits } from "@/lib/collapse-units";
import { deriveBlocks } from "@/lib/docs/blocks";
import { coreHiding } from "@/components/docs/layer/core-slot";
import { announceCollapseView } from "@/components/panels/layer-switch";
import { startCardDrag } from "@/lib/card-drag";
import { ReplyThread } from "@/components/collab/reply-thread";
import { HOLD_TOLERANCE_PX, TOUCH_HOLD_MS, pointsAtText, skipsDrag, stopClickAfterDrag, watchHold } from "@/lib/hold-drag";
import {
  ANNOTATION_PARAM,
  annotationReferenceHref,
  referenceContent,
  referenceWords,
  type AnnotationReference,
} from "@/lib/annotation-reference";
import { ANNOTATION_KIND_KEY, annotationKindColor, LINK_KIND_VAR } from "@/lib/annotations/kind";
import { linkOrigin, type LinkOrigin } from "@/lib/link-origin";
import { LINK_NOTE_PARAM, type LinkEndNote } from "@/lib/links/end-note";
import { PENDING_LINK_EVENT, readPendingLink, storePendingLink } from "@/lib/links/pending";
import { LINK_PICK_EVENT, OPEN_GRAPH_EVENT, readLinkPick, storeLinkPick, type LinkPick } from "@/lib/links/pick";
import { NEW_GLOW_CLASS, NewPill, useNewFeature } from "@/components/new-feature";

import type { PageSetup, RichNode } from "@/lib/docs/schema";
import type { DocsMedia, Imported } from "@/components/docs/docs-editor";
import { pageCellSelection, pageEditorIn, pageSelectionOfRange, tabOpensToolbox, wordAtCaret } from "@/components/docs/layer/anchor";
import { CardColumn, CommentCard } from "@/components/docs/layer/comment-card";
import { resolveCommentWithUndo } from "@/lib/annotations/resolve";
import { COMMENTS_EVENT, flashInPage, PAGE_EDITED_EVENT, type CommentsView } from "@/components/docs/layer/events";
import { registerDocumentFlush } from "@/components/docs/layer/flush";
import { CLOSE_TOOLBAR_EVENT, DOCS_EVENT, fireDocs, type ModeRequest } from "@/components/docs/typing/events";
import { matchesCombo } from "@/components/docs/keys";
import {
  assistantAuthor,
  type ResolvedOp,
  type SuggestEvent,
  type SuggestResult,
} from "@/lib/docs/assistant-suggestions";
import type { SuggestCommand } from "@/lib/prompts/suggest";
import { readNdjson } from "@/lib/ndjson";
import { conflictLabels, saveNoteText } from "@/lib/notes/save-text";
import { reconcileNoteText } from "@/lib/notes/conflict";
import { deletedKey } from "@/lib/notes/undo-pill";
import { deleteWithUndo, resumeDeletes } from "@/lib/deferred-delete";
import { CardMore, type CardMoreItem } from "@/components/reader/card-more";
import { clearExtractDraft } from "@/components/reader/extract-draft";
import {
  cardCommentKey,
  caretToEnd,
  clearToolbarDraft,
  loadCardDraftBases,
  loadCardDrafts,
  onCardDraftsChange,
  readToolbarDraft,
  useToolbarDraft,
  useToolbarDraftRestore,
  writeCardDrafts,
  writeToolbarDraft,
} from "@/lib/toolbar-drafts";
import {
  publishSuggestRun,
  SUGGEST_EVENT,
  SuggestionRow,
  type SuggestRequest,
} from "@/components/assistant/suggestion-row";
import { publishFigureSuggestion, splitFigureSuggestions } from "@/components/reader/figure-suggestion";
import {
  belowSlot,
  marginPlace,
  pageGeometry,
  shownShift,
  slotAt,
  toolbarLeft,
  toolbarShift,
  type PageGeometry,
} from "@/components/docs/layer/margin";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";
import { KeptInput, KeptTextarea, type KeptFieldHandle } from "@/components/kept-field";
import { AnswerMarkdown } from "@/components/assistant/answer-markdown";
import { deleteConversationWithUndo } from "@/components/assistant/conversation-delete";
import { callFailure, callLine, failureLine, modelFetch, noReason } from "@/components/assistant/failure";
import { ACCEPT_CLASS, REJECT_CLASS, SEND_CLASS } from "@/components/assistant/decision-classes";

// One block's span of a selection (SPEC.md §5).
type Segment = Omit<SourceInput, "documentId">;
// A selection: the first block's span, plus every block's span when the
// selection crossed blocks (lib/anchors/passage.ts) — the first segment is
// the anchor itself. Every tool works on the whole passage; the routes take
// `segments` beside `anchor` and give the note one source per block.
type Anchor = Segment & { segments?: Segment[] };

/** The passage's segments: one per block, the anchor alone when the
    selection stayed in one block. */
function segmentsOf(anchor: Anchor): Segment[] {
  return anchor.segments && anchor.segments.length > 0 ? anchor.segments : [anchor];
}

/** Two selections over the same words: every block's span alike. */
function sameAnchor(a: Anchor, b: Anchor): boolean {
  const x = segmentsOf(a);
  const y = segmentsOf(b);
  return (
    x.length === y.length &&
    x.every(
      (s, i) =>
        s.blockId === y[i].blockId &&
        s.startOffset === y[i].startOffset &&
        s.endOffset === y[i].endOffset &&
        s.layer === y[i].layer,
    )
  );
}

/** The element that draws a block's words: a core key's core (SPEC.md §28),
    else the block's whole text. Null when those words are not drawn. */
function drawnBlock(container: HTMLElement, blockId: string): HTMLElement | null {
  const el = isCoreKey(blockId)
    ? container.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockIdOfKey(blockId))}"][data-collapsed]`)
    : container.querySelector<HTMLElement>(
        `[data-block-id="${CSS.escape(blockId)}"]:not([data-collapsed]), [data-edit-block="${CSS.escape(blockId)}"]`,
      );
  return el && el.getClientRects().length > 0 ? el : null;
}

/** Where a passage is drawn, in the container's coordinates: the top of its
    first line, the bottom of its last line, the left of its last line, and
    the bottom and height of the block that holds its last line. Null when
    no segment's block is drawn. */
function passageBox(
  container: HTMLElement,
  anchor: Anchor,
): { top: number; bottom: number; left: number; blockBottom: number; blockHeight: number; blockId: string } | null {
  const crect = container.getBoundingClientRect();
  const toY = (y: number) => y - crect.top + container.scrollTop;
  let top = Infinity;
  let bottom = -Infinity;
  let left = 0;
  let blockBottom = -Infinity;
  let blockHeight = 0;
  let blockId = "";
  for (const segment of segmentsOf(anchor)) {
    const el = drawnBlock(container, segment.blockId);
    if (!el) continue;
    const b = el.getBoundingClientRect();
    // The words' own line boxes when the text is walkable; else the block's box.
    let first = b.top;
    let last = b.bottom;
    let lastLeft = b.left;
    try {
      const pieces = anchorablePieces(el);
      const at = (offset: number, end: boolean) => {
        const piece = pieces.find((p) =>
          p.node && (end ? offset > p.start && offset <= p.start + p.text.length : offset >= p.start && offset < p.start + p.text.length),
        );
        return piece?.node ? { node: piece.node, offset: offset - piece.start } : null;
      };
      const from = at(segment.startOffset, false);
      const to = at(segment.endOffset, true);
      if (from && to) {
        const range = document.createRange();
        range.setStart(from.node, from.offset);
        range.setEnd(to.node, to.offset);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        if (rects.length > 0) {
          first = Math.min(...rects.map((r) => r.top));
          last = Math.max(...rects.map((r) => r.bottom));
          lastLeft = Math.min(...rects.filter((r) => r.bottom >= last - 1).map((r) => r.left));
        }
      }
    } catch {
      // The block's box stands in.
    }
    top = Math.min(top, toY(first));
    if (toY(last) >= bottom) {
      bottom = toY(last);
      left = lastLeft - crect.left;
      blockBottom = toY(b.bottom);
      blockHeight = b.height;
      blockId = segment.blockId;
    }
  }
  return Number.isFinite(top) ? { top, bottom, left, blockBottom, blockHeight, blockId } : null;
}

/** A block taller than a third of the pane — a slide, a sheet, a long
    table — holds a narrow reader's card under the marked line itself, over
    the block, at a card's width: under the whole block it would stand far
    from its words, or below the screen. */
function overBlock(box: { blockHeight: number }, paneHeight: number): boolean {
  return paneHeight > 0 && box.blockHeight > paneHeight / 3;
}

/** The narrow reader's card over a tall block: under its words' last line,
    from their left, at a card's width, inside the pane. On a phone, where
    the strip beside such a card holds no readable line, at the pane's width,
    as every other phone card. */
function dockUnderWords(wordsLeft: number, cw: number) {
  const width = cw - 16 - 300 < 160 ? cw - 16 : 300;
  const left = Math.max(8, Math.min(wordsLeft - 12, cw - width - 8));
  return { left, width };
}

/** A sheet's card (SPEC.md §6): of the two places beside the selected
    cells — right of the grid, level with the words, and under the words —
    the one that covers fewer of the grid's filled cells, a cell's text
    overflowing into the room beside it included. Null: not a sheet, no
    room right of the grid, or the place under the words covers fewer. */
function sheetCardSlot(
  container: HTMLElement,
  words: { top: number; bottom: number; left: number; blockId: string },
  cw: number,
  height: number,
): { left: number; top: number; width: number } | null {
  const el = drawnBlock(container, words.blockId);
  const grid = el?.classList.contains("reader-sheet") ? el.querySelector("table") : null;
  if (!el || !grid) return null;
  const crect = container.getBoundingClientRect();
  const toX = (x: number) => x - crect.left;
  const toY = (y: number) => y - crect.top + container.scrollTop;
  const width = 300;
  const right = { left: toX(grid.getBoundingClientRect().right) + 12, top: words.top, width };
  if (right.left + width > cw - 8) return null;
  const under = { ...dockUnderWords(words.left, cw), top: words.bottom + 8 };
  const boxes: DOMRect[] = [];
  const range = document.createRange();
  for (const cell of el.querySelectorAll("td, th")) {
    if (!cell.textContent?.trim()) continue;
    range.selectNodeContents(cell);
    boxes.push(range.getBoundingClientRect());
  }
  const covered = (slot: { left: number; top: number; width: number }) =>
    boxes.filter(
      (b) =>
        toX(b.right) > slot.left &&
        toX(b.left) < slot.left + slot.width &&
        toY(b.bottom) > slot.top &&
        toY(b.top) < slot.top + height,
    ).length;
  return covered(right) <= covered(under) ? right : null;
}

/** The passage's text: the segments' quotes, one paragraph each. */
function passageText(anchor: Anchor): string {
  return segmentsOf(anchor)
    .map((s) => s.quotedText)
    .join("\n\n");
}

// The source id of the mark on the words the assistant is answering on
// while its toolbar is closed: a click on the mark opens the toolbar again.
const ASSISTANT_RUN_SOURCE = "assistant-run";

type Popover = {
  anchor: Anchor;
  x: number;
  y: number;
  yTop: number;
  textLeft: number;
  truncated: boolean; // the selection crossed an equation or a page, which the passage leaves out
  figure?: boolean; // opened by the hold-and-circle gesture on a figure, equation, or table: the anchor is the whole block
  term?: boolean; // opened by clicking a key term; Extract leads, recommended
  page?: { geo: PageGeometry }; // the page editor's page as the toolbar opened (SPEC.md §29)
  // Placement, by proximity to open tool blocks: right of the text first, then
  // left, then directly below the highlighted text. Bases are container coords.
  side: "right" | "left" | "below";
  rightBase: number;
  cw: number;
  // Container coords of the top of the words' first line. A toolbox under
  // the words with no room below them goes above them (above), its bottom
  // over this line.
  wordsTop?: number;
  above?: boolean;
};

// Where the browser's own editing commands belong: a text box, or any
// editable the reader is typing in. Copy, undo, and redo leave these alone —
// the field undoes its own typing, the article's history answers everywhere
// else.
function isTextEntry(el: HTMLElement): boolean {
  return (
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable
  );
}

// Without Shift, these keys drop a selection made with the keyboard.
/** A call that needs a model, outside api() (a stream, or a call that
    must not count in the save indicator). Offline it fails at once with the
    plain message (SPEC.md §17), as api() does, and a request the network
    drops while offline says the same; online, a dropped request or a server
    failure reads as the assistant's one failure line (failure.ts). */
async function fetchWithModel(path: string, init: RequestInit, offlineMessage: string, t: TFunc): Promise<Response> {
  if (isOffline()) throw new Error(offlineMessage);
  try {
    return await modelFetch(path, init, t);
  } catch (err) {
    if (!init.signal?.aborted && isOffline()) throw new Error(offlineMessage);
    throw err;
  }
}

/** Whether the browser is online, as React state. */
function subscribeOnline(listener: () => void): () => void {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

// How long a reading position waits for the page editor's words to come
// (its code loads on demand; a long import takes a while to stand).
const PAGE_WAIT_MS = 30_000;

/** The mark a source paints on: its own, or, on stacked words, the mark
    whose words it shares (block-view.tsx data-source-ids). */
function markOfSource(root: ParentNode, sourceId: string): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`[data-source-id="${sourceId}"]`) ??
    root.querySelector<HTMLElement>(`[data-source-ids~="${sourceId}"]`)
  );
}

// A jump flashes the mark or the block it lands on; the page editor paints it.
function flashElement(el: HTMLElement) {
  if (flashInPage(el)) return;
  el.classList.add("anchor-flash");
  setTimeout(() => el.classList.remove("anchor-flash"), 2000);
}

// A jump to words in a collapsed unit (SPEC.md §28) reads the unit whole
// first, as the unit's own button does; the rest of the article stays as it
// is. True while the words of any of the blocks are hidden: the jump looks
// again once they are drawn.
function wordsHidden(pane: Element, blockIds: string[], readWhole: (unitId: string) => void): boolean {
  let hidden = false;
  for (const blockId of blockIds) {
    const unitId = coreHiding(pane, blockId)?.dataset.blockId;
    if (!unitId) continue;
    readWhole(unitId);
    hidden = true;
  }
  return hidden;
}

// A block's words in the pane, never the core drawn in their place.
function wordsOf(pane: Element, blockId: string): HTMLElement | null {
  const id = CSS.escape(blockId);
  return pane.querySelector<HTMLElement>(`[data-block-id="${id}"]:not([data-collapsed]), [data-edit-block="${id}"]`);
}

// The rows of a unit (lib/collapse-units.ts): a block document's unit is its
// block; the page's is read from its text, null until the page stands.
function unitRows(pane: Element | null, unitId: string, richText: boolean): string[] | null {
  if (!richText) return [unitId];
  const doc = pageEditorIn(pane)?.state.doc.toJSON() as RichNode | undefined;
  if (!doc) return null;
  return collapseUnits(deriveBlocks(doc), doc).find((u) => u.id === unitId)?.rows ?? [unitId];
}

// Collapse is remembered per document in this browser (SPEC.md §28).
function collapseRemembered(storeKey: string): boolean {
  try {
    return localStorage.getItem(storeKey) === "on";
  } catch {
    return false;
  }
}

// The layer the reader's tools sit on, over the article: the toolbar a
// selection opens, and every card it opens. Above the floating note card
// (z-30) — the tools are what the reader just asked for, and a note card left
// over the article must never cover them — and below the surfaces that take
// the whole window (z-50: the dialogs, the graph, the distilled page).
const TOOL_LAYER = "z-40";
// The selection toolbox is the newest layer whenever it is open: it stands
// over the cards, so a card under it never hides a row the reader is about
// to press (the narrow reader puts cards in the text, under the words).
const TOOLBOX_LAYER = "z-[41]";

// The keyboard and the layers (SPEC.md §6): the box of each card a key can
// open, what in it can take the focus, and how long after a key press an
// opening or a closing counts as the key's.
const CARD_OF_LAYER: Record<string, string> = {
  explain: '[data-side-card="explain"]',
  simplify: '[data-side-card="simplify"]',
  assistant: '[data-side-card="assistant"]',
  comment: '[data-side-card="comment"]',
  link: '[data-side-card="link"]',
  annotation: "[data-annotation-card]",
  extract: "[data-extract-card]",
  chooser: "[data-stack-chooser]",
};
const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const KEY_FOCUS_MS = 2000;

// One toolbar per content kind (SPEC.md §6). The popover shows the tools of
// the kind under the selection and nothing else: a tool missing from a
// kind's list is not offered there. The first tool of a kind after the
// assistant is its lead tool and reads as recommended. Define comes before
// the assistant, and only on a selection of one word (offersDefine): the
// first row, right under the highlight colors.
type ContentKind = "text" | "figure" | "equation";
type Tool =
  | "define"
  | "assistant"
  | "analyze"
  | "explain"
  | "simplify"
  | "visualize"
  | "comment"
  | "link"
  | "highlight"
  | "addToNotes"
  | "readAloud";

const TOOLBARS: Record<ContentKind, readonly Tool[]> = {
  text: ["define", "assistant", "explain", "simplify", "visualize", "comment", "link", "highlight", "addToNotes", "readAloud"],
  figure: ["define", "assistant", "analyze", "explain", "comment", "link", "highlight", "addToNotes"],
  equation: ["assistant", "explain", "visualize", "comment", "link", "highlight", "addToNotes"],
};

// The blocks the hold-and-circle gesture opens a toolbar on, whole. A table
// is text (SPEC.md §6): its cells are rendered text, selected like any.
const CIRCLED_TYPES = new Set(["FIGURE", "EQUATION"]);

// A document with one of these blocks takes no new block, a dropped image's
// figure included (lib/block-takes.ts): slides, sheets, a video's or an
// audio's document.
const NO_NEW_BLOCKS = new Set(["SLIDE", "SHEET", "VIDEO", "TRANSCRIPT"]);

// The reader pane the last press on the page landed in, or null: a press
// outside every pane. Ctrl/Cmd+A with no pane pressed or focused selects
// the first pane's article (onSelectAll).
let lastPressedPane: Element | null = null;

/** The replies under an annotation (SPEC.md §6): the thread the page
    editor's comment card and the Annotations tab show, so the card that
    deletes the annotation shows what goes with it. Drawn once there is a
    reply: a card with none keeps its shape. */
function CardReplies({ noteId }: { noteId: string }) {
  const [replies, setReplies] = useState<ReplyView[]>([]);
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/replies?noteId=${encodeURIComponent(noteId)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ replies: ReplyView[] }>) : null))
      .then((thread) => {
        if (!cancelled && thread) setReplies(thread.replies);
      })
      .catch(() => {
        // Offline: the card shows the annotation alone.
      });
    return () => {
      cancelled = true;
    };
  }, [noteId, loads]);
  if (replies.length === 0) return null;
  return (
    <div className="mt-2 min-h-0 overflow-y-auto">
      <ReplyThread target={{ noteId }} replies={replies} onChange={() => setLoads((n) => n + 1)} />
    </div>
  );
}

function contentKindOf(type: string | undefined): ContentKind {
  if (type === "FIGURE") return "figure";
  if (type === "EQUATION") return "equation";
  return "text";
}

/** Whether the popover offers Define: one whole word selected in one block,
    never a piece of a word, a phrase, words across two table cells, or
    Chinese text (lib/define.ts). Never on the hold-and-circle gesture, whose
    anchor is the whole block. */
function offersDefine(popover: Popover): boolean {
  const { quotedText, prefix, suffix } = popover.anchor;
  return !popover.figure && segmentsOf(popover.anchor).length === 1 && definableSelection(quotedText, prefix, suffix);
}

// Define's output for one popover (SPEC.md §6): the meaning of the selected
// word, shown under the Define row. glossary: the glossary's definition of
// a key term, read with no model call.
type Definition = {
  key: string;
  text: string;
  streaming: boolean;
  error: string | null;
  glossary: boolean;
};

const KIND_LABEL: Record<Exclude<ContentKind, "text">, TKey> = {
  figure: "reader.figureTools",
  equation: "reader.equationTools",
};

// A pending link (lib/links/pending.ts): the reader's own carries the whole
// selection anchor. noteId: the link started on an annotation or a note.
type PendingLink = { fromDocumentId: string; anchor: Anchor; noteId?: string };

const readStoredPendingLink = (notebookId: string) => readPendingLink<PendingLink>(notebookId);

// Hold the pointer on a figure and draw a small circle: the figure's tools open.
// Total turning angle ≥ 300° reads as a circle; a straight drag never does.
function circleSweepDegrees(points: { x: number; y: number }[]): number {
  let sweep = 0;
  let prev: { x: number; y: number } | null = null;
  let prevAngle: number | null = null;
  for (const point of points) {
    if (!prev) {
      prev = point;
      continue;
    }
    const dx = point.x - prev.x;
    const dy = point.y - prev.y;
    if (Math.hypot(dx, dy) < 3) continue;
    const angle = Math.atan2(dy, dx);
    if (prevAngle !== null) {
      let d = angle - prevAngle;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      sweep += d;
    }
    prevAngle = angle;
    prev = point;
  }
  return Math.abs((sweep * 180) / Math.PI);
}

// Live geometry of the open tool blocks, in container content coordinates.
// Measured from the DOM so dragged and resized cards count where they are.
type CardRect = { left: number; right: number; top: number; bottom: number };

function measureSideCards(container: HTMLElement | null, excludeKind?: string) {
  if (!container) {
    return { rects: [] as CardRect[], articleLeft: 0, articleRight: 0, wordsLeft: 0, wordsRight: 0, cw: 1200 };
  }
  const crect = container.getBoundingClientRect();
  const arect = container.querySelector("article")?.getBoundingClientRect();
  const cw = container.clientWidth;
  const articleLeft = arect ? arect.left - crect.left : cw;
  const articleRight = arect ? arect.right - crect.left : 0;
  // The words' edges: the article's box less its padding, where a toolbox
  // may still sit without covering a word.
  const article = container.querySelector("article");
  const pad = article ? getComputedStyle(article) : null;
  const wordsLeft = articleLeft + (pad ? parseFloat(pad.paddingLeft) || 0 : 0);
  const wordsRight = articleRight - (pad ? parseFloat(pad.paddingRight) || 0 : 0);
  const rects = [...container.querySelectorAll<HTMLElement>("[data-side-card]")]
    // A card still playing its exit (Presence) holds no place.
    .filter((el) => el.dataset.sideCard !== excludeKind && !el.closest(".presence-exit"))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left - crect.left,
        right: r.right - crect.left,
        top: r.top - crect.top + container.scrollTop,
        bottom: r.bottom - crect.top + container.scrollTop,
      };
    });
  return { rects, articleLeft, articleRight, wordsLeft, wordsRight, cw };
}

// The toolbox's height at rest, about: what a side must have clear of cards.
const TOOLBOX_ESTIMATE = 280;

/** The toolbox's side for words whose first line starts at `top` (container
    coords), in the block reader (SPEC.md §6): right of the words when that
    side is clear, else left, else directly below them. A side takes the
    toolbox only with the room for it beside the words: in a narrow pane (a
    split pane, a small window) the toolbox landed on the words it was opened
    for. The toolbox at rest is 176px with a 6px edge margin; pressed against
    the pane's edge it may ride over the words' box by a sliver (the last line
    rarely reaches the box's edge), never by more. */
function toolboxSide(container: HTMLElement, top: number): "right" | "left" | "below" {
  const { rects, articleLeft, articleRight, wordsLeft, wordsRight, cw } = measureSideCards(container);
  const articleMid = (articleLeft + articleRight) / 2;
  const POPOVER_ESTIMATE = TOOLBOX_ESTIMATE;
  const TOOLBOX_EDGE = 176 + 6;
  const SLIVER = 40;
  const roomRight = wordsRight - (cw - TOOLBOX_EDGE) <= SLIVER;
  const roomLeft = TOOLBOX_EDGE + 10 - wordsLeft <= SLIVER;
  if (roomRight && blocksOnSide(rects, articleMid, "right", top, POPOVER_ESTIMATE).length === 0) return "right";
  if (roomLeft && blocksOnSide(rects, articleMid, "left", top, POPOVER_ESTIMATE).length === 0) return "left";
  return "below";
}

function blocksOnSide(
  rects: CardRect[],
  articleMid: number,
  side: "right" | "left",
  top: number,
  height: number,
): CardRect[] {
  return rects.filter((r) => {
    const mid = (r.left + r.right) / 2;
    const onSide = side === "right" ? mid >= articleMid : mid < articleMid;
    return onSide && r.top < top + height && r.bottom > top;
  });
}

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);
// The lines of a new list the plan card shows.
const LIST_PREVIEW_LINES = 8;

// Format targets of a format_block action, shown in the plan card.
const FORMAT_KIND_KEY: Record<BlockKind, TKey> = {
  paragraph: "reader.kindParagraph",
  h1: "reader.kindH1",
  h2: "reader.kindH2",
  h3: "reader.kindH3",
  list: "reader.kindList",
  numbered: "reader.kindNumbered",
};

/** The concrete target of a plan action, shown before Apply so approval is
    informed: the quote, the section, the color — not just a label. */
function actionDetail(
  action: AssistantAction,
  blocks: BlockData[],
  documents: { id: string; title: string }[],
  t: TFunc,
): string | null {
  const blockText = (id: string) => blocks.find((b) => b.id === id)?.text ?? "";
  switch (action.type) {
    case "highlight":
      return `${t(HUE_KEY[action.color])} · “${clip(action.anchor.quotedText)}”`;
    case "comment":
    case "style":
      return `“${clip(action.anchor.quotedText)}”`;
    case "add_note": {
      const where = action.sectionTitle ?? t("reader.theSection");
      return t("reader.detailInto", { where, quote: clip(action.content) });
    }
    case "add_section":
      return `“${action.title}”`;
    case "edit_block": {
      // The change itself, with the words around it, so a change late in
      // a long paragraph reads in the card (lib/assistant/diff-window.ts).
      const window = changeWindow(blockText(action.blockId), action.newText);
      return t("reader.detailChange", { before: clip(window.before, 120), after: clip(window.after, 120) });
    }
    case "insert_paragraph": {
      const kind = action.kind && action.kind !== "paragraph" ? `${t(FORMAT_KIND_KEY[action.kind])} · ` : "";
      // A new list shows each of its lines, so the reader sees where every
      // point and every sentence goes before Apply.
      if (action.kind === "list" || action.kind === "numbered") {
        const lines = action.text.split("\n").map((line) => line.replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+/, "").trim()).filter(Boolean);
        const shown = lines.slice(0, LIST_PREVIEW_LINES).map((line, k) => `${action.kind === "numbered" ? `${k + 1}.` : "•"} ${clip(line, 120)}`);
        return [kind.replace(/ · $/, ""), ...shown, ...(lines.length > shown.length ? ["…"] : [])].join("\n");
      }
      return `${kind}“${clip(action.text)}”`;
    }
    case "remove_block":
      return `“${clip(blockText(action.blockId))}”`;
    case "link": {
      const target =
        action.href ?? documents.find((d) => d.id === action.toDocumentId)?.title ?? t("reader.aDocument");
      return `“${clip(action.anchor.quotedText, 60)}” → ${target}`;
    }
    case "format_block":
      return `“${clip(blockText(action.blockId), 60)}” → ${t(FORMAT_KIND_KEY[action.kind])}`;
    case "move_block":
      return action.afterBlockId === null
        ? t("reader.detailMoveStart", { what: clip(blockText(action.blockId), 50) })
        : t("reader.detailMoveAfter", { what: clip(blockText(action.blockId), 50), after: clip(blockText(action.afterBlockId), 50) });
    case "join_lines":
      return t("reader.detailJoinLines", { first: clip(blockText(action.blockId), 45), second: clip(blockText(action.nextBlockId), 45) });
    case "split_line":
      return t("reader.detailSplitLine", { before: clip(blockText(action.blockId).slice(0, action.offset).trim(), 45), after: clip(action.quote, 45) });
    case "set_speaker":
      return `“${clip(blockText(action.blockId), 60)}” → ${action.name}`;
    case "rename_speaker":
      return `${action.previousName} → ${action.name}`;
    case "create_document":
      return t("reader.detailDocument", { title: clip(action.title, 60), n: action.quotes.length, s: plural(action.quotes.length) });
    default:
      return null;
  }
}

const ACTION_LABEL_KEY: Record<AssistantAction["type"], TKey> = {
  edit_block: "reader.actionEdit",
  insert_paragraph: "reader.actionAddParagraph",
  remove_block: "reader.actionRemove",
  highlight: "reader.actionHighlight",
  comment: "reader.actionComment",
  add_note: "reader.actionNote",
  add_section: "reader.actionSection",
  link: "reader.actionLink",
  format_block: "reader.actionFormat",
  style: "reader.actionStyle",
  move_block: "reader.actionMove",
  suggest: "reader.actionSuggest",
  revise: "reader.actionRevise",
  join_lines: "reader.actionJoinLines",
  split_line: "reader.actionSplitLine",
  set_speaker: "reader.actionSetSpeaker",
  rename_speaker: "reader.actionRenameSpeaker",
  create_document: "reader.actionDocument",
};

// The assistant's commands on selected words (SPEC.md §29), in the chips'
// order: the name the act route takes, and the chip's label.
type Chip = { name: SuggestCommand; key: TKey };
const SUGGEST_CHIPS: Chip[] = [
  { name: "rephrase", key: "reader.commandRephrase" },
  { name: "shorten", key: "reader.commandShorten" },
  { name: "elaborate", key: "reader.commandElaborate" },
  { name: "formal", key: "reader.commandFormal" },
  { name: "casual", key: "reader.commandCasual" },
  { name: "bulleted", key: "reader.commandBulleted" },
  { name: "fix", key: "reader.commandFix" },
];
// The chips on an image (SPEC.md §7, words from a figure): in the bar and in
// the toolbox's Assistant box on a figure. Each sends its command as the
// reader's message and puts the words under the image as a suggestion; a
// typed question is answered in the chat.
const FIGURE_CHIPS: { label: TKey; command: TKey }[] = [
  { label: "reader.figureText", command: "reader.figureTextUnder" },
  { label: "reader.figureKeyPoints", command: "reader.figureKeyPointsUnder" },
];

// A tool's output continued into a conversation — Explain+, Simplify+,
// Analyze+, Visualize+ (SPEC.md §21). Continue opens the box; the turns
// persist on the tool's annotation (Note.conversation) and reopen with it.
// How far the left-off mark's ribbon reaches above its block (reader.tsx
// LeftOffMark): a block whose top is less than this under the pane's top
// edge would hide the mark.
const LEFT_OFF_RIBBON_PX = 16;

// The tinted words of the open toolbar (.selection-mark) as one range.
function tintRange(container: HTMLElement): Range | null {
  const marks = container.querySelectorAll(".selection-mark");
  if (marks.length === 0) return null;
  const last = marks[marks.length - 1];
  const range = document.createRange();
  range.setStart(marks[0], 0);
  range.setEnd(last, last.childNodes.length);
  return range;
}

type ToolChat = {
  conversation: ChatTurn[];
  chatOpen: boolean; // the box is open: Continue was pressed, or turns exist
  input: string;
  busy: boolean; // a turn is in flight
  queue: QueuedText[]; // messages sent while a turn runs; they go out in order (SPEC.md §7)
  // Why the last message did not go: a failed request, or offline. Its words
  // are back in the box (rule zero: nothing typed is lost).
  sendError?: string | null;
};
const NO_CHAT: ToolChat = { conversation: [], chatOpen: false, input: "", busy: false, queue: [], sendError: null };
// What Save as note sends for a tool's card (SPEC.md §7): the output and every
// turn of the conversation it continued into — the reader's messages as the
// question, the output and each answer as the answer.
const savedQuestion = (card: ToolChat) =>
  card.conversation.filter((turn) => turn.role === "user").map((turn) => turn.content).join("\n\n");
const savedAnswer = (output: string, card: ToolChat) =>
  [output, ...card.conversation.filter((turn) => turn.role === "assistant").map((turn) => turn.content)].join("\n\n");

// The card EXPLAIN and ANALYZE stream into (SPEC.md §4, §6): one card, the
// kind sets its title and glyph.
type ExplainBubble = ToolChat & {
  kind: "explain" | "analyze" | "visualize";
  left: number;
  top: number;
  width: number;
  side: "right" | "left"; // which article edge the card docks to
  text: string;
  streaming: boolean;
  error: string | null;
  // VISUALIZE only (SPEC.md §20): the model is not certain the picture would
  // be accurate, and this is why. The card asks the reader to confirm.
  unsure: string | null;
  anchor: Anchor | null; // the highlighted text this bubble explains
  noteId: string | null; // the persisted annotation; Delete removes it and its mark
  run?: number; // the run streaming into this card (toolRunsRef); none once reopened from a mark
  runError?: string | null; // a Regenerate that did not land: why, under the output that stands
  // VISUALIZE only: a Regenerate that came back unsure. Confirm under the
  // picture that stands draws the new one anyway (SPEC.md §20).
  runUnsure?: boolean;
};

// suggestKey: an answer that landed suggestions in the text (SPEC.md §29);
// its row reads the run by this key.
type ChatMessage = ChatTurn & { suggestKey?: string };

// The log card (SPEC.md §21): hovering a mark whose annotation holds a
// conversation shows the conversation's condensed log where the card would
// open — one line per message. Leaving the mark closes it; a click opens the
// card in its place.
type LogCard = {
  sourceId: string;
  noteId: string;
  tool: ToolKind | "assistant";
  anchor: Anchor | null;
  left: number;
  top: number;
  width: number;
  side: "right" | "left";
  log: ConversationLog | null; // null while it loads
  failed: boolean;
};
// Logs fetched this session, by note id: a log is written once per
// conversation length, so a hover on the same conversation asks once.
const logCache = new Map<string, { turns: number; log: ConversationLog }>();
const HOVER_LOG_DELAY = 320;
const HOVER_LOG_LINGER = 220;

// The tool card's title and symbol, with the plus once its output continued
// into a conversation.
const TOOL_PLUS_KEY: Record<ToolKind, TKey> = {
  explain: "reader.explainPlus",
  simplify: "reader.simplifyPlus",
  analyze: "reader.analyzePlus",
  visualize: "reader.visualizePlus",
};
// The assistant as a miniature chat, docked beside the article. anchor = the
// selection the conversation started from; every turn keeps applying to it.
type AssistantChat = {
  anchor: Anchor | null;
  noteId: string | null; // the persisted conversation note; turns update it
  left: number;
  top: number;
  width: number;
  side: "right" | "left";
  messages: ChatMessage[];
  input: string;
  busy: boolean;
  // Side chats off a quote of an answer (SPEC.md §7): each one its own
  // conversation, kept with this one and out of assistant history. openKey =
  // the side chat on screen; quote = the words the next message carries.
  sideChats?: ReaderSideChat[];
  openKey?: string | null;
  quote?: string | null;
  // Messages sent while an answer runs (SPEC.md §7): each goes out, in
  // order, into the thread that was open when it was queued.
  queue?: (QueuedText & { openKey: string | null })[];
  // The box's words of the threads not on screen, by thread ("" the
  // conversation, else the side chat's key): each thread keeps its own.
  inputs?: Record<string, string>;
  // Why the last message did not go; its words are back in the box.
  sendError?: string | null;
};

// Two lots of the reader's words in one box, the older first.
function joinWords(first: string, then: string): string {
  if (!first.trim()) return then;
  if (!then.trim()) return first;
  return `${first.trim()}\n\n${then}`;
}
// A card's draft: the messages queued under it, which never went out, then
// the box's words. A card closed before its queue went out reopens with them
// in its box (SPEC.md §7).
// The words in a form's box as the press found them: a box keeps its own
// words while the reader types (kept-field.tsx).
function formBoxText(form: HTMLFormElement): string | undefined {
  return form.querySelector("textarea")?.value;
}
function withQueued(input: string, queued: readonly QueuedText[]): string {
  return queued.reduceRight((text, q) => joinWords(q.content, text), input);
}
// A thread of the assistant card: null the conversation, else a side chat.
function threadInput(chat: AssistantChat, key: string | null): string {
  return (chat.openKey ?? null) === key ? chat.input : (chat.inputs?.[key ?? ""] ?? "");
}
function queuedIn(chat: AssistantChat, key: string | null): QueuedText[] {
  return (chat.queue ?? []).filter((q) => q.openKey === key);
}
// The box shows another thread: the words on screen stay with the thread
// they were typed in, and the other thread's words come back (or `kept`,
// its stored draft).
function switchThread(chat: AssistantChat, key: string | null, kept = ""): AssistantChat {
  const from = chat.openKey ?? null;
  if (from === key) return chat;
  const inputs = { ...chat.inputs, [from ?? ""]: chat.input };
  const input = inputs[key ?? ""] ?? kept;
  delete inputs[key ?? ""];
  return { ...chat, inputs, input, openKey: key, quote: null, sendError: null };
}
// The user message a failed request pushed, taken back out: its words go
// back to the box, never into a turn nobody stored.
function withoutSent<T extends ChatTurn>(turns: T[], sent: string): T[] {
  const last = turns[turns.length - 1];
  return last && last.role === "user" && last.content === sent ? turns.slice(0, -1) : turns;
}
type ReaderSideChat = {
  key: string;
  noteId: string | null;
  quote: string;
  messages: ChatMessage[];
};

// One command's run of the assistant's suggestions (SPEC.md §29), as this
// reader holds it: what it was asked and answered, the suggestions it
// landed, the reasons for the changes it skipped, the notes for the run (a
// failed window, a cap), its stream.
type SuggestionRun = {
  input: string;
  ops: ResolvedOp[];
  ids: string[];
  count: number;
  skipped: string[];
  notes: string[];
  summary: string;
  running: boolean;
  controller: AbortController | null;
};

// The assistant's box (SPEC.md §29): on a blank document, the commands on
// the selected words run from a box at the words, where the toolbox stood.
// Its conversation is the selection chat's, anchored to the words; yTop
// places the chat card it can go on in.
/** A card's kind color as its --kind: the card over the article draws as
    the kind box does (globals.css .kind-card). */
const kindVar = (color: string) => ({ "--kind": color }) as React.CSSProperties;

type AssistantBar = {
  key: string;
  anchor: Anchor;
  // Opened on an image (SPEC.md §7, words from a figure): its chips read the image.
  figure?: boolean;
  yTop: number;
  wordsBottom: number; // the selection's last line's bottom, container coords
  // Where the toolbox stood: beside the page ("right"), else under the words.
  side?: Popover["side"];
  x?: number;
  // The selection's end in the page editor, mapped through every edit, so
  // the box is placed again under the words as they grow.
  wordsTo: number | null;
  noteId: string | null;
  messages: ChatMessage[];
  input: string;
  busy: boolean;
  // The command that runs, shown over the field until its answer lands.
  sent?: string;
  error: string | null;
  // Closed while its command runs (a press elsewhere, Escape): the run goes
  // on, the box is not drawn, the passage keeps the assistant's mark, and a
  // press on the mark draws the box again (ASSISTANT_RUN_SOURCE).
  away?: boolean;
};

// The page editor's suggestion code, loaded with the first command: the
// reader loads for every document, this code only for a blank document.
const suggestCode = () =>
  Promise.all([import("@/components/docs/ext/suggest"), import("@/components/docs/suggest/assistant")]).then(
    ([ext, assistant]) => ({
      readSuggestions: ext.readSuggestions,
      settleSuggestions: ext.settleSuggestions,
      applyAssistantOps: assistant.applyAssistantOps,
      replacePassage: assistant.replacePassage,
      insertAfterPassage: assistant.insertAfterPassage,
    }),
  );

// SIMPLIFY output: a translucent bubble beside the article, level with the
// selection. The selection stays tinted while the bubble is open (SPEC.md §6).
type SimplifyCard = ToolChat & {
  anchor: Anchor;
  top: number;
  left: number;
  width: number;
  side: "right" | "left";
  text: string;
  streaming: boolean;
  error: string | null;
  noteId: string | null; // the persisted annotation; Delete removes it and its mark
  // Set when the stream ends and the output carried source markers: one entry
  // per simplified sentence. active = the pressed sentence, mirrored in the text.
  sentences: SimplifiedSentence[] | null;
  active: number | null;
  run?: number; // the run streaming into this card (toolRunsRef); none once reopened from a mark
  runError?: string | null; // a Regenerate that did not land: why, under the output that stands
};

// The card that opens once a link closes: the two ends, and a box for what
// the link is about (stored as the link's reason; shown in the link's tip and
// in the Annotations tab).
type LinkCard = {
  linkId: string;
  anchor: Anchor; // this document's end the card docks beside
  fromQuote: string;
  toQuote: string;
  left: number;
  top: number;
  width: number;
  side: "right" | "left";
  draft: string;
  busy: boolean;
};

// A link made in this session, painted before the refresh delivers the
// server's copy — one entry per end that lies in this document.
type LocalLink = {
  linkId: string;
  blockId: string;
  start: number;
  end: number;
  href: string;
  title: string;
  reason: string | null;
};

// The gap a pushed card keeps from the card above it (SPEC.md §6).
const SETTLE_GAP = 12;

// On-mark card for a highlight or comment: opens on its mark, edits the
// comment, recolors, deletes — no trip to the Annotations tab.
type AnnotationCard = {
  sourceId: string;
  noteId: string;
  kind: "highlight" | "comment";
  color: string | null;
  quotedText: string | null;
  draft: string;
  saved: string; // comment as loaded; Save enables on change
  top: number;
  left: number;
  width?: number; // set by the page editor's margin (SPEC.md §29) and the side dock; else 300
  side?: "right" | "left"; // the block reader docks it beside the words like a side card
  anchor?: Anchor | null; // the marked words, for the dock under them in a narrow reader
  busy: boolean;
};

// English plural suffix for count phrases ({s} in reader.* keys); zh templates
// omit {s}.
const plural = (n: number) => (n === 1 ? "" : "s");

// A side card never covers a word (SPEC.md §6): it is 260-320 wide and
// keeps 26px from the words — the marks' chips stand in that margin
// (block-view.tsx data-margin-chip) — and 8px from the pane's edge.
const CARD_MIN = 260;
const CARD_MAX = 320;
const CARD_EDGE = 8;
const CARD_WORDS_GAP = 26;

/** The column as it stands at rest with no room made for cards: what
    measureSideCards reads, less the shift the pane made (--cards-room). */
type ColumnAtRest = {
  articleLeft: number;
  articleRight: number;
  wordsLeft: number;
  wordsRight: number;
  cw: number;
};
function columnAtRest(
  m: { articleLeft: number; articleRight: number; wordsLeft: number; wordsRight: number; cw: number },
  shift: number,
): ColumnAtRest {
  return {
    articleLeft: m.articleLeft + shift,
    articleRight: m.articleRight + shift,
    wordsLeft: m.wordsLeft + shift,
    wordsRight: m.wordsRight + shift,
    cw: m.cw,
  };
}

/** Where cards fit beside the words (SPEC.md §6): a side whose margin holds a
    card takes one; when neither does, the column moves left (shift) to make
    the room on the right; when even that leaves no room, null — the narrow
    reader, where a card opens under the paragraph and the text below makes
    room for it. */
function cardRoom(col: ColumnAtRest): { right: boolean; left: boolean; shift: number } | null {
  const right = col.cw - col.wordsRight - CARD_WORDS_GAP - CARD_EDGE;
  const left = col.wordsLeft - CARD_WORDS_GAP - CARD_EDGE;
  if (right >= CARD_MIN || left >= CARD_MIN) return { right: right >= CARD_MIN, left: left >= CARD_MIN, shift: 0 };
  const need = Math.ceil(CARD_MIN - right);
  // The words keep 16px from the pane's left edge.
  if (col.wordsLeft - need >= 16) return { right: true, left: false, shift: need };
  return null;
}

/** Horizontal dock for a side card beside the words on its side, with the
    column moved left by `shift`. */
function dockSideCard(side: "right" | "left", col: ColumnAtRest, shift = 0) {
  if (side === "right") {
    const wordsRight = col.wordsRight - shift;
    const margin = col.cw - wordsRight - CARD_WORDS_GAP - CARD_EDGE;
    const width = Math.max(CARD_MIN, Math.min(CARD_MAX, margin));
    const left = Math.max(wordsRight + CARD_WORDS_GAP, Math.min(col.articleRight - shift + 16, col.cw - width - CARD_EDGE));
    return { left, width };
  }
  const margin = col.wordsLeft - CARD_WORDS_GAP - CARD_EDGE;
  const width = Math.max(CARD_MIN, Math.min(CARD_MAX, margin));
  const left = Math.min(col.wordsLeft - CARD_WORDS_GAP - width, Math.max(CARD_EDGE, col.articleLeft - width - 16));
  return { left, width };
}

/** Horizontal dock for a narrow reader: under the paragraph, at the column's
    width. The text below the paragraph moves down to make the room
    (layoutNarrowCards), so the card covers no word. */
function dockBelowCard(articleLeft: number, articleRight: number, cw: number) {
  const width = Math.min(Math.max(280, articleRight - articleLeft), cw - 16);
  const left = Math.max(8, Math.min(articleLeft, cw - width - 8));
  return { left, width };
}

/** Where a side card sits: what claimSideSlot returns, and what a card keeps
    when it regenerates in place. */
type SideSlot = { left: number; top: number; width: number; side: "right" | "left" };

/** One row of the match card: a quote that jumps to its text in the article.
    The origin phrase reads solid, a passage dashed — the same as the marks.
    A span the article no longer holds does not jump. */
function ExtractRow({
  span,
  origin,
  onJump,
  t,
}: {
  span: { blockId: string; start: number; end: number; quotedText: string; orphaned: boolean };
  origin?: boolean;
  onJump: (span: { blockId: string; start: number; end: number }) => void;
  t: TFunc;
}) {
  const border = origin ? "border-solid border-clay-400" : "border-dashed border-sand-300";
  if (span.orphaned) {
    return (
      <p
        data-tip={t("panes.anchorUnresolvedChanged")}
        className={`line-clamp-2 border-l-2 ${border} pl-2 text-xs text-sand-400`}
      >
        {span.quotedText}
      </p>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onJump(span)}
      data-track="extract-card-jump"
      data-tip={t("panes.jumpToPassage")}
      className={`line-clamp-2 border-l-2 ${border} pl-2 text-left text-xs text-sand-600 hover:border-clay-500 hover:text-ink`}
    >
      {span.quotedText}
    </button>
  );
}

// The anchors that paint, by block id (by core key for a core, lib/anchors/core-key.ts).
type AnchorHighlightMap = Record<
  string,
  {
    sourceId: string;
    start: number;
    end: number;
    color: string | null;
    annotation: boolean;
    comment: boolean;
    figureLabel: string | null;
    noteId: string;
  }[]
>;

// The account's copy of the reading position (SPEC.md §6,
// PUT /api/documents/[documentId]/position). Fire and forget, like click
// telemetry, and never in the save indicator: a lost save costs a place, not
// work. keepalive lets it outlive the page. The tab's account rides along, so
// a tab the browser has since signed into another account saves nothing.
function saveAccountPosition(documentId: string, position: BlockPosition, keepalive: boolean): void {
  const account = tabAccount();
  fetch(`/api/documents/${documentId}/position`, {
    method: "PUT",
    keepalive,
    headers: { "Content-Type": "application/json", ...(account ? { [ACCOUNT_HEADER]: account } : {}) },
    body: JSON.stringify({
      blockId: position.blockId,
      offset: position.offset,
      height: position.height,
      at: Math.round(position.at),
    }),
  }).catch(() => {
    // offline, or the network dropped: the tab's copy still holds the place
  });
}

// Client layer over the reader: selection capture, popover, EXPLAIN bubble,
// SIMPLIFY bubble, SALIENCE overlay toggle, DISTILL page, the article menu,
// jump-to-anchor.
export function ReaderInteractions({
  documentId,
  notebookId,
  sectionChoices,
  sections = [],
  attachedDocuments,
  title,
  blocks,
  anchorHighlights: wholeAnchorHighlights,
  coreHighlights,
  annotationsBySource,
  annotationBubbles,
  split = false,
  paneHeader,
  embedded,
  distillations,
  extractions,
  termsByBlock,
  linksByBlock,
  editedByBlock,
  stylesByBlock,
  contentsLinksByBlock,
  citationsByBlock,
  references,
  pageMarksByBlock,
  pageSizeByBlock,
  conversion,
  font,
  columnWidth,
  captionGaps,
  figureRender,
  translationAvailable,
  transcript,
  richText = null,
  accountPosition,
  collapsedCores = null,
}: {
  documentId: string;
  notebookId: string;
  /** The document's cores when this browser reads it collapsed (SPEC.md
      §28, lib/collapse-memory.ts), sent with the page so the article comes
      up collapsed on the first paint; null = whole. */
  collapsedCores?: Record<string, string> | null;
  /** The account's copy of the reading position in this document (SPEC.md
      §6), as the page read it; null = none yet. The reader opens there when
      it is newer than the tab's copy. */
  accountPosition?: BlockPosition | null;
  /** DEEPL_API_KEY is set: the Translate offer shows when the languages differ (SPEC.md §19). */
  translationAvailable: boolean;
  // A video document's transcript (SPEC.md §11): the blocks are its lines,
  // the player and the video tools render above them, and every text tool of
  // an article works on the lines. No edit mode, no article menu.
  transcript?: TranscriptVariant;
  sectionChoices: { id: string; label: string }[];
  /** The project's sections with their notes: the notes Add to a note… can
      append to (SPEC.md §6). Absent = the row is not offered. */
  sections?: SectionView[];
  attachedDocuments: { id: string; title: string }[];
  title: string;
  blocks: BlockData[];
  anchorHighlights: AnchorHighlightMap;
  // The collapsed view's anchors (SPEC.md §28), by block id: they paint on
  // the block's core. Merged with the rest under the "core:" key.
  coreHighlights?: AnchorHighlightMap;
  // Highlights and comments by source id: their marks open on-page edit
  // controls — recolor, comment text, delete.
  annotationsBySource: Record<
    string,
    {
      noteId: string;
      kind: "highlight" | "comment";
      color: string | null;
      content: string;
      quotedText: string | null;
      createdById?: string | null;
    }
  >;
  // Stored EXPLAIN, SIMPLIFY, ANALYZE, comment, and assistant conversation
  // content by source id: clicking their mark (or icon) reopens the card with
  // this content. conversation: the turns after a tool's output (Explain+,
  // Simplify+, Analyze+, Visualize+) or the assistant conversation's own;
  // a mark with turns shows the log on hover (SPEC.md §21).
  annotationBubbles: Record<
    string,
    {
      kind: "explain" | "simplify" | "analyze" | "visualize" | "comment" | "assistant";
      content: string;
      noteId: string;
      conversation: ChatTurn[];
      // Another block of a passage across blocks: the same card, and no
      // symbol of its own (the passage's first block carries it).
      chipless?: boolean;
    }
  >;
  // A split view (SPEC.md §6): the pane header row replaces the floating
  // chrome, and tool cards stay collapsed to their symbols until clicked.
  split?: boolean;
  // The pane's document select, at the head of the pane header.
  paneHeader?: React.ReactNode;
  /** The article card in the video pane (SPEC.md §11): the layer renders inside
      another reader's scroller. No article menu, no Extract, no reading
      position, no scroll box of its own; the selection toolbar, marks, links,
      and edit mode work as on any document. */
  embedded?: boolean;
  // Stored distillations for this document, newest first, quotes healed
  // against the current blocks.
  distillations: DistillationView[];
  // Stored extractions for this document, oldest first (labels M1…), spans
  // healed against the current blocks.
  extractions: ExtractionView[];
  termsByBlock: Record<string, { start: number; end: number; definition: string }[]>;
  linksByBlock: Record<
    string,
    {
      linkId: string;
      start: number;
      end: number;
      href: string;
      title: string;
      reason: string | null; // what the link is about, typed after Link here
      origin?: true; // the passage a quote of a generated document copied (lib/link-origin.ts)
      note?: LinkEndNote; // the annotation or the note at this end (lib/links/end-note.ts)
      stitch?: "page" | "passage"; // a Stitch link's end (lib/links/stitch-link.ts)
    }[]
  >;
  editedByBlock: Record<string, { start: number; end: number }[]>;
  stylesByBlock: Record<
    string,
    {
      start: number;
      end: number;
      style: TextStyle;
    }[]
  >;
  // Contents links (targetBlockId: click scrolls the reader to that block) and
  // PDF hyperlinks (href: a plain hyperlink out of the app).
  contentsLinksByBlock: Record<
    string,
    { start: number; end: number; targetBlockId?: string; href?: string }[]
  >;
  citationsByBlock: Record<string, { start: number; end: number; referenceId: string }[]>;
  references: DocumentReference[];
  // Handwritten document (SPEC.md §16): stored marks per PAGE block, and the
  // conversion status for the strip under the pages. conversion null = not a
  // handwritten document.
  pageMarksByBlock: Record<string, PageMark[]>;
  // The stored page image's pixels per PAGE block: the page's shape before
  // its image arrives. Missing = the size is not known yet.
  pageSizeByBlock: Record<string, PageSize>;
  conversion: ConversionInfo | null;
  font: string | null;
  // The page's text column width in px (Document.columnWidth): the article
  // column's width. Null = the reader's default.
  columnWidth: number | null;
  // The captions left without their figure and the browser render's state
  // (figure-capture.tsx): the reader marks each figure's place.
  captionGaps: { id: string; label: string }[];
  figureRender: FigureRenderInfo;
  /** A blank document or an import (SPEC.md §29): its rich text, revision,
      and page setup, an import's page data, and the figures' media and page
      labels of an import or its copy. The page editor takes the article's
      place; there is no reading mode and no block edit mode, and every tool
      of this layer works on its text. */
  richText?: { doc: RichNode; rev: number; pageSetup: PageSetup; imported?: Imported | null; media?: DocsMedia | null } | null;
}) {
  // The whole text's anchors and the collapsed view's, one map: a core's
  // anchors under its core key, so marks, local marks, and cards find them
  // like any block's (SPEC.md §28).
  const anchorHighlights = useMemo<AnchorHighlightMap>(() => {
    if (!coreHighlights || Object.keys(coreHighlights).length === 0) return wholeAnchorHighlights;
    const merged: AnchorHighlightMap = { ...wholeAnchorHighlights };
    for (const [blockId, list] of Object.entries(coreHighlights)) merged[coreKey(blockId)] = list;
    return merged;
  }, [wholeAnchorHighlights, coreHighlights]);
  const router = useRouter();
  const searchParams = useSearchParams();
  // Stable translator: mount-time closures (effects, async handlers) keep this
  // identity but always read the current language through the ref.
  const tCtx = useT();
  // Viewers on a shared corpus read only: no selection tools, no edit mode,
  // no assistant. The server rejects their writes; this keeps the surface honest.
  const { canEdit, premium, ultra, billing, myId } = useCollab();
  // Billing on (SPEC.md §24): the Ultra message offers the plan page.
  const plansAction = billing
    ? { label: tCtx("billing.plans"), run: () => window.open("/billing", "_blank", "noopener") }
    : null;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const tRef = useRef(tCtx);
  tRef.current = tCtx;
  const t: TFunc = useCallback((key, params) => tRef.current(key, params), []);
  // The app language, read through a ref by mount-time closures (voice input).
  const langCtx = useLang();
  const langRef = useRef(langCtx);
  langRef.current = langCtx;
  const ime = useImeGuard();
  const containerRef = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<Popover | null>(null);
  // Read by the Ctrl/Cmd+C handler below, a mount-time effect with no deps.
  const popoverRef = useRef(popover);
  popoverRef.current = popover;
  // The popover's submenus (section list, link targets) are custom lists, not
  // native selects: the popover preventDefaults mousedown to keep the text
  // selection alive, which also keeps a native select from ever opening.
  const [submenu, setSubmenu] = useState<null | "add" | "ai" | "comment" | "define">(null);
  // Kept per selection as a toolbar draft (lib/toolbar-drafts.ts) until the save lands.
  const [commentDraft, setCommentDraft] = useToolbarDraft("comment", documentId, popover?.anchor ?? null);
  // The box keeps its own words while the reader types (kept-field.tsx); a
  // press in the toolbox, which keeps the focus in the box, reads them here.
  const commentFieldRef = useRef<KeptFieldHandle>(null);
  const commentNow = () => commentFieldRef.current?.value() ?? commentDraft;
  // The page editor's right-click Explain, waiting for its popover (below).
  const [pendingExplain, setPendingExplain] = useState(false);
  // Its Add to notes, the same: one press adds, as the toolbox's does.
  const [pendingAdd, setPendingAdd] = useState(false);
  // The lead tool Jev predicts for a popover (SPEC.md §6), keyed by the
  // popover it answers: another popover reads it as null until its own
  // answer lands. Null answers: no key, no confident answer, a fixed lead.
  const [leadAnswer, setLeadAnswer] = useState<{ key: string; tool: Tool } | null>(null);
  // Define (SPEC.md §6): the open popover's definition, the call on its way,
  // and every definition read this session by block and word, so pressing
  // Define on the same word again costs no call.
  const [definition, setDefinition] = useState<Definition | null>(null);
  const defineAbortRef = useRef<AbortController | null>(null);
  const definitionCacheRef = useRef(new Map<string, string>());
  // The New glow (SPEC.md §18) on the Define row until it is pressed.
  const defineNew = useNewFeature("define");
  // The glossary's definitions by term (lib/glossary.ts): Define on a key
  // term shows the glossary's definition at once, with no model call.
  const glossaryDefinitions = useMemo(() => {
    const byTerm = new Map<string, string>();
    for (const block of blocks) {
      for (const term of termsByBlock[block.id] ?? []) {
        if (term.definition) byTerm.set(defineKey(block.text.slice(term.start, term.end)), term.definition);
      }
    }
    return byTerm;
  }, [blocks, termsByBlock]);
  // The page is only editable in edit mode; reading mode never opens editors.
  const [editMode, setEditMode] = useState(false);
  // A blank document's page editor is always the place to type: the block
  // edit mode, its double-click, and its hint never apply to it.
  const richTextRef = useRef(richText);
  richTextRef.current = richText;
  const [bubble, setBubble] = useState<ExplainBubble | null>(null);
  const [busy, setBusy] = useState(false);
  const [simplifyCard, setSimplifyCard] = useState<SimplifyCard | null>(null);
  // The cards as last drawn, for a run that lands after a later run took its card.
  const bubbleRef = useRef(bubble);
  bubbleRef.current = bubble;
  const simplifyCardRef = useRef(simplifyCard);
  simplifyCardRef.current = simplifyCard;
  // The distilled page: ask view (shownId null) or one distillation. A fresh
  // result shows from local state until the refresh delivers it as a prop.
  const [distillOpen, setDistillOpen] = useState(false);
  const distillOpenRef = useRef(false);
  distillOpenRef.current = distillOpen;
  // The full conversation view (SPEC.md §21): which open card's conversation
  // is read whole over the pane. The card stays open under it, so the same
  // box sends from either place.
  const [conversationView, setConversationView] = useState<
    "assistant" | "explain" | "simplify" | null
  >(null);
  const conversationViewRef = useRef(false);
  conversationViewRef.current = conversationView !== null;
  const conversationReturnScroll = useRef<number | null>(null);
  // A page over the article (the full conversation view, the Extract page)
  // covers the pane's first screen, so the pane stands at its top while one
  // is open. Anything that scrolls the pane under it — an answer that lands
  // and refreshes the page, the page editor keeping its place, a card that
  // takes the focus — showed the article in place of the page: the reader
  // was back in the document mid-conversation (reader report). The pane goes
  // back to its top before the next paint.
  const paneCovered = conversationView !== null || distillOpen;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !paneCovered) return;
    const keepTop = () => {
      if (container.scrollTop !== 0) container.scrollTop = 0;
    };
    keepTop();
    container.addEventListener("scroll", keepTop, { passive: true });
    return () => container.removeEventListener("scroll", keepTop);
  }, [paneCovered]);
  // The view a page load opened again (lib/open-cards.ts): closing it goes
  // to the reading position the tab kept, not to where the load left the pane.
  const viewOpenedAtLoadRef = useRef(false);
  // The reading position survives a full page load, a remount, a new tab,
  // and another device (lib/reading-position.ts): a note, an annotation, or
  // an AI tool refreshes the page, and when the refresh turns into a full
  // load (a new deploy, a dropped response) the reader came back at the top
  // (reader report); and a reader who comes back another day starts where
  // they left off. Two copies, each the block at the reading line and its
  // offset: the tab's, saved as the reader scrolls, and the account's, saved
  // a little later. On open the newer one wins. The workspace's inline
  // script applies it before the first paint; this re-applies it after
  // hydration and holds it while the layout under it settles — a figure
  // above the position loading late moves everything below it — until the
  // reader scrolls. The left-off mark goes above the position's block. A
  // ?src, ?block, or ?link jump wins: with one in the URL nothing restores,
  // and the mark still shows.
  const positionStoreKey = readingPositionKey(documentId);
  const jumpOnOpen = useRef(
    Boolean(searchParams.get("src") || searchParams.get("block") || searchParams.get("link")),
  );
  // A transcript keeps the tab's copy alone (playback moves its pane) and
  // has no left-off mark; an embedded layer keeps no position at all.
  const isTranscript = transcript !== undefined;
  const keepsAccountCopy = !isTranscript && !embedded;
  // The account's copy as it was when the document opened: a refresh that
  // brings this tab's own later save moves neither the reader nor the mark.
  const [accountAtOpen] = useState(() => (keepsAccountCopy ? (accountPosition ?? null) : null));
  // When the reader last moved in this document, ms by this browser's clock:
  // the time both copies carry, so the newer copy wins on the next open.
  const lastMovedAt = useRef(0);
  // The block the left-off mark sits above (reader.tsx LeftOffMark).
  const [leftOffBlockId, setLeftOffBlockId] = useState<string | null>(null);
  // While the hold keeps the stored position, saves pause: a clamped
  // intermediate position must not overwrite the stored one.
  const positionHeld = useRef(false);
  useLayoutEffect(() => {
    const container = containerRef.current;
    // An embedded layer does not scroll: the pane around it keeps the position.
    if (!container || embedded) return;
    let tabCopy: ReadingPosition | null = null;
    try {
      tabCopy = parseReadingPosition(sessionStorage.getItem(positionStoreKey));
    } catch {
      tabCopy = null; // storage unavailable: the account's copy alone
    }
    const chosen = chooseReadingPosition(tabCopy, accountAtOpen);
    if (!chosen) return;
    const { position, resume } = chosen;
    lastMovedAt.current = position.at;
    // The mark shows once the position is past the first screen: a reader
    // still on it has no place to come back to.
    if (!isTranscript && "blockId" in position) {
      const top = readingPositionScroll(container, position, resume);
      if (top !== null && top >= container.clientHeight * LEFT_OFF_MIN_SHARE) {
        setLeftOffBlockId(position.blockId);
      }
    }
    if (jumpOnOpen.current) return;
    let expected = applyReadingPosition(container, position, resume);
    // The tab's copy restores the exact place, which can leave the block's
    // top above the pane's edge (the reader was past its first lines): the
    // mark then stands above the first block whose top shows, the block the
    // reader reads into next, as the page editor's does (docs/layer/left-off.ts).
    // A block that runs past the pane's bottom keeps it. The scroll never
    // moves for the mark.
    if (expected !== null && !resume && !isTranscript && !richTextRef.current && "blockId" in position) {
      const crect = container.getBoundingClientRect();
      const blockEls = [...container.querySelectorAll<HTMLElement>("article [data-block-id]")];
      const at = blockEls.findIndex((el) => el.dataset.blockId === position.blockId);
      const block = at >= 0 ? blockEls[at] : null;
      if (block && block.getBoundingClientRect().top < crect.top + LEFT_OFF_RIBBON_PX) {
        const next = blockEls
          .slice(at + 1)
          .find((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().top >= crect.top + LEFT_OFF_RIBBON_PX);
        const nextId = next?.dataset.blockId;
        if (next && nextId && next.getBoundingClientRect().top < crect.bottom && block.getBoundingClientRect().bottom < crect.bottom) {
          setLeftOffBlockId((shown) => (shown === position.blockId ? nextId : shown));
        }
      }
    }
    // The page editor's words come after the pane: its code loads on demand,
    // and the editor stands a moment later. Until then the position waits
    // for its block (PAGE_WAIT_MS at most), then holds as on any document.
    let placed = expected !== null;
    const waits = !placed && richTextRef.current !== null && "blockId" in position;
    if (!placed && !waits) return; // the block is gone (a re-parse): nothing to hold
    positionHeld.current = true;
    // The browser's own scroll anchoring would keep whichever block it picked
    // at the pane's edge; while the hold runs, the stored block is the anchor.
    const overflowAnchor = container.style.overflowAnchor;
    container.style.overflowAnchor = "none";
    const article = container.querySelector("article") ?? container;
    let held = true;
    // The reader took over (a scroll, a touch, a key, the timer): saves resume.
    const release = () => {
      if (!held) return;
      held = false;
      positionHeld.current = false;
      container.style.overflowAnchor = overflowAnchor;
      observer.disconnect();
      pageWatch.disconnect();
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("wheel", release);
      container.removeEventListener("touchmove", release);
      container.removeEventListener("pointerdown", release);
      window.removeEventListener("keydown", release, true);
      clearTimeout(timer);
    };
    // The effect ends (a document switch, or a development re-run): the
    // stored position stands, so the save on unmount below skips.
    const cleanup = () => {
      if (!held) return;
      release();
      positionHeld.current = true;
    };
    const hold = () => {
      if (!positionHeld.current) return;
      const next = applyReadingPosition(container, position, resume);
      if (next === null) {
        // Not on screen: the page editor is still coming, or the block is gone.
        if (placed || pageEditorIn(container)) release();
        return;
      }
      expected = next;
      if (placed) return;
      // The page editor's words are here: the hold runs from now, and its
      // page's size changes (pagination, figures loading) hold the place.
      placed = true;
      if (!isTranscript && "blockId" in position) {
        const top = readingPositionScroll(container, position, resume);
        if (top !== null && top >= container.clientHeight * LEFT_OFF_MIN_SHARE) setLeftOffBlockId(position.blockId);
      }
      clearTimeout(timer);
      timer = setTimeout(release, POSITION_HOLD_MS);
      const page = container.querySelector("article");
      if (page) observer.observe(page);
    };
    const onScroll = () => {
      // The hold's own moves land on expected. Any other scroll is the
      // reader's, or a jump the reader asked for: the hold ends.
      if (container.scrollTop === expected || atReadingPosition(container, position, resume)) return;
      release();
    };
    const observer = new ResizeObserver(hold);
    observer.observe(article);
    // The page editor's words and its page breaks change the pane's content
    // without resizing a box the observer above watches.
    const pageWatch = new MutationObserver(hold);
    if (waits) pageWatch.observe(container, { childList: true, subtree: true });
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("wheel", release, { passive: true });
    container.addEventListener("touchmove", release, { passive: true });
    container.addEventListener("pointerdown", release);
    // A key is the reader acting too (Ctrl+F and its jump, Page Down), as in
    // the page editor's own hold (docs/page/keep-place.ts).
    window.addEventListener("keydown", release, true);
    let timer = setTimeout(release, placed ? POSITION_HOLD_MS : PAGE_WAIT_MS);
    return cleanup;
  }, [positionStoreKey, embedded, isTranscript, accountAtOpen]);
  useEffect(() => {
    const container = containerRef.current;
    if (!container || embedded) return;
    let raf = 0;
    // The account's copy saves once the reader stops scrolling
    // (ACCOUNT_SAVE_SETTLE_MS), at least every ACCOUNT_SAVE_MAX_MS while
    // they keep scrolling, and at once when the tab hides, the page goes, or
    // the document closes. Only a move since the last save sends one.
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    let accountDirty = false;
    // The position, read live while the pane shows the article, else the
    // last one read: a document switch removes the pane before this
    // effect's cleanup runs (a removed pane reads as the top of the
    // document), and a page opened over the article scrolls the pane.
    let lastRead: ReadingPosition | null = null;
    const readPosition = (): ReadingPosition | null => {
      if (container.isConnected && !distillOpenRef.current && !conversationViewRef.current) {
        lastRead = readReadingPosition(container, lastMovedAt.current);
      }
      return lastRead && { ...lastRead, at: lastMovedAt.current };
    };
    const saveAccount = (keepalive: boolean) => {
      if (settleTimer) clearTimeout(settleTimer);
      if (maxTimer) clearTimeout(maxTimer);
      settleTimer = null;
      maxTimer = null;
      if (!accountDirty || positionHeld.current) return;
      accountDirty = false;
      const position = readPosition();
      if (position && "blockId" in position) saveAccountPosition(documentId, position, keepalive);
    };
    const save = () => {
      raf = 0;
      // The distilled page and the extract page scroll the pane to the top while open; that
      // is not a reading position. While the hold above keeps the stored
      // position, the stored one stands.
      if (
        distillOpenRef.current ||
        conversationViewRef.current ||
        positionHeld.current
      )
        return;
      const position = readPosition();
      if (!position) return; // not read yet: the stored position stands
      try {
        sessionStorage.setItem(positionStoreKey, JSON.stringify(position));
      } catch {
        // storage unavailable: nothing to remember
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(save);
      // The reader moved — not the hold's own moves, not a page opened over
      // the article, not a layout shift in a tab out of sight.
      if (
        positionHeld.current ||
        distillOpenRef.current ||
        conversationViewRef.current ||
        document.visibilityState !== "visible"
      )
        return;
      lastMovedAt.current = Date.now();
      if (!keepsAccountCopy) return;
      accountDirty = true;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => saveAccount(false), ACCOUNT_SAVE_SETTLE_MS);
      maxTimer ??= setTimeout(() => saveAccount(false), ACCOUNT_SAVE_MAX_MS);
    };
    const onPageHide = () => {
      save();
      saveAccount(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveAccount(true);
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      container.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      if (raf) cancelAnimationFrame(raf);
      save();
      saveAccount(true);
    };
  }, [positionStoreKey, embedded, keepsAccountCopy, documentId]);
  const [distillShownId, setDistillShownId] = useState<string | null>(null);
  const [distillRun, setDistillRun] = useState<{ question: string; steps: IngestStep[]; startedAt: number } | null>(null);
  const [distillError, setDistillError] = useState<string | null>(null);
  const [localDistillations, setLocalDistillations] = useState<DistillationView[]>([]);
  const [goneDistillations, setGoneDistillations] = useState<Set<string>>(new Set());
  // The running request, so Cancel can abort it. Cancel keeps the question in
  // the ask view for editing; nothing persists from an aborted run.
  const distillAbortRef = useRef<AbortController | null>(null);
  const distillReturnScroll = useRef<number | null>(null);
  // Every run of Explain, Analyze, Visualize, and Simplify, by its run number,
  // so Stop and ✕ abort the run of the card they sit on. A stopped stream
  // keeps what arrived; nothing persists (SPEC.md §6). A run whose card a new
  // run took over is not stopped: it lands its annotation, and a toast offers
  // its card (SPEC.md §6). A card carries the run that writes into it, and a
  // run writes only into its own card.
  const toolRunsRef = useRef(new Map<number, AbortController>());
  const toolRunSeqRef = useRef(0);
  function abortToolRun(run: number | undefined) {
    if (run === undefined) return;
    toolRunsRef.current.get(run)?.abort();
    toolRunsRef.current.delete(run);
  }
  // The span a jump landed on (a distilled quote, an extract origin): tinted
  // while the reader arrives.
  const [spanFlash, setSpanFlash] = useState<{
    blockId: string;
    start: number;
    end: number;
  } | null>(null);
  const spanFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Stored extractions of the old Match-it tool (SPEC.md §4): the layer and
  // its card still show, and Delete still removes one; nothing makes new ones.
  const [localExtractions, setLocalExtractions] = useState<ExtractionView[]>([]);
  // Matches deleted while their pill shows: hidden until Undo or the delete lands.
  const [goneExtractions, setGoneExtractions] = useState<Set<string>>(new Set());
  // A reload while a delete's pill showed: the new page may have rendered
  // before the delete landed; the rows stay hidden and the delete goes
  // again (lib/deferred-delete.ts).
  useEffect(() => {
    const url = `/api/notebooks/${notebookId}/documents/${documentId}`;
    const ids = resumeDeletes((u) => u === url);
    if (ids.length === 0) return;
    const hide = (prev: Set<string>) => new Set([...prev, ...ids]);
    // The pending deletes live in sessionStorage, read once the page runs.
    /* eslint-disable react-hooks/set-state-in-effect */
    setGoneDistillations(hide);
    setGoneExtractions(hide);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [notebookId, documentId]);
  // The document's translation (SPEC.md §19), one text per block, shown
  // under each block while the reader has it on.
  const [translations, setTranslations] = useState<Record<string, string> | null>(null);
  // The card an extract span or its chip opens: the origin phrase, every
  // passage, and Delete. Each row jumps to its text. The block reader docks
  // it in the card column, like the annotation card (SPEC.md §6).
  const [extractCard, setExtractCard] = useState<{
    id: string;
    top: number;
    left: number;
    width?: number;
    side?: "right" | "left";
    anchor?: Anchor | null;
  } | null>(null);
  // Voice: the bubble under the toolbar reads the highlighted text aloud.
  // The Edge voice through /api/speech — free neural voices, Chinese and
  // English alike; when the route fails, the most natural browser voice reads
  // instead. The reading outlives the toolbar; a floating Stop reading
  // control shows while it plays without a selection.
  const [voice, setVoice] = useState<"idle" | "loading" | "playing">("idle");
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  // A new speed holds at once for the selection's audio file (lib/voice/speed.ts).
  useEffect(
    () =>
      subscribeVoiceSpeed(() => {
        if (voiceAudioRef.current) setAudioSpeed(voiceAudioRef.current);
      }),
    [],
  );
  // The voice model's stream, while it reads the selection, and what ends it.
  const voiceAbortRef = useRef<AbortController | null>(null);
  const voicePcmRef = useRef<PcmVoice | null>(null);
  const voiceRunRef = useRef(0);
  // Optimistic highlight marks: painted the instant a color dot is clicked,
  // cleared when the server's anchors arrive with the refresh. sourceId: the
  // stored source, once the save answers, so a mark whose words were typed
  // into meanwhile still finds its stored copy. tool: the assistant's
  // conversation mark paints as the stored copy will (block-view.tsx
  // anchorClass): the thin underline in the assistant's color, filled only
  // while its card is open and the assistant is not changing the passage.
  const [localAnchors, setLocalAnchors] = useState<
    Record<
      string,
      { start: number; end: number; color: string | null; comment?: boolean; sourceId?: string; tool?: Highlight["tool"] }[]
    >
  >({});
  // Spans made in this session: their marks sweep in left to right the first
  // time they paint (block-view.tsx mark-sweep). Keyed `${blockId}:${start}:${end}`,
  // so the server's copy of a span matches the optimistic one and the class
  // survives the refresh swap without restarting.
  const freshSpansRef = useRef(new Set<string>());
  function markFreshSpan(blockId: string, start: number, end: number) {
    freshSpansRef.current.add(`${blockId}:${start}:${end}`);
  }
  // The sweep ran once: the span is no longer fresh, so no later paint
  // sweeps it again or keeps the sweep's fill (lib/mark-sweep.ts).
  useEffect(() => {
    const onSwept = (e: Event) => {
      const { blockId, start, end } = (e as CustomEvent<MarkSweptDetail>).detail;
      freshSpansRef.current.delete(`${blockId}:${start}:${end}`);
    };
    window.addEventListener(MARK_SWEPT_EVENT, onSwept);
    return () => window.removeEventListener(MARK_SWEPT_EVENT, onSwept);
  }, []);
  /** Every segment of the passage sweeps in. */
  function markFreshAnchor(anchor: Anchor) {
    for (const s of segmentsOf(anchor)) markFreshSpan(s.blockId, s.startOffset, s.endOffset);
  }
  // A span an AI tool persisted keeps its mark after its card closes, until
  // the server's copy arrives — the same optimistic paint a color dot gets.
  // Every segment of the passage paints. The assistant passes its tool, so
  // its mark is the assistant's from the first paint, never a clay fill over
  // a passage its suggestions are changing.
  function addLocalAnchor(anchor: Anchor, tool?: Highlight["tool"]) {
    setLocalAnchors((prev) => {
      let next = prev;
      for (const s of segmentsOf(anchor)) {
        const list = next[s.blockId] ?? [];
        if (list.some((h) => h.start === s.startOffset && h.end === s.endOffset)) continue;
        next = { ...next, [s.blockId]: [...list, { start: s.startOffset, end: s.endOffset, color: null, tool }] };
      }
      return next;
    });
  }
  // Marks of notes deleted in this session, gone before the refresh lands:
  // "leaving" fades the mark (block-view.tsx), "gone" unpaints it. An entry
  // clears once the server's props no longer carry the note. Deletes from the
  // Annotations tab and the notes tray arrive as dissect:note-removed.
  const [removedNotes, setRemovedNotes] = useState<Record<string, "leaving" | "gone">>({});
  const removeNoteMarks = useCallback((noteId: string) => {
    setRemovedNotes((prev) => (prev[noteId] ? prev : { ...prev, [noteId]: "leaving" }));
    setTimeout(() => {
      setRemovedNotes((prev) =>
        prev[noteId] === "leaving" ? { ...prev, [noteId]: "gone" } : prev,
      );
    }, 320);
  }, []);
  const restoreNoteMarks = useCallback((noteId: string) => {
    setRemovedNotes((prev) => {
      if (!prev[noteId]) return prev;
      const next = { ...prev };
      delete next[noteId];
      return next;
    });
  }, []);
  // Every pane paints the marks of a deleted note at once, and a failed
  // delete puts them back — the events reach the other pane of a split view.
  function broadcastNoteRemoved(noteId: string) {
    window.dispatchEvent(new CustomEvent("dissect:note-removed", { detail: { noteId } }));
  }
  function broadcastNoteRestored(noteId: string) {
    window.dispatchEvent(new CustomEvent("dissect:note-restored", { detail: { noteId } }));
  }
  useEffect(() => {
    const onRemoved = (e: Event) =>
      removeNoteMarks((e as CustomEvent<{ noteId: string }>).detail.noteId);
    const onRestored = (e: Event) =>
      restoreNoteMarks((e as CustomEvent<{ noteId: string }>).detail.noteId);
    window.addEventListener("dissect:note-removed", onRemoved);
    window.addEventListener("dissect:note-restored", onRestored);
    // A reload while a delete's pill showed: its marks stay gone and the
    // DELETE goes again (lib/deferred-delete.ts).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the pending deletes live in sessionStorage
    for (const id of resumeDeletes((u) => u.startsWith("/api/notes/"))) removeNoteMarks(id);
    return () => {
      window.removeEventListener("dissect:note-removed", onRemoved);
      window.removeEventListener("dissect:note-restored", onRestored);
    };
  }, [removeNoteMarks, restoreNoteMarks]);
  // Links made in this session paint the moment they close; the server's
  // copy replaces each once the refresh lands.
  const [localLinks, setLocalLinks] = useState<LocalLink[]>([]);
  // Stitch links draw lighter, and the reader can hide the ones on the
  // passages a generated document came from (lib/links/stitch-links-shown.ts).
  const stitchLinksShown = useStitchLinksShown();
  // What a link is about, as typed in the link card: shown in the mark's tip
  // from the save on, until the server's copy carries it.
  const [linkReasons, setLinkReasons] = useState<Record<string, string>>({});
  const [prevLinksProp, setPrevLinksProp] = useState(linksByBlock);
  if (prevLinksProp !== linksByBlock) {
    setPrevLinksProp(linksByBlock);
    const served = Object.values(linksByBlock).flat();
    setLocalLinks((prev) => {
      const confirmed = new Set(served.map((l) => l.linkId));
      const keep = prev.filter((l) => !confirmed.has(l.linkId));
      return keep.length === prev.length ? prev : keep;
    });
    setLinkReasons((prev) => {
      const next = Object.fromEntries(
        Object.entries(prev).filter(
          ([linkId, reason]) => !served.some((l) => l.linkId === linkId && l.reason === reason),
        ),
      );
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }
  const [prevAnchorsProp, setPrevAnchorsProp] = useState(anchorHighlights);
  if (prevAnchorsProp !== anchorHighlights) {
    setPrevAnchorsProp(anchorHighlights);
    // Clear an optimistic mark only once a server mark covers its span in
    // the props: a refresh from an older action would otherwise blank the mark
    // until the next refresh lands. Covering, not equal: the stored offsets
    // of a segment can differ from the painted ones by a space, and an
    // optimistic mark left behind paints clay over the tool's own color.
    setLocalAnchors((prev) => {
      const next: typeof prev = {};
      for (const [blockId, list] of Object.entries(prev)) {
        const confirmed = anchorHighlights[blockId] ?? [];
        const keep = list.filter(
          (h) =>
            !confirmed.some(
              (c) => c.sourceId === h.sourceId || (c.start < h.end && c.end > h.start && c.start <= h.start + 2 && c.end >= h.end - 2),
            ),
        );
        if (keep.length > 0) next[blockId] = keep;
      }
      return next;
    });
    // A deleted note's entry clears once the server no longer paints it.
    setRemovedNotes((prev) => {
      const present = new Set(Object.values(anchorHighlights).flat().map((h) => h.noteId));
      const next = Object.fromEntries(Object.entries(prev).filter(([id]) => present.has(id)));
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }
  const [toast, setToast] = useState<string | null>(null);
  // The outputs Replace or Insert put in the text (SPEC.md §29), by card and output.
  const [placedOutputs, setPlacedOutputs] = useState<ReadonlySet<string>>(new Set());
  // A highlight color's label, asked after the first highlight in the color
  // and opened from a highlight's card (hue-label.tsx).
  const [hueLabelAsk, setHueLabelAsk] = useState<HueLabelAsk | null>(null);
  const closeHueLabel = useCallback(() => setHueLabelAsk(null), []);
  const annotationSections = useAnnotationSections();
  const hueLabelOf = (color: string | null) =>
    annotationSections.sections.find((s) => s.color === (color ?? "clay")) ?? null;
  // In the page editor the toasts sit under its header and Unitos row.
  const underDocsHeader = useUnderDocsHeader(containerRef, Boolean(richText));
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The toast's optional action: "Open as a video document" on a media figure.
  const [toastAction, setToastAction] = useState<{ label: string; run: () => void } | null>(null);

  // Weblinks: URL-shaped text renders as a hyperlink. Render-time only, so
  // every document gets them without a re-parse. CODE keeps its text plain.
  const weblinksByBlock = useMemo(() => {
    const out: Record<string, { start: number; end: number; href: string }[]> = {};
    for (const block of blocks) {
      if (block.type === "CODE" || block.type === "EQUATION" || block.type === "SEPARATOR") continue;
      const spans = findWeblinks(block.text);
      if (spans.length > 0) out[block.id] = spans;
    }
    return out;
  }, [blocks]);

  // Two-ended linking: the first selection waits here while the reader finds
  // the other end — in this document, another attached document, or the other
  // pane in a split view. Panes share the pending link through a window event;
  // sessionStorage carries it across the remount a document switch causes.
  const [pendingLink, setPendingLink] = useState<PendingLink | null>(null);
  const pendingLinkRef = useRef<PendingLink | null>(null);
  pendingLinkRef.current = pendingLink;
  const documentIdRef = useRef(documentId);
  documentIdRef.current = documentId;

  // A card over the article holds an annotation once it is persisted, and an
  // annotation goes into a note as an annotation reference (SPEC.md §6,
  // lib/annotation-reference.ts) by its grip — the same grip the Annotations
  // tab's rows carry, on the card the reader is reading — or by a hold
  // anywhere on the card, the way a hold lifts a note card. Both need a note
  // to drop it on — a note card of the tray, or the floating card: the grip
  // shows while there is one, and the hold lifts while there is one.
  const dropOpen = useCardDropOpen();
  const sourceIdOfNote = (noteId: string): string | null =>
    Object.values(anchorHighlights)
      .flat()
      .find((h) => h.noteId === noteId)?.sourceId ?? null;
  // The reference a card drags: the annotation, its kind, the words it is
  // anchored to (the quote the note gets), its content (the text, the
  // picture, or the turns of its conversation — a drop brings the
  // conversation's log into the note, SPEC.md §21), and its first words for
  // the ghost.
  const annotationReference = (input: {
    noteId: string | null | undefined;
    sourceId: string | null;
    kind: AnnotationItem["kind"];
    quote: string | null;
    content: string;
    turns?: number;
  }): AnnotationReference | null => {
    if (!input.noteId) return null;
    const name = t(ANNOTATION_KIND_KEY[input.kind]);
    return {
      annotationId: input.noteId,
      documentId,
      sourceId: input.sourceId,
      kind: input.kind,
      label: name,
      words: referenceWords(input.content, name),
      ...(input.quote ? { quote: input.quote } : {}),
      ...referenceContent(input.kind, input.content, input.quote, input.turns ?? 0),
    };
  };
  // Every card lifts its annotation from its head row (dragCard,
  // data-hold-head), the page editor's comment card too; none has a grip.
  // A hold on the card's blank space, off its controls and off the head row
  // that moves the card (data-no-drag, dragCard), lifts the
  // annotation. A press on the card's text — where the pointer shows the
  // I-beam — selects the text and never lifts, hold or pull (pointsAtText).
  // A pull from blank space never lifts either: only the hold does.
  const holdAnnotation = (reference: AnnotationReference | null) => (e: React.PointerEvent) => {
    if (!reference || !dropOpen || e.button !== 0) return;
    const target = e.target as Element;
    if (skipsDrag(target) || target.closest("button, a, [data-no-drag]")) return;
    if (pointsAtText(e.clientX, e.clientY)) return;
    watchHold(
      e,
      (at) => {
        document.body.style.userSelect = "none";
        startCardDrag(
          { clientX: at.x, clientY: at.y },
          { kind: "annotation", ids: [reference.annotationId], label: reference.words, reference },
          () => {
            document.body.style.userSelect = "";
          },
        );
      },
      { pull: false },
    );
  };

  // A link end the reader is picking a quote for (lib/links/pick.ts): the
  // links panel's Specific quote opened this document. A selection here and
  // Link here move the end onto the words, and the graph opens on the link
  // again. Read after hydration, as the pending link is; a pick for another
  // document is given up when this one opens alone.
  const [linkPick, setLinkPick] = useState<LinkPick | null>(null);
  useEffect(() => {
    const stored = readLinkPick(notebookId);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored && stored.documentId === documentId) setLinkPick(stored);
    else if (stored && !split) storeLinkPick(null);
    const onPick = (e: Event) => setLinkPick((e as CustomEvent<LinkPick | null>).detail ?? null);
    window.addEventListener(LINK_PICK_EVENT, onPick);
    return () => window.removeEventListener(LINK_PICK_EVENT, onPick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pickHere = linkPick && linkPick.documentId === documentId ? linkPick : null;

  function broadcastPendingLink(next: PendingLink | null) {
    setPendingLink(next);
    pendingLinkRef.current = next;
    storePendingLink(notebookId, next);
    window.dispatchEvent(new CustomEvent(PENDING_LINK_EVENT, { detail: next }));
  }
  useEffect(() => {
    const onPending = (e: Event) => {
      const next = (e as CustomEvent<PendingLink | null>).detail;
      setPendingLink(next ?? null);
      pendingLinkRef.current = next ?? null;
    };
    window.addEventListener(PENDING_LINK_EVENT, onPending);
    return () => window.removeEventListener(PENDING_LINK_EVENT, onPending);
  }, []);
  // Restore a pending link this tab holds — the reader started it, opened this
  // document, and still has to close it here. Post-hydration restore on
  // purpose: sessionStorage is client-only, so the SSR pass must render
  // without the pending link.
  useEffect(() => {
    if (pendingLinkRef.current) return;
    const stored = readStoredPendingLink(notebookId);
    if (!stored) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingLink(stored);
    pendingLinkRef.current = stored;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A highlight's broken chain starts a link from that highlight. Only the
  // pane that owns the clicked chain handles the event.
  useEffect(() => {
    const onStartLink = (e: Event) => {
      const { sourceId, origin } = (e as CustomEvent<{ sourceId: string; origin?: Element }>)
        .detail;
      const container = containerRef.current;
      if (!container || !origin || !container.contains(origin)) return;
      for (const [blockId, list] of Object.entries(anchorHighlightsRef.current)) {
        const hit = list.find((h) => h.sourceId === sourceId);
        if (!hit) continue;
        const block = blocksRef.current.find((b) => b.id === blockId);
        if (!block) return;
        const next = {
          fromDocumentId: documentIdRef.current,
          anchor: {
            blockId,
            startOffset: hit.start,
            endOffset: hit.end,
            quotedText: block.text.slice(hit.start, hit.end),
            prefix: "",
            suffix: "",
          },
        };
        setPendingLink(next);
        pendingLinkRef.current = next;
        storePendingLink(notebookId, next);
        window.dispatchEvent(new CustomEvent(PENDING_LINK_EVENT, { detail: next }));
        showToast(t("reader.completeLinkToast"));
        return;
      }
    };
    window.addEventListener("dissect:start-link", onStartLink);
    return () => window.removeEventListener("dissect:start-link", onStartLink);
  }, [t, notebookId]);

  // The assistant as an actor: a command becomes a plan; the plan runs after
  // approval in the plan card, never before. The sidebar assistant's plan
  // (SPEC.md §7) arrives by event and takes the same card.
  // Auto, Fast, or Deep Thinking (SPEC.md §7): one choice for every
  // assistant surface, remembered in this browser.
  const thinking = useThinking();
  const web = useWeb();
  const [aiCommand, setAiCommand] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  // The toolbar's question while it runs, and a failed run's message: shown
  // in the box of the toolbar that sent it (SPEC.md §6). The field itself is
  // free for the next question as soon as one is sent.
  // toolbar: the toolbar that sent it. Closed while the answer runs, a click
  // on the passage's mark opens it again (ASSISTANT_RUN_SOURCE).
  const [aiSent, setAiSent] = useState<{ text: string; from: Anchor; toolbar: Popover } | null>(null);
  const aiSentRef = useRef(aiSent);
  aiSentRef.current = aiSent;
  const [aiError, setAiError] = useState<{ text: string; from: Anchor } | null>(null);
  // A Comment whose save failed: the toolbar opens again on its words with
  // the box, the kept draft, and this reason under it (SPEC.md §6).
  const [commentError, setCommentError] = useState<{ text: string; from: Anchor } | null>(null);
  // A highlight or an Add to notes the server refused (EDGE12-12): the
  // reason shows in the toolbar, under the row the reader pressed, and the
  // toolbar stays open on the words; the error log keeps it too.
  const [toolError, setToolError] = useState<{ text: string; from: Anchor; at: "highlight" | "add" } | null>(null);
  const [aiPlan, setAiPlan] = useState<AssistantPlan | null>(null);
  const [planChecked, setPlanChecked] = useState<Set<number>>(new Set());
  // Where the plan came from: the selection's chat card, or an Explain or
  // Simplify card's conversation, shows it under its answer, and only while
  // that card is open (SPEC.md §7); the panel's plan takes the card at the
  // window's foot. planNoteId is the conversation that proposed it.
  const [planFrom, setPlanFrom] = useState<"chat" | "tool" | "panel">("panel");
  const [planNoteId, setPlanNoteId] = useState<string | null>(null);
  // The plans of the threads not on screen, by the thread's note id
  // (TOOL13-03): a side chat's plan never takes the conversation's place,
  // and Back shows the conversation's plan again.
  type ParkedPlan = { plan: AssistantPlan; checked: Set<number>; from: "chat" | "tool" };
  const parkedPlansRef = useRef(new Map<string, ParkedPlan>());
  const planNowRef = useRef({ aiPlan, planChecked, planFrom, planNoteId });
  useEffect(() => {
    planNowRef.current = { aiPlan, planChecked, planFrom, planNoteId };
  }, [aiPlan, planChecked, planFrom, planNoteId]);
  // A new plan comes: the one on screen waits under its own thread.
  const parkPlan = (nextNoteId: string | null) => {
    const now = planNowRef.current;
    if (!now.aiPlan || now.planFrom === "panel" || !now.planNoteId || now.planNoteId === nextNoteId) return;
    parkedPlansRef.current.set(now.planNoteId, { plan: now.aiPlan, checked: now.planChecked, from: now.planFrom });
  };
  // The sidebar assistant's plan (SPEC.md §7): the panel sends the actions
  // the server validated for this document; the plan card takes them. A
  // split reader has two of these; the document id picks the one.
  useEffect(() => {
    const onPlan = (e: Event) => {
      const detail = (e as CustomEvent<{ documentId: string; actions: AssistantAction[]; warnings: string[]; taken?: boolean }>).detail;
      if (!detail || detail.documentId !== documentId) return;
      // The edit notice reads this: the document's reader has the plan.
      detail.taken = true;
      const actions = offerFigureSuggestionsRef.current(detail.actions);
      if (actions.length === 0) return;
      parkPlan(null);
      setAiPlan({ reply: null, actions, warnings: detail.warnings, conversationNoteId: null });
      setPlanFrom("panel");
      setPlanNoteId(null);
      setPlanChecked(new Set(actions.map((_, i) => i)));
    };
    window.addEventListener("dissect:assistant-plan", onPlan);
    return () => window.removeEventListener("dissect:assistant-plan", onPlan);
  }, [documentId]);
  const aiCommandRef = useRef("");
  aiCommandRef.current = aiCommand;
  // The box keeps its own words while the reader types (kept-field.tsx):
  // what the box holds now, sent or not yet handed over.
  const aiFieldRef = useRef<KeptFieldHandle>(null);
  const aiTyped = () => aiFieldRef.current?.value() ?? aiCommandRef.current;
  // The question is kept per selection as a toolbar draft (lib/toolbar-drafts.ts) until the answer lands.
  // The toolbar opened again on a question still running: the question shows
  // on the line above the field, so the field does not take it back.
  const aiRunningHere = aiBusy && popover !== null && aiSent?.from === popover.anchor;
  useToolbarDraftRestore(submenu === "ai" && !aiRunningHere, "assistant", documentId, popover?.anchor ?? null, aiCommand, setAiCommand);
  // The running assistant turn, so Stop can abort it — the popover's Run
  // button before the chat card exists, or the chat card's Send button once
  // it does; only one is ever in flight at a time.
  const chatAbortRef = useRef<AbortController | null>(null);
  // A tool conversation's turn in flight (SPEC.md §21), one per card kind.
  const toolChatAbortRef = useRef<Record<"explain" | "simplify", AbortController | null>>({
    explain: null,
    simplify: null,
  });
  // The log card a hovered conversation mark shows (SPEC.md §21).
  const [logCard, setLogCard] = useState<LogCard | null>(null);
  const logCardRef = useRef(logCard);
  logCardRef.current = logCard;
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;
  // Opened in edit mode: the caret lands in the first block once its editable
  // mounts, so the reader can type at once.
  useEffect(() => {
    if (!editModeRef.current) return;
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = containerRef.current?.querySelector<HTMLElement>("[data-edit-block]");
        el?.focus();
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  const transcriptModeRef = useRef(false);
  transcriptModeRef.current = transcript !== undefined;
  const blocksRef = useRef(blocks);
  // The cores the reader has (SPEC.md §28), for mount-time closures.
  const coresRef = useRef<Record<string, string> | null>(null);
  blocksRef.current = blocks;
  const annotationBubblesRef = useRef(annotationBubbles);
  annotationBubblesRef.current = annotationBubbles;
  const annotationsBySourceRef = useRef(annotationsBySource);
  annotationsBySourceRef.current = annotationsBySource;
  const [annotationCard, setAnnotationCard] = useState<AnnotationCard | null>(null);
  // The chooser a click on stacked annotations opens: every annotation under
  // the click, by source id, at the click (container coords).
  const [stackChooser, setStackChooser] = useState<{ sources: string[]; left: number; top: number } | null>(null);
  const anchorHighlightsRef = useRef(anchorHighlights);
  anchorHighlightsRef.current = anchorHighlights;
  // Narrow reader (no card room, cardRoom), and every split pane: open cards dock
  // below the highlight, and stored cards collapse to their symbols.
  const narrowRef = useRef(false);
  // How far the column moves left so a side card covers no word (SPEC.md
  // §6): set when a card opens on a pane whose margin is too narrow for it,
  // back to 0 when the last card closes.
  const [cardsRoom, setCardsRoom] = useState(0);
  const cardsRoomRef = useRef(0);
  cardsRoomRef.current = cardsRoom;
  const splitRef = useRef(split);
  splitRef.current = split;
  // How far the page editor's page moves left for the cards in its margin
  // (--docs-shift, SPEC.md §29).
  const [docsShift, setDocsShift] = useState(0);
  const docsShiftRef = useRef(0);
  docsShiftRef.current = docsShift;
  const marginCardOpenRef = useRef(false);
  // View > Comments in the page editor: Hide comments unpaints them,
  // Minimize comments keeps their icons and no cards.
  const [commentsView, setCommentsView] = useState<CommentsView>("all");
  const commentsHidden = commentsView === "hidden";
  // The page editor's card column (layer/comment-card.tsx CardColumn): the
  // cards stand in it, inside the pane, never over the notes tray.
  const [columnHost, setColumnHost] = useState<HTMLDivElement | null>(null);
  const inColumn = (cards: React.ReactNode) => (columnHost ? createPortal(cards, columnHost) : cards);
  const [assistantChat, setAssistantChat] = useState<AssistantChat | null>(null);
  const assistantChatRef = useRef(assistantChat);
  assistantChatRef.current = assistantChat;
  // The card's box takes the focus when it replaces the box the reader typed
  // in (the toolbar's, the bar's), and after Start side chat and Ask about
  // this: the next words typed land in it, never on the page.
  const [chatFocusTick, setChatFocusTick] = useState(0);
  useLayoutEffect(() => {
    if (!chatFocusTick) return;
    const focusBox = () => {
      // The conversation view's box when the view is open, else the card's.
      const boxes = [...document.querySelectorAll<HTMLTextAreaElement>("textarea[data-chat-box]")];
      const box = boxes.find((b) => !b.closest("[data-side-card]")) ?? boxes[0];
      if (!box) return false;
      box.focus({ preventScroll: true });
      // The caret goes after the words carried over from the box the reader
      // typed in, so the next keys follow them instead of landing before them.
      box.setSelectionRange(box.value.length, box.value.length);
      return true;
    };
    // In the same commit that swaps the boxes, so no key pressed meanwhile
    // falls between them; a box that mounts a frame later is focused then.
    if (focusBox()) return;
    const raf = requestAnimationFrame(focusBox);
    return () => cancelAnimationFrame(raf);
  }, [chatFocusTick]);
  // The assistant's bar at the bottom of the pane (SPEC.md §29).
  const [bar, setBar] = useState<AssistantBar | null>(null);
  // The bar closed: gone, or away while its command runs.
  const leftBar = (b: AssistantBar | null): AssistantBar | null => (b?.busy ? { ...b, away: true } : null);
  // Highlighting an answer in the chat card (SPEC.md §7): Start side chat,
  // Ask about this, Comment.
  const {
    selection: answerSelection,
    tintRects: answerTintRects,
    hold: holdAnswerSelection,
    clear: clearAnswerSelection,
  } = useAnswerSelection();
  const [chatComments, setChatComments] = useState<AnswerComment[]>([]);
  const [chatCommentQuote, setChatCommentQuote] = useState<string | null>(null);
  const [chatCommentBusy, setChatCommentBusy] = useState(false);
  const sideChatsLoadedFor = useRef<string | null>(null);
  // A stored comment, opened from its icon beside the text — editable in place.
  const [commentCard, setCommentCard] = useState<{
    left: number;
    top: number;
    width: number;
    side: "right" | "left";
    noteId: string | null; // null = comment not in annotationsBySource; read-only
    draft: string;
    saved: string;
    busy: boolean;
    anchor: Anchor | null;
  } | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  // The card a closed link opens: what is this link about?
  const [linkCard, setLinkCard] = useState<LinkCard | null>(null);
  // The pane's visible height: every tool card grows with its content up to
  // this, then its body scrolls (SPEC.md §6). 0 until measured.
  const [paneHeight, setPaneHeight] = useState(0);
  // The pane's width: a card resized by its corner stops 8px short of the
  // pane's right edge, so its buttons stay in view.
  const [paneWidth, setPaneWidth] = useState(0);
  // The mouseup that ends a hold-and-circle gesture must not run selection
  // capture — it would replace the figure popover it just opened.
  const suppressNextMouseUp = useRef(false);
  // When a figure object last opened its tools (DOCS_EVENT.figureTools): a
  // release that came before it, a tap's pointerup and its mouseup on a
  // phone, never closes them.
  const figureToolsAtRef = useRef(-Infinity);

  // Tool block placement, by proximity to the highlighted text: with nothing
  // beside it a new block goes right; with a block already close on the right
  // it goes left; with both sides taken it drops below the existing blocks —
  // right before left, top to bottom. Never over the article.
  const CARD_ESTIMATE = 360;
  const CARD_GAP = 14;
  function claimSideSlot(
    kind: "explain" | "simplify" | "assistant" | "comment" | "link" | "log" | "annotation" | "extract",
    preferredTop: number,
    // The words the card is about: under them when there is no room beside.
    anchor?: Anchor | null,
  ) {
    const measured = measureSideCards(containerRef.current, kind);
    const { rects, articleLeft, articleRight, cw } = measured;
    const words = anchor && containerRef.current ? passageBox(containerRef.current, anchor) : null;
    const underWords = words ? words.bottom + 10 : Math.max(8, preferredTop) + 34;
    // The page editor (SPEC.md §29): one column in the page's right margin,
    // each card level with its words or below the card above; the page moves
    // left to make room, but not for a log card. No room: under the words.
    const shift = docsShiftRef.current;
    const page = richTextRef.current ? pageGeometry(containerRef.current, shift) : null;
    if (page) {
      const kept = kind === "log" ? slotAt(page, shift) : null;
      const place = splitRef.current ? null : kind === "log" ? (kept ? { shift, ...kept } : null) : marginPlace(page);
      if (!place) return { ...belowSlot(page, shift), top: underWords, side: "right" as const };
      const pageMid = (page.pageLeft + page.pageRight) / 2 - shift;
      let top = Math.max(8, preferredTop);
      for (let step = 0; step < 12; step++) {
        const taken = blocksOnSide(rects, pageMid, "right", top, CARD_ESTIMATE);
        if (taken.length === 0) break;
        top = Math.max(...taken.map((r) => r.bottom)) + CARD_GAP;
      }
      if (place.shift !== shift) setDocsShift(place.shift);
      return { left: place.left, width: place.width, top, side: "right" as const };
    }
    // Narrow reader: no room beside the words — the card opens under the
    // paragraph, and the text under it makes room (layoutNarrowCards).
    const col = columnAtRest(measured, cardsRoomRef.current);
    const room = narrowRef.current ? null : cardRoom(col);
    if (!room) {
      const sheet = words && containerRef.current ? sheetCardSlot(containerRef.current, words, cw, CARD_ESTIMATE) : null;
      if (sheet) return { ...sheet, side: "right" as const };
      if (words && overBlock(words, containerRef.current?.clientHeight ?? 0)) {
        return { ...dockUnderWords(words.left, cw), top: words.bottom + 8, side: "right" as const };
      }
      return {
        ...dockBelowCard(col.articleLeft, col.articleRight, cw),
        top: words ? words.blockBottom + 8 : underWords,
        side: "right" as const,
      };
    }
    // A margin too narrow for a card: the column moves left to make it
    // (SPEC.md §6), and stays there while a card is open.
    if (room.shift > 0 && room.shift !== cardsRoomRef.current) {
      cardsRoomRef.current = room.shift;
      setCardsRoom(room.shift);
    }
    const sides = (["right", "left"] as const).filter((s) => room[s]);
    const articleMid = (articleLeft + articleRight) / 2;
    let top = Math.max(8, preferredTop);
    let side: "right" | "left" = sides[0];
    for (let step = 0; step < 12; step++) {
      const free = sides.find((s) => blocksOnSide(rects, articleMid, s, top, CARD_ESTIMATE).length === 0);
      if (free) {
        side = free;
        break;
      }
      // Every side busy at this height: drop below whichever clears first.
      const clears = sides.map((s) =>
        Math.max(...blocksOnSide(rects, articleMid, s, top, CARD_ESTIMATE).map((r) => r.bottom)),
      );
      top = Math.min(...clears) + CARD_GAP;
      side = sides[0];
    }
    // Dropped under the window, the card would open out of view: it opens at
    // its words instead, and the older card above gives up height
    // (settleSideCards).
    const pane = containerRef.current;
    if (pane && top > Math.max(8, preferredTop) && top + CAP_MIN > pane.scrollTop + pane.clientHeight) {
      const over = blocksOnSide(rects, articleMid, sides[0], Math.max(8, preferredTop), CARD_ESTIMATE);
      top = Math.max(8, preferredTop, ...over.map((r) => r.top + CAP_MIN + CARD_GAP));
      side = sides[0];
    }
    return { ...dockSideCard(side, col, cardsRoomRef.current), top, side };
  }
  // Closing a card mid-stream stops its run: nobody will read the rest. A
  // tool conversation's turn in flight stops with its card too.
  function closeExplain() {
    abortToolRun(bubble?.run);
    stopToolChat("explain");
    setBubble(null);
  }
  function stopExplain() {
    abortToolRun(bubble?.run);
  }
  // Regenerate replaces (SPEC.md §4): the annotation a run replaced goes once
  // the new one is stored, so one selection never carries two of the same
  // tool's marks. No toast — the new output is the notice.
  async function discardNote(noteId: string) {
    broadcastNoteRemoved(noteId);
    try {
      await api(`/api/notes/${noteId}`, "DELETE");
    } catch {
      broadcastNoteRestored(noteId);
    }
  }
  function deleteExplain() {
    const card = bubble;
    if (!card?.noteId || card.streaming || card.busy) return;
    setBubble(null);
    deleteWithPill(card.noteId, t(deletedKey(card.kind)));
  }
  function closeSimplify() {
    abortToolRun(simplifyCard?.run);
    stopToolChat("simplify");
    setSimplifyCard(null);
  }
  function stopSimplify() {
    abortToolRun(simplifyCard?.run);
  }
  function deleteSimplify() {
    const card = simplifyCard;
    if (!card?.noteId || card.streaming || card.busy) return;
    setSimplifyCard(null);
    deleteWithPill(card.noteId, t(deletedKey("simplify")));
  }
  // Regenerate: the tool runs again on the same selection, in the same card,
  // and the new output replaces the old (SPEC.md §4). Visualize regenerates
  // like the rest, and stays Unitos Ultra.
  async function regenerateBubble() {
    const card = bubble;
    if (!card || !card.anchor || card.streaming || card.busy) return;
    if (card.kind === "visualize" && !ultra) {
      showToast(t("reader.visualizeNeedsUltra"), plansAction);
      return;
    }
    const { kind, anchor } = card;
    const slot: SideSlot = { left: card.left, top: card.top, width: card.width, side: card.side };
    await runBubble(kind, anchor, slot, card);
  }
  async function regenerateSimplify() {
    const card = simplifyCard;
    if (!card || card.streaming || card.busy) return;
    const { anchor } = card;
    const slot: SideSlot = { left: card.left, top: card.top, width: card.width, side: card.side };
    await runSimplify(anchor, slot, card);
  }
  function closeAssistantChat() {
    clearAnswerSelection();
    // A turn in flight goes on: it lands on the conversation, and the mark
    // reopens the card with it. Stop stops a run, never a close (SPEC.md §6);
    // a message queued under it waits in the card's draft.
    setAssistantChat(null);
  }
  // The card's trash (SPEC.md §7): no ask; the notes' Undo pill offers Undo,
  // and once it goes the conversation goes through DELETE /api/notes/:id,
  // kept for History's Restore. Its mark goes now and comes back on Undo.
  function deleteAssistantConversation() {
    const chat = assistantChat;
    if (!chat?.noteId || chat.busy) return;
    const noteId = chat.noteId;
    setAssistantChat(null);
    deleteConversationWithUndo({
      noteId,
      message: t("outline.conversationDeleted"),
      gone: () => broadcastNoteRemoved(noteId),
      back: () => broadcastNoteRestored(noteId),
      failed: () => showError(t("assistant.conversationDeleteFailed")),
    });
  }
  function closeCommentCard() {
    setCommentCard(null);
  }
  function closeLinkCard() {
    setLinkCard(null);
  }

  // Ctrl/Cmd+C copies the highlighted text (SPEC.md §6). The article tints the
  // highlighted text itself while the toolbar is open on it, and painting
  // that tint replaces the block's marks, which takes the browser's own
  // selection with it (the comment on
  // highlightsByBlock's "selection" kind explains why), so the system copy
  // would have nothing left to act on. The anchor's quotedText is the same
  // text, so this copies exactly what a working native copy would have.
  // Everywhere else — a real native selection anywhere on the page, any text
  // box — the browser's own copy runs, untouched.
  async function copySelection() {
    // Read through the refs, not the state: the Ctrl/Cmd+C effect below closes
    // over this function once, at mount, so a direct read would stay the
    // initial null forever.
    const quote = popoverRef.current?.anchor.quotedText;
    if (!quote) return;
    try {
      await navigator.clipboard.writeText(quote);
      showToast(t("reader.copied"));
    } catch {
      showToast(t("reader.copyFailed"));
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "c") return;
      if (!popoverRef.current) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && !active.closest("[data-edit-block]") && isTextEntry(active)) return;
      // A real native selection anywhere — the article's own editable while
      // editing, Explain's bubble, a card's text — is the browser's to copy.
      if (window.getSelection()?.toString()) return;
      e.preventDefault();
      void copySelection();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cards are freely moveable: drag the header. Buttons and inputs still work.
  // The card's head row is its handle (SPEC.md §6): a press that moves
  // before TOUCH_HOLD_MS moves the card; a still hold of TOUCH_HOLD_MS lifts
  // its annotation to carry onto a note — one time for a mouse and a finger,
  // long enough that a rest before the drag still moves the card.
  function dragCard(
    getPos: () => { left: number; top: number } | null,
    apply: (left: number, top: number) => void,
    reference: AnnotationReference | null = null,
  ) {
    return (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      if ((e.target as Element).closest("button, textarea, input, a")) return;
      const start = getPos();
      if (!start) return;
      e.preventDefault();
      const fromX = e.clientX;
      const fromY = e.clientY;
      let hold =
        reference && dropOpen
          ? window.setTimeout(() => {
              hold = 0;
              onUp();
              stopClickAfterDrag();
              document.body.style.userSelect = "none";
              startCardDrag(
                { clientX: fromX, clientY: fromY },
                { kind: "annotation", ids: [reference.annotationId], label: reference.words, reference },
                () => {
                  document.body.style.userSelect = "";
                },
              );
            }, TOUCH_HOLD_MS)
          : 0;
      const container = containerRef.current;
      // A dragged card follows the pointer at once: the slide a pushed card
      // makes (globals.css [data-side-card]) is off while the drag lasts.
      const card = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-side-card]");
      card?.setAttribute("data-dragging", "");
      // A card the reader moved stays where they put it: the narrow reader's
      // layout leaves it alone (layoutNarrowCards).
      const kind = card?.dataset.sideCard;
      let moved = false;
      // While the pointer moves, the card moves by its style alone, so a move
      // renders nothing; the drop writes where it landed.
      let at = start;
      const onMove = (ev: PointerEvent) => {
        if (hold) {
          if (Math.hypot(ev.clientX - fromX, ev.clientY - fromY) <= HOLD_TOLERANCE_PX) return;
          window.clearTimeout(hold);
          hold = 0;
        }
        if (!moved && kind) {
          moved = true;
          movedCardsRef.current.add(`${kind}:${layerSeenRef.current[kind] ?? ""}`);
        }
        const maxLeft = (container?.clientWidth ?? 1200) - 80;
        at = {
          left: Math.max(4, Math.min(start.left + ev.clientX - fromX, maxLeft)),
          top: Math.max(4, start.top + ev.clientY - fromY),
        };
        if (card) card.style.translate = `${at.left - start.left}px ${at.top - start.top}px`;
        else apply(at.left, at.top);
      };
      const onUp = () => {
        window.clearTimeout(hold);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (card && moved) {
          flushSync(() => apply(at.left, at.top));
          card.style.translate = "";
        }
        card?.removeAttribute("data-dragging");
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };
  }
  // The fading hint that replaces the Edit button. Shows on document open until
  // the reader double-clicks into edit mode once.
  const [editHint, setEditHint] = useState(false);
  // Where the hint shows: beside the article, or as a row under the pane.
  const [hintBeside, setHintBeside] = useState(true);
  // Slides and sheets are edited a line or a cell at a time (replica-edit.ts)
  // and have no figure: the hint says their own words, and is its own hint
  // (a reader who learned the article's hint has not learned this one).
  const officeDocument = blocks.some((b) => b.type === "SLIDE" || b.type === "SHEET");
  const officeHint: TKey = blocks.some((b) => b.type === "SLIDE") ? "reader.editHintSlides" : "reader.editHintSheets";
  const hintKey = officeDocument ? "unitos-edit-hint-office" : "unitos-edit-hint";
  const hintWords = () => (officeDocument ? t(officeHint) : t(coarse ? "reader.touchHint" : "reader.editHint"));

  // Offline, the tools that need a model are off (SPEC.md §17): their rows
  // are dimmed, their tooltip says why, and a press shows the plain message.
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const aiFetch = (path: string, init: RequestInit) => fetchWithModel(path, init, t("common.offlineAi"), t);

  // Coarse pointer (tablet, phone): the selection tools dock under the
  // selection, the rows are tap-sized, and the colors and Add to notes sit
  // inside the same box instead of floating beside it.
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(pointer: coarse)");
    const apply = () => setCoarse(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  // Switching documents client-side keeps this component mounted. Every piece
  // of selection-scoped state references the old document's blocks — drop it,
  // or a stale anchor writes an annotation into the wrong document.
  // Adjust-during-render, same pattern as useOutline's tree reset.
  const [prevDocumentId, setPrevDocumentId] = useState(documentId);
  if (prevDocumentId !== documentId) {
    setPrevDocumentId(documentId);
    setPopover(null);
    setSubmenu(null);
    setBubble(null);
    setSimplifyCard(null);
    setAssistantChat(null);
    setCommentCard(null);
    setCommentsView("all");
    setLinkCard(null);
    setAnnotationCard(null);
    setEditMode(false);
    setLocalAnchors({});
    setLocalLinks([]);
    setRemovedNotes({});
    freshSpansRef.current = new Set();
    setDistillOpen(false);
    setDistillShownId(null);
    setDistillRun(null);
    setDistillError(null);
    setLocalDistillations([]);
    setSpanFlash(null);
    setLocalExtractions([]);
    setExtractCard(null);
    distillAbortRef.current?.abort();
    for (const controller of toolRunsRef.current.values()) controller.abort();
    toolRunsRef.current.clear();
    distillReturnScroll.current = null;
    voiceRunRef.current += 1;
    voiceAudioRef.current?.pause();
    voiceAudioRef.current = null;
    voicePcmRef.current?.stop();
    voicePcmRef.current = null;
    voiceAbortRef.current?.abort();
    window.speechSynthesis?.cancel();
    setVoice("idle");
  }

  // Selection → block-relative offsets via data-block-id (SPEC.md §5). DOM ranges are never persisted.
  // Edit mode marks blocks with data-edit-block instead; both carry the block id.
  // `given`: a range to read in place of the browser's selection — the
  // tint's, when the focus sits in a toolbar field (tintRange).
  const captureSelection = useCallback((given?: Range | null): Popover | null => {
    const container = containerRef.current;
    if (!container) return null;
    // A page editor's passage is read from its document (SPEC.md §29); a
    // drag across table cells selects the cells, and their words are the
    // passage.
    const pageEditor = richTextRef.current ? pageEditorIn(container) : null;
    const selection = window.getSelection();
    const selected =
      given ?? (selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null);
    // A selection that starts in a core (SPEC.md §28) is the collapsed view's
    // words, drawn over the page's text: it is read as the block reader
    // reads it.
    const start = selected?.startContainer;
    const inCore = Boolean((start instanceof Element ? start : start?.parentElement)?.closest("[data-collapsed]"));
    const cells = pageEditor && !inCore && !given ? pageCellSelection(pageEditor) : null;
    const range = cells?.range ?? selected;
    if (!range || !container.contains(range.commonAncestorContainer)) return null;
    const pageSelection = cells ?? (pageEditor && !inCore ? pageSelectionOfRange(pageEditor, range) : null);
    const pageSegments = pageSelection?.segments ?? null;

    const blockOf = (node: Node): HTMLElement | null => {
      const el = node instanceof HTMLElement ? node : node.parentElement;
      return el?.closest("[data-block-id], [data-edit-block]") ?? null;
    };
    const startBlock = blockOf(range.startContainer);
    const endBlock = blockOf(range.endContainer);
    // A drag that starts off the blocks but on the article — the title, the
    // label over it, the space between blocks — still reads the blocks it
    // reaches: the first from its start, as a drag from the margin does.
    const startEl = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const onArticle =
      Boolean(startEl?.closest("article")) &&
      !startEl?.closest("[data-side-card], [data-log-card], [data-selection-popover], [data-anchor-skip]");
    if (!startBlock && !pageSegments && !onArticle) return null;
    // A layer inside this one (the article card in the video pane, SPEC.md
    // §11) takes its own selections: a block whose nearest reader root is
    // not this container belongs to that layer.
    const own = (el: Element) => el.closest("[data-reader-root]") === container;
    if (startBlock && !own(startBlock)) return null;

    // The passage: every block the selection touches, in reading order, one
    // segment per block (lib/anchors/passage.ts). A rendered equation's DOM
    // text is not the stored TeX, and a page's DOM text is its label and the
    // Highlight & ask card, not stored text: neither takes a span, and a
    // selection that crosses one leaves it out (truncated says so).
    const blockEls = Array.from(
      container.querySelectorAll<HTMLElement>("[data-block-id], [data-edit-block]"),
    ).filter((el) => own(el) && (el === startBlock || el === endBlock || range.intersectsNode(el)));
    const segments: Segment[] = pageSegments ?? [];
    const segmentEls: HTMLElement[] = [];
    let truncated = pageSelection?.truncated ?? false;
    // A core's words (SPEC.md §28) take the core key: their anchor is in the
    // collapsed view's layer. A passage stays in one layer — the first
    // block's — and a block of the other layer is left out.
    const firstCore = startBlock?.hasAttribute("data-collapsed") ?? false;
    for (const el of pageSegments ? [] : blockEls) {
      const blockId = el.dataset.blockId ?? el.dataset.editBlock;
      // A block the page editor's collapsed view does not draw is no part
      // of what the reader sees between two cores.
      if (!blockId || el.getClientRects().length === 0) continue;
      const core = el.hasAttribute("data-collapsed");
      if (core !== firstCore) {
        truncated = true;
        continue;
      }
      const id = core ? coreKey(blockId) : blockId;
      const type = core ? undefined : blocksRef.current.find((b) => b.id === id)?.type;
      if (el.hasAttribute("data-math-block") || type === "PAGE" || type === "EQUATION") {
        truncated = true;
        continue;
      }
      // Offsets over the block's anchorable text, never Range.toString():
      // inline controls ([data-anchor-skip], e.g. extract chips) render text
      // the stored block text does not have, and counting it would shift
      // every offset after it. The quote is sliced from the same walked text,
      // so the anchor is exactly the selected text.
      const text = anchorableText(el);
      const start = el === startBlock ? anchorableOffset(el, range.startContainer, range.startOffset) : 0;
      const end = el === endBlock ? anchorableOffset(el, range.endContainer, range.endOffset) : text.length;
      if (end <= start) continue;
      const quote = text.slice(start, end);
      if (!quote.trim()) continue;
      segments.push({
        blockId: id,
        startOffset: start,
        endOffset: end,
        quotedText: quote,
        prefix: text.slice(Math.max(0, start - 32), start),
        suffix: text.slice(end, end + 32),
      });
      segmentEls.push(el);
    }
    if (segments.length === 0) return null;
    const first = segments[0];
    const { blockId, startOffset, endOffset, quotedText, prefix, suffix } = first;

    const containerRect = container.getBoundingClientRect();
    // The words' own lines: a drag that starts on the title or the label
    // over it reads from the first block (above), and the toolbox stands
    // level with that block's words, not with the title. The range's lines
    // are cut to the blocks the passage reads.
    const spanTop = segmentEls[0]?.getBoundingClientRect().top ?? -Infinity;
    const spanBottom = segmentEls[segmentEls.length - 1]?.getBoundingClientRect().bottom ?? Infinity;
    const lineRects = Array.from(range.getClientRects()).filter(
      (r) => r.width > 0 && r.height > 0 && r.bottom > spanTop && r.top < spanBottom,
    );
    const rect =
      lineRects.length > 0
        ? (() => {
            const left = Math.min(...lineRects.map((r) => r.left));
            const top = Math.min(...lineRects.map((r) => r.top));
            const right = Math.max(...lineRects.map((r) => r.right));
            const bottom = Math.max(...lineRects.map((r) => r.bottom));
            return new DOMRect(left, top, right - left, bottom - top);
          })()
        : range.getBoundingClientRect();
    const rawX = rect.left + rect.width / 2 - containerRect.left;
    const margin = Math.min(240, containerRect.width / 2);
    const articleRect = container.querySelector("article")?.getBoundingClientRect();
    const textLeft = articleRect ? articleRect.left - containerRect.left + 24 : 24;
    const yTop = Math.max(8, rect.top - containerRect.top + container.scrollTop);
    // The rail's side follows the tool blocks nearby and the room beside
    // the words (toolboxSide). The page editor (SPEC.md §29): beside the
    // page's right edge, else over its margin, else under the words.
    const { rects: cardRects, articleRight, cw } = measureSideCards(container);
    const shift = docsShiftRef.current;
    const pageGeo = pageEditor ? pageGeometry(container, shift) : null;
    // An open card beside the page where the toolbox would stand: that side
    // is not clear, as in the block reader (toolboxSide), and the toolbox
    // goes under the words.
    const cardBesidePage =
      pageGeo !== null && cardRects.some((r) => r.left > rawX && r.top < yTop + TOOLBOX_ESTIMATE && r.bottom > yTop - 40);
    const side = window.matchMedia("(pointer: coarse)").matches
      ? ("below" as const)
      : pageGeo
        ? cardBesidePage || (toolbarLeft(pageGeo, shift, 176) === null && toolbarShift(pageGeo, shift, 176) === null)
          ? ("below" as const)
          : ("right" as const)
        : toolboxSide(container, yTop);
    // The toolbox's first row centers on the selection's first line, as
    // Google Docs' buttons do.
    const firstLine = lineRects[0] ?? rect;
    const lineTop = firstLine.top + firstLine.height / 2 - 20;
    const headerBottom = pageGeo
      ? container.querySelector(".docs-header")?.getBoundingClientRect().bottom
      : undefined;
    // The toolbox stands clear of the page editor's toolbar.
    const pageTop = headerBottom !== undefined ? Math.max(lineTop, headerBottom + 56) : lineTop;
    // Near the pane's top edge on screen — the document's first lines, or
    // the line at the top after a scroll — the toolbox moves down clear of
    // the Collapse and Extract chips, which stick to the pane's top
    // (reader.tsx), so both stay in reach.
    const readerBelow = !pageGeo && side === "below";
    const nearTop = !pageGeo && (readerBelow || firstLine.top - containerRect.top < 100);
    const readerTop = nearTop ? Math.max(yTop, container.scrollTop + (side === "right" ? 56 : 48)) : yTop;
    return {
      anchor: {
        blockId,
        startOffset,
        endOffset,
        quotedText,
        prefix,
        suffix,
        ...(segments.length > 1 ? { segments } : {}),
      },
      x: Math.max(margin, Math.min(rawX, containerRect.width - margin)),
      y: rect.bottom - containerRect.top + container.scrollTop + (side === "below" ? 14 : 6),
      wordsTop: firstLine.top - containerRect.top + container.scrollTop,
      yTop:
        pageGeo && side === "right"
          ? Math.max(8, pageTop - containerRect.top + container.scrollTop)
          : readerTop,
      textLeft,
      truncated,
      side,
      rightBase: articleRight + 10,
      cw,
      ...(pageGeo ? { page: { geo: pageGeo } } : {}),
    };
  }, []);
  // Read by the drag-start handler below, a mount-time effect with no deps.
  const captureSelectionRef = useRef(captureSelection);
  captureSelectionRef.current = captureSelection;

  // The layers over the article, newest first for Escape (SPEC.md §6): each
  // layer's identity, and the order the layers opened in. A card that runs
  // again or opens on other words is a new layer.
  const layerSeenRef = useRef<Record<string, string | null>>({});
  const layerOpenedRef = useRef<Record<string, number>>({});
  const layerKeys: Record<string, string | null> = {
    popover: popover ? `${popover.anchor.blockId}:${popover.anchor.startOffset}:${popover.anchor.endOffset}` : null,
    pendingLink: pendingLink ? "pending" : null,
    linkPick: pickHere ? pickHere.linkId : null,
    explain: bubble ? `${bubble.run ?? ""}:${bubble.noteId ?? ""}:${bubble.kind}` : null,
    simplify: simplifyCard ? `${simplifyCard.run ?? ""}:${simplifyCard.noteId ?? ""}` : null,
    assistant: assistantChat ? `${assistantChat.noteId ?? ""}:${assistantChat.anchor?.blockId ?? ""}:${assistantChat.anchor?.startOffset ?? ""}` : null,
    bar: bar && !bar.away ? bar.key : null,
    comment: commentCard ? `${commentCard.noteId ?? ""}:${commentCard.anchor?.blockId ?? ""}` : null,
    link: linkCard ? linkCard.linkId : null,
    annotation: annotationCard ? annotationCard.sourceId : null,
    extract: extractCard ? extractCard.id : null,
    chooser: stackChooser ? stackChooser.sources.join(",") : null,
  };
  for (const [layer, key] of Object.entries(layerKeys)) {
    if (layerSeenRef.current[layer] === key) continue;
    layerSeenRef.current[layer] = key;
    if (key !== null) layerOpenedRef.current[layer] = nextLayerSeq();
  }
  // The keyboard (SPEC.md §6): a card opened from the keys takes the focus,
  // and a layer closed from the keys gives it back to what opened it — the
  // mark or chip, the page editor's words — else to a mark in the card's
  // paragraph. Each layer's opening and closing is noted here and acted on
  // after the render (useEffect below).
  const layerShownRef = useRef<Record<string, boolean>>({});
  const layerOpenerRef = useRef<Record<string, { el: HTMLElement | null; blockId: string | null }>>({});
  const layerFocusRef = useRef<{ opened: string | null; closed: string[] }>({ opened: null, closed: [] });
  const layerBlocks: Record<string, string | null | undefined> = {
    explain: bubble?.anchor?.blockId,
    simplify: simplifyCard?.anchor?.blockId,
    assistant: assistantChat?.anchor?.blockId,
    comment: commentCard?.anchor?.blockId,
    link: linkCard?.anchor?.blockId,
    annotation: annotationCard?.anchor?.blockId,
    extract: extractCard?.anchor?.blockId,
  };
  for (const [layer, key] of Object.entries(layerKeys)) {
    const shown = key !== null;
    if (Boolean(layerShownRef.current[layer]) === shown) continue;
    layerShownRef.current[layer] = shown;
    if (shown) {
      const active = typeof document === "undefined" ? null : document.activeElement;
      layerOpenerRef.current[layer] = {
        el: active instanceof HTMLElement && active !== document.body ? active : null,
        blockId: layerBlocks[layer] ?? null,
      };
      layerFocusRef.current.opened = layer;
    } else layerFocusRef.current.closed.push(layer);
  }
  // What a card's box holds that the reader typed and has not sent: kept by
  // the card's annotation, so a card closed by Escape or a click reopens from
  // its mark with the words still in its box.
  // Kept in localStorage too (unitos-card-drafts, by note id), so a reload or
  // a crash keeps them as well (SPEC.md §6). A comment's draft keeps the
  // text it was typed on (its base), so a reopen after a change made
  // elsewhere puts the two together instead of showing stale words.
  // This tab writes only the drafts it changed, over what storage holds now:
  // another tab on the same document keeps its own (toolbar-drafts.ts).
  const cardDraftsRef = useRef<Record<string, string> | null>(null);
  const cardBasesRef = useRef<Record<string, string> | null>(null);
  if (cardDraftsRef.current === null) cardDraftsRef.current = loadCardDrafts();
  if (cardBasesRef.current === null) cardBasesRef.current = loadCardDraftBases();
  const draftChangesRef = useRef(new Map<string, string | null>());
  const baseChangesRef = useRef(new Map<string, string | null>());
  // What this tab's open cards last held, by key: a card that shows the
  // same words again writes nothing, so it never undoes another tab's draft.
  const draftShownRef = useRef(new Map<string, string | null>());
  useEffect(() => {
    if (draftChangesRef.current.size === 0 && baseChangesRef.current.size === 0) return;
    writeCardDrafts(draftChangesRef.current, baseChangesRef.current);
    draftChangesRef.current = new Map();
    baseChangesRef.current = new Map();
  });
  // Another tab wrote: its drafts come in, and this tab's unwritten ones stay.
  useEffect(
    () =>
      onCardDraftsChange(() => {
        const drafts = loadCardDrafts();
        const bases = loadCardDraftBases();
        for (const [key, text] of draftChangesRef.current) {
          if (text === null) delete drafts[key];
          else drafts[key] = text;
        }
        for (const [key, base] of baseChangesRef.current) {
          if (base === null) delete bases[key];
          else bases[key] = base;
        }
        cardDraftsRef.current = drafts;
        cardBasesRef.current = bases;
      }),
    [],
  );
  /** Keep `text` as the draft under `key` (null drops it), with the text it
      was typed on when it has one. */
  function setCardDraft(key: string, text: string | null, base: string | null = null) {
    const drafts = (cardDraftsRef.current ??= {});
    const bases = (cardBasesRef.current ??= {});
    if (text === null) delete drafts[key];
    else drafts[key] = text;
    if (text === null || base === null) delete bases[key];
    else bases[key] = base;
    draftChangesRef.current.set(key, text);
    baseChangesRef.current.set(key, text === null ? null : base);
  }
  const keepCardDraft = (noteId: string | null | undefined, text: string, saved: string | null = null) => {
    if (!noteId) return;
    const next = text !== (saved ?? "") && text.trim() ? text : null;
    if (draftShownRef.current.has(noteId) && draftShownRef.current.get(noteId) === next) return;
    draftShownRef.current.set(noteId, next);
    setCardDraft(noteId, next, saved);
  };
  // The page closes, or a box goes, with words the card's state does not
  // hold yet (kept-field.tsx): the draft goes to storage now.
  const persistCardDraftNow = (noteId: string | null | undefined, text: string, saved: string | null = null) => {
    keepCardDraft(noteId, text, saved);
    writeCardDrafts(draftChangesRef.current, baseChangesRef.current);
    draftChangesRef.current = new Map();
    baseChangesRef.current = new Map();
  };
  // Words that never reached the server go back to the card's draft when the
  // card is closed: they show in its box when its mark opens it again.
  const returnToCardDraft = (key: string, text: string) => {
    const kept = cardDraftsRef.current?.[key] ?? "";
    const next = joinWords(text, kept);
    draftShownRef.current.delete(key);
    setCardDraft(key, next, cardBasesRef.current?.[key] ?? null);
  };
  // A comment's draft when its card opens again (SPEC.md §6): as typed while
  // the stored comment is still the one it was typed on; after a change made
  // elsewhere, put together with the stored comment, as a note's editor does,
  // so the next Save never writes the old words over the change.
  const reopenedDraft = (noteId: string, stored: string): string => {
    const draft = cardDraftsRef.current?.[noteId];
    if (draft === undefined) return stored;
    const base = cardBasesRef.current?.[noteId];
    if (base === undefined || base.trim() === stored.trim()) return draft;
    return reconcileNoteText(base.trim(), stored.trim(), draft.trim(), conflictLabels()).text;
  };
  const reopenedDraftRef = useRef(reopenedDraft);
  reopenedDraftRef.current = reopenedDraft;
  if (bubble) keepCardDraft(bubble.noteId, withQueued(bubble.input, bubble.queue));
  if (simplifyCard) keepCardDraft(simplifyCard.noteId, withQueued(simplifyCard.input, simplifyCard.queue));
  if (assistantChat) {
    // Each thread keeps its own words: the conversation's, and each side
    // chat's under its own note.
    keepCardDraft(assistantChat.noteId, withQueued(threadInput(assistantChat, null), queuedIn(assistantChat, null)));
    for (const side of assistantChat.sideChats ?? []) {
      keepCardDraft(side.noteId, withQueued(threadInput(assistantChat, side.key), queuedIn(assistantChat, side.key)));
    }
  }
  if (commentCard) keepCardDraft(commentCard.noteId, commentCard.draft, commentCard.saved);
  if (annotationCard) keepCardDraft(annotationCard.noteId, annotationCard.draft, annotationCard.saved);
  // Close one layer. A run in it goes on: Stop stops a run, never Escape or a
  // click; what lands is kept on the annotation and its mark reopens it.
  function closeLayer(layer: string) {
    if (layer === "popover") {
      setPopover(null);
      setSubmenu(null);
      // The page editor keeps the selection, as Google Docs does.
      if (!richTextRef.current) window.getSelection()?.removeAllRanges();
    } else if (layer === "pendingLink") broadcastPendingLink(null);
    else if (layer === "linkPick") storeLinkPick(null);
    else if (layer === "explain") setBubble(null);
    else if (layer === "simplify") setSimplifyCard(null);
    else if (layer === "assistant") {
      clearAnswerSelection();
      setAssistantChat(null);
    } else if (layer === "bar") setBar(leftBar);
    else if (layer === "comment") setCommentCard(null);
    else if (layer === "link") setLinkCard(null);
    else if (layer === "annotation") setAnnotationCard(null);
    else if (layer === "extract") setExtractCard(null);
    else if (layer === "chooser") setStackChooser(null);
  }
  const closeLayerRef = useRef(closeLayer);
  closeLayerRef.current = closeLayer;
  const openLayersRef = useRef<string[]>([]);
  openLayersRef.current = Object.entries(layerKeys)
    .filter(([, key]) => key !== null)
    .map(([layer]) => layer)
    .sort((a, b) => (layerOpenedRef.current[b] ?? 0) - (layerOpenedRef.current[a] ?? 0));
  // A click on the pane outside every card closes the cards that have
  // nothing left to do: no run in flight, no typed words in their box.
  function closeIdleCards() {
    setBubble((b) => (b && !b.streaming && !b.busy && !b.input.trim() ? null : b));
    setSimplifyCard((c) => (c && !c.streaming && !c.busy && !c.input.trim() ? null : c));
    setAssistantChat((c) => {
      if (!c || c.busy || c.input.trim() || (c.queue?.length ?? 0) > 0) return c;
      clearAnswerSelection();
      return null;
    });
    setCommentCard((c) => (c && !c.busy && c.draft === c.saved ? null : c));
    setLinkCard((c) => (c && !c.busy && !c.draft.trim() ? null : c));
    setAnnotationCard((c) => (c && !c.busy && c.draft === c.saved ? null : c));
    setExtractCard(null);
    setStackChooser(null);
  }
  const closeIdleCardsRef = useRef(closeIdleCards);
  closeIdleCardsRef.current = closeIdleCards;

  // A quote dragged from the selection landed in a note: the selection was
  // used, so its toolbar and tint go (SPEC.md §6).
  useEffect(() => {
    const onLanded = () => {
      if (!popoverRef.current || popoverRef.current.figure) return;
      setPopover(null);
      setSubmenu(null);
      if (!richTextRef.current) window.getSelection()?.removeAllRanges();
    };
    window.addEventListener(QUOTE_LANDED_EVENT, onLanded);
    return () => window.removeEventListener(QUOTE_LANDED_EVENT, onLanded);
  }, []);

  // Escape closes one layer, the newest first (SPEC.md §6): the toolbar, a
  // pending link, a card — or a menu of the page opened after them (the
  // document list, History, Contents: lib/escape-layers.ts). It stops no
  // run. With nothing open it leaves edit mode, saving unsaved typing on
  // the way out.
  useEffect(
    () =>
      addEscapeSource(() => {
        const top = openLayersRef.current[0];
        if (top) return { seq: layerOpenedRef.current[top] ?? 0, close: () => closeLayerRef.current(top) };
        if (editModeRef.current) return { seq: 0, close: () => leaveEditMode() };
        return null;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // The keyboard and the layers (SPEC.md §6), after each render: a card
  // opened from the keys takes the focus — its field, else its first
  // control; a layer closed from the keys, with the focus gone with it,
  // gives the focus back to what opened it.
  const keyAtRef = useRef(0);
  // The card the keys opened, while its run lands: a card that draws its
  // answer anew (its streaming box gives way to the answer) loses the focus
  // to the page, and it comes back to the card — until a press elsewhere.
  const keyCardRef = useRef<{ layer: string; until: number } | null>(null);
  // Whether the keys opened each layer: only a layer the keys opened gives
  // the focus back to its opener when it closes. A layer the pointer opened
  // gives it to the page, with no ring.
  const layerByKeyRef = useRef<Record<string, boolean>>({});
  useEffect(() => {
    const onKey = () => {
      keyAtRef.current = Date.now();
    };
    const onPointer = () => {
      keyAtRef.current = 0;
      keyCardRef.current = null;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  useEffect(() => {
    const { opened, closed } = layerFocusRef.current;
    const held = keyCardRef.current;
    if (opened === null && closed.length === 0) {
      if (!held || Date.now() > held.until || document.activeElement !== document.body) return;
      const card = containerRef.current?.querySelector<HTMLElement>(CARD_OF_LAYER[held.layer] ?? "");
      Array.from(card?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
        .find((el) => el.dataset.track !== "annotation-drag")
        ?.focus({ preventScroll: true });
      return;
    }
    keyCardRef.current = null;
    layerFocusRef.current = { opened: null, closed: [] };
    const container = containerRef.current;
    if (opened) layerByKeyRef.current[opened] = Date.now() - keyAtRef.current <= KEY_FOCUS_MS;
    if (!container || Date.now() - keyAtRef.current > KEY_FOCUS_MS) return;
    const words = (blockId: string | null) => {
      const editor = richTextRef.current ? pageEditorIn(container) : null;
      if (editor) {
        editor.view.focus();
        return;
      }
      if (!blockId) return;
      container
        .querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"] [data-source-id][tabindex="0"]`)
        ?.focus({ preventScroll: true });
    };
    requestAnimationFrame(() => {
      const active = document.activeElement;
      const card = opened && CARD_OF_LAYER[opened] ? container.querySelector<HTMLElement>(CARD_OF_LAYER[opened]) : null;
      if (card) {
        if (card.contains(active)) return;
        // Its field, else its first control past the grip that drags it.
        const target =
          card.querySelector<HTMLElement>("textarea:not([disabled]), input:not([disabled])") ??
          Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE)).find((el) => el.dataset.track !== "annotation-drag");
        target?.focus({ preventScroll: true });
        if (opened) keyCardRef.current = { layer: opened, until: Date.now() + 15_000 };
        return;
      }
      // The focus is gone with the layer: on the page's body, or in the
      // card that leaves (Presence keeps it for its exit, inert).
      if (active && active !== document.body && active.isConnected && !active.closest(".presence-exit")) return;
      const layer = closed[closed.length - 1];
      const opener = layer ? layerOpenerRef.current[layer] : undefined;
      if (!opener) return;
      if (!layerByKeyRef.current[layer]) {
        if (richTextRef.current) pageEditorIn(container)?.view.focus();
        return;
      }
      if (opener.el?.isConnected && !opener.el.closest(".ProseMirror")) opener.el.focus({ preventScroll: true });
      else if (opener.el?.closest(".ProseMirror") || layer !== "popover") words(opener.blockId);
    });
  });
  // Tab and the toolbox (SPEC.md §6): while the toolbox is open and the
  // focus is on the page — the words, the page editor's text in Viewing —
  // Tab goes to its first row, before the marks and chips after the words;
  // Shift+Tab on its first row gives the focus back to the words, the
  // selection kept. In Editing and Suggesting, Tab with a caret, over
  // lines, or in a list line or a table cell is the text's (indent, nest a
  // list, the next cell); over words inside one line of a paragraph or a
  // heading it goes to the toolbox; with no toolbox open it is the text's.
  // Alt+F10 or Shift+F10 go to the first row in every mode and every reader.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const toolboxRows = () => {
      const box = container.querySelector<HTMLElement>("[data-layer-toolbar]");
      const rows = box ? Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0) : [];
      return { box, rows };
    };
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (!popoverRef.current) return;
      const { box, rows } = toolboxRows();
      if (!box || rows.length === 0) return;
      const active = document.activeElement;
      if (active && box.contains(active)) {
        if (!e.shiftKey || active !== rows[0]) return;
        e.preventDefault();
        const editor = richTextRef.current ? pageEditorIn(container) : null;
        if (editor) editor.view.focus();
        else (active as HTMLElement).blur();
        return;
      }
      // Editing and Suggesting: Tab is the text's, but words selected inside
      // one line of a paragraph or a heading go to the toolbox too
      // (tabOpensToolbox, keys.ts).
      const pageEditor = richTextRef.current ? pageEditorIn(container) : null;
      if (pageEditor?.isEditable && active?.closest(".ProseMirror") && !tabOpensToolbox(pageEditor.state)) return;
      const onPage =
        !active ||
        active === document.body ||
        (container.contains(active) &&
          (active.closest(".ProseMirror") !== null || active.matches("mark") || !active.matches(FOCUSABLE)));
      if (!onPage || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      rows[0].focus({ preventScroll: true });
    };
    const onF10 = (e: KeyboardEvent) => {
      if (e.key !== "F10" || e.altKey === e.shiftKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (!popoverRef.current) return;
      const { box, rows } = toolboxRows();
      if (!box || rows.length === 0) return;
      const active = document.activeElement;
      if (active && active !== document.body && !container.contains(active)) return;
      e.preventDefault();
      e.stopPropagation();
      rows[0].focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onTab, true);
    document.addEventListener("keydown", onF10, true);
    return () => {
      document.removeEventListener("keydown", onTab, true);
      document.removeEventListener("keydown", onF10, true);
    };
  }, []);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Where the press started: a click that ends a drag (a card moved by
    // its header, an annotation dragged by its grip) is no click outside.
    let press: { x: number; y: number } | null = null;
    const onPress = (e: PointerEvent) => {
      press = { x: e.clientX, y: e.clientY };
      // The page editor and the edit mode skip the click below: there a
      // press outside the chooser closes it, a tap on a phone too.
      if (
        (editModeRef.current || richTextRef.current) &&
        openLayersRef.current.includes("chooser") &&
        !(e.target instanceof Element && e.target.closest("[data-stack-chooser]"))
      )
        setStackChooser(null);
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || editModeRef.current || richTextRef.current) return;
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || !container.contains(target)) return;
      // A press on a card, a control, or a mark is its own; a drag that
      // selected words opens the toolbar.
      if (
        target.closest(
          "[data-selection-popover], [data-side-card], [data-log-card], [data-annotation-card], [data-anchor-skip], mark, a, button, input, textarea, select, [role=dialog], [contenteditable=true]",
        )
      )
        return;
      if (window.getSelection()?.isCollapsed === false) return;
      // A click on a core reads its block whole (SPEC.md §28); the button
      // beside it folds it again.
      const core = target.closest<HTMLElement>("[data-collapsed]");
      if (core?.dataset.blockId) {
        readWholeRef.current(core.dataset.blockId);
        return;
      }
      closeIdleCardsRef.current();
    };
    window.addEventListener("pointerdown", onPress, true);
    container.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      container.removeEventListener("click", onClick);
    };
  }, []);

  // Selection → popover, in reading AND edit mode: highlighting text while
  // editing offers the same tools.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // A press on the article, outside the toolbar and off the text under it,
    // closes the toolbar at once. The tint the toolbar keeps on its text is
    // the selection's color, so a toolbar left open under a new drag shows
    // two selections — the old tint and the new selection — while the tools
    // read only the old one. The text under the toolbar keeps it: a press
    // there starts a drag of the passage (dragstart below).
    const onContainerMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (!popoverRef.current) return;
      const target = event.target instanceof Element ? event.target : null;
      // The page editor's toolbar acts on the open selection: a press there keeps it.
      // Read aloud at the top right reads the open selection (startReadAloud).
      if (target?.closest("[data-selection-popover], .selection-mark, .link-pending-mark, [data-docs-editor] [data-edit-control], [data-read-aloud]")) return;
      setPopover(null);
      setSubmenu(null);
    };
    // A drag that starts on the article and lets go outside the pane still
    // ends a selection: the mouseup listens on the document, and a press
    // that started outside the pane never opens or closes the toolbar.
    let pressStartedInside = false;
    let pressTarget: Element | null = null;
    // The pane the reader last pressed in, not a layer inside it: its keys
    // (Ctrl/Cmd+A) are its own.
    let lastPressInside = false;
    const onDocumentMouseDown = (event: MouseEvent) => {
      pressStartedInside = event.target instanceof Node && container.contains(event.target);
      lastPressInside = event.target instanceof Element && event.target.closest("[data-reader-root]") === container;
      lastPressedPane = event.target instanceof Element ? event.target.closest("[data-reader-root]") : null;
      pressTarget = event.target instanceof Element ? event.target : null;
    };
    const onMouseUp = (event: MouseEvent) => {
      const inside = event.target instanceof Node && container.contains(event.target);
      if (!inside && !pressStartedInside) return;
      const startedInside = pressStartedInside;
      pressStartedInside = false;
      if (suppressNextMouseUp.current) {
        suppressNextMouseUp.current = false;
        return;
      }
      // A press on the page editor's toolbar is a command, not a selection.
      // Where the press began decides: a drag can end over a control that
      // came up under it (a table's border button at a cell's corner).
      const pressed = pressTarget ?? (event.target instanceof Element ? event.target : null);
      pressTarget = null;
      if (pressed?.closest("[data-selection-popover], [data-docs-editor] [data-edit-control], [data-read-aloud]")) return;
      // A drag that started inside the comment box can end over the article —
      // that is text editing, not a new selection.
      if (document.activeElement?.closest("[data-selection-popover]")) return;
      requestAnimationFrame(() => {
        // The figure tools this release's own tap opened stay open.
        if (popoverRef.current?.figure && figureToolsAtRef.current >= event.timeStamp) return;
        // A drag that began on the article and let go in the tray or the
        // header selects the page between: the selection is cut to the
        // article's blocks it crosses, as if the drag had stopped at the
        // pane's edge.
        if (startedInside) clipSelectionToPane(event.clientX, event.clientY);
        const captured = captureSelection();
        // A viewer's toolbox holds Define alone (SPEC.md §12): it persists
        // nothing. Any other selection opens nothing.
        if (!canEditRef.current) {
          showTools(captured && offersDefine(captured) ? captured : null);
          return;
        }
        // The VIDEO block (the player's own block) refuses annotation: a
        // selection over it shows the refusal instead of tools. Transcript
        // lines take every text tool (SPEC.md §11).
        if (captured) {
          const block = blocksRef.current.find((b) => b.id === captured.anchor.blockId);
          if (block && block.type === "VIDEO") {
            window.getSelection()?.removeAllRanges();
            setPopover(null);
            setSubmenu(null);
            showToast(t("reader.videoNoEditAnnotate"));
            return;
          }
        }
        // captureSelection bails on math blocks — the rendered KaTeX text is
        // not the stored TeX — which left equations mute under a selection
        // attempt. Detect that case and open the whole-equation tools instead.
        if (!captured && event.detail < 2) {
          const selection = window.getSelection();
          const startNode =
            selection && selection.rangeCount > 0 ? selection.getRangeAt(0).startContainer : null;
          const startEl = startNode instanceof Element ? startNode : (startNode?.parentElement ?? null);
          const targetEl = event.target instanceof Element ? event.target : null;
          const mathId = (startEl?.closest<HTMLElement>("[data-math-block]") ??
            targetEl?.closest<HTMLElement>("[data-math-block]"))?.dataset.blockId;
          const mathBlock = mathId ? blocksRef.current.find((b) => b.id === mathId) : undefined;
          if (mathId && mathBlock?.type === "EQUATION") {
            openFigureTools(mathId, event.clientX, event.clientY);
            // openFigureTools arms the gesture path's mouseup suppression; this
            // call already is the mouseup, so disarm it.
            suppressNextMouseUp.current = false;
            return;
          }
          // A click on a figure's picture in the block reader opens its tools,
          // as a click on an image does in the page editor (TOOL13-04); the
          // circle stays for the same. A picture under a mark or a link
          // opens what that opens.
          const picture = richTextRef.current ? null : targetEl?.closest("img, svg, canvas, picture");
          const figureId = picture?.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
          if (
            picture &&
            figureId &&
            !picture.closest("a, [data-source-id]:not([data-source-id=''])") &&
            blocksRef.current.find((b) => b.id === figureId)?.type === "FIGURE"
          ) {
            openFigureTools(figureId, event.clientX, event.clientY);
            suppressNextMouseUp.current = false;
            return;
          }
        }
        showTools(captured);
        // A selection that began off the blocks (the title, the label over
        // it) leaves the browser's own selection drawn there after the tint
        // paints the blocks: the tint is the selection now, so the browser's
        // goes.
        if (captured && !richTextRef.current) {
          const sel = window.getSelection();
          const node = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).startContainer : null;
          const el = node instanceof Element ? node : node?.parentElement;
          if (el && !el.closest("[data-block-id], [data-edit-block]")) sel?.removeAllRanges();
        }
      });
    };
    // The browser's selection, cut to this pane when it runs out of it: the
    // end the press made stays, and the end outside moves to the words
    // nearest the release point inside the pane, as if the drag had stopped
    // at the pane's edge.
    const clipSelectionToPane = (x: number, y: number) => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
      if (container.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      const anchorNode = selection.anchorNode;
      if (!anchorNode || !container.contains(anchorNode)) return;
      // Only a drag that began on the article's words: one from a card's
      // text keeps the browser's own selection.
      const anchorEl = anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
      if (
        !anchorEl?.closest("article") ||
        anchorEl.closest("[data-side-card], [data-log-card], [data-selection-popover], [data-anchor-skip]")
      )
        return;
      const blocks = Array.from(container.querySelectorAll<HTMLElement>("[data-block-id], [data-edit-block]")).filter(
        (el) => el.closest("[data-reader-root]") === container && el.getClientRects().length > 0,
      );
      if (blocks.length === 0) return;
      const pane = container.getBoundingClientRect();
      const py = Math.max(pane.top + 1, Math.min(y, pane.bottom - 1));
      // The block level with the release point, else the nearest one.
      let block = blocks[0];
      let distance = Infinity;
      for (const el of blocks) {
        const r = el.getBoundingClientRect();
        const d = py < r.top ? r.top - py : py > r.bottom ? py - r.bottom : 0;
        if (d < distance) {
          block = el;
          distance = d;
        }
        if (d === 0) break;
      }
      const r = block.getBoundingClientRect();
      const doc = document as Document & {
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
      };
      const cx = Math.max(r.left + 1, Math.min(x, r.right - 1));
      const cy = Math.max(r.top + 1, Math.min(py, r.bottom - 1));
      let node: Node = block;
      let offset = x > r.left + r.width / 2 ? block.childNodes.length : 0;
      const position = doc.caretPositionFromPoint?.(cx, cy);
      const caret = position
        ? { node: position.offsetNode, offset: position.offset }
        : (() => {
            const range = doc.caretRangeFromPoint?.(cx, cy);
            return range ? { node: range.startContainer, offset: range.startOffset } : null;
          })();
      if (caret && block.contains(caret.node)) {
        node = caret.node;
        offset = caret.offset;
      }
      selection.setBaseAndExtent(anchorNode, selection.anchorOffset, node, offset);
    };
    // The toolbar on a selection. With a link pending, Link here is its
    // first row, and pressing it closes the link there — an accidental
    // selection creates nothing.
    const showTools = (captured: Popover | null) => {
      setSubmenu(null);
      setPopover(captured);
      if (captured) yieldToSelection();
    };
    // A new selection's toolbar takes the place of the on-mark card and the
    // chooser of stacked annotations, so two boxes never stand over the
    // words. A press does this with the mouse; on a touch screen the hold
    // that selects words presses nothing. A card with typed words stays.
    const yieldToSelection = () => {
      setStackChooser(null);
      setAnnotationCard((c) => (c && !c.busy && c.draft === c.saved ? null : c));
    };
    // The page editor (SPEC.md §29): a keyboard selection opens the toolbar
    // once Shift, Ctrl, or Cmd is let go; a caret moved with the keys closes it.
    const onKeyUp = (e: KeyboardEvent) => {
      if (!richTextRef.current || !canEditRef.current) return;
      if (!(e.target instanceof Element) || !e.target.closest("[data-docs-body]")) return;
      const released = e.key === "Shift" || e.key === "Control" || e.key === "Meta";
      if (!released && !(CARET_KEYS.has(e.key) && !e.shiftKey)) return;
      requestAnimationFrame(() => {
        if (!released) {
          if (window.getSelection()?.isCollapsed && popoverRef.current) {
            setPopover(null);
            setSubmenu(null);
          }
          return;
        }
        const captured = captureSelection();
        const open = popoverRef.current;
        if (captured && JSON.stringify(open?.anchor) !== JSON.stringify(captured.anchor)) showTools(captured);
      });
    };
    // The block reader, which has no caret: a selection the keys change —
    // Shift with the arrows from a drag's selection, Ctrl/Cmd+A below —
    // opens the toolbar once Shift, Ctrl, or Cmd is let go, as the page
    // editor's does.
    const onReaderKeyUp = (e: KeyboardEvent) => {
      if (richTextRef.current) return;
      if (e.key !== "Shift" && e.key !== "Control" && e.key !== "Meta") return;
      if (e.target instanceof HTMLElement && isTextEntry(e.target)) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
      if (!container.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      requestAnimationFrame(() => {
        const captured = captureSelection();
        if (!canEditRef.current && !(captured && offersDefine(captured))) return;
        if (captured && JSON.stringify(popoverRef.current?.anchor) !== JSON.stringify(captured.anchor)) {
          showTools(captured);
        }
      });
    };
    // Ctrl/Cmd+A outside a text field selects the article's words — not the
    // page around them, its header and the tray — and opens the toolbar on
    // them (SPEC.md §6), in the block reader and the page editor alike,
    // wherever the focus is: in this pane, or, when no pane holds the focus
    // or the last press, the first pane on the page. In edit mode and in a
    // field (the page editor's text in Editing among them), the browser's
    // or the editor's own Select all runs.
    const onSelectAll = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "a") return;
      const active = document.activeElement;
      const focusInside = active !== null && container.contains(active);
      const anyPane = !active?.closest("[data-reader-root]") && !lastPressedPane?.isConnected;
      const ours = lastPressInside || focusInside || (anyPane && document.querySelector("[data-reader-root]") === container);
      if (!ours || editModeRef.current || !canEditRef.current) return;
      if (active instanceof HTMLElement && isTextEntry(active)) return;
      const range = document.createRange();
      const page = richTextRef.current ? pageEditorIn(container) : null;
      if (richTextRef.current) {
        if (!page) return;
        range.selectNodeContents(page.view.dom);
      } else {
        const blocks = Array.from(container.querySelectorAll<HTMLElement>("[data-block-id]")).filter(
          (el) => el.closest("[data-reader-root]") === container && el.getClientRects().length > 0,
        );
        const firstBlock = blocks[0];
        const lastBlock = blocks[blocks.length - 1];
        if (!firstBlock || !lastBlock) return;
        range.setStart(firstBlock, 0);
        range.setEnd(lastBlock, lastBlock.childNodes.length);
      }
      e.preventDefault();
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      showTools(captureSelection());
    };
    // Touch: mouseup is unreliable after long-press selection, and adjusting
    // the selection handles fires no mouseup at all. pointerup covers the
    // lift; a debounced selectionchange covers handle drags. Opening only —
    // a collapsed selection never closes the popover from here.
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
      onMouseUp(event as unknown as MouseEvent);
    };
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    let selectionTimer: ReturnType<typeof setTimeout> | null = null;
    const onSelectionChange = () => {
      if (!coarse) return;
      if (selectionTimer) clearTimeout(selectionTimer);
      selectionTimer = setTimeout(() => {
        const captured = captureSelection();
        if (!captured) return;
        if (!canEditRef.current && !offersDefine(captured)) return;
        // The same words again (the tint repaints and puts the selection
        // back over its marks): the open toolbox stays as it stands, with
        // the place fitToolbox gave it, above the words when the room under
        // them ran past the bottom bar.
        const open = popoverRef.current;
        if (open && !open.term && !open.figure && sameAnchor(open.anchor, captured.anchor)) return;
        setPopover(captured);
        setSubmenu(null);
        yieldToSelection();
      }, 500);
    };
    container.addEventListener("mousedown", onContainerMouseDown);
    document.addEventListener("mousedown", onDocumentMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("keyup", onKeyUp);
    document.addEventListener("keyup", onReaderKeyUp);
    document.addEventListener("keydown", onSelectAll);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      container.removeEventListener("mousedown", onContainerMouseDown);
      document.removeEventListener("mousedown", onDocumentMouseDown);
      document.removeEventListener("mouseup", onMouseUp);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("keyup", onReaderKeyUp);
      document.removeEventListener("keydown", onSelectAll);
      document.removeEventListener("selectionchange", onSelectionChange);
      if (selectionTimer) clearTimeout(selectionTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureSelection, documentId]);

  // A blank document's Add comment (the page editor's toolbar button and
  // Ctrl+Alt+M, SPEC.md §29) opens this layer's Comment tool on the
  // selection; a message from the page editor shows as this layer's toast.
  // Both come up from this pane's own page editor.
  useEffect(() => {
    const container = containerRef.current;
    if (!richText || !container) return;
    const onComment = () => {
      const editor = pageEditorIn(container);
      if (!editor) return;
      let captured = captureSelection();
      // A caret in a word: the comment takes the word, as in Google Docs.
      const word = captured ? null : wordAtCaret(editor);
      if (word) {
        editor.commands.setTextSelection(word);
        captured = captureSelection();
      }
      if (!captured) {
        showToast(t("docs.selectToComment"));
        return;
      }
      // Ctrl+Alt+M's keyup can come before React renders: it reads the ref
      // and leaves the Comment tool open.
      popoverRef.current = captured;
      // The field opens and takes the focus before this key's handling ends,
      // so no key typed after Ctrl+Alt+M reaches the page.
      flushSync(() => {
        // The new comment takes the margin from a saved comment card.
        setCommentCard((c) => (c && !c.busy && c.draft === c.saved ? null : c));
        setAnnotationCard(null);
        setPopover(captured);
        setSubmenu("comment");
      });
    };
    // The selection; for the assistant with none, the caret's paragraph. A
    // menu that took the focus gives the page its selection back first.
    const passage = (editor: Editor | null, orParagraph: boolean) => {
      if (editor && !editor.view.hasFocus()) editor.view.focus();
      drawSelection(editor);
      const captured = captureSelection();
      const caret = editor?.state.selection.$from;
      if (captured || !orParagraph || !editor || !caret?.parent.isTextblock) return captured;
      editor.commands.setTextSelection({ from: caret.start(), to: caret.end() });
      drawSelection(editor);
      return captureSelection();
    };
    // Viewing: the text takes no focus back, so the browser's selection is
    // drawn again from the editor's, which a menu kept.
    const drawSelection = (editor: Editor | null) => {
      const selection = window.getSelection();
      if (!editor || editor.isEditable || editor.state.selection.empty || !selection) return;
      if (!selection.isCollapsed && editor.view.dom.contains(selection.anchorNode)) return;
      const { from, to } = editor.state.selection;
      const start = editor.view.domAtPos(from);
      const end = editor.view.domAtPos(to);
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      selection.removeAllRanges();
      selection.addRange(range);
    };
    // The page editor's right-click menu and Search the menus: Add to notes,
    // Explain, and Ask the assistant open the same tools on the selection as
    // this toolbar does. Where the page takes suggestions, the assistant is
    // its bar, and a command runs in it at once (SPEC.md §29).
    const onTool = (e: Event) => {
      const { tool, command } = (
        e as CustomEvent<{ tool: "add-to-notes" | "explain" | "assistant"; command?: string }>
      ).detail;
      const editor = pageEditorIn(container);
      const captured = passage(editor, tool === "assistant");
      if (!captured) {
        showToast(t("docsLayer.selectWordsFirst"));
        return;
      }
      if (tool === "assistant" && editor?.isEditable) {
        const opened = openBarRef.current(captured);
        const chip = SUGGEST_CHIPS.find((c) => c.name === command);
        if (chip) void runBarRef.current(opened, chip);
        return;
      }
      popoverRef.current = captured;
      setPopover(captured);
      setSubmenu(tool === "assistant" ? "ai" : null);
      if (tool === "explain") setPendingExplain(true);
      if (tool === "add-to-notes") setPendingAdd(true);
    };
    // Ctrl+Alt+G (⌘+Option+G) opens the assistant's box on the selection;
    // in Viewing, the toolbox's Assistant box, as the right-click row does.
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !matchesCombo(e, "Mod+Alt+G") || e.getModifierState("AltGraph")) return;
      const editor = pageEditorIn(container);
      if (!editor || !(e.target instanceof Node)) return;
      const words = window.getSelection();
      const here = editor.isEditable
        ? editor.view.dom.contains(e.target)
        : !!words && !words.isCollapsed && editor.view.dom.contains(words.anchorNode);
      if (!here) return;
      e.preventDefault();
      const captured = passage(editor, true);
      if (!captured) return;
      if (editor.isEditable) {
        openBarRef.current(captured);
        return;
      }
      popoverRef.current = captured;
      setPopover(captured);
      setSubmenu("ai");
    };
    // A toast raised on no page editor shows in every pane.
    // The page editor's messages, some with an action (Switch to Editing).
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<{ text: string; action?: { label: string; run: () => void } }>).detail;
      if (detail?.text) showToast(detail.text, detail.action ?? null);
    };
    // A click on a figure object opens the figure's tools, as the circle
    // does. The figure fires at its own mouseup, before the document's, so
    // the mouseup's selection check stands down; an event with no mouseup
    // after it leaves nothing armed.
    let disarm = 0;
    const onFigureTools = (e: Event) => {
      const { blockId, x, y } = (e as CustomEvent<{ blockId: string; x: number; y: number }>).detail;
      figureToolsAtRef.current = performance.now();
      openFigureToolsRef.current(blockId, x, y);
      cancelAnimationFrame(disarm);
      disarm = requestAnimationFrame(() => {
        suppressNextMouseUp.current = false;
      });
    };
    container.addEventListener(DOCS_EVENT.comment, onComment);
    container.addEventListener(DOCS_EVENT.tool, onTool);
    container.addEventListener(DOCS_EVENT.figureTools, onFigureTools);
    // On the document: in Viewing the focus is on no element of the pane.
    document.addEventListener("keydown", onKey);
    container.addEventListener("dissect:toast", onToast);
    // The page editor's link box (Ctrl+K) takes the keys: the selection
    // toolbar over the same words closes, so one layer is open at a time.
    const onCloseToolbar = () => {
      setPopover(null);
      setSubmenu(null);
    };
    container.addEventListener(CLOSE_TOOLBAR_EVENT, onCloseToolbar);
    return () => {
      container.removeEventListener(CLOSE_TOOLBAR_EVENT, onCloseToolbar);
      container.removeEventListener(DOCS_EVENT.comment, onComment);
      container.removeEventListener(DOCS_EVENT.tool, onTool);
      container.removeEventListener(DOCS_EVENT.figureTools, onFigureTools);
      document.removeEventListener("keydown", onKey);
      container.removeEventListener("dissect:toast", onToast);
      cancelAnimationFrame(disarm);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureSelection, Boolean(richText)]);

  // Double-click a text block to edit it in place. The hint card teaches this
  // once; after the first double-click it never shows again.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onDblClick = (e: MouseEvent) => {
      if (!canEditRef.current) return;
      if (editModeRef.current || richTextRef.current) return;
      // A transcript is not edited in place.
      if (transcriptModeRef.current) return;
      const target = e.target as Element;
      if (target.closest("[data-selection-popover]")) return;
      const blockEl = target.closest<HTMLElement>("[data-block-id]");
      const blockId = blockEl?.dataset.blockId;
      if (!blockId) return;
      const block = blocksRef.current.find((b) => b.id === blockId);
      if (
        !block ||
        block.type === "FIGURE" ||
        block.type === "TABLE" ||
        block.type === "SEPARATOR" ||
        block.type === "PAGE" ||
        block.type === "SLIDE" ||
        block.type === "SHEET"
      )
        return;
      // Video documents' blocks refuse edits outright.
      if (block.type === "VIDEO" || block.type === "TRANSCRIPT") {
        showToast(t("reader.videoNoEditAnnotate"));
        return;
      }
      window.getSelection()?.removeAllRanges();
      setPopover(null);
      setSubmenu(null);
      editModeRef.current = true;
      setEditMode(true);
      localStorage.setItem("unitos-edit-hint", "done");
      setEditHint(false);
      // Focus the clicked block once its editable mounts; land the caret where
      // the double-click happened.
      const { clientX, clientY } = e;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>(`[data-edit-block="${blockId}"]`);
          if (!el) return;
          el.focus();
          const doc = document as Document & {
            caretRangeFromPoint?: (x: number, y: number) => Range | null;
          };
          const range = doc.caretRangeFromPoint?.(clientX, clientY);
          const selection = window.getSelection();
          if (range && el.contains(range.startContainer) && selection) {
            selection.removeAllRanges();
            selection.addRange(range);
          }
        }),
      );
    };
    container.addEventListener("dblclick", onDblClick);
    return () => container.removeEventListener("dblclick", onDblClick);
  }, [t]);

  // Connector lines: each open tool block gets a faint line from the edge of
  // its highlighted text to the card, so the correspondence is visible even
  // with several cards open. Recomputed whenever a card opens, moves, or closes.
  const [connectors, setConnectors] = useState<
    { x1: number; y1: number; x2: number; y2: number }[]
  >([]);
  const [connectorHeight, setConnectorHeight] = useState(0);
  // The anchors the open cards point at, read by the measure below through a
  // ref so scroll and transition frames measure without re-subscribing.
  const cardAnchorsRef = useRef<Record<string, Anchor | null | undefined>>({});
  cardAnchorsRef.current = {
    explain: bubble?.anchor,
    simplify: simplifyCard?.anchor,
    assistant: assistantChat?.anchor,
    comment: commentCard?.anchor,
    link: linkCard?.anchor,
    log: logCard?.anchor,
    annotation: annotationCard?.anchor,
    extract: extractCard?.anchor,
  };
  const measureConnectors = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      setConnectors([]);
      return;
    }
    const crect = container.getBoundingClientRect();
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    // The log card (data-log-card) gets its line too; it is not a side card,
    // so it never takes a slot or pushes a card.
    // The narrow reader's cards sit right under their paragraphs: no line.
    const narrowText = narrowRef.current && !richTextRef.current;
    for (const el of container.querySelectorAll<HTMLElement>("[data-side-card], [data-log-card]")) {
      if (el.closest(".presence-exit")) continue;
      if (narrowText && el.dataset.sideCard) continue;
      const anchor = cardAnchorsRef.current[el.dataset.sideCard ?? el.dataset.logCard ?? ""];
      if (!anchor) continue;
      const blockEl = container.querySelector<HTMLElement>(
        `[data-block-id="${anchor.blockId}"], [data-edit-block="${anchor.blockId}"]`,
      );
      if (!blockEl) continue;
      const b = blockEl.getBoundingClientRect();
      const c = el.getBoundingClientRect();
      const toY = (clientY: number) => clientY - crect.top + container.scrollTop;
      const cardMidX = (c.left + c.right) / 2;
      const blockMidX = (b.left + b.right) / 2;
      const cardOnRight = cardMidX >= blockMidX;
      const y1 = Math.min(Math.max(toY(c.top) + 20, toY(b.top) + 8), toY(b.bottom) - 8);
      lines.push({
        x1: (cardOnRight ? b.right : b.left) - crect.left,
        y1,
        x2: (cardOnRight ? c.left : c.right) - crect.left,
        y2: toY(c.top) + 20,
      });
    }
    setConnectors((prev) =>
      prev.length === lines.length &&
      prev.every(
        (l, i) =>
          l.x1 === lines[i].x1 && l.y1 === lines[i].y1 && l.x2 === lines[i].x2 && l.y2 === lines[i].y2,
      )
        ? prev
        : lines,
    );
    setConnectorHeight(container.scrollHeight);
  }, []);
  useEffect(() => {
    const raf = requestAnimationFrame(measureConnectors);
    return () => cancelAnimationFrame(raf);
  }, [bubble, simplifyCard, assistantChat, commentCard, linkCard, logCard, extractCard, measureConnectors]);
  // The line follows its ends while they move: a scroll box inside the pane
  // (the transcript's) scrolls the text under a card, and a card pushed down
  // by a growing neighbor slides to its new place (globals.css
  // [data-side-card]) — every frame of the slide re-measures.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let raf = 0;
    const schedule = () => {
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          measureConnectors();
        });
      }
    };
    let following = 0;
    let stopAt = 0;
    const follow = () => {
      measureConnectors();
      following = performance.now() < stopAt ? requestAnimationFrame(follow) : 0;
    };
    const onTransitionRun = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target?.hasAttribute?.("data-side-card")) return;
      if ((e as TransitionEvent).propertyName !== "top") return;
      stopAt = performance.now() + 400;
      if (!following) following = requestAnimationFrame(follow);
    };
    const onTransitionEnd = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.hasAttribute?.("data-side-card")) schedule();
    };
    container.addEventListener("scroll", schedule, true);
    container.addEventListener("transitionrun", onTransitionRun);
    container.addEventListener("transitionend", onTransitionEnd);
    return () => {
      container.removeEventListener("scroll", schedule, true);
      container.removeEventListener("transitionrun", onTransitionRun);
      container.removeEventListener("transitionend", onTransitionEnd);
      if (raf) cancelAnimationFrame(raf);
      if (following) cancelAnimationFrame(following);
    };
  }, [measureConnectors]);

  // Every tool card grows with its content up to the pane's height. When a
  // growing card reaches a card below it on the same side, that card moves
  // down, and the one below it in turn — the growing card never moves. Sizes
  // come from the cards' boxes; targets from their inline top, so a card
  // mid-slide still counts where it will rest.
  const cardSizesRef = useRef<Record<string, string>>({});
  // A card that grows into the card under it keeps that card in its place
  // (SPEC.md §6): it stops at the room above it and scrolls inside, so a card
  // the reader is reading never jumps when another answer lands. cap = the
  // grown card's height limit, by kind; it lifts when a card opens or closes.
  const [cardCaps, setCardCaps] = useState<Record<string, number>>({});
  const CAP_MIN = 160;
  const settleSideCards = useCallback((grown: string | null, opened: string | null = null) => {
    const container = containerRef.current;
    if (!container) return;
    // The narrow reader places its cards under their paragraphs (layoutNarrowCards).
    if (narrowRef.current && !richTextRef.current) return;
    type Box = { kind: string; top: number; left: number; right: number; height: number };
    const boxes: Box[] = [];
    for (const el of container.querySelectorAll<HTMLElement>("[data-side-card]")) {
      if (el.closest(".presence-exit")) continue;
      const kind = el.dataset.sideCard ?? "";
      boxes.push({
        kind,
        top: parseFloat(el.style.top) || el.offsetTop,
        left: el.offsetLeft,
        right: el.offsetLeft + el.offsetWidth,
        height: el.offsetHeight,
      });
    }
    if (boxes.length < 2) return;
    // A grown card that reaches a card under it stops above that card, when
    // that leaves it room to read; else it pushes as before.
    const grownBox = boxes.find((b) => b.kind === grown);
    if (grownBox) {
      const below = boxes
        .filter((b) => b !== grownBox && b.left < grownBox.right && b.right > grownBox.left && b.top > grownBox.top)
        .sort((a, b) => a.top - b.top)[0];
      if (below && grownBox.top + grownBox.height + SETTLE_GAP > below.top) {
        const room = below.top - SETTLE_GAP - grownBox.top;
        if (room >= CAP_MIN) {
          grownBox.height = room;
          setCardCaps((caps) => (caps[grownBox.kind] === room ? caps : { ...caps, [grownBox.kind]: room }));
        }
      }
    }
    // A card that just opened lands at its words, in view: an older card above
    // it that reaches it gives up height (its body scrolls) instead of pushing
    // the new card under the window. An older card keeps CAP_MIN at least; the
    // new card then opens under that.
    const openedBox = grownBox ? undefined : boxes.find((b) => b.kind === opened);
    let openedTop: number | null = null;
    if (openedBox) {
      for (const above of boxes) {
        if (above === openedBox || above.top >= openedBox.top) continue;
        if (above.left >= openedBox.right || above.right <= openedBox.left) continue;
        if (above.top + above.height + SETTLE_GAP <= openedBox.top) continue;
        const room = Math.max(CAP_MIN, openedBox.top - SETTLE_GAP - above.top);
        if (room >= above.height) continue;
        above.height = room;
        setCardCaps((caps) => (caps[above.kind] === room ? caps : { ...caps, [above.kind]: room }));
        openedTop = Math.max(openedTop ?? openedBox.top, above.top + room + SETTLE_GAP);
      }
    }
    // The grown card, or the card that just opened, is placed first and
    // stays; the rest settle top to bottom.
    const pinned = grownBox ? grown : openedBox ? opened : null;
    const order = [
      ...boxes.filter((b) => b.kind === pinned),
      ...boxes.filter((b) => b.kind !== pinned).sort((a, b) => a.top - b.top),
    ];
    const moved: Record<string, number> = {};
    if (openedBox && openedTop !== null && openedTop !== openedBox.top) {
      openedBox.top = openedTop;
      moved[openedBox.kind] = openedTop;
    }
    const placed: Box[] = [];
    for (const box of order) {
      let top = box.top;
      let pushed = true;
      while (pushed) {
        pushed = false;
        for (const other of placed) {
          const sideBySide = box.left < other.right && box.right > other.left;
          const overlaps = top < other.top + other.height + SETTLE_GAP && top + box.height > other.top;
          if (sideBySide && overlaps) {
            top = other.top + other.height + SETTLE_GAP;
            pushed = true;
          }
        }
      }
      if (top !== box.top) moved[box.kind] = top;
      placed.push({ ...box, top });
    }
    const lift = <T extends { top: number }>(kind: string) => (c: T | null): T | null =>
      c && moved[kind] !== undefined && c.top !== moved[kind] ? { ...c, top: moved[kind] } : c;
    if (moved.explain !== undefined) setBubble(lift<ExplainBubble>("explain"));
    if (moved.simplify !== undefined) setSimplifyCard(lift<SimplifyCard>("simplify"));
    if (moved.assistant !== undefined) setAssistantChat(lift<AssistantChat>("assistant"));
    if (moved.comment !== undefined) setCommentCard(lift<NonNullable<typeof commentCard>>("comment"));
    if (moved.link !== undefined) setLinkCard(lift<LinkCard>("link"));
    if (moved.annotation !== undefined) setAnnotationCard(lift<AnnotationCard>("annotation"));
    if (moved.extract !== undefined) setExtractCard(lift<NonNullable<typeof extractCard>>("extract"));
  }, []);
  // A card grows with its content up to the pane's height, then its body
  // scrolls (SPEC.md §6). A card anchored low in the pane still grows past the
  // pane's bottom edge, and the box at its foot goes out of reach — a long
  // conversation kept pushing it further down. So a card that grew is lifted
  // until its foot is back inside the pane; a card taller than the pane sits
  // at the pane's top and scrolls inside. Only a card the reader can see
  // moves: one scrolled away stays at its anchor.
  const PANE_EDGE_GAP = 8;
  const keepCardInPane = useCallback((grown: string | null) => {
    const container = containerRef.current;
    if (!container || !grown) return;
    // The narrow reader's cards sit in the text, under their paragraphs.
    if (narrowRef.current && !richTextRef.current) return;
    // A page over the pane scrolls it to the top while it is open; that is not
    // where the cards under it sit, so nothing moves until it closes.
    if (distillOpenRef.current || conversationViewRef.current) return;
    const el = container.querySelector<HTMLElement>(`[data-side-card="${grown}"]`);
    if (!el || el.closest(".presence-exit")) return;
    const top = parseFloat(el.style.top) || el.offsetTop;
    // The article's band holds Contents, Collapse and Extract, and the page
    // editor's header and its row of chips (Read aloud, Collapse) stand over
    // the pane's top: a lifted card stops under them, so it never covers them.
    const paneTop = container.getBoundingClientRect().top;
    let cover = container.querySelector<HTMLElement>("[data-article-band]")?.offsetHeight ?? 0;
    for (const over of container.querySelectorAll<HTMLElement>(".docs-header, .docs-unitos-row :is(button, a)")) {
      const r = over.getBoundingClientRect();
      if (r.height > 0) cover = Math.max(cover, r.bottom - paneTop);
    }
    const viewTop = container.scrollTop + cover + PANE_EDGE_GAP;
    const viewBottom = container.scrollTop + container.clientHeight - PANE_EDGE_GAP;
    if (top >= viewBottom || top + el.offsetHeight <= viewTop) return;
    // A card that grows past the pane's foot is lifted until its foot is
    // back inside the pane, so it takes the height its answer needs, up to
    // the room under the pane's top (SPEC.md §6); past that its body scrolls.
    const room = viewBottom - viewTop;
    const height = Math.min(el.offsetHeight, Math.max(CAP_MIN, room));
    if (height < el.offsetHeight) setCardCaps((caps) => (caps[grown] === height ? caps : { ...caps, [grown]: height }));
    const want = Math.max(viewTop, Math.min(top, viewBottom - height));
    // A card above it in the same column stays uncovered: the lift stops
    // under that card's foot, and the card runs on below the pane instead.
    let floor = -Infinity;
    for (const other of container.querySelectorAll<HTMLElement>("[data-side-card]")) {
      if (other === el || other.closest(".presence-exit")) continue;
      const otherTop = parseFloat(other.style.top) || other.offsetTop;
      const sideBySide =
        other.offsetLeft < el.offsetLeft + el.offsetWidth && other.offsetLeft + other.offsetWidth > el.offsetLeft;
      if (sideBySide && otherTop < top) floor = Math.max(floor, otherTop + other.offsetHeight + SETTLE_GAP);
    }
    const lifted = want < top ? Math.max(want, Math.min(floor, top)) : want;
    if (Math.abs(lifted - top) < 1) return;
    const move = <T extends { top: number }>(c: T | null): T | null =>
      c ? { ...c, top: lifted } : c;
    if (grown === "explain") setBubble(move<ExplainBubble>);
    else if (grown === "simplify") setSimplifyCard(move<SimplifyCard>);
    else if (grown === "assistant") setAssistantChat(move<AssistantChat>);
    else if (grown === "comment") setCommentCard(move<NonNullable<typeof commentCard>>);
    else if (grown === "link") setLinkCard(move<LinkCard>);
    else if (grown === "annotation") setAnnotationCard(move<AnnotationCard>);
    else if (grown === "extract") setExtractCard(move<NonNullable<typeof extractCard>>);
  }, []);
  // The narrow reader (SPEC.md §6): no room beside the words, so each card
  // opens under the paragraph that ends its passage, and that paragraph's
  // bottom margin grows by the cards' height, so the text after it moves down
  // and no card covers a word. Two cards under one paragraph stack, the
  // older first. A card the reader dragged elsewhere keeps its place and
  // takes no room. A new card below the window brings itself into view,
  // keeping the passage's first line on screen.
  const movedCardsRef = useRef(new Set<string>());
  const narrowShownRef = useRef(new Set<string>());
  // On a phone, how far a card rose over its paragraph's words after the
  // passage to find room (below), by card kind, for the passage it is on.
  const narrowLiftRef = useRef(new Map<string, { at: number; lift: number }>());
  // On a phone, the view's height each capped card was measured against: a
  // view that grows after (the touch hint under the pane fades) lifts the cap
  // and measures the card again, so no card keeps a scroll window while
  // there is room under it.
  const phoneCapViewRef = useRef(new Map<string, { key: string; view: number }>());
  const layoutNarrowCards = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const narrow = narrowRef.current && !richTextRef.current && !distillOpenRef.current && !conversationViewRef.current;
    const hosts = new Map<
      HTMLElement,
      {
        kind: string;
        el: HTMLElement;
        anchorTop: number;
        anchorBottom: number;
        over: { top: number; bottom: number; left: number; blockId: string } | null;
      }[]
    >();
    const paneShown = container.clientHeight;
    if (narrow) {
      for (const el of container.querySelectorAll<HTMLElement>("[data-side-card]")) {
        if (el.closest(".presence-exit")) continue;
        const kind = el.dataset.sideCard ?? "";
        if (movedCardsRef.current.has(`${kind}:${layerSeenRef.current[kind] ?? ""}`)) continue;
        const anchor = cardAnchorsRef.current[kind];
        const box = anchor ? passageBox(container, anchor) : null;
        if (!box) continue;
        const host = drawnBlock(container, box.blockId);
        if (!host) continue;
        const list = hosts.get(host) ?? [];
        // A tall block (a slide, a sheet) keeps its height: the card stands
        // under its words, over the block (overBlock).
        list.push({ kind, el, anchorTop: box.top, anchorBottom: box.bottom, over: overBlock(box, paneShown) ? box : null });
        hosts.set(host, list);
      }
    }
    // Paragraphs that no longer hold a card give their room back.
    for (const el of container.querySelectorAll<HTMLElement>("[data-card-room]")) {
      if (hosts.get(el)?.some((c) => !c.over)) continue;
      el.style.marginBottom = el.dataset.cardRoom ?? "";
      delete el.dataset.cardRoom;
      delete el.dataset.cardRoomBase;
    }
    const crect = container.getBoundingClientRect();
    // On a phone the bottom bar lies over the pane's foot: the view ends at
    // its top edge.
    const rail = narrow ? document.querySelector<HTMLElement>('nav[data-nudge="rail"]') : null;
    const railTop = rail && getComputedStyle(rail).position === "fixed" ? rail.getBoundingClientRect().top : Infinity;
    const shownHeight = Math.min(crect.bottom, railTop) - crect.top;
    const tops: Record<string, number> = {};
    const docks: Record<string, { left: number; width: number }> = {};
    const phoneCaps: Record<string, number> = {};
    const recheck: string[] = [];
    const ordered = [...hosts.keys()].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    for (const host of ordered) {
      const cards = hosts
        .get(host)!
        .sort((a, b) => (layerOpenedRef.current[a.kind] ?? 0) - (layerOpenedRef.current[b.kind] ?? 0));
      const under = cards.filter((c) => !c.over);
      if (under.length > 0) {
        // The paragraph's own margin, kept to give back when its cards close.
        if (host.dataset.cardRoom === undefined) {
          host.dataset.cardRoom = host.style.marginBottom;
          host.dataset.cardRoomBase = String(parseFloat(getComputedStyle(host).marginBottom) || 0);
        }
        const base = parseFloat(host.dataset.cardRoomBase ?? "0") || 0;
        const room = 8 + under.reduce((sum, c) => sum + c.el.offsetHeight + CARD_GAP, 0);
        host.style.marginBottom = `${base + room}px`;
      }
      let y = host.getBoundingClientRect().bottom - crect.top + container.scrollTop + 8;
      let overY = -Infinity;
      let sideY = -Infinity;
      for (const card of cards) {
        const key = `${card.kind}:${layerSeenRef.current[card.kind] ?? ""}`;
        const held = narrowLiftRef.current.get(card.kind);
        const capView = phoneCapViewRef.current.get(card.kind);
        if (capView && (capView.key !== key || shownHeight > capView.view + 1)) {
          phoneCapViewRef.current.delete(card.kind);
          if (capView.key === key) recheck.push(card.kind);
        }
        const lifted = !card.over && held && Math.abs(held.at - card.anchorTop) < 2 ? held.lift : 0;
        // A sheet's card stands right of the grid when that covers fewer
        // cells (sheetCardSlot).
        const sheet = card.over ? sheetCardSlot(container, card.over, container.clientWidth, CARD_ESTIMATE) : null;
        if (sheet) {
          sideY = Math.max(sideY, sheet.top);
          tops[card.kind] = sideY;
          docks[card.kind] = { left: sheet.left, width: sheet.width };
          sideY += card.el.offsetHeight + CARD_GAP;
        } else if (card.over) {
          overY = Math.max(overY, card.over.bottom + 8);
          tops[card.kind] = overY;
          docks[card.kind] = dockUnderWords(card.over.left, container.clientWidth);
          overY += card.el.offsetHeight + CARD_GAP;
        } else {
          tops[card.kind] = y - lifted;
          y += card.el.offsetHeight + CARD_GAP;
        }
        // A card that just opened under the window comes into view, its foot
        // too (its buttons), as far as its words stay in view. A run that
        // lands is a new layer key: the card, grown, is checked again.
        if (!narrowShownRef.current.has(key)) {
          narrowShownRef.current.add(key);
          const viewBottom = container.scrollTop + shownHeight;
          const want =
            tops[card.kind] + Math.min(card.el.offsetHeight, Math.max(220, shownHeight - 32)) - (viewBottom - 16);
          // The words stay in view below the article's band (its chips).
          const band = container.querySelector<HTMLElement>("[data-article-band]")?.offsetHeight ?? 0;
          const keep = card.anchorTop - container.scrollTop - 16 - band;
          const by = Math.min(want, keep);
          if (by > 0) container.scrollBy({ top: by, behavior: "smooth" });
          // On a phone a card taller than the room left above the bottom bar
          // gives up height (its body scrolls), so its foot — the box, the
          // buttons — stays in reach above the bar.
          if (railTop !== Infinity) {
            let room = Math.floor(shownHeight - (tops[card.kind] - container.scrollTop - Math.max(0, by)) - 16);
            // Short of room, the card first rises over the paragraph's
            // words after the passage, up to just under the selected words,
            // so its answer and its plan's Accept show without a scroll
            // inside (TOOL15-07).
            const lift = Math.max(0, Math.min(card.el.offsetHeight - room, tops[card.kind] - (card.anchorBottom + 8)));
            if (lift > 0) {
              narrowLiftRef.current.set(card.kind, { at: card.anchorTop, lift: lifted + lift });
              tops[card.kind] -= lift;
              room += lift;
            }
            if (card.el.offsetHeight > room && room >= CAP_MIN) {
              phoneCaps[card.kind] = room;
              phoneCapViewRef.current.set(card.kind, { key, view: shownHeight });
            }
          }
        }
      }
    }
    if (Object.keys(phoneCaps).length > 0) setCardCaps((caps) => ({ ...caps, ...phoneCaps }));
    if (recheck.length > 0) {
      // The cap goes; the card, grown back, is measured again on its resize.
      for (const kind of recheck) narrowShownRef.current.delete(`${kind}:${layerSeenRef.current[kind] ?? ""}`);
      setCardCaps((caps) => Object.fromEntries(Object.entries(caps).filter(([kind]) => !recheck.includes(kind))));
    }
    const place = <T extends { top: number; left: number; width?: number }>(kind: string) => (c: T | null): T | null => {
      if (!c || tops[kind] === undefined) return c;
      const dock = docks[kind];
      const moved = Math.abs(c.top - tops[kind]) > 1 || (dock && (Math.abs(c.left - dock.left) > 1 || c.width !== dock.width));
      return moved ? { ...c, top: tops[kind], ...dock } : c;
    };
    if (tops.explain !== undefined) setBubble(place<ExplainBubble>("explain"));
    if (tops.simplify !== undefined) setSimplifyCard(place<SimplifyCard>("simplify"));
    if (tops.assistant !== undefined) setAssistantChat(place<AssistantChat>("assistant"));
    if (tops.comment !== undefined) setCommentCard(place<NonNullable<typeof commentCard>>("comment"));
    if (tops.link !== undefined) setLinkCard(place<LinkCard>("link"));
    if (tops.annotation !== undefined) setAnnotationCard(place<AnnotationCard>("annotation"));
    if (tops.extract !== undefined) setExtractCard(place<NonNullable<typeof extractCard>>("extract"));
  }, []);
  const layoutNarrowCardsRef = useRef(layoutNarrowCards);
  layoutNarrowCardsRef.current = layoutNarrowCards;
  useLayoutEffect(() => {
    layoutNarrowCardsRef.current();
  });
  const openCards = `${bubble !== null}${simplifyCard !== null}${assistantChat !== null}${commentCard !== null}${linkCard !== null}${annotationCard !== null}${extractCard !== null}`;
  // The room the column made for the cards goes back when the last one closes.
  const anyCardOpen = openCards.includes("true");
  const anyCardOpenRef = useRef(anyCardOpen);
  anyCardOpenRef.current = anyCardOpen;
  // A card opening or closing lifts the caps: the cards settle again.
  const [capsOpenCards, setCapsOpenCards] = useState(openCards);
  if (capsOpenCards !== openCards) {
    setCapsOpenCards(openCards);
    if (Object.keys(cardCaps).length > 0) setCardCaps({});
  }
  useEffect(() => {
    if (anyCardOpen || cardsRoomRef.current === 0) return;
    cardsRoomRef.current = 0;
    setCardsRoom(0);
  }, [anyCardOpen]);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      // The card whose size changed is the one that stays put. An observer's
      // first report of a card carries no change: the cards settle top to
      // bottom then, none pinned.
      let grown: string | null = null;
      let opened: string | null = null;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const kind = el.dataset.sideCard ?? "";
        const size = `${el.offsetWidth}x${el.offsetHeight}`;
        const before = cardSizesRef.current[kind];
        cardSizesRef.current[kind] = size;
        if (before !== undefined && before !== size) grown = kind;
        if (before === undefined) opened = kind;
        // A card that opens tall (reopened from its mark with its turns)
        // keeps its foot inside the pane too, not only one that grew.
        if (before !== size) keepCardInPane(kind);
      }
      settleSideCards(grown, opened);
      layoutNarrowCardsRef.current();
    });
    // A closed card's size goes with it: the next card of its kind opens
    // fresh, and is kept in the pane like any card that opens.
    const open = new Set<string>();
    for (const el of container.querySelectorAll<HTMLElement>("[data-side-card]")) {
      if (el.closest(".presence-exit")) continue;
      open.add(el.dataset.sideCard ?? "");
      observer.observe(el);
    }
    for (const kind of Object.keys(cardSizesRef.current)) if (!open.has(kind)) delete cardSizesRef.current[kind];
    return () => observer.disconnect();
  }, [openCards, keepCardInPane, settleSideCards]);

  const chatMessageCount = assistantChat?.messages.length ?? 0;
  useEffect(() => {
    // A new turn shows from its question: a long answer is read from its
    // first line, and a short one shows whole, at the body's foot.
    const el = chatScrollRef.current;
    if (!el) return;
    const asked = [...el.querySelectorAll<HTMLElement>("[data-chat-question]")].at(-1);
    el.scrollTop = asked
      ? el.scrollTop + asked.getBoundingClientRect().top - el.getBoundingClientRect().top - 8
      : el.scrollHeight;
  }, [chatMessageCount]);
  // A tool card's body scrolls to a new turn of its conversation (SPEC.md §21).
  const explainBodyRef = useRef<HTMLDivElement>(null);
  const simplifyBodyRef = useRef<HTMLDivElement>(null);
  const explainTurnCount = bubble?.conversation.length ?? 0;
  const simplifyTurnCount = simplifyCard?.conversation.length ?? 0;
  useEffect(() => {
    const el = explainBodyRef.current;
    if (el && explainTurnCount > 0) el.scrollTop = el.scrollHeight;
  }, [explainTurnCount]);
  useEffect(() => {
    const el = simplifyBodyRef.current;
    if (el && simplifyTurnCount > 0) el.scrollTop = el.scrollHeight;
  }, [simplifyTurnCount]);

  // The hint plays to its end once, then never again on any document.
  const hintPlayed = () => {
    setEditHint(false);
    try {
      localStorage.setItem(hintKey, "done");
    } catch {
      // Storage blocked: the hint shows again on the next open.
    }
  };
  useEffect(() => {
    if (localStorage.getItem(hintKey) === "done") return;
    // Beside the article when its right margin holds the card (with its
    // 20px from the pane's edge); else a row under the pane.
    const container = containerRef.current;
    const article = container?.querySelector("article");
    if (container && article) {
      const width = window.matchMedia("(pointer: coarse)").matches ? 320 : 256;
      const room = container.getBoundingClientRect().right - article.getBoundingClientRect().right;
      setHintBeside(room >= width + 32);
    }
    // Post-hydration reveal on purpose: localStorage is client-only, so the
    // SSR pass must render without the hint.
    setEditHint(true);
  }, [documentId, hintKey]);

  // Hold-and-circle gesture on figures and equations opens their tools.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let tracking: {
      pointerId: number;
      blockId: string;
      points: { x: number; y: number }[];
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    } | null = null;
    const figureAt = (target: Element | null): string | null => {
      const el = target?.closest?.<HTMLElement>("[data-block-id]");
      const blockId = el?.dataset.blockId;
      if (!blockId) return null;
      const block = blocksRef.current.find((b) => b.id === blockId);
      return block && CIRCLED_TYPES.has(block.type) ? blockId : null;
    };
    // Glow seam: a sibling layer renders the visual effect from these events.
    // Emitted only while a figure/equation block is tracked, in viewport coords.
    const emitGlow = (phase: "start" | "move" | "end", x: number, y: number, blockId: string) => {
      window.dispatchEvent(new CustomEvent("dissect:circle-glow", { detail: { phase, x, y, blockId } }));
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const blockId = figureAt(e.target as Element);
      if (!blockId) return;
      tracking = {
        pointerId: e.pointerId,
        blockId,
        points: [{ x: e.clientX, y: e.clientY }],
        minX: e.clientX,
        maxX: e.clientX,
        minY: e.clientY,
        maxY: e.clientY,
      };
      emitGlow("start", e.clientX, e.clientY, blockId);
    };
    const onMove = (e: PointerEvent) => {
      if (!tracking || e.pointerId !== tracking.pointerId) return;
      tracking.points.push({ x: e.clientX, y: e.clientY });
      tracking.minX = Math.min(tracking.minX, e.clientX);
      tracking.maxX = Math.max(tracking.maxX, e.clientX);
      tracking.minY = Math.min(tracking.minY, e.clientY);
      tracking.maxY = Math.max(tracking.maxY, e.clientY);
      emitGlow("move", e.clientX, e.clientY, tracking.blockId);
      // Spread out past a hand-sized area = a drag or a scroll, not a circle.
      if (tracking.maxX - tracking.minX > 320 || tracking.maxY - tracking.minY > 320) {
        emitGlow("end", e.clientX, e.clientY, tracking.blockId);
        tracking = null;
        return;
      }
      if (tracking.points.length >= 12 && circleSweepDegrees(tracking.points) >= 300) {
        const { blockId } = tracking;
        tracking = null;
        emitGlow("end", e.clientX, e.clientY, blockId);
        openFigureTools(blockId, e.clientX, e.clientY);
      }
    };
    const onUp = (e: PointerEvent) => {
      if (tracking) emitGlow("end", e.clientX, e.clientY, tracking.blockId);
      tracking = null;
    };
    const onDragStart = (e: DragEvent) => {
      if (figureAt(e.target as Element)) {
        e.preventDefault();
        return;
      }
      // A drag that starts on the selection carries the passage as a quote
      // (lib/quote-drag.ts): let go in a note, it lands there as a quote
      // with the same source Add to notes gives it, pointing back here. The
      // toolbar's anchor when it is open, else the selection read now: the
      // drag never waits on the toolbar.
      const sel = window.getSelection();
      if (!e.dataTransfer || !sel || sel.isCollapsed) return;
      const anchor = popoverRef.current?.anchor ?? captureSelectionRef.current()?.anchor;
      if (!anchor) return;
      const docId = documentIdRef.current;
      const segments = segmentsOf(anchor).map((segment) => ({ documentId: docId, ...anchorBody(segment) }));
      const text = passageText(anchor);
      writeQuoteDrag(e.dataTransfer, {
        source: segments[0],
        ...(segments.length > 1 ? { segments } : {}),
        text,
      });
      setQuoteDragImage(e.dataTransfer, text);
      // In the page editor the drag also moves words within the page, and
      // the typing saves on the way, so the note anchors on saved words.
      if (richTextRef.current) {
        e.dataTransfer.effectAllowed = "copyMove";
        void flushEditRef.current?.();
      }
    };
    // In Editing and Suggesting, a press outside the page (the notes tray,
    // a button) takes the browser's selection out of the page, while the
    // page still draws its selection and the toolbox stays open on it. A
    // press on those words then started a new selection, and the quote drag
    // never began. The page's selection goes back into the browser before
    // the press is handled, so a press on it and a move drag the quote, as
    // in Viewing; a click without a move still puts the caret there.
    const onPressSelection = (e: MouseEvent) => {
      if (e.button !== 0 || e.detail > 1 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const editor = pageEditorIn(container);
      if (!editor?.isEditable || !(e.target instanceof Node) || !editor.view.dom.contains(e.target)) return;
      const { from, to, empty } = editor.state.selection;
      if (empty) return;
      const live = window.getSelection();
      if (live && !live.isCollapsed && live.anchorNode && editor.view.dom.contains(live.anchorNode)) return;
      const at = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
      if (at === undefined || at <= from || at >= to) return;
      editor.view.focus();
    };
    container.addEventListener("pointerdown", onDown);
    container.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    container.addEventListener("mousedown", onPressSelection, true);
    container.addEventListener("dragstart", onDragStart);
    return () => {
      container.removeEventListener("mousedown", onPressSelection, true);
      container.removeEventListener("pointerdown", onDown);
      container.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      container.removeEventListener("dragstart", onDragStart);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll to an anchor and flash it. Retries while the refreshed tree paints.
  // The mark may not be painted yet — the document is still rendering, the
  // page editor's code is still loading, or the reader arrived here from a
  // note in another document — so the look-up retries for PAGE_WAIT_MS at
  // most, reading the container fresh each time. A core anchor paints only
  // while its unit shows its core (SPEC.md §28): the jump shows the core,
  // or, where no core can be drawn (Editing, edit mode, or no cores in
  // hand), lands on the unit's words and flashes the unit. A mark in the
  // words of a collapsed unit reads the unit whole first. While the cores
  // the article opens with are on their way, the jump waits for them.
  const flashSource = useCallback((sourceId: string) => {
    let attempts = 0;
    let rows: string[] | null = null;
    const tryScroll = () => {
      const pane = containerRef.current;
      let found: HTMLElement[] = [];
      if (pane && !coresComingRef.current()) {
        const keys = Object.entries(anchorHighlightsRef.current).flatMap(([key, list]) =>
          list.some((h) => h.sourceId === sourceId) ? [key] : [],
        );
        let unit: string | null = null;
        for (const key of keys) if (isCoreKey(key) && !showCoreRef.current(blockIdOfKey(key))) unit = blockIdOfKey(key);
        if (unit) {
          rows ??= unitRows(pane, unit, richTextRef.current !== null);
          found = (rows ?? []).flatMap((row) => wordsOf(pane, row) ?? []);
        } else if (!wordsHidden(pane, keys.filter((key) => !isCoreKey(key)), readWholeRef.current)) {
          const el = markOfSource(pane, sourceId);
          if (el) found = [el];
        }
      }
      if (found.length > 0) {
        found[0].scrollIntoView({ behavior: "smooth", block: "center" });
        for (const el of found) flashElement(el);
      } else if (attempts++ < PAGE_WAIT_MS / 200) {
        setTimeout(tryScroll, 200);
      }
    };
    tryScroll();
  }, []);

  // Scroll to a block's words and flash them: a search result, a ¶ chip, an
  // extraction's quote, a match. Words in a collapsed unit are read whole
  // first; the look retries every 200 ms, `tries` times, until they are
  // drawn, and waits for the cores the article opens with.
  const jumpToWords = useCallback((blockId: string, tries: number) => {
    const look = (left: number) => {
      const pane = containerRef.current;
      const ready = pane && !coresComingRef.current() && !wordsHidden(pane, [blockId], readWholeRef.current);
      const el = ready ? wordsOf(pane, blockId) : null;
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        flashElement(el);
      } else if (left > 0) {
        setTimeout(() => look(left - 1), 200);
      }
    };
    look(tries);
  }, []);

  // Source chip navigation: ?src=<sourceId> scrolls to the anchor and flashes it.
  // With ?annotation= too (an annotation reference in a note,
  // lib/annotation-reference.ts), the annotation opens once its mark is
  // painted: the bubble, the on-mark card, or the card in the Annotations tab.
  const src = searchParams.get("src");
  const annotationParam = searchParams.get(ANNOTATION_PARAM);
  // A jump in this pane flashes its mark at once (dissect:flash-source) and
  // puts ?src= in the address too: when the address lands, the pane moves
  // no more (a press made meanwhile would scroll away). A page opened with
  // ?src= flashes it.
  const jumpedRef = useRef(new Set<string>());
  const srcRef = useRef(src);
  srcRef.current = src;
  useEffect(() => {
    if (!src || jumpedRef.current.delete(src)) return;
    flashSource(src);
    if (!annotationParam) return;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tryOpen = () => {
      const el = containerRef.current ? markOfSource(containerRef.current, src) : null;
      // Drawn: a mark in a collapsed unit waits for the unit read whole.
      if (el && el.getClientRects().length > 0) {
        window.dispatchEvent(new CustomEvent("dissect:open-annotation", { detail: { sourceId: src } }));
      } else if (attempts++ < PAGE_WAIT_MS / 200) {
        timer = setTimeout(tryOpen, 200);
      }
    };
    tryOpen();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [src, annotationParam, flashSource]);

  // Arriving through a link's other end: ?link=<id> flashes the mark here;
  // a mark in a collapsed unit reads the unit whole first.
  const linkParam = searchParams.get("link");
  const linksRef = useRef(linksByBlock);
  linksRef.current = linksByBlock;
  useEffect(() => {
    if (!linkParam) return;
    const container = containerRef.current;
    if (!container) return;
    let attempts = 0;
    // A quote of a generated document lands on the passage it copied. When
    // the passage is an annotation's or a note's, that is the quote's origin
    // (lib/link-origin.ts): the annotation opens once its mark is painted,
    // as ?annotation= opens one; the note opens in the tray.
    let originTimer: ReturnType<typeof setTimeout> | null = null;
    const openOrigin = () => {
      let origin: LinkOrigin | null = null;
      for (const [blockId, list] of Object.entries(linksRef.current)) {
        // The annotation or the note the link was made with, at this end
        // (SPEC.md §13): it opens as a quote's origin does.
        const made = list.find((l) => l.linkId === linkParam && l.note)?.note;
        if (made) {
          if (made.annotation && !made.sourceId) {
            window.dispatchEvent(new CustomEvent("dissect:show-annotations", { detail: { noteId: made.noteId } }));
            return;
          }
          origin = made.annotation
            ? { kind: "annotation", sourceId: made.sourceId ?? "", noteId: made.noteId }
            : { kind: "note", sourceId: made.sourceId ?? "", noteId: made.noteId };
          break;
        }
        const end = list.find((l) => l.linkId === linkParam && l.origin);
        if (end) origin = linkOrigin(end, anchorHighlightsRef.current[blockId] ?? []);
        if (origin) break;
      }
      if (!origin) return;
      if (origin.kind === "note") {
        window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId: origin.noteId } }));
        return;
      }
      const sourceId = origin.sourceId;
      let tries = 0;
      const tryOpen = () => {
        const mark = markOfSource(container, sourceId);
        if (mark && mark.getClientRects().length > 0) {
          window.dispatchEvent(new CustomEvent("dissect:open-annotation", { detail: { sourceId } }));
        } else if (tries++ < PAGE_WAIT_MS / 200) {
          originTimer = setTimeout(tryOpen, 200);
        }
      };
      // After the scroll to the passage: a card opens beside a mark that holds still.
      originTimer = setTimeout(tryOpen, 500);
    };
    const tryScroll = () => {
      const blocks = Object.entries(linksRef.current).flatMap(([blockId, list]) =>
        list.some((l) => l.linkId === linkParam) ? [blockId] : [],
      );
      const hidden = coresComingRef.current() || wordsHidden(container, blocks, readWholeRef.current);
      const el = hidden ? null : container.querySelector<HTMLElement>(`[data-link-id="${linkParam}"]`);
      // Two links on the same words draw one mark, the first link's: after
      // a moment the block of this link's end stands in for its mark.
      const stand =
        !el && !hidden && attempts > 8 && blocks.length > 0
          ? container.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockIdOfKey(blocks[0]))}"]`)
          : null;
      const at = el ?? stand;
      if (at) {
        at.scrollIntoView({ behavior: "smooth", block: "center" });
        flashElement(at);
        openOrigin();
      } else if (attempts++ < PAGE_WAIT_MS / 200) {
        setTimeout(tryScroll, 200);
      }
    };
    tryScroll();
    return () => {
      if (originTimer) clearTimeout(originTimer);
    };
  }, [linkParam]);

  // A link's end that is an annotation or a note with no mark here
  // (lib/links/end-note.ts): the annotation opens in the Annotations tab,
  // the note in the notes tray.
  const linkNoteParam = searchParams.get(LINK_NOTE_PARAM);
  useEffect(() => {
    if (!linkNoteParam || linkNoteParam.length < 2) return;
    const noteId = linkNoteParam.slice(1);
    const timer = setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent(linkNoteParam[0] === "a" ? "dissect:show-annotations" : "dissect:show-note", { detail: { noteId } }),
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [linkNoteParam]);

  // Search result navigation: ?block=<blockId> scrolls to the block and flashes it.
  const blockParam = searchParams.get("block");
  useEffect(() => {
    if (blockParam) jumpToWords(blockParam, PAGE_WAIT_MS / 200);
  }, [blockParam, jumpToWords]);

  // Jump from the Annotations panel: works even when ?src is already this anchor.
  useEffect(() => {
    const onFlash = (e: Event) => {
      const { sourceId } = (e as CustomEvent<{ sourceId: string | null }>).detail;
      if (!sourceId) return;
      if (sourceId !== srcRef.current) jumpedRef.current.add(sourceId);
      flashSource(sourceId);
    };
    window.addEventListener("dissect:flash-source", onFlash);
    return () => window.removeEventListener("dissect:flash-source", onFlash);
  }, [flashSource]);

  // Where a stored mark sits in the pane, for a card that opens beside it.
  const markTop = useCallback((sourceId: string) => {
    const container = containerRef.current;
    if (!container) return 80;
    const markEl = markOfSource(container, sourceId);
    return markEl
      ? markEl.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
      : 80;
  }, []);
  // The plain note a source quotes for, when it is no annotation's: the
  // chooser's Note row (SPEC.md §6).
  const noteOfSource = (sourceId: string): string | null => {
    for (const list of Object.values(anchorHighlights)) {
      const hit = list.find((h) => h.sourceId === sourceId);
      if (hit) return hit.annotation ? null : (hit.noteId ?? null);
    }
    return null;
  };
  const notesById = useMemo(() => {
    const byId = new Map<string, NoteView>();
    const walk = (list: SectionView[]) => {
      for (const section of list) {
        for (const note of section.notes) byId.set(note.id, note);
        walk(section.children);
      }
    };
    walk(sections);
    return byId;
  }, [sections]);
  // The anchor a stored mark paints, rebuilt from its highlight entry.
  const anchorOfSource = useCallback((sourceId: string): Anchor | null => {
    for (const [blockId, list] of Object.entries(anchorHighlightsRef.current)) {
      const hit = list.find((h) => h.sourceId === sourceId);
      if (!hit) continue;
      // A core anchor's words are the core's (SPEC.md §28).
      const text = isCoreKey(blockId)
        ? coresRef.current?.[blockIdOfKey(blockId)]
        : blocksRef.current.find((b) => b.id === blockId)?.text;
      if (text === undefined) return null;
      return {
        blockId,
        startOffset: hit.start,
        endOffset: hit.end,
        quotedText: text.slice(hit.start, hit.end),
        prefix: "",
        suffix: "",
      };
    }
    return null;
  }, []);

  // A hold on a highlight in the text lifts its passage (SPEC.md §6,
  // lib/card-drag.ts): the mouse stays on the mark for WORDS_HOLD_MS, the
  // mark lifts (data-held), and the move that follows carries the quote as
  // a ghost; let go on a note — a note card of the tray, or the floating
  // card — it lands there as a quote, the mark's anchor its source. A press
  // that moves first is a selection, as ever, and a press that ends where
  // it began is the click that opens the annotation, however long. A touch
  // never lifts from the words: its long press selects them. The article
  // stops selecting while the ghost is out: the press already started a
  // selection, and it would otherwise grow under the pointer.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !canEditRef.current || editModeRef.current || richTextRef.current) return;
      const mark = (e.target as Element | null)?.closest<HTMLElement>("mark[data-source-id]");
      if (!mark || !container.contains(mark)) return;
      const sourceId = mark.dataset.sourceId;
      if (!sourceId) return;
      watchHold(
        e,
        (at) => {
          const anchor = anchorOfSource(sourceId);
          if (!anchor) return;
          const docId = documentIdRef.current;
          const segments = segmentsOf(anchor).map((segment) => ({ documentId: docId, ...anchorBody(segment) }));
          const text = passageText(anchor);
          if (!text.trim()) return;
          const quote: QuoteDrag = {
            source: segments[0],
            ...(segments.length > 1 ? { segments } : {}),
            text,
          };
          document.body.style.userSelect = "none";
          startCardDrag(
            { clientX: at.x, clientY: at.y },
            { kind: "quote", ids: [], label: `❝ ${clipWords(text, 60)}`, quote },
            () => {
              document.body.style.userSelect = "";
            },
          );
        },
        { pull: false, words: true, armed: (on) => mark.toggleAttribute("data-held", on) },
      );
    };
    container.addEventListener("pointerdown", onDown);
    return () => container.removeEventListener("pointerdown", onDown);
  }, [anchorOfSource]);

  // The log card (SPEC.md §21): hovering a mark whose annotation holds a
  // conversation — an assistant conversation, or a tool's output continued
  // into one — shows the conversation's log where its card would open, one
  // line per message. It waits out a passing pointer, leaves when the pointer
  // leaves the mark and the card, and gives way to the card on a click.
  const openNoteIdsRef = useRef(new Set<string>());
  openNoteIdsRef.current = new Set(
    [bubble?.noteId, simplifyCard?.noteId, assistantChat?.noteId].filter((id): id is string => Boolean(id)),
  );
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let showTimer: number | null = null;
    let pendingSourceId: string | null = null; // the mark the show timer waits on
    let hideTimer: number | null = null;
    const clearTimers = () => {
      if (showTimer !== null) clearTimeout(showTimer);
      if (hideTimer !== null) clearTimeout(hideTimer);
      showTimer = null;
      pendingSourceId = null;
      hideTimer = null;
    };
    const hide = () => {
      clearTimers();
      if (logCardRef.current) setLogCard(null);
    };
    const show = (sourceId: string) => {
      const stored = annotationBubblesRef.current[sourceId];
      if (!stored || stored.kind === "comment" || stored.conversation.length === 0) return;
      if (openNoteIdsRef.current.has(stored.noteId)) return; // the card itself is open
      const slot = claimSideSlot("log", markTop(sourceId), anchorOfSource(sourceId));
      const key = `${stored.noteId}:${stored.conversation.length}`;
      const cached = logCache.get(key)?.log ?? null;
      setLogCard({
        sourceId,
        noteId: stored.noteId,
        tool: stored.kind,
        anchor: anchorOfSource(sourceId),
        ...slot,
        log: cached,
        failed: false,
      });
      if (cached) return;
      void fetch(`/api/notes/${stored.noteId}/log`, { method: "POST" })
        .then((res) => (res.ok ? (res.json() as Promise<{ log?: ConversationLog | null }>) : null))
        .then((data) => {
          const log = data?.log ?? null;
          if (log) logCache.set(key, { turns: log.turns, log });
          setLogCard((c) => (c && c.noteId === stored.noteId ? { ...c, log, failed: log === null } : c));
        })
        .catch(() => {
          setLogCard((c) => (c && c.noteId === stored.noteId ? { ...c, failed: true } : c));
        });
    };
    const onOver = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-log-card]")) {
        // Over the card: it stays.
        if (hideTimer !== null) clearTimeout(hideTimer);
        hideTimer = null;
        return;
      }
      const markEl = target?.closest<HTMLElement>("[data-source-id], [data-hover-source]");
      const sourceId = markEl?.dataset.sourceId ?? markEl?.dataset.hoverSource ?? null;
      const current = logCardRef.current;
      if (sourceId && current?.sourceId === sourceId) {
        if (hideTimer !== null) clearTimeout(hideTimer);
        hideTimer = null;
        return;
      }
      // Still on the mark the timer waits on (its text, then its chip): wait on.
      if (sourceId && showTimer !== null && pendingSourceId === sourceId) return;
      clearTimers();
      if (sourceId) {
        pendingSourceId = sourceId;
        showTimer = window.setTimeout(() => {
          showTimer = null;
          pendingSourceId = null;
          show(sourceId);
        }, HOVER_LOG_DELAY);
      }
      if (current) hideTimer = window.setTimeout(hide, HOVER_LOG_LINGER);
    };
    const onLeave = () => {
      clearTimers();
      if (logCardRef.current) hideTimer = window.setTimeout(hide, HOVER_LOG_LINGER);
    };
    container.addEventListener("mouseover", onOver);
    container.addEventListener("mouseleave", onLeave);
    container.addEventListener("scroll", hide, true);
    window.addEventListener("mousedown", hide);
    return () => {
      clearTimers();
      container.removeEventListener("mouseover", onOver);
      container.removeEventListener("mouseleave", onLeave);
      container.removeEventListener("scroll", hide, true);
      window.removeEventListener("mousedown", hide);
    };
  }, [anchorOfSource, markTop]);

  // Clicking an annotation mark: EXPLAIN and SIMPLIFY reopen their bubble with
  // the stored content, beside the mark; everything else focuses its card in
  // the Annotations tab.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { sourceId, sources, x, y } = (
        e as CustomEvent<{ sourceId: string; sources?: string[]; x?: number; y?: number }>
      ).detail;
      const container = containerRef.current;
      // Another pane owns marks this pane does not paint.
      if (!container || !markOfSource(container, sourceId)) return;
      // The assistant is answering on these words: its toolbar opens again,
      // with the question and the thinking indicator. On words another
      // note or annotation marks too, the click is the run's while it runs.
      if (sourceId === ASSISTANT_RUN_SOURCE || sources?.includes(ASSISTANT_RUN_SOURCE)) {
        if (barRef.current?.away) {
          setBar((b) => (b?.away ? { ...b, away: false } : b));
          return;
        }
        const sent = aiSentRef.current;
        if (!sent) return;
        // After the frame in which the click's own mouseup reads the
        // selection: with no words selected it closes the toolbar.
        requestAnimationFrame(() => {
          if (aiSentRef.current !== sent) return;
          setPopover(sent.toolbar);
          setSubmenu("ai");
        });
        return;
      }
      // Words under more than one note or annotation: a small chooser at the
      // click lists every one, and the one picked opens (SPEC.md §6).
      if (sources && sources.length > 1 && x !== undefined && y !== undefined) {
        const crect = container.getBoundingClientRect();
        setStackChooser({
          sources,
          left: Math.max(8, Math.min(x - crect.left, container.clientWidth - 248)),
          top: y - crect.top + container.scrollTop + 12,
        });
        return;
      }
      setStackChooser(null);
      const stored = annotationBubblesRef.current[sourceId];
      if (!stored) {
        // Highlight or comment: the on-mark card, right below the mark.
        const summary = annotationsBySourceRef.current[sourceId];
        const markEl = markOfSource(container, sourceId);
        if (!summary || !markEl) {
          window.dispatchEvent(
            new CustomEvent("dissect:focus-annotation", { detail: { sourceId } }),
          );
          return;
        }
        const containerRect = container.getBoundingClientRect();
        const markRect = markEl.getBoundingClientRect();
        const width = 300;
        // A pure highlight stores its quote as content; its comment starts empty.
        const comment = summary.content === (summary.quotedText ?? "") ? "" : summary.content;
        // Words typed in the card before it closed come back (SPEC.md §6).
        const draft = reopenedDraftRef.current(summary.noteId, comment);
        // The block reader: the card docks beside the words like a tool card,
        // or under the paragraph in a narrow reader — never on the words
        // (SPEC.md §6).
        if (!richTextRef.current) {
          const anchor = anchorOfSource(sourceId);
          const slot = claimSideSlot("annotation", markTop(sourceId), anchor);
          setAnnotationCard({
            sourceId,
            noteId: summary.noteId,
            kind: summary.kind,
            color: summary.color,
            quotedText: summary.quotedText,
            draft,
            saved: comment,
            ...slot,
            anchor,
            busy: false,
          });
          return;
        }
        // The page editor: the card docks in the margin, level with its words.
        const page =
          richTextRef.current && !splitRef.current ? pageGeometry(container, docsShiftRef.current) : null;
        const place = page ? marginPlace(page) : null;
        if (place && place.shift !== docsShiftRef.current) setDocsShift(place.shift);
        setAnnotationCard({
          sourceId,
          noteId: summary.noteId,
          kind: summary.kind,
          color: summary.color,
          quotedText: summary.quotedText,
          draft,
          saved: comment,
          // Clamped so the action row never lands under the mobile bottom bar.
          top: Math.min(
            place
              ? markRect.top - containerRect.top + container.scrollTop
              : markRect.bottom - containerRect.top + container.scrollTop + 8,
            container.scrollTop + container.clientHeight - 240,
          ),
          left: place
            ? place.left
            : Math.max(
                12,
                Math.min(
                  markRect.left - containerRect.left + container.scrollLeft,
                  container.clientWidth - width - 12,
                ),
              ),
          ...(place ? { width: place.width } : {}),
          busy: false,
        });
        return;
      }
      // The card takes the log card's place (SPEC.md §21).
      setLogCard(null);
      const top = markTop(sourceId);
      // Rebuild the anchor from the mark's highlight entry: the connector line
      // needs it, and SIMPLIFY's sentence mirroring maps against it.
      const anchor = anchorOfSource(sourceId);
      if (stored.kind === "assistant") {
        const slot = claimSideSlot("assistant", top, anchor);
        setAssistantChat({
          anchor,
          noteId: stored.noteId,
          ...slot,
          messages: parseTranscript(stored.content),
          input: cardDraftsRef.current?.[stored.noteId] ?? "",
          busy: false,
        });
        return;
      }
      if (stored.kind === "comment") {
        const slot = claimSideSlot("comment", top, anchor);
        const summary = annotationsBySourceRef.current[sourceId];
        setCommentCard({
          ...slot,
          noteId: summary?.noteId ?? null,
          draft: summary?.noteId ? reopenedDraftRef.current(summary.noteId, stored.content) : stored.content,
          saved: stored.content,
          busy: false,
          anchor,
        });
        return;
      }
      // A conversation continued from the output reopens with it, its box
      // open (SPEC.md §21). The turns this session sent are kept by note id:
      // the page's copy arrives with the refresh, which can take seconds on a
      // large document, and a card closed and reopened before then must not
      // lose them. Whichever copy is longer is the newer one.
      const local = toolConversationsRef.current[stored.noteId] ?? [];
      const conversation = local.length > stored.conversation.length ? local : stored.conversation;
      const typed = cardDraftsRef.current?.[stored.noteId] ?? "";
      const chat: ToolChat = {
        ...NO_CHAT,
        conversation,
        input: typed,
        chatOpen: conversation.length > 0 || typed !== "",
      };
      if (stored.kind === "explain" || stored.kind === "analyze" || stored.kind === "visualize") {
        const slot = claimSideSlot("explain", top, anchor);
        setBubble({
          ...slot,
          ...chat,
          kind: stored.kind,
          text: stored.content,
          streaming: false,
          error: null,
          unsure: null,
          anchor,
          noteId: stored.noteId,
        });
        return;
      }
      if (!anchor) {
        window.dispatchEvent(
          new CustomEvent("dissect:focus-annotation", { detail: { sourceId } }),
        );
        return;
      }
      const slot = claimSideSlot("simplify", top, anchor);
      setSimplifyCard({
        anchor,
        ...slot,
        ...chat,
        text: stored.content,
        streaming: false,
        error: null,
        noteId: stored.noteId,
        sentences: parseSimplified(stored.content),
        active: null,
      });
    };
    window.addEventListener("dissect:open-annotation", onOpen);
    return () => window.removeEventListener("dissect:open-annotation", onOpen);
  }, [anchorOfSource, markTop]);

  // Side cards dock to the article's edge; the notes tray resizing or
  // collapsing, or the window resizing, moves that edge. Re-dock every open
  // card so they stay right next to the content body, and track whether the
  // reader is now too narrow for side cards at all. On turning narrow, cards
  // with a stored annotation collapse to their tool symbols at the end of the
  // text; a streaming or unsaved card stays open, re-docked below the
  // highlight. Position popovers close instead — their coordinates are stale
  // the moment the layout shifts. A split pane counts as narrow whatever its
  // width: in a split view a tool card opens only when the reader clicks its
  // highlight or symbol (SPEC.md §6).
  // The toolbar follows its words to their new place (SPEC.md §6): they are
  // measured again, from the browser's selection, or from the tint when the
  // focus is in a toolbar field (Comment, Add to notes, the assistant's box)
  // and the selection lives there. False when the words are not found: a
  // toolbar with no words under it (a figure, a key term) cannot follow.
  const placeToolboxAgain = (): boolean => {
    const open = popoverRef.current;
    const container = containerRef.current;
    if (!open || open.figure || open.term || !container) return false;
    const same = (p: Popover | null): p is Popover =>
      p !== null &&
      p.anchor.blockId === open.anchor.blockId &&
      p.anchor.startOffset === open.anchor.startOffset &&
      p.anchor.endOffset === open.anchor.endOffset;
    let again = captureSelectionRef.current();
    if (!same(again)) again = captureSelectionRef.current(tintRange(container));
    if (!same(again)) return false;
    // The same words: the anchor object stays, so a run sent from this
    // toolbar still knows it.
    setPopover({ ...again, anchor: open.anchor });
    // Placed again, it is fitted into the pane again.
    requestAnimationFrame(() => requestAnimationFrame(() => fitToolboxRef.current()));
    return true;
  };
  const placeToolboxAgainRef = useRef(placeToolboxAgain);
  placeToolboxAgainRef.current = placeToolboxAgain;
  // The column slides when a card opens or closes beside it (--cards-room,
  // 0.35 s): once it is still, an open toolbar stands beside its words again.
  useEffect(() => {
    if (!popoverRef.current) return;
    const timer = window.setTimeout(() => placeToolboxAgainRef.current(), 400);
    return () => window.clearTimeout(timer);
  }, [cardsRoom]);
  const applyNarrow = useCallback(() => {
    const container = containerRef.current;
    if (!container) return null;
    const measured = measureSideCards(container);
    // The page editor is narrow when its margin has no room for a card.
    const page = richTextRef.current ? pageGeometry(container, docsShiftRef.current) : null;
    const isNarrow =
      splitRef.current ||
      (page ? marginPlace(page) === null : cardRoom(columnAtRest(measured, cardsRoomRef.current)) === null);
    if (isNarrow !== narrowRef.current) {
      narrowRef.current = isNarrow;
      if (isNarrow) {
        // A card with words typed in its box, or messages waiting, stays: the
        // reader is writing in it.
        const typed = (c: { input: string; queue?: readonly unknown[] }) =>
          c.input.trim() !== "" || (c.queue ?? []).length > 0;
        setBubble((b) => (b && !b.streaming && !b.busy && b.noteId && !typed(b) ? null : b));
        setSimplifyCard((c) => (c && !c.streaming && !c.busy && c.noteId && !typed(c) ? null : c));
        setAssistantChat((c) =>
          c && !c.busy && c.noteId && !typed(c) && !Object.values(c.inputs ?? {}).some((v) => v.trim()) ? null : c,
        );
        setCommentCard((c) => (c && !c.busy && c.noteId && c.draft === c.saved ? null : c));
        setAnnotationCard((c) => (c && !c.busy && c.draft === c.saved ? null : c));
        // No room to make beside the words: the column goes back.
        cardsRoomRef.current = 0;
        setCardsRoom(0);
      }
    }
    return measured;
  }, []);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    applyNarrow();
    let lastWidth = container.clientWidth;
    let lastHeight = 0;
    const observer = new ResizeObserver(() => {
      // The pane's height caps every tool card (SPEC.md §6).
      const height = container.clientHeight;
      if (height !== lastHeight) {
        lastHeight = height;
        setPaneHeight(height);
      }
      const width = container.clientWidth;
      setPaneWidth(width);
      if (width === lastWidth) return;
      lastWidth = width;
      const measured = applyNarrow();
      if (!measured) return;
      // The column at rest at the new width, and the room it makes now.
      const col = columnAtRest(measured, cardsRoomRef.current);
      const room = richTextRef.current || narrowRef.current ? null : cardRoom(col);
      const shift = room && anyCardOpenRef.current ? room.shift : 0;
      if (!richTextRef.current && shift !== cardsRoomRef.current) {
        cardsRoomRef.current = shift;
        setCardsRoom(shift);
      }
      // The page editor: the margin at the new width, else under the words.
      const page = richTextRef.current ? pageGeometry(container, docsShiftRef.current) : null;
      const place = page && !narrowRef.current ? marginPlace(page) : null;
      if (page) setDocsShift(place && marginCardOpenRef.current ? place.shift : 0);
      const redock = (side: "right" | "left") =>
        page
          ? place
            ? { left: place.left, width: place.width }
            : belowSlot(page, 0)
          : !room
            ? dockBelowCard(col.articleLeft, col.articleRight, col.cw)
            : dockSideCard(room[side] ? side : "right", col, shift);
      const sideOf = (side: "right" | "left") => (room && !room[side] ? "right" : side);
      setBubble((b) => (b ? { ...b, ...redock(b.side), side: sideOf(b.side) } : b));
      setSimplifyCard((c) => (c ? { ...c, ...redock(c.side), side: sideOf(c.side) } : c));
      setAssistantChat((c) => (c ? { ...c, ...redock(c.side), side: sideOf(c.side) } : c));
      setCommentCard((c) => (c ? { ...c, ...redock(c.side), side: sideOf(c.side) } : c));
      setLinkCard((c) => (c ? { ...c, ...redock(c.side), side: sideOf(c.side) } : c));
      // The on-mark card docks like a side card in the block reader; the
      // page editor's margin moves it on its own (below).
      if (page) setAnnotationCard(null);
      else setAnnotationCard((c) => (c ? { ...c, ...redock(c.side ?? "right"), side: sideOf(c.side ?? "right") } : c));
      // The toolbar follows its words to their new place (SPEC.md §6): the
      // selection is still there, so it is measured again. A toolbar with no
      // live selection under it (a figure, a key term) closes.
      if (!placeToolboxAgainRef.current()) {
        setPopover(null);
        setSubmenu(null);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [applyNarrow]);
  // The view switches without remounting the pane: a pane that becomes a
  // split pane collapses its stored cards at once, and one that leaves a
  // split view measures its width again.
  useEffect(() => {
    applyNarrow();
  }, [split, applyNarrow]);
  // Once the page editor's page has moved (0.2 s), the margin's cards dock
  // against where it is.
  const blankDocument = Boolean(richText);
  useEffect(() => {
    const container = containerRef.current;
    if (!blankDocument || !container) return;
    const redock = () => {
      if (narrowRef.current || splitRef.current) return;
      // A resize measures the page mid-move: at rest, the margin the cards
      // hold is measured again.
      const rest = marginCardOpenRef.current ? pageGeometry(container, docsShiftRef.current) : null;
      const held = rest && marginPlace(rest);
      if (held && held.shift !== docsShiftRef.current) setDocsShift(held.shift);
      const page = pageGeometry(container, 0);
      const slot = page ? slotAt(page, 0) : null;
      if (!slot) return;
      // An on-mark card without a width sits under its words and stays.
      const move = <T extends { left: number; width?: number }>(c: T | null): T | null =>
        c && c.width !== undefined && (c.left !== slot.left || c.width !== slot.width) ? { ...c, ...slot } : c;
      setBubble(move);
      setSimplifyCard(move);
      setAssistantChat(move);
      setCommentCard(move);
      setLinkCard(move);
      setAnnotationCard(move);
    };
    const onMoved = (e: TransitionEvent) => {
      if (e.target instanceof Element && e.target.matches("[data-docs-page], .docs-canvas")) redock();
    };
    const settled = window.setTimeout(redock, 260);
    container.addEventListener("transitionend", onMoved);
    return () => {
      window.clearTimeout(settled);
      container.removeEventListener("transitionend", onMoved);
    };
  }, [docsShift, blankDocument]);
  // The card column's comment and suggestion cards keep the margin too: the
  // layer that places them (docs/suggest) says on the pane when it wants it.
  const [pageMargin, setPageMargin] = useState(false);
  useEffect(() => {
    const container = containerRef.current;
    if (!blankDocument || !container) return;
    const onMargin = (e: Event) => setPageMargin((e as CustomEvent<boolean>).detail);
    container.addEventListener("docs:margin", onMargin);
    return () => container.removeEventListener("docs:margin", onMargin);
  }, [blankDocument]);
  // A comment the reader just made, where the margin has no room for the
  // cards at rest (a split pane, or no room beside the page even with the
  // page at the canvas's left edge): only the open card shows there, so the
  // new comment's card opens, under its words, once the stored comment is
  // in. Not when the reader has moved on to a toolbar or another card.
  const madeCommentRef = useRef<string[]>([]);
  useEffect(() => {
    const sourceId = madeCommentRef.current.find((id) => annotationBubbles[id]);
    if (!sourceId) return;
    madeCommentRef.current = [];
    const container = containerRef.current;
    if (!richTextRef.current || !container || popoverRef.current || marginCardOpenRef.current) return;
    const page = splitRef.current ? null : pageGeometry(container, docsShiftRef.current);
    if (page && marginPlace(page)) return;
    window.dispatchEvent(new CustomEvent("dissect:open-annotation", { detail: { sourceId } }));
  }, [annotationBubbles]);
  // Every painted comment has its card in the column, one line each; the
  // open one is its CommentCard. None minimized, hidden, or in a split pane.
  const columnComments =
    blankDocument && !split && commentsView === "all"
      ? [
          ...new Set(
            Object.values(anchorHighlights)
              .flat()
              .filter((h) => h.comment && h.noteId !== commentCard?.noteId && !removedNotes[h.noteId])
              .map((h) => h.sourceId),
          ),
        ].flatMap((sourceId) => {
          const a = annotationsBySource[sourceId];
          return a ? [{ sourceId, content: a.content, authorId: a.createdById ?? null }] : [];
        })
      : [];
  useEffect(() => {
    const container = containerRef.current;
    const page = pageMargin && container && !splitRef.current ? pageGeometry(container, docsShiftRef.current) : null;
    const place = page && marginPlace(page);
    if (place && place.shift > docsShiftRef.current) setDocsShift(place.shift);
  }, [pageMargin]);
  // The toolbox's width: a submenu with a field (the comment, the assistant)
  // or the definition under the Define row widens it, as far as the room
  // beside the words goes (popoverBox); coarse pointers get wider boxes to
  // fit the tap-sized rows.
  const restWidth = coarse ? 220 : 176;
  const toolboxWidth =
    submenu === "ai" || submenu === "comment" || submenu === "define" ? (coarse ? 300 : 248) : restWidth;
  // A toolbar beside the page that has grown past its room moves the page
  // left, as a card does.
  const toolbarPage = popover?.side === "right" ? popover.page : undefined;
  useEffect(() => {
    const need = toolbarPage ? toolbarShift(toolbarPage.geo, docsShiftRef.current, toolboxWidth) : null;
    if (need !== null && need > docsShiftRef.current) setDocsShift(need);
  }, [toolbarPage, toolboxWidth]);
  // The page moves back once no card and no toolbar is open, and not under a
  // held press: the words would slide under the drag it starts.
  const marginCardOpen =
    pageMargin ||
    bubble !== null ||
    simplifyCard !== null ||
    assistantChat !== null ||
    commentCard !== null ||
    linkCard !== null ||
    annotationCard !== null;
  marginCardOpenRef.current = marginCardOpen;
  const pageHeld = marginCardOpen || popover !== null || bar !== null;
  const pressedRef = useRef(false);
  useEffect(() => {
    if (!blankDocument) return;
    const down = (e: PointerEvent) => {
      if (e.button === 0) pressedRef.current = true;
    };
    const up = () => {
      pressedRef.current = false;
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, [blankDocument]);
  useEffect(() => {
    if (pageHeld || docsShift === 0) return;
    let timer = 0;
    const back = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setDocsShift(0), 120);
    };
    if (!pressedRef.current) back();
    else {
      window.addEventListener("pointerup", back, { once: true });
      window.addEventListener("pointercancel", back, { once: true });
    }
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerup", back);
      window.removeEventListener("pointercancel", back);
    };
  }, [pageHeld, docsShift]);
  // The page editor's words changed: the toolbar closes. A switch of mode
  // changes no word: the toolbar stays on the selection, with the new
  // mode's rows (Assistant opens the box at the words in Editing, the
  // selection chat in Viewing).
  const toolboxDocRef = useRef<unknown>(null);
  useEffect(() => {
    toolboxDocRef.current = popover ? (pageEditorIn(containerRef.current)?.state.doc ?? null) : null;
  }, [popover]);
  useEffect(() => {
    if (!blankDocument) return;
    const onEdited = (e: Event) => {
      if ((e as CustomEvent<{ documentId: string }>).detail?.documentId !== documentId) return;
      if (!popoverRef.current) return;
      const doc = pageEditorIn(containerRef.current)?.state.doc ?? null;
      if (doc !== null && doc === toolboxDocRef.current) {
        setPopover((p) => (p ? { ...p } : p));
        return;
      }
      setPopover(null);
      setSubmenu(null);
    };
    window.addEventListener(PAGE_EDITED_EVENT, onEdited);
    return () => window.removeEventListener(PAGE_EDITED_EVENT, onEdited);
  }, [blankDocument, documentId]);
  // View > Comments (SPEC.md §29): Hide comments unpaints the comments and
  // closes their card; Minimize comments shows them as their icons and closes
  // the card; Show all comments shows them.
  useEffect(() => {
    const container = containerRef.current;
    if (!blankDocument || !container) return;
    const onView = (e: Event) => {
      const view = (e as CustomEvent<CommentsView>).detail;
      setCommentsView(view);
      if (view !== "all") setCommentCard(null);
    };
    container.addEventListener(COMMENTS_EVENT, onView);
    return () => container.removeEventListener(COMMENTS_EVENT, onView);
  }, [blankDocument]);

  // The on-mark card closes on a click anywhere else. A click on another mark
  // stays: the open handler replaces the card. A press that drags is a
  // selection, not a click: closing the card inside it would re-render the
  // column and drop the new selection, so the card waits, and the selection
  // toolbar closes it when it opens (yieldToSelection).
  const annotationCardOpen = annotationCard !== null;
  useEffect(() => {
    if (!annotationCardOpen) return;
    let press: { x: number; y: number; target: Element | null } | null = null;
    const onMouseDown = (e: MouseEvent) => {
      press = { x: e.clientX, y: e.clientY, target: e.target as Element | null };
    };
    const onMouseUp = (e: MouseEvent) => {
      const down = press;
      press = null;
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      if (down.target?.closest?.("[data-selection-popover], [data-source-id]")) return;
      setAnnotationCard(null);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [annotationCardOpen]);

  // The contents list (SPEC.md §26), opened from the Contents button at the
  // top left of the article.
  const [contentsOpen, setContentsOpen] = useState(false);
  // Collapse (SPEC.md §28): the article's blocks shown as their cores. The
  // choice is remembered per document in this browser; the cores come from
  // the document on open (GET), or are written on the press (POST). Each
  // block also has its own button beside it: `flippedBlocks` holds the blocks
  // shown the other way from the article (whole in a collapsed article, as
  // their core in a whole one); it is cleared when Collapse is pressed.
  // A remembered Collapse comes with the page (collapsedCores): the first
  // render is already collapsed.
  const sentCores = collapsedCores && Object.keys(collapsedCores).length > 0 ? collapsedCores : null;
  const [collapseOn, setCollapseOn] = useState(sentCores !== null);
  const [cores, setCores] = useState<Record<string, string> | null>(sentCores);
  // Another document opened in this pane, sent with its cores: it opens
  // collapsed too (adjust-during-render).
  const [coresSentFor, setCoresSentFor] = useState(documentId);
  if (coresSentFor !== documentId) {
    setCoresSentFor(documentId);
    if (sentCores) {
      setCores(sentCores);
      setCollapseOn(true);
    }
  }
  coresRef.current = cores;
  const [collapseBusy, setCollapseBusy] = useState(false);
  // The Collapse run on its way: the button's Stop ends it, and so does
  // leaving the document. The route passes the abort to the model calls.
  const collapseAbortRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      collapseAbortRef.current?.abort();
      collapseAbortRef.current = null;
    },
    [documentId],
  );
  // The New glow (SPEC.md §18) on the Collapse button until it is pressed.
  const collapseNew = useNewFeature("collapse");
  // Read aloud for the whole document (read-aloud.tsx, SPEC.md §6 Voice):
  // the button before Collapse, its glow, and the reading.
  const readAloudNew = useNewFeature("readAloud");
  const readable = !transcript && !embedded && hasReadableBlocks(blocks);
  const readAloud = useReadAloud({
    onError: (message) => showError(message),
    failedLine: (status) => (status ? t("reader.voiceFailedStatus", { status }) : t("reader.voiceFailed")),
    unavailableLine: t("reader.voiceUnavailable"),
  });
  const stopReadAloud = readAloud.stop;
  // Another document in the pane: its reading stops.
  useEffect(() => stopReadAloud, [documentId, stopReadAloud]);
  // The pick (read-aloud-pick.tsx): on, the next click on a word of the
  // article starts the reading there.
  // It is kept by document: another document in the pane has it off.
  const [readPickDoc, setReadPickDoc] = useState<string | null>(null);
  const readPick = readPickDoc === documentId;
  const setReadPick = (on: boolean) => setReadPickDoc(on ? documentId : null);
  const [flippedBlocks, setFlippedBlocks] = useState<ReadonlySet<string>>(() => new Set());
  // Collapse on or off, or one block read whole or folded, draws other
  // words: a card about words no longer drawn closes, and its mark reopens
  // it on the layer it was made on (SPEC.md §28). A card with a run in
  // flight or typed words stays.
  const collapseView = `${collapseOn}:${[...flippedBlocks].join(",")}:${cores !== null}`;
  const collapseViewRef = useRef(collapseView);
  useEffect(() => {
    if (collapseViewRef.current === collapseView) return;
    collapseViewRef.current = collapseView;
    const container = containerRef.current;
    if (!container) return;
    const drawn = (anchor: Anchor | null | undefined) =>
      !anchor || segmentsOf(anchor).some((segment) => drawnBlock(container, segment.blockId) !== null);
    const idle = (c: { streaming?: boolean; busy: boolean; input?: string }) =>
      !c.streaming && !c.busy && !(c.input ?? "").trim();
    setBubble((b) => (b && !drawn(b.anchor) && idle(b) ? null : b));
    setSimplifyCard((c) => (c && !drawn(c.anchor) && idle(c) ? null : c));
    setAssistantChat((c) => (c && !drawn(c.anchor) && idle(c) ? null : c));
    setCommentCard((c) => (c && !drawn(c.anchor) && !c.busy && c.draft === c.saved ? null : c));
    setLinkCard((c) => (c && !drawn(c.anchor) && !c.busy && !c.draft.trim() ? null : c));
    setAnnotationCard((c) => (c && !drawn(c.anchor) && !c.busy && c.draft === c.saved ? null : c));
    setLogCard(null);
  }, [collapseView]);
  // Collapse on or off keeps the reader's place: the block at the reading
  // line stays there, cut at the same share (lib/reading-position.ts), read
  // just before the article changes view and put back once it has. A
  // collapsed article too short to bring the block to the line gets that
  // much room under its end, so the block still lands there, and Collapse
  // off reads the same block back; the room goes with the collapsed view.
  const collapsePlaceRef = useRef<ReturnType<typeof readReadingPosition> | null>(null);
  function keepCollapsePlace() {
    const container = containerRef.current;
    collapsePlaceRef.current = container ? readReadingPosition(container, Date.now()) : null;
  }
  useLayoutEffect(() => {
    const place = collapsePlaceRef.current;
    const container = containerRef.current;
    collapsePlaceRef.current = null;
    if (!container) return;
    if (!collapseOn) container.style.paddingBottom = "";
    if (!place) return;
    applyReadingPosition(container, place, false);
    const want = collapseOn ? readingPositionScroll(container, place, false) : null;
    if (want !== null && want > container.scrollTop + 1) {
      const base = parseFloat(getComputedStyle(container).paddingBottom) || 0;
      // The hint row under the pane goes in a while, and the pane grows by
      // its height: the room covers that too.
      const under = container.parentElement ? container.parentElement.clientHeight - container.offsetHeight : 0;
      container.style.paddingBottom = `${base + want - container.scrollTop + Math.max(0, under)}px`;
      container.scrollTop = want;
    }
  }, [collapseView, collapseOn]);
  useLayoutEffect(() => {
    const container = containerRef.current;
    return () => {
      if (container) container.style.paddingBottom = "";
    };
  }, [documentId]);
  const collapseStoreKey = `unitos-collapse-${documentId}`;
  // Whether the cores the article opens with have been read (a jump waits
  // for them: coresComingRef).
  const coresReadRef = useRef(false);
  useEffect(() => {
    coresReadRef.current = false;
    if (embedded || transcript) return;
    if (sentCores) {
      coresReadRef.current = true;
      return;
    }
    if (!collapseRemembered(collapseStoreKey)) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/documents/${documentId}/collapse`);
        const body = (await res.json().catch(() => null)) as { cores?: Record<string, string> } | null;
        if (cancelled || !res.ok || !body?.cores || Object.keys(body.cores).length === 0) return;
        setCores(body.cores);
        setCollapseOn(true);
        // Remembered before the page could send the cores: from the next
        // open on, it does.
        rememberCollapsedDocument(documentId, true);
      } catch {
        // The article shows whole; the button collapses it again.
      } finally {
        if (!cancelled) coresReadRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
    // Once per document: the memory is read on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);
  function rememberCollapse(on: boolean) {
    rememberCollapsedDocument(documentId, on);
    try {
      if (on) localStorage.setItem(collapseStoreKey, "on");
      else localStorage.removeItem(collapseStoreKey);
    } catch {
      // A blocked store only loses the memory of the choice.
    }
  }
  async function toggleCollapse() {
    // While the cores are being written, the press is Stop: the run ends,
    // nothing is saved, and the article stays as it was (SPEC.md §28).
    if (collapseBusy) {
      collapseAbortRef.current?.abort();
      return;
    }
    setFlippedBlocks(new Set());
    // The toolbar's words go as the article changes view: the toolbar
    // closes with them, and so does the browser's selection under the tint.
    setPopover(null);
    setSubmenu(null);
    if (!richTextRef.current) window.getSelection()?.removeAllRanges();
    if (collapseOn) {
      keepCollapsePlace();
      setCollapseOn(false);
      rememberCollapse(false);
      return;
    }
    if (cores) {
      keepCollapsePlace();
      setCollapseOn(true);
      rememberCollapse(true);
      return;
    }
    setCollapseBusy(true);
    const controller = new AbortController();
    collapseAbortRef.current = controller;
    try {
      // An editor writes the cores the document lacks; a viewer reads what
      // is stored. A dropped connection or a server failure reads as the
      // assistant's plain line, the technical text to the console (failure.ts).
      const res = await modelFetch(
        `/api/documents/${documentId}/collapse`,
        { method: canEdit ? "POST" : "GET", signal: controller.signal },
        t,
      );
      const body = (await res.json().catch(() => null)) as
        | { cores?: Record<string, string>; complete?: boolean; error?: string }
        | null;
      if (!res.ok || !body?.cores) {
        throw new Error(body?.error ?? noReason(res, t));
      }
      if (Object.keys(body.cores).length === 0) {
        showToast(t("reader.collapseViewer"));
        return;
      }
      keepCollapsePlace();
      setCores(body.cores);
      setCollapseOn(true);
      rememberCollapse(true);
      // Some blocks got no core — no model, or a failed call: they read
      // whole, and the toast says why.
      if (body.error) showToast(body.error);
    } catch (err) {
      // Stopped, not failed: no toast.
      if (controller.signal.aborted) return;
      showToast(failureLine(err, t));
    } finally {
      if (collapseAbortRef.current === controller) collapseAbortRef.current = null;
      setCollapseBusy(false);
    }
  }
  // The Annotations tab lists the view the article shows (SPEC.md §28).
  useEffect(() => {
    if (embedded || transcript) return;
    announceCollapseView(documentId, collapseOn);
  }, [documentId, collapseOn, embedded, transcript]);
  // A jump shows the unit it lands in the way it needs, and no other unit
  // changes: a jump to a core annotation shows the unit's core — false when
  // no core can be drawn, in Editing, in edit mode, or with no cores in
  // hand — and a jump to words reads the unit whole (wordsHidden). A jump
  // waits while the cores the article opens with are on their way, and
  // until the first render's effects have set these.
  const coresComingRef = useRef<() => boolean>(() => true);
  const showCoreRef = useRef<(unitId: string) => boolean>(() => false);
  const readWholeRef = useRef<(unitId: string) => void>(() => {});
  useEffect(() => {
    coresComingRef.current = () =>
      !cores && !embedded && !transcript && !coresReadRef.current && collapseRemembered(collapseStoreKey);
    showCoreRef.current = (unitId: string) => {
      if (editMode || pageEditorIn(containerRef.current)?.isEditable || !cores?.[unitId]) return false;
      showUnit(unitId, true);
      return true;
    };
    readWholeRef.current = (unitId: string) => showUnit(unitId, false);
  });
  // Flipped: shown the other way from the article.
  function showUnit(unitId: string, core: boolean) {
    setFlippedBlocks((prev) => {
      const flipped = core !== collapseOn;
      if (prev.has(unitId) === flipped) return prev;
      const next = new Set(prev);
      if (flipped) next.add(unitId);
      else next.delete(unitId);
      return next;
    });
  }
  function flipBlock(blockId: string) {
    setFlippedBlocks((prev) => {
      const next = new Set(prev);
      if (next.has(blockId)) next.delete(blockId);
      else next.add(blockId);
      return next;
    });
  }
  // The page editor's Editing and Suggesting need the words: they turn
  // Collapse off (components/docs/layer/collapse.tsx).
  function collapseOff() {
    if (collapseOn) void toggleCollapse();
  }

  // The lead tool (SPEC.md §6): when the popover opens on a selection, Jev
  // predicts which tool the reader reaches for, from the selection and the
  // reader's own toolbar history (/api/jev/lead-tool), and that tool reads
  // as recommended. The rows never move: an answer that lands late would
  // move a button under the pointer. A key term's toolbar and a figure's
  // keep their fixed lead. A plain fetch, not `api`: a prediction is not a
  // save, so the save indicator stays quiet.
  const popoverAnchorKey = popover
    ? `${popover.anchor.blockId}:${popover.anchor.startOffset}:${popover.anchor.endOffset}:${popover.term ? "t" : ""}${popover.figure ? "f" : ""}`
    : null;
  // With no prediction, the kind's first tool after the assistant leads
  // (SPEC.md §6): Explain on text and equations, Analyze on a figure.
  const kindLead = (): Tool | null => {
    if (!popover || popover.term) return null;
    const tools = TOOLBARS[contentKindOf(blocks.find((b) => b.id === popover.anchor.blockId)?.type)];
    return tools[tools.indexOf("assistant") + 1] ?? null;
  };
  const leadTool: Tool | null =
    leadAnswer && leadAnswer.key === popoverAnchorKey ? leadAnswer.tool : kindLead();
  // The comment is kept per selection as a toolbar draft (lib/toolbar-drafts.ts) until the save lands.
  const [addComment, keepAddComment] = useToolbarDraft("add", documentId, popover?.anchor ?? null);
  const setAddComment = keepAddComment;
  // The field keeps its own words while the reader types (kept-field.tsx).
  const addFieldRef = useRef<KeptFieldHandle>(null);
  useEffect(() => {
    if (!popover || !popoverAnchorKey || popover.term || popover.figure || !canEdit) return;
    const text = popover.anchor.quotedText.trim();
    if (!text) return;
    const blockType = blocksRef.current.find((b) => b.id === popover.anchor.blockId)?.type;
    const kind = contentKindOf(blockType);
    if (kind === "figure") return;
    const key = popoverAnchorKey;
    // Only the tools the popover shows: a core selection has no Link (SPEC.md
    // §28), and Define shows on one word alone.
    const core = isCoreKey(popover.anchor.blockId);
    const define = offersDefine(popover);
    const tools = TOOLBARS[kind].filter(
      (tool) => !(core && tool === "link") && (tool !== "define" || define),
    );
    const controller = new AbortController();
    fetch("/api/jev/lead-tool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notebookId, kind, blockType, text: text.slice(0, 600), tools }),
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<{ tool: Tool | null }>) : null))
      .then((data) => {
        if (controller.signal.aborted || !data?.tool) return;
        if (tools.includes(data.tool)) setLeadAnswer({ key, tool: data.tool });
      })
      .catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popoverAnchorKey, notebookId]);

  // The tint repaints the paragraph's words as marks, and the browser's
  // selection, which lived in the text nodes the repaint replaced, collapses
  // with them. A press on the tinted words then starts a new selection in
  // place of the quote drag (dragstart reads the selection), so the drag
  // worked only in a paragraph that already had marks. Once the tint has
  // painted, the selection goes back over the marks: the same words, with
  // the same transparent color. Not in the page editor, which keeps its own
  // selection and takes no tint.
  useLayoutEffect(() => {
    if (!popover || popover.term || popover.figure || richTextRef.current) return;
    const container = containerRef.current;
    const sel = window.getSelection();
    if (!container || !sel) return;
    const marks = container.querySelectorAll(".selection-mark");
    if (marks.length === 0) return;
    const first = marks[0];
    const last = marks[marks.length - 1];
    if (sel.rangeCount > 0 && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      if (first.contains(range.startContainer) && last.contains(range.endContainer)) return;
    }
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(last, last.childNodes.length);
    sel.removeAllRanges();
    sel.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popoverAnchorKey]);

  // A selection low in the pane opens the toolbox past the pane's bottom
  // edge: its last rows and the bubbles under it out of view, so the reader
  // scrolls to reach a tool they just asked for. Once the toolbox is on
  // screen, its stack (the toolbox and the bubbles anchored to it) is
  // measured against the pane's bottom edge. Beside the words the toolbox
  // moves up by the overflow: it stays beside its paragraph and covers no
  // words. Under the words, where moving up would cover the selection, the
  // toolbox goes above the words when the room above holds it, so the words
  // stay where the reader is looking; only with room on neither side does
  // the pane scroll by the overflow, and the selection ride up with it.
  const fitToolbox = () => {
    if (!popover) return;
    const container = containerRef.current;
    const el = container?.querySelector<HTMLElement>("[data-layer-toolbar]");
    if (!container || !el) return;
    let bottom = el.getBoundingClientRect().bottom;
    for (const child of el.children) bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
    // On a phone the bottom bar lies over the pane's foot: the view ends at
    // its top edge.
    const rail = document.querySelector<HTMLElement>('nav[data-nudge="rail"]');
    const railTop = rail && getComputedStyle(rail).position === "fixed" ? rail.getBoundingClientRect().top : Infinity;
    const overflow = Math.ceil(bottom - Math.min(container.getBoundingClientRect().bottom, railTop) + 20);
    // The page editor under the words (SPEC.md §29): the toolbox stands
    // above the words whenever the room above holds it, so it covers lines
    // already read. With room on neither side the pane scrolls by the
    // overflow, as the block reader's does, so every row is in reach.
    if (popover.side === "below" && popover.page) {
      const containerTop = container.getBoundingClientRect().top;
      const ceiling = container.querySelector(".docs-header")?.getBoundingClientRect().bottom ?? containerTop + 48;
      const height = bottom - el.getBoundingClientRect().top;
      const fitsAbove =
        popover.wordsTop !== undefined && popover.wordsTop - container.scrollTop + containerTop - ceiling >= height + 8;
      if (popover.above) {
        // A field opened above the words grows the toolbox past the header:
        // it goes back under the words, and the pane scrolls it into view.
        if (fitsAbove) return;
        setPopover((p) => (p === popover ? { ...p, above: false } : p));
        const floor = Math.min(container.getBoundingClientRect().bottom, railTop);
        const under = popover.y - container.scrollTop + containerTop + height - floor + 20;
        if (under > 0) container.scrollBy({ top: under, behavior: "smooth" });
        return;
      }
      if (fitsAbove) {
        setPopover((p) => (p === popover ? { ...p, above: true } : p));
      } else if (overflow > 0) {
        container.scrollBy({ top: overflow, behavior: "smooth" });
      }
      return;
    }
    if (overflow <= 0) return;
    if (popover.side === "below") {
      // The room above runs from the words' first line up to the page
      // editor's header, or to the chips at the pane's top.
      const containerTop = container.getBoundingClientRect().top;
      const ceiling = container.querySelector(".docs-header")?.getBoundingClientRect().bottom ?? containerTop + 48;
      const height = bottom - el.getBoundingClientRect().top;
      if (
        popover.wordsTop !== undefined &&
        popover.wordsTop - container.scrollTop + containerTop - ceiling >= height + 8
      ) {
        setPopover((p) => (p === popover ? { ...p, above: true } : p));
        return;
      }
      container.scrollBy({ top: overflow, behavior: "smooth" });
      return;
    }
    const floor = container.scrollTop + 8;
    setPopover((p) => (p === popover ? { ...p, yTop: Math.max(floor, p.yTop - overflow) } : p));
  };
  const fitToolboxRef = useRef(fitToolbox);
  fitToolboxRef.current = fitToolbox;
  useLayoutEffect(() => {
    fitToolboxRef.current();
  }, [popoverAnchorKey, submenu, definition?.text]);
  // A field that opens (the assistant's box, Comment, Define) grows the
  // stack as it unfolds, and a line in it (a sent question, an error) grows
  // it again: each growth is measured, so the box stays inside the pane.
  useEffect(() => {
    if (!popoverAnchorKey) return;
    const el = containerRef.current?.querySelector<HTMLElement>("[data-layer-toolbar]");
    if (!el) return;
    const observer = new ResizeObserver(() => fitToolboxRef.current());
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [popoverAnchorKey]);

  // A definition on its way stops when its popover closes or moves to
  // another selection: nobody is left to read it.
  useEffect(
    () => () => {
      defineAbortRef.current?.abort();
      defineAbortRef.current = null;
    },
    [popoverAnchorKey],
  );

  // Pressing a dotted key term opens the selection toolbar on it, with Extract
  // recommended on top. Fires on mousedown, so the toolbar survives the
  // selection capture on mouseup. Only the pane that owns the term handles it.
  useEffect(() => {
    const onTermTools = (e: Event) => {
      if (!canEditRef.current) return;
      const { start, end, origin } = (
        e as CustomEvent<{ start: number; end: number; origin: Element }>
      ).detail;
      const container = containerRef.current;
      if (!container || !origin || !container.contains(origin)) return;
      // The page editor selected the term's words (layer/reading.ts): the
      // toolbar opens on them as on any selection in the page (SPEC.md §29).
      if (richTextRef.current) {
        const captured = captureSelectionRef.current();
        if (!captured) return;
        suppressNextMouseUp.current = true;
        setSubmenu(null);
        setPopover({ ...captured, term: true });
        return;
      }
      const blockId = origin.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
      if (!blockId) return;
      const block = blocksRef.current.find((b) => b.id === blockId);
      if (!block) return;
      const quotedText = block.text.slice(start, end);
      if (!quotedText.trim()) return;
      suppressNextMouseUp.current = true;
      window.getSelection()?.removeAllRanges();
      const rect = origin.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const margin = Math.min(240, containerRect.width / 2);
      const articleRect = container.querySelector("article")?.getBoundingClientRect();
      const yTop = Math.max(8, rect.top - containerRect.top + container.scrollTop);
      const { articleRight, cw } = measureSideCards(container);
      const side = window.matchMedia("(pointer: coarse)").matches ? ("below" as const) : toolboxSide(container, yTop);
      const rawX = rect.left + rect.width / 2 - containerRect.left;
      setSubmenu(null);
      setPopover({
        anchor: {
          blockId,
          startOffset: start,
          endOffset: end,
          quotedText,
          prefix: block.text.slice(Math.max(0, start - 32), start),
          suffix: block.text.slice(end, end + 32),
        },
        x: Math.max(margin, Math.min(rawX, containerRect.width - margin)),
        y: rect.bottom - containerRect.top + container.scrollTop + (side === "below" ? 14 : 6),
        yTop,
        wordsTop: yTop,
        textLeft: articleRect ? articleRect.left - containerRect.left + 24 : 24,
        truncated: false,
        term: true,
        side,
        rightBase: articleRight + 10,
        cw,
      });
    };
    window.addEventListener("dissect:term-tools", onTermTools);
    return () => window.removeEventListener("dissect:term-tools", onTermTools);

  }, []);

  // Extract spans and label chips: either one opens the match card, which
  // lists the origin phrase and every passage. Only the owning pane handles it.
  useEffect(() => {
    const onChip = (e: Event) => {
      const { extractId, element } = (
        e as CustomEvent<{ extractId: string; element: Element }>
      ).detail;
      const container = containerRef.current;
      if (!container || !element || !container.contains(element)) return;
      const extraction = allExtractionsRef.current.find((x) => x.id === extractId);
      if (!extraction) return;
      const containerRect = container.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      // The block reader: the card docks in the card column beside the words,
      // or under the paragraph in a narrow reader, as the annotation card
      // does — never over the words (SPEC.md §6). Its anchor is the span
      // pressed: the origin or a passage in the pressed block.
      if (!richTextRef.current) {
        const blockId = element.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
        const span = [extraction.origin, ...extraction.spans].find((x) => x.blockId === blockId) ?? extraction.origin;
        const text = blocksRef.current.find((b) => b.id === span.blockId)?.text ?? "";
        const anchor: Anchor = {
          blockId: span.blockId,
          startOffset: span.start,
          endOffset: span.end,
          quotedText: text.slice(span.start, span.end),
          prefix: "",
          suffix: "",
        };
        const top = rect.top - containerRect.top + container.scrollTop;
        setExtractCard({ id: extractId, ...claimSideSlot("extract", top, anchor), anchor });
        return;
      }
      const width = 300;
      setExtractCard({
        id: extractId,
        top: Math.max(
          container.scrollTop + 12,
          Math.min(
            rect.bottom - containerRect.top + container.scrollTop + 8,
            container.scrollTop + container.clientHeight - 300,
          ),
        ),
        left: Math.max(
          12,
          Math.min(
            rect.left - containerRect.left + container.scrollLeft,
            container.clientWidth - width - 12,
          ),
        ),
      });
    };
    window.addEventListener("dissect:extract-chip", onChip);
    return () => window.removeEventListener("dissect:extract-chip", onChip);
  }, []);

  // The Extract panel in the side tray opens the extract page (a stored
  // distillation by id, or the ask view, id null). Only
  // the pane showing the panel's document handles it.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { documentId: forDocument, distillationId } = (
        e as CustomEvent<{ documentId: string; distillationId: string | null }>
      ).detail;
      if (forDocument !== documentIdRef.current) return;
      openDistillPage(distillationId);
    };
    window.addEventListener("dissect:open-distillation", onOpen);
    return () => {
      window.removeEventListener("dissect:open-distillation", onOpen);
    };
     
  }, []);

  // The extract card closes on a click anywhere else.
  useEffect(() => {
    if (!extractCard) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-selection-popover]")) return;
      setExtractCard(null);
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [extractCard]);

  // ¶ chips in AI text (Markdown) jump to the block they cite. A part of the
  // contents lands on the core of a collapsed block (SPEC.md §28); every
  // other jump lands on the block's words. A chip for blocks named together
  // (blockIds) lands on the first and flashes each of the others too.
  useEffect(() => {
    const onFlashBlock = (e: Event) => {
      const { blockId, part, blockIds } = (e as CustomEvent<{ blockId: string; part?: boolean; blockIds?: string[] }>).detail;
      const container = containerRef.current;
      const el = container?.querySelector<HTMLElement>(
        `[data-block-id="${blockId}"], [data-edit-block="${blockId}"]`,
      );
      if (!el) {
        // Another pane may own the block; only toast when no pane does.
        if (
          document.querySelector(`[data-block-id="${blockId}"], [data-edit-block="${blockId}"]`)
        ) {
          return;
        }
        // A block of another document of the project (the assistant cites
        // what it read through the project lookup): that document opens at
        // the block. No document holds it: the toast.
        void fetch(`/api/notebooks/${notebookId}/block?blockId=${encodeURIComponent(blockId)}`)
          .then((res) => (res.ok ? (res.json() as Promise<{ documentId: string | null }>) : { documentId: null }))
          .catch(() => ({ documentId: null }))
          .then(({ documentId: holder }) => {
            if (holder && holder !== documentId) router.push(`/n/${notebookId}?doc=${holder}&block=${blockId}`);
            else showToast(t("reader.blockNotOpen"));
          });
        return;
      }
      if (!part) {
        jumpToWords(blockId, 10);
        for (const other of blockIds ?? []) {
          const words = other === blockId || !container ? null : wordsOf(container, other);
          if (words) flashElement(words);
        }
        return;
      }
      // A part lands with its heading at the reading line, where a reader
      // starts reading (SPEC.md §6), not mid-pane.
      if (container) {
        const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
        container.scrollTo({ top: Math.max(0, top - READING_LINE_PX), behavior: "smooth" });
      } else el.scrollIntoView({ behavior: "smooth", block: "start" });
      flashElement(el);
    };
    window.addEventListener("dissect:flash-block", onFlashBlock);
    return () => window.removeEventListener("dissect:flash-block", onFlashBlock);
  }, [t, jumpToWords, notebookId, documentId, router]);

  // Every toast fades after 5 seconds, action or not; the Undo toast after
  // the plan's actions stays UNDO_MS.
  function showToast(
    message: string,
    action: { label: string; run: () => void } | null = null,
    ms = 5000,
  ) {
    setToast(message);
    setToastAction(action);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToast(null);
      setToastAction(null);
    }, ms);
  }

  function hideToast() {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
    setToastAction(null);
  }

  // A failure shows as a toast and lands in the error log on this document,
  // so it stays readable under Extract after the toast fades
  // (article-errors.tsx).
  function showError(message: string) {
    showToast(message);
    reportError(message, documentId);
  }

  // A media figure (video/audio/embedded player inside an article) refuses
  // tools; the toast offers to open it as a video document, where the video
  // tools apply. The link goes to the document bar's ingest path — progress
  // card, then the new document opens. YouTube embeds ingest by URL; direct
  // file sources likewise.
  function refuseMediaFigure(block: { html: string | null }) {
    const html = block.html ?? "";
    const src =
      html.match(/<iframe[^>]*\ssrc="([^"]+)"/i)?.[1]?.replace(/&amp;/g, "&") ??
      html.match(/<(?:video|audio)[^>]*\ssrc="([^"]+)"/i)?.[1]?.replace(/&amp;/g, "&") ??
      html.match(/<source[^>]*\ssrc="([^"]+)"/i)?.[1]?.replace(/&amp;/g, "&");
    const youtubeId = src ? parseYouTubeId(src) : null;
    const url = youtubeId ? youtubeWatchUrl(youtubeId) : src && /^https?:\/\//.test(src) ? src : null;
    if (!url || !canEditRef.current) {
      showToast(t("reader.videoNoEditAnnotate"));
      return;
    }
    showToast(t("reader.videoNoEditAnnotate"), {
      label: t("reader.openAsVideoDoc"),
      run: () => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast(null);
        setToastAction(null);
        window.dispatchEvent(new CustomEvent("dissect:add-document-url", { detail: { url } }));
      },
    });
  }

  // The block popover of a figure, equation, or table: anchored to the whole
  // block's text (offsets 0..length), so provenance validation holds and the
  // annotation lists like any other. The kind's toolbar renders (TOOLBARS).
  function openFigureTools(blockId: string, clientX: number, clientY: number) {
    const container = containerRef.current;
    const block = blocksRef.current.find((b) => b.id === blockId);
    if (!container) return;
    // An image added a moment ago is in the page and not yet in the
    // paragraph index: its tools open as they do once it is saved.
    const newImage = !block && container.querySelector(`.docs-img[data-block-id="${CSS.escape(blockId)}"]`) !== null;
    if (!block && !newImage) return;
    // A figure whose content is a player is video or audio content: refused,
    // with the way out — open it as a video document.
    if (block?.type === "FIGURE" && /<(?:video|audio|iframe)[\s>]/i.test(block.html ?? "")) {
      refuseMediaFigure(block);
      return;
    }
    const text = block?.text ?? "";
    // A figure with no words (an image, a figure with no caption) opens its
    // tools with the Assistant alone (has), its box open: the assistant
    // reads the picture.
    const wordless = !text.trim();
    if (wordless && !richTextRef.current && block?.type !== "FIGURE") {
      showToast(t("reader.figureNoCaption"));
      return;
    }
    if (!canEditRef.current) return;
    const containerRect = container.getBoundingClientRect();
    const y = clientY - containerRect.top + container.scrollTop;
    // The page editor (SPEC.md §29): beside the page's right edge, level
    // with the press and under the header, as a selection's toolbar stands;
    // with no room there (a split pane), under the press.
    const shift = docsShiftRef.current;
    const page = richTextRef.current ? pageGeometry(container, shift) : null;
    const beside =
      page !== null && !window.matchMedia("(pointer: coarse)").matches && toolbarLeft(page, shift, 176) !== null;
    const headerBottom = page ? container.querySelector(".docs-header")?.getBoundingClientRect().bottom : undefined;
    const lineTop = clientY - 20;
    const pageTop = headerBottom !== undefined ? Math.max(lineTop, headerBottom + 56) : lineTop;
    // The block reader: beside the block, as a selection's toolbox stands
    // beside its words (toolboxSide) — never over the figure, the table
    // around it, or the caption it was opened on. Near the pane's top edge
    // (a tall figure whose top is out of view) it stands clear of the
    // chips, as for words.
    const blockRect = page
      ? undefined
      : container.querySelector(`[data-block-id="${blockId}"]`)?.getBoundingClientRect();
    const blockTop = blockRect ? blockRect.top - containerRect.top + container.scrollTop : y;
    const readerSide = blockRect
      ? window.matchMedia("(pointer: coarse)").matches
        ? ("below" as const)
        : toolboxSide(container, blockTop)
      : null;
    const nearTop = blockRect !== undefined && (readerSide === "below" || blockRect.top - containerRect.top < 100);
    const readerTop = nearTop
      ? Math.max(blockTop, container.scrollTop + (readerSide === "right" ? 56 : 48))
      : Math.max(8, blockTop);
    suppressNextMouseUp.current = true;
    // The page editor keeps its own selection, the figure it selected: an
    // emptied one would put the caret at the text's start on the next key.
    if (!richTextRef.current) window.getSelection()?.removeAllRanges();
    // The box of a figure with no words opens with the tools. On an image
    // selected in Editing the keys stay the image's (Delete, the arrows):
    // the box takes the focus at a press.
    figureBoxQuietRef.current = wordless && pageEditorIn(container)?.isEditable === true;
    setSubmenu(wordless ? "ai" : null);
    const anchor = { blockId, startOffset: 0, endOffset: text.length, quotedText: wordless ? "" : text, prefix: "", suffix: "" };
    if (blockRect && readerSide) {
      const { articleRight, cw } = measureSideCards(container);
      const articleRect = container.querySelector("article")?.getBoundingClientRect();
      const margin = Math.min(240, containerRect.width / 2);
      setPopover({
        anchor,
        figure: true,
        x: Math.max(margin, Math.min(blockRect.left + blockRect.width / 2 - containerRect.left, containerRect.width - margin)),
        y: blockRect.bottom - containerRect.top + container.scrollTop + 14,
        yTop: readerTop,
        wordsTop: blockTop,
        textLeft: articleRect ? articleRect.left - containerRect.left + 24 : 24,
        truncated: false,
        side: readerSide,
        rightBase: articleRight + 10,
        cw,
      });
      return;
    }
    setPopover({
      anchor,
      figure: true,
      x: Math.max(120, clientX - containerRect.left),
      y: y + 8,
      wordsTop: y - 8,
      yTop: beside ? Math.max(8, pageTop - containerRect.top + container.scrollTop) : Math.max(8, y - 8),
      textLeft: Math.min(clientX - containerRect.left + 130, containerRect.width - 20),
      truncated: false,
      side: beside ? "right" : page ? "below" : "left",
      rightBase: containerRect.width - 130,
      cw: containerRect.width,
      ...(page ? { page: { geo: page } } : {}),
    });
  }
  const figureBoxQuietRef = useRef(false);
  const openFigureToolsRef = useRef(openFigureTools);
  openFigureToolsRef.current = openFigureTools;

  // Edit mode: unsaved typing must reach the server before an anchor referencing
  // the live text is stored — the anchor's offsets describe what is on screen.
  // A blank document saves all of its typing first (SPEC.md §29).
  async function flushLiveBlock(blockId: string) {
    if (richTextRef.current) {
      await flushEditRef.current?.();
      return;
    }
    if (!editModeRef.current) return;
    const el = document.querySelector<HTMLElement>(`[data-edit-block="${blockId}"]`);
    const stored = blocksRef.current.find((b) => b.id === blockId);
    const live = el?.textContent;
    if (el && stored && live !== undefined && live !== stored.text) {
      try {
        await api(`/api/blocks/${blockId}`, "PATCH", { text: live });
      } catch {
        // The action still runs; the anchor may orphan and heal by quote.
      }
    }
  }

  // What Add to notes writes (SPEC.md §6): the highlighted text as a quote —
  // blockquote lines render as the boxed quotation on the note card; a
  // passage over several blocks quotes every block, a blank line between —
  // then, after a blank line, the comment the reader typed in the bubble.
  function addToNotesText(anchor: Anchor): string {
    const quote = passageText(anchor)
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n");
    const comment = (addFieldRef.current?.value() ?? addComment).trim();
    // Define's answer for these words, not folded away: it goes under the
    // word, so the note keeps the meaning (SPEC.md §6).
    const meaning =
      definition &&
      definition.key === popoverAnchorKey &&
      (submenu === "define" || submenu === "add") &&
      !definition.streaming &&
      !definition.error
        ? definition.text.trim()
        : "";
    return [quote, meaning, comment].filter(Boolean).join("\n\n");
  }

  // After the quote landed: the toolbar closes and the page refreshes, so
  // the note shows where it went.
  function addedToNotes(anchor: Anchor) {
    markFreshAnchor(anchor);
    setPopover(null);
    clearToolbarDraft("add", documentId, anchor);
    window.getSelection()?.removeAllRanges();
    refreshWhenOnline(router);
  }

  // New section from the toolbox (Add to notes ▾): its name while it is
  // typed; null while the row is a button.
  const [newSection, setNewSection] = useState<string | null>(null);
  async function addToNewSection(title: string) {
    const name = title.trim();
    if (!name || !popover || busy) return;
    try {
      const section = await api<{ id: string }>("/api/sections", "POST", { notebookId, title: name });
      setNewSection(null);
      await addToSection(section.id);
      // The new section joins the choices and the tray.
      router.refresh();
    } catch (err) {
      addFailed(err);
    }
  }

  async function addToSection(sectionId: string) {
    if (!popover || busy) return;
    setBusy(true);
    try {
      await flushLiveBlock(popover.anchor.blockId);
      // A quote whose place is gone by the time the write lands (an edit
      // elsewhere, a queued write replayed later) still lands its words,
      // without the source, and the reader is told.
      const content = addToNotesText(popover.anchor);
      const note = await api<Partial<NoteView> & { id: string; sourceDropped?: boolean; queued?: boolean }>("/api/notes", "POST", {
        sectionId,
        content,
        source: { documentId, ...anchorBody(popover.anchor) },
        ...segmentsBody(popover.anchor),
        onSourceLost: "keep",
      });
      if (note.sourceDropped === true) showToast(t("outline.quoteSourceLost"));
      addedToNotes(popover.anchor);
      // The new note opens in a floating card beside the text, its editor
      // open under the quote (SPEC.md §6). On a phone, and for a note still
      // in the offline queue, the workspace shows it in the tray instead:
      // a closed sheet stays closed and the bar's Notes button blooms.
      window.dispatchEvent(
        new CustomEvent("dissect:float-note", {
          detail: { noteId: note.id, sectionId, content, row: note, queued: note.queued === true },
        }),
      );
    } catch (err) {
      addFailed(err);
    } finally {
      setBusy(false);
    }
  }
  // Add to notes asked for from outside the toolbox (the page editor's
  // right-click menu) adds once the popover it needs has rendered: a new
  // note in the first section, as the toolbox's one press does.
  useEffect(() => {
    if (!pendingAdd || !popover) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingAdd(false);
    if (sectionChoices.length > 0) void addToSection(sectionChoices[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAdd, popover]);
  // The box stays open on the words, the reason under Add to notes.
  function addFailed(err: unknown) {
    const text = err instanceof Error ? err.message : t("reader.addFailed");
    reportError(text, documentId);
    if (popoverRef.current) setToolError({ text, from: popoverRef.current.anchor, at: "add" });
    else showToast(text);
  }

  // Add to a note… (SPEC.md §6): the quote and the comment go onto the end of
  // a note the reader picked, and the passage's anchor becomes a source of
  // that note. The tray then opens on the note, so the reader sees it land.
  async function addToNote(note: NoteView) {
    if (!popover || busy) return;
    setBusy(true);
    try {
      await flushLiveBlock(popover.anchor.blockId);
      const answer = await api<{ sourceDropped?: boolean } | null>(`/api/notes/${note.id}`, "PATCH", {
        append: addToNotesText(popover.anchor),
        addSource: {
          source: { documentId, ...anchorBody(popover.anchor) },
          ...segmentsBody(popover.anchor),
        },
        onSourceLost: "keep",
      });
      if (answer?.sourceDropped === true) showToast(t("outline.quoteSourceLost"));
      addedToNotes(popover.anchor);
      window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId: note.id, quiet: true } }));
    } catch (err) {
      addFailed(err);
    } finally {
      setBusy(false);
    }
  }

  // The anchor travels whole (SPEC.md §5): the block id and offsets, plus the
  // quote selectors, so the server re-finds the selection when the blocks
  // changed under the reader (a re-parse, an edit).
  // A core's anchor (its core key, lib/anchors/core-key.ts) travels as the
  // block id and layer "core" (SPEC.md §28).
  function anchorBody(anchor: Segment) {
    const core = isCoreKey(anchor.blockId);
    return {
      blockId: blockIdOfKey(anchor.blockId),
      startOffset: anchor.startOffset,
      endOffset: anchor.endOffset,
      quotedText: anchor.quotedText,
      prefix: anchor.prefix,
      suffix: anchor.suffix,
      ...(core ? { layer: "core" as const } : {}),
    };
  }

  // A passage over several blocks travels as `segments` beside the anchor
  // (lib/anchors/passage.ts); one block sends nothing more.
  function segmentsBody(anchor: Anchor): { segments?: ReturnType<typeof anchorBody>[] } {
    const segments = segmentsOf(anchor);
    return segments.length > 1 ? { segments: segments.map(anchorBody) } : {};
  }

  // conversationOf: Regenerate on an annotation with a conversation (SPEC.md
  // §4, §21): the new annotation takes its turns. extra: VISUALIZE's confirm
  // (SPEC.md §20).
  function deriveBody(
    type: string,
    anchor: Anchor,
    conversationOf?: string | null,
    extra: Record<string, unknown> = {},
  ) {
    // The Web toggle (SPEC.md §7): the route searches for EXPLAIN and ANALYZE.
    return JSON.stringify({
      type,
      documentId,
      notebookId,
      web,
      anchor: anchorBody(anchor),
      ...segmentsBody(anchor),
      ...(conversationOf ? { conversationOf } : {}),
      ...extra,
    });
  }

  // DEFINE (SPEC.md §4, §6): the meaning of the selected word in its
  // sentence, streamed into the toolbar under the Define row. Nothing
  // persists. A key term's definition is the glossary's, shown at once with
  // no call; a definition read once stays for the session. Pressing Define
  // again folds the definition away.
  async function define() {
    if (!popover || !popoverAnchorKey) return;
    if (submenu === "define") {
      setSubmenu(null);
      return;
    }
    setSubmenu("define");
    const key = popoverAnchorKey;
    const anchor = popover.anchor;
    // Shown already, or on its way.
    if (definition?.key === key && !definition.error) return;
    const word = defineKey(anchor.quotedText);
    const fromGlossary = glossaryDefinitions.get(word);
    if (fromGlossary) {
      setDefinition({ key, text: fromGlossary, streaming: false, error: null, glossary: true });
      return;
    }
    const cacheKey = `${anchor.blockId}:${word}`;
    const known = definitionCacheRef.current.get(cacheKey);
    if (known) {
      setDefinition({ key, text: known, streaming: false, error: null, glossary: false });
      return;
    }
    defineAbortRef.current?.abort();
    const controller = new AbortController();
    defineAbortRef.current = controller;
    const settle = (patch: Partial<Definition>) =>
      setDefinition((d) => (d && d.key === key ? { ...d, ...patch } : d));
    setDefinition({ key, text: "", streaming: true, error: null, glossary: false });
    try {
      await flushLiveBlock(anchor.blockId);
      const res = await aiFetch("/api/derive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: deriveBody("DEFINE", anchor),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? noReason(res, t));
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let raw = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        settle({ text: splitStreamError(raw).text });
      }
      // A failure mid-stream arrives in-band; an empty stream is a failure too.
      const { text, error } = splitStreamError(raw);
      const meaning = text.trim();
      if (meaning && !error) definitionCacheRef.current.set(cacheKey, meaning);
      settle({ text: meaning, streaming: false, error: error ?? (meaning ? null : t("reader.emptyResponse")) });
    } catch (err) {
      // Stopped, not failed: what arrived stays; nothing at all clears it.
      if (controller.signal.aborted) {
        setDefinition((d) => (d && d.key === key ? (d.text.trim() ? { ...d, streaming: false } : null) : d));
        return;
      }
      settle({ streaming: false, error: failureLine(err, t) });
    } finally {
      if (defineAbortRef.current === controller) defineAbortRef.current = null;
    }
  }
  // Stop under the Define row: the call ends, and a panel with nothing in
  // it folds away.
  function stopDefine() {
    defineAbortRef.current?.abort();
    defineAbortRef.current = null;
    if (!definition?.text.trim()) setSubmenu((m) => (m === "define" ? null : m));
  }

  // EXPLAIN and ANALYZE stream into the same card beside the article (SPEC.md
  // §4, §6): an explanation of the selection, or the three-section analysis
  // of a figure or table. Both persist in the hidden Annotations section.
  async function explain() {
    await streamBubble("explain");
  }
  // Explain asked for from outside the toolbar (the page editor's right-click
  // menu) runs once the popover it needs has rendered.
  useEffect(() => {
    if (!pendingExplain || !popover) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingExplain(false);
    void explain();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingExplain, popover]);
  async function analyze() {
    await streamBubble("analyze");
  }
  async function streamBubble(kind: ExplainBubble["kind"]) {
    if (!popover || busy) return;
    const { anchor, yTop } = popover;
    await flushLiveBlock(anchor.blockId);
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    markFreshAnchor(anchor);
    await runBubble(kind, anchor, claimSideSlot("explain", yTop, anchor));
  }
  // A new run of a card. Runs are never stopped by another run (SPEC.md §6):
  // only Stop or ✕ on their own card stops them.
  function startToolRun(): { run: number; controller: AbortController } {
    const run = ++toolRunSeqRef.current;
    const controller = new AbortController();
    toolRunsRef.current.set(run, controller);
    return { run, controller };
  }
  // A run whose card a later run took over lands its annotation all the
  // same: the mark paints, and a toast offers the card where its words are.
  function landedAway(
    kind: ExplainBubble["kind"] | "simplify",
    anchor: Anchor,
    text: string,
    noteId: string,
  ) {
    const ready =
      kind === "simplify"
        ? "reader.simplifiedReady"
        : kind === "analyze"
          ? "reader.analysisReady"
          : kind === "visualize"
            ? "reader.visualizationReady"
            : "reader.explanationReady";
    showToast(t(ready), {
      label: t("reader.showCard"),
      run: () => {
        hideToast();
        const box = containerRef.current ? passageBox(containerRef.current, anchor) : null;
        const top = box?.top ?? containerRef.current?.scrollTop ?? 80;
        // The words come into view first, at once, so the card opens beside
        // them and nothing lifts it into a pane still scrolling.
        if (box && containerRef.current) {
          const pane = containerRef.current;
          if (box.top < pane.scrollTop || box.top > pane.scrollTop + pane.clientHeight - 120) {
            pane.scrollTo({ top: Math.max(0, box.top - 120) });
          }
        }
        if (kind === "simplify") {
          setSimplifyCard({
            anchor,
            ...claimSideSlot("simplify", top, anchor),
            ...NO_CHAT,
            text,
            streaming: false,
            error: null,
            noteId,
            sentences: parseSimplified(text),
            active: null,
          });
        } else {
          setBubble({
            ...claimSideSlot("explain", top, anchor),
            ...NO_CHAT,
            kind,
            text,
            streaming: false,
            error: null,
            unsure: null,
            anchor,
            noteId,
          });
        }
      },
    }, 12000);
  }
  // A Regenerate keeps the card's conversation: its turns, whether its box
  // is open, the box's words and the messages queued under it.
  const chatCarried = (replacing: ToolChat | null | undefined): ToolChat =>
    replacing
      ? {
          ...NO_CHAT,
          conversation: replacing.conversation,
          chatOpen: replacing.chatOpen,
          input: replacing.input,
          queue: replacing.queue,
        }
      : NO_CHAT;
  // The annotation whose turns the new one takes: only one with turns.
  const turnsOf = (replacing: (ToolChat & { noteId: string | null }) | null | undefined) =>
    replacing?.noteId && replacing.conversation.length > 0 ? replacing.noteId : null;
  // The new annotation holds the turns now; the old one's draft moves to it.
  function carryTurns(replacing: (ToolChat & { noteId: string | null }) | null | undefined, noteId: string) {
    if (!replacing?.noteId) return;
    if (replacing.conversation.length > 0) toolConversationsRef.current[noteId] = replacing.conversation;
    draftShownRef.current.delete(replacing.noteId);
    setCardDraft(replacing.noteId, null);
  }
  // Where a card stands now: a card moved while its run ran stays there.
  const slotOf = (c: SideSlot): SideSlot => ({ left: c.left, top: c.top, width: c.width, side: c.side });
  // replacing: the card this run regenerates (SPEC.md §4). Its annotation
  // goes only once the new one is stored, so a failed or stopped run never
  // loses what stands: the card shows the old output again, with why under
  // it. Its conversation goes on under the new output (§21): the new
  // annotation takes its turns, and the box keeps its words.
  async function runBubble(
    kind: ExplainBubble["kind"],
    anchor: Anchor,
    slot: SideSlot,
    replacing?: ExplainBubble | null,
  ) {
    if (kind === "visualize") {
      await runVisualize(anchor, slot, replacing);
      return;
    }
    const { run, controller } = startToolRun();
    const mine = (b: ExplainBubble | null): b is ExplainBubble => b !== null && b.run === run;
    const replaceNoteId = replacing?.noteId ?? null;
    setBubble({ ...slot, ...chatCarried(replacing), kind, text: "", streaming: true, error: null, unsure: null, anchor, noteId: null, run });
    try {
      const res = await aiFetch("/api/derive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: deriveBody(kind === "analyze" ? "ANALYZE" : "EXPLAIN", anchor, turnsOf(replacing)),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? noReason(res, t));
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let raw = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        const live = splitStreamNote(splitStreamError(raw).text).text;
        setBubble((b) => (mine(b) ? { ...b, text: live } : b));
      }
      // A failure mid-stream arrives in-band; an empty stream is a failure too.
      // The note id trailer means the annotation persisted before the stream
      // closed, so the refresh below always finds the stored mark; the mark
      // paints from here until then, card open or closed, as the tool's mark.
      const { text: withoutError, error } = splitStreamError(raw);
      const { text, noteId } = splitStreamNote(withoutError);
      if (noteId) addLocalAnchor(anchor, kind);
      if (noteId && !error && text.trim() && bubbleRef.current?.run !== run) landedAway(kind, anchor, text, noteId);
      const failed = error ?? (text.trim() ? null : t("reader.emptyResponse"));
      if (replacing && (!noteId || failed)) {
        setBubble((b) => (mine(b) ? { ...replacing, ...slotOf(b), run, runError: failed ?? t("reader.deriveFailed") } : b));
        return;
      }
      if (noteId) carryTurns(replacing, noteId);
      setBubble((b) =>
        mine(b)
          ? {
              ...b,
              text,
              noteId: noteId ?? b.noteId,
              streaming: false,
              error: failed,
            }
          : b,
      );
      if (replaceNoteId && noteId) await discardNote(replaceNoteId);
      router.refresh();
    } catch (err) {
      const message = controller.signal.aborted ? null : failureLine(err, t);
      // Regenerate stopped or failed: the output that stands comes back.
      if (replacing) {
        setBubble((b) => (mine(b) ? { ...replacing, ...slotOf(b), run, runError: message } : b));
        return;
      }
      // Stopped, not failed: what streamed in stays; an empty card closes.
      if (message === null) {
        setBubble((b) => (mine(b) ? (b.text.trim() ? { ...b, streaming: false } : null) : b));
        return;
      }
      setBubble((b) => (mine(b) ? { ...b, streaming: false, error: message } : b));
    } finally {
      toolRunsRef.current.delete(run);
    }
  }

  // SIMPLIFY: stream the layman rewrite into a bubble beside the article,
  // level with the selection. Persists in the hidden Annotations section (SPEC.md §6).
  async function simplify() {
    if (!popover || busy) return;
    const { anchor, yTop } = popover;
    await flushLiveBlock(anchor.blockId);
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    markFreshAnchor(anchor);
    await runSimplify(anchor, claimSideSlot("simplify", yTop, anchor));
  }
  async function runSimplify(anchor: Anchor, slot: SideSlot, replacing?: SimplifyCard | null) {
    const { run, controller } = startToolRun();
    const mine = (c: SimplifyCard | null): c is SimplifyCard => c !== null && c.run === run;
    const replaceNoteId = replacing?.noteId ?? null;
    setSimplifyCard({
      anchor,
      ...slot,
      ...chatCarried(replacing),
      text: "",
      streaming: true,
      error: null,
      noteId: null,
      sentences: null,
      active: null,
      run,
    });
    try {
      const res = await aiFetch("/api/derive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: deriveBody("SIMPLIFY", anchor, turnsOf(replacing)),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? noReason(res, t));
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let raw = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        const live = splitStreamNote(splitStreamError(raw).text).text;
        setSimplifyCard((c) => (mine(c) ? { ...c, text: live } : c));
      }
      // A failure mid-stream arrives in-band; an empty stream is a failure too.
      // The note id trailer means the annotation persisted before the stream
      // closed, so the refresh below always finds the stored mark.
      const { text: withoutError, error } = splitStreamError(raw);
      const { text, noteId } = splitStreamNote(withoutError);
      if (noteId) addLocalAnchor(anchor, "simplify");
      if (noteId && !error && text.trim() && simplifyCardRef.current?.run !== run) landedAway("simplify", anchor, text, noteId);
      const failed = error ?? (text.trim() ? null : t("reader.emptyResponse"));
      if (replacing && (!noteId || failed)) {
        setSimplifyCard((c) => (mine(c) ? { ...replacing, ...slotOf(c), run, runError: failed ?? t("reader.simplifyFailed") } : c));
        return;
      }
      if (noteId) carryTurns(replacing, noteId);
      setSimplifyCard((c) =>
        mine(c)
          ? {
              ...c,
              text,
              noteId: noteId ?? c.noteId,
              streaming: false,
              error: failed,
              sentences: failed ? null : parseSimplified(text),
              active: null,
            }
          : c,
      );
      if (replaceNoteId && noteId) await discardNote(replaceNoteId);
      router.refresh();
    } catch (err) {
      const message = controller.signal.aborted ? null : failureLine(err, t);
      // Regenerate stopped or failed: the output that stands comes back.
      if (replacing) {
        setSimplifyCard((c) => (mine(c) ? { ...replacing, ...slotOf(c), run, runError: message } : c));
        return;
      }
      // Stopped, not failed: what streamed in stays; an empty card closes.
      if (message === null) {
        setSimplifyCard((c) => (mine(c) ? (c.text.trim() ? { ...c, streaming: false } : null) : c));
        return;
      }
      setSimplifyCard((c) => (mine(c) ? { ...c, streaming: false, error: message } : c));
    } finally {
      toolRunsRef.current.delete(run);
    }
  }

  // VISUALIZE (SPEC.md §20, Unitos Ultra): the selection as a picture, into
  // the same card as EXPLAIN. The server answers behind a heartbeat stream
  // with the annotation's markdown (the picture and its caption), or with the
  // reason the picture may not be accurate; that persists nothing, and the
  // card asks the reader to confirm. A confirmed run draws the picture anyway.
  async function visualize() {
    if (!popover || busy) return;
    if (!ultra) {
      showToast(t("reader.visualizeNeedsUltra"), plansAction);
      return;
    }
    const { anchor, yTop } = popover;
    await flushLiveBlock(anchor.blockId);
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    markFreshAnchor(anchor);
    await runVisualize(anchor, claimSideSlot("explain", yTop, anchor));
  }
  async function runVisualize(anchor: Anchor, slot: SideSlot, replacing?: ExplainBubble | null, confirm = false) {
    const { run, controller } = startToolRun();
    const mine = (b: ExplainBubble | null): b is ExplainBubble => b !== null && b.run === run;
    const replaceNoteId = replacing?.noteId ?? null;
    setBubble({
      ...slot,
      ...chatCarried(replacing),
      kind: "visualize",
      text: "",
      streaming: true,
      error: null,
      unsure: null,
      anchor,
      noteId: null,
      run,
    });
    try {
      const res = await aiFetch("/api/derive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: deriveBody("VISUALIZE", anchor, turnsOf(replacing), confirm ? { confirm: true } : {}),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? noReason(res, t));
      }
      // Heartbeat spaces while the model works, then the payload JSON or the
      // error token with the reason.
      const { text, error } = splitStreamError(await res.text());
      if (error) throw new Error(error);
      // Heartbeat spaces and nothing else: the host ended the run before it
      // answered (the route's maxDuration).
      if (!text.trim()) throw new Error(t("reader.visualizeOutOfTime"));
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text.trim());
      } catch {
        parsed = null;
      }
      const payload = parsed as {
        unsure?: boolean;
        reason?: string;
        noteId?: string;
        content?: string;
      } | null;
      if (!payload) throw new Error(t("reader.emptyResponse"));
      if (payload.unsure && !payload.content) {
        const reason = payload.reason ?? "";
        // A Regenerate that comes back unsure keeps the picture that stands
        // (SPEC.md §20): the line under it says why, and its Confirm draws
        // the new picture anyway, in the old one's place.
        if (replacing) {
          const why = [t("reader.visualizeRegenUnsure"), reason].filter(Boolean).join(" ");
          setBubble((b) => (mine(b) ? { ...replacing, ...slotOf(b), run, runError: why, runUnsure: true } : b));
          return;
        }
        setBubble((b) => (mine(b) ? { ...b, streaming: false, unsure: reason } : b));
        return;
      }
      const content = payload.content ?? "";
      const noteId = payload.noteId ?? null;
      if (!content.trim()) throw new Error(t("reader.emptyResponse"));
      if (noteId) addLocalAnchor(anchor, "visualize");
      if (noteId && bubbleRef.current?.run !== run) landedAway("visualize", anchor, content, noteId);
      if (noteId) carryTurns(replacing, noteId);
      setBubble((b) => (mine(b) ? { ...b, text: content, noteId, streaming: false } : b));
      if (replaceNoteId && noteId) await discardNote(replaceNoteId);
      router.refresh();
    } catch (err) {
      const stopped = controller.signal.aborted;
      // Regenerate stopped or failed: the picture that stands comes back.
      if (replacing) {
        const why = stopped ? null : failureLine(err, t);
        setBubble((b) => (mine(b) ? { ...replacing, ...slotOf(b), run, runError: why } : b));
        return;
      }
      // Stopped, not failed: nothing to keep, the card closes.
      if (stopped) {
        setBubble((b) => (mine(b) ? null : b));
        return;
      }
      const message = failureLine(err, t);
      setBubble((b) => (mine(b) ? { ...b, streaming: false, error: message } : b));
    } finally {
      toolRunsRef.current.delete(run);
    }
  }

  // On-mark card actions: recolor, save the comment, delete. Every action
  // syncs through the normal notes API and refreshes the painted marks.
  async function recolorAnnotation(color: (typeof HIGHLIGHT_HUES)[number]) {
    const card = annotationCard;
    if (!card || card.busy || card.color === color) return;
    setAnnotationCard({ ...card, color, busy: true });
    try {
      await api(`/api/notes/${card.noteId}`, "PATCH", { color });
      router.refresh();
      setAnnotationCard((c) => (c && c.sourceId === card.sourceId ? { ...c, busy: false } : c));
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.recolorFailed"));
      setAnnotationCard((c) =>
        c && c.sourceId === card.sourceId ? { ...c, color: card.color, busy: false } : c,
      );
    }
  }

  async function saveAnnotation(typedNow?: string) {
    const card = annotationCard;
    if (!card || card.busy) return;
    // typedNow: the box's words as the press found them (kept-field.tsx).
    const draft = (typedNow ?? card.draft).trim();
    // A comment needs text; a highlight with its comment cleared keeps the
    // quote as content — the same convention the create route uses.
    const content = draft || (card.kind === "highlight" ? (card.quotedText ?? "").slice(0, 5000) : "");
    if (!content) {
      showToast(t("reader.commentEmpty"));
      return;
    }
    setAnnotationCard({ ...card, draft: typedNow ?? card.draft, busy: true });
    try {
      // Made from the text the card opened on (a pure highlight stores its
      // quote): a note changed elsewhere meanwhile keeps both sides' words
      // (lib/notes/save-text.ts, SPEC.md §6).
      const base = card.saved === "" ? (card.quotedText ?? "") : card.saved;
      const saved = await saveNoteText(card.noteId, content, base);
      router.refresh();
      // Saved: the draft is done (a later reopen shows the stored comment).
      draftShownRef.current.delete(card.noteId);
      setCardDraft(card.noteId, null);
      setAnnotationCard(null);
      // The header says Saved; a toast says only that both sides were kept.
      if (saved.conflict) showToast(t("outline.savedBoth"));
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.saveFailed"));
      setAnnotationCard((c) => (c ? { ...c, busy: false } : c));
    }
  }

  // The highlight card's box keeps its own words while the reader types.
  const annotationFieldRef = useRef<KeptFieldHandle>(null);
  async function deleteAnnotation() {
    const card = annotationCard;
    if (!card || card.busy) return;
    setAnnotationCard(null);
    await deleteWithPill(card.noteId, t(card.kind === "highlight" ? "outline.highlightDeleted" : "outline.commentDeleted"));
  }

  // An annotation's trash (a highlight, a comment, an Explain, Analyze,
  // Visualize, or Simplify card): its marks go at once and the notes' Undo
  // pill shows at the press; the DELETE waits for the pill to go (keepalive
  // on page close), so Undo puts the marks back at once with nothing to
  // restore. History keeps it after the pill goes (conversation-delete.ts).
  function deleteWithPill(noteId: string, message: string) {
    deleteConversationWithUndo({
      noteId,
      message,
      gone: () => broadcastNoteRemoved(noteId),
      back: () => broadcastNoteRestored(noteId),
      failed: () => showError(t("common.notSaved")),
    });
  }

  // The comment card edits in place too: same notes API, same refresh.
  // The comment card's box keeps its own words while the reader types.
  const commentCardFieldRef = useRef<KeptFieldHandle>(null);
  async function saveCommentCard() {
    const card = commentCard;
    if (!card || card.busy || !card.noteId) return;
    // The box's words as the press found them (kept-field.tsx).
    const typedNow = commentCardFieldRef.current?.value() ?? card.draft;
    const content = typedNow.trim();
    if (!content) {
      showToast(t("reader.commentEmpty"));
      return;
    }
    setCommentCard({ ...card, draft: typedNow, busy: true });
    try {
      // Made from the comment the card opened on: a comment changed elsewhere
      // meanwhile keeps both sides' words (lib/notes/save-text.ts, SPEC.md §6).
      const saved = await saveNoteText(card.noteId, content, card.saved);
      router.refresh();
      // Words typed while the save ran stay in the box.
      const typedSince = commentCardFieldRef.current?.value();
      setCommentCard((c) => {
        if (!c) return c;
        const now = typedSince ?? c.draft;
        return { ...c, draft: now.trim() === content ? saved.content : now, saved: saved.content, busy: false };
      });
      // The header says Saved; a toast says only that both sides were kept.
      if (saved.conflict) showToast(t("outline.savedBoth"));
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.saveFailed"));
      setCommentCard((c) => (c ? { ...c, busy: false } : c));
    }
  }

  async function deleteCommentCard() {
    const card = commentCard;
    if (!card || card.busy || !card.noteId) return;
    setCommentCard(null);
    await deleteWithPill(card.noteId, t("outline.commentDeleted"));
  }

  // Resolve (SPEC.md §29): the card and the mark go; Reopen is in the Annotations tab.
  async function resolveCommentCard() {
    const card = commentCard;
    if (!card || card.busy || !card.noteId) return;
    setCommentCard(null);
    try {
      await resolveCommentWithUndo(card.noteId, t("docsLayer.commentResolved"), () => router.refresh());
      router.refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  // What the link is about: saved as the link's reason. Skip closes the card
  // and leaves the link as it is.
  async function saveLinkCard() {
    const card = linkCard;
    if (!card || card.busy) return;
    const reason = card.draft.trim();
    if (!reason) {
      setLinkCard(null);
      return;
    }
    setLinkCard({ ...card, busy: true });
    try {
      await api(`/api/links/${card.linkId}`, "PATCH", { reason });
      setLinkReasons((prev) => ({ ...prev, [card.linkId]: reason }));
      setLinkCard(null);
      router.refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.saveFailed"));
      setLinkCard((c) => (c ? { ...c, busy: false } : c));
    }
  }

  // DISTILL: one question, the whole article, the quotes that answer it
  // (SPEC.md §4). The page opens on the ask view; Run scans the article.
  // A deleted or replaced extraction leaves the list at once; the page's
  // next load carries the same.
  const allDistillations = [
    ...localDistillations.filter((d) => !distillations.some((p) => p.id === d.id)),
    ...distillations,
  ].filter((d) => !goneDistillations.has(d.id));

  // Text highlighted on the extract page (SPEC.md §6): it lands as a pending
  // note, anchored to the quote it was highlighted inside. Highlighted
  // anywhere else on the page it lands without an anchor — the words are the
  // note.
  async function addSelectionNote(
    text: string,
    anchor: {
      blockId: string;
      start: number;
      end: number;
      quotedText: string;
      prefix: string;
      suffix: string;
      orphaned: boolean;
    } | null,
  ): Promise<boolean> {
    const section = sectionChoices[0];
    if (!section) {
      showToast(t("reader.addSectionFirstDot"));
      return false;
    }
    const source = anchor && !anchor.orphaned ? anchor : null;
    try {
      await api("/api/notes", "POST", {
        sectionId: section.id,
        content: text,
        origin: "distill",
        ...(source
          ? {
              source: {
                documentId,
                blockId: source.blockId,
                startOffset: source.start,
                endOffset: source.end,
                quotedText: source.quotedText,
                prefix: source.prefix,
                suffix: source.suffix,
              },
            }
          : {}),
      });
      if (source) markFreshSpan(source.blockId, source.start, source.end);
      router.refresh();
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.addFailed"));
      return false;
    }
  }

  // Oldest first, matching the stored order — the index gives the label.
  const allExtractions = [
    ...extractions,
    ...localExtractions.filter((x) => !extractions.some((p) => p.id === x.id)),
  ].filter((x) => !goneExtractions.has(x.id));
  const allExtractionsRef = useRef(allExtractions);
  allExtractionsRef.current = allExtractions;

  function openDistillPage(shownId: string | null) {
    const container = containerRef.current;
    if (container && !distillOpenRef.current) {
      distillReturnScroll.current = container.scrollTop;
      // Before the scroll, as the full conversation view does.
      distillOpenRef.current = true;
      container.scrollTo({ top: 0 });
    }
    setDistillShownId(shownId);
    setDistillError(null);
    setDistillOpen(true);
  }

  // Closing the page never cancels: a running distillation keeps going, with
  // the progress bar under the Extract button showing it.
  function closeDistillPage() {
    setDistillOpen(false);
    const container = containerRef.current;
    if (container && distillReturnScroll.current !== null) {
      container.scrollTo({ top: distillReturnScroll.current });
    }
    distillReturnScroll.current = null;
  }

  // Cancel a running distillation: the request aborts, the server persists
  // nothing, and the ask view keeps the question for editing.
  function cancelDistill() {
    distillAbortRef.current?.abort();
    distillAbortRef.current = null;
    setDistillRun(null);
  }

  // replaceId: the extraction this run regenerates — it goes once the new one
  // is stored (SPEC.md §4).
  async function runDistill(question: string, replaceId?: string) {
    const q = question.trim();
    if (!q || distillRun) return;
    const runDocumentId = documentId;
    const controller = new AbortController();
    distillAbortRef.current = controller;
    setDistillRun({ question: q, steps: initialIngestSteps("extract"), startedAt: Date.now() });
    setDistillError(null);
    setDistillShownId(null);
    try {
      const res = await aiFetch("/api/derive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ type: "DISTILL", documentId, notebookId, question: q, replaceId, progress: true }),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? noReason(res, t));
      }
      // The response streams heartbeat spaces while the model works, with
      // the run's stages between them (lib/derive/stages.ts); the payload is
      // the trailer — the distillation JSON, or the in-band error.
      const raw = await readStaged(res, (stage) => {
        if (documentIdRef.current !== runDocumentId) return;
        setDistillRun((run) => (run ? { ...run, steps: advanceIngestSteps(run.steps, stage) } : run));
      });
      const { text, error } = splitStreamError(raw);
      if (error) throw new Error(error);
      let payload: { distillation?: Distillation } | null = null;
      try {
        payload = JSON.parse(text.trim()) as { distillation?: Distillation };
      } catch {
        payload = null;
      }
      if (!payload?.distillation) throw new Error(t("reader.distillUnfinished"));
      if (controller.signal.aborted || documentIdRef.current !== runDocumentId) return;
      const fresh: DistillationView = {
        ...payload.distillation,
        quotes: payload.distillation.quotes.map((quote) => ({ ...quote, orphaned: false })),
      };
      setLocalDistillations((prev) => [fresh, ...prev]);
      setDistillShownId(fresh.id);
      // The question landed: its draft in the box goes (extract-draft.ts).
      clearExtractDraft(`doc:${runDocumentId}`, q);
      // The route dropped the replaced extraction with the new one's arrival.
      if (replaceId) setGoneDistillations((prev) => new Set(prev).add(replaceId));
      // The page may be closed: the pill's progress bar stops, and the toast
      // says where the result is.
      if (!distillOpenRef.current) showToast(t("reader.distilledToast"));
      router.refresh();
    } catch (err) {
      // A cancelled run is not a failure: the ask view keeps the question.
      if (controller.signal.aborted) return;
      if (documentIdRef.current !== runDocumentId) return;
      const message = failureLine(err, t);
      setDistillError(message);
      reportError(message, runDocumentId);
      if (!distillOpenRef.current) showToast(message);
    } finally {
      if (distillAbortRef.current === controller) distillAbortRef.current = null;
      if (documentIdRef.current === runDocumentId) setDistillRun(null);
    }
  }

  function deleteDistillation(id: string) {
    deleteDistillations([id]);
  }

  // The selected extractions go in one call (SPEC.md §4), with no ask: they
  // leave the page at once, the pill offers Undo, and the PATCH waits for
  // the pill to go (lib/deferred-delete.ts).
  function deleteDistillations(ids: string[]) {
    if (ids.length === 0) return;
    const setGone = (gone: boolean) =>
      setGoneDistillations((prev) => {
        const next = new Set(prev);
        for (const id of ids) {
          if (gone) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    deleteWithUndo({
      url: `/api/notebooks/${notebookId}/documents/${documentId}`,
      body: { removeDistillationIds: ids },
      ids,
      message:
        ids.length === 1 ? t("reader.extractionDeleted") : t("reader.extractionsDeleted", { n: ids.length }),
      gone: () => {
        setGone(true);
        if (distillShownId && ids.includes(distillShownId)) setDistillShownId(null);
      },
      back: () => setGone(false),
      failed: () => showError(t("common.notSaved")),
    });
  }

  // A distilled quote lands as a note: caption as content, quote as source,
  // PENDING like every AI note (SPEC.md §1).
  async function addQuoteNote(
    _distillation: DistillationView,
    quote: DistillationView["quotes"][number],
  ): Promise<boolean> {
    const section = sectionChoices[0];
    if (!section) {
      showToast(t("reader.addSectionFirstDot"));
      return false;
    }
    try {
      // The quote shows in the note as Add to notes writes it, the caption
      // under it.
      await api("/api/notes", "POST", {
        sectionId: section.id,
        content: `${quoteMarkdown(quote.quotedText)}\n\n${quote.caption}`,
        source: {
          documentId,
          blockId: quote.blockId,
          startOffset: quote.start,
          endOffset: quote.end,
          quotedText: quote.quotedText,
          prefix: quote.prefix,
          suffix: quote.suffix,
        },
        origin: "distill",
      });
      markFreshSpan(quote.blockId, quote.start, quote.end);
      router.refresh();
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.addFailed"));
      return false;
    }
  }

  // Jump to a span: scroll to its block, flash it, and tint the exact span
  // while the reader lands on it. Distilled quotes and extract chips share it.
  function flashSpan(blockId: string, start: number, end: number) {
    setSpanFlash({ blockId, start, end });
    if (spanFlashTimer.current) clearTimeout(spanFlashTimer.current);
    spanFlashTimer.current = setTimeout(() => setSpanFlash(null), 2600);
    requestAnimationFrame(() => jumpToWords(blockId, 10));
  }

  // Jump from the match card: close the card, then land on the span.
  function jumpToExtractSpan(span: { blockId: string; start: number; end: number }) {
    setExtractCard(null);
    flashSpan(span.blockId, span.start, span.end);
  }

  // Jump from the distilled page: close it, then land on the quote.
  function jumpToQuote(quote: { blockId: string; start: number; end: number; orphaned: boolean }) {
    if (quote.orphaned) return;
    setDistillOpen(false);
    distillReturnScroll.current = null;
    flashSpan(quote.blockId, quote.start, quote.end);
  }

  // The stored match goes with no ask: its spans and its card leave at once,
  // the pill offers Undo, and the PATCH waits for the pill to go
  // (lib/deferred-delete.ts). Match-it makes no new matches, so Undo is the
  // only way back.
  function deleteExtraction(id: string) {
    const setGone = (gone: boolean) =>
      setGoneExtractions((prev) => {
        const next = new Set(prev);
        if (gone) next.add(id);
        else next.delete(id);
        return next;
      });
    deleteWithUndo({
      url: `/api/notebooks/${notebookId}/documents/${documentId}`,
      body: { removeExtractionId: id },
      ids: [id],
      message: t("reader.extractionRemoved"),
      gone: () => {
        setGone(true);
        setExtractCard(null);
      },
      back: () => setGone(false),
      failed: () => showError(t("common.notSaved")),
    });
  }

  // Voice: stop whatever is reading — the audio element or the browser voice.
  function stopVoice() {
    voiceRunRef.current += 1;
    const audio = voiceAudioRef.current;
    if (audio) {
      audio.pause();
      URL.revokeObjectURL(audio.src);
      voiceAudioRef.current = null;
    }
    voicePcmRef.current?.stop();
    voicePcmRef.current = null;
    voiceAbortRef.current?.abort();
    window.speechSynthesis?.cancel();
    setVoice("idle");
  }

  // The browser voice reads when /api/speech fails. The utterance language
  // follows the text: Chinese characters → zh-CN, else en-US.
  async function browserSpeak(text: string, run: number) {
    const spoken = await speakText(text, {
      onEnd: (error) => {
        if (voiceRunRef.current !== run) return;
        setVoice("idle");
        // The voice made no sound: say so, never a silent end.
        if (error) showToast(t("reader.voiceUnavailable"));
      },
    });
    if (voiceRunRef.current !== run) return;
    if (!spoken) {
      setVoice("idle");
      showToast(t("reader.voiceUnavailable"));
      return;
    }
    setVoice("playing");
  }

  async function speakSelection() {
    if (voice !== "idle") {
      stopVoice();
      return;
    }
    if (!popover) return;
    const text = passageText(popover.anchor).slice(0, 4000);
    if (!text.trim()) return;
    // One voice at a time: the document's reading stops.
    readAloud.stop();
    const run = ++voiceRunRef.current;
    setVoice("loading");
    // Warm the voice list: if the route fails, browserSpeak needs it loaded.
    window.speechSynthesis?.getVoices();
    // The press lets the voice model's stream sound.
    void voiceContext()?.resume();
    const stopped = new AbortController();
    voiceAbortRef.current = stopped;
    try {
      let res: Response;
      try {
        res = await fetchSpeech(text, stopped.signal);
      } catch (err) {
        // No answer in time, or no network: the browser voice reads.
        console.warn("[voice] /api/speech did not answer; the browser voice reads:", err);
        if (voiceRunRef.current === run) await browserSpeak(text, run);
        return;
      }
      if (voiceRunRef.current !== run) return;
      if (res.status === 503) {
        await browserSpeak(text, run);
        return;
      }
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? t("reader.voiceFailedStatus", { status: res.status }));
      }
      // The voice model's stream starts to play before it has all come.
      const rate = pcmRate(res);
      if (rate !== null) {
        const stream = new PcmVoice(res, rate);
        voicePcmRef.current = stream;
        stream.onended = () => {
          if (voiceRunRef.current !== run) return;
          voicePcmRef.current = null;
          setVoice("idle");
        };
        // No sound came: the browser voice reads instead.
        const instead = () => {
          if (voiceRunRef.current !== run) return;
          stream.stop();
          voicePcmRef.current = null;
          void browserSpeak(text, run);
        };
        stream.onerror = instead;
        try {
          await stream.play();
        } catch {
          instead();
          return;
        }
        if (voiceRunRef.current === run) setVoice("playing");
        return;
      }
      const blob = await res.blob();
      if (voiceRunRef.current !== run) return;
      const audio = new Audio(URL.createObjectURL(blob));
      setAudioSpeed(audio);
      voiceAudioRef.current = audio;
      const done = () => {
        if (voiceRunRef.current !== run) return;
        URL.revokeObjectURL(audio.src);
        voiceAudioRef.current = null;
        setVoice("idle");
      };
      // Audio the browser cannot play is read by the browser voice instead,
      // never dropped without a sound.
      // The error event and a refused play can both come: once.
      let fellBack = false;
      const instead = () => {
        if (fellBack || voiceRunRef.current !== run) return;
        fellBack = true;
        URL.revokeObjectURL(audio.src);
        voiceAudioRef.current = null;
        void browserSpeak(text, run);
      };
      audio.onended = done;
      audio.onerror = instead;
      try {
        await audio.play();
      } catch {
        instead();
        return;
      }
      if (voiceRunRef.current === run) setVoice("playing");
    } catch (err) {
      if (voiceRunRef.current !== run) return;
      setVoice("idle");
      showError(err instanceof Error ? err.message : t("reader.voiceFailed"));
    }
  }


  // Stop the assistant chat's running turn — the popover's Run button before
  // the chat card exists, or the chat card's Send button once it does. The
  // request aborts and nothing it would have produced lands; the pending
  // user message (already shown) simply gets no reply.
  function stopAssistantChat() {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setAiBusy(false);
    setAssistantChat((c) => (c ? { ...c, busy: false } : c));
  }

  // When the comment field closes, the page editor takes the focus back with
  // the caret after the commented words, as its link box does (SPEC.md §29).
  function focusPageAfterComment() {
    const editor = pageEditorIn(containerRef.current);
    editor?.commands.focus(editor.state.selection.to);
  }
  // Escape in a toolbox field closes the field, and only it: the focus goes
  // back to the selection, the toolbox still open — the page editor's text
  // with its selection kept, or the block reader's selected words (their
  // tint, selected again), where Tab goes to the toolbox's first row.
  function focusSelectionAfterField() {
    requestAnimationFrame(() => {
      const container = containerRef.current;
      const editor = richTextRef.current ? pageEditorIn(container) : null;
      if (editor) {
        editor.view.focus();
        return;
      }
      const marks = container?.querySelectorAll(".selection-mark");
      const sel = window.getSelection();
      if (!marks?.length || !sel) return;
      const last = marks[marks.length - 1];
      const range = document.createRange();
      range.setStart(marks[0], 0);
      range.setEnd(last, last.childNodes.length);
      sel.removeAllRanges();
      sel.addRange(range);
    });
  }

  // Manual annotation: highlight (color, content = quote) or comment (user text).
  // Lands ACCEPTED in the hidden Annotations section. The mark paints instantly
  // from the captured anchor; the server's copy replaces it on refresh.
  async function annotate(input: { color?: string; comment?: string }) {
    if (!popover || busy) return;
    if (input.comment !== undefined && !input.comment.trim()) return;
    const shown = popover;
    const { anchor } = popover;
    setCommentError(null);
    setToolError(null);
    // The first highlight in a color asks what the color means, under the
    // highlighted words (hue-label.tsx).
    if (input.color) {
      const sel = window.getSelection();
      const rect = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).getBoundingClientRect() : null;
      const color = input.color;
      if (rect && rect.width > 0) {
        void hueLabelWanted(color).then((wanted) => {
          if (wanted) setHueLabelAsk({ color, left: rect.left, top: rect.bottom + 8 });
        });
      }
    }
    await flushLiveBlock(anchor.blockId);
    markFreshAnchor(anchor);
    // Every segment of the passage paints at once, a comment as a comment.
    const optimistic = segmentsOf(anchor).map((s) => ({
      blockId: s.blockId,
      mark: { start: s.startOffset, end: s.endOffset, color: input.color ?? null, comment: !input.color },
    }));
    setLocalAnchors((prev) => {
      let next = prev;
      for (const { blockId, mark } of optimistic) next = { ...next, [blockId]: [...(next[blockId] ?? []), mark] };
      return next;
    });
    setPopover(null);
    setSubmenu(null);
    window.getSelection()?.removeAllRanges();
    // A new comment shows, and every hidden comment with it.
    if (input.comment) {
      setCommentsView("all");
      focusPageAfterComment();
    }
    setBusy(true);
    const body = {
      notebookId,
      documentId,
      anchor: anchorBody(anchor),
      ...segmentsBody(anchor),
      color: input.color,
      comment: input.comment,
    };
    try {
      // Offline, a dropped connection, or a server that answered with an
      // error (SPEC.md §17, Unitos Premium): the write helper queues it and
      // it is tried again; the optimistic paint stays (lib/api.ts).
      const note = await api<{ sources?: { id: string; blockId: string }[]; queued?: boolean; serverError?: boolean } | null>(
        "/api/annotations",
        "POST",
        body,
        { queue: true },
      );
      if (note?.queued) {
        if (input.comment) clearToolbarDraft("comment", documentId, anchor);
        // A server error reads Not saved in the header until the queue lands it.
        if (!note.serverError) showToast(t("reader.annotationQueuedOffline"));
        return;
      }
      // Each mark learns its stored source (one per segment, in the passage's
      // order), and one whose stored copy is already in goes.
      if (input.comment) madeCommentRef.current = (note?.sources ?? []).map((s) => s.id);
      if (input.comment) clearToolbarDraft("comment", documentId, anchor);
      const sources = [...(note?.sources ?? [])];
      const ids = new Map<object, string | undefined>(
        optimistic.map(({ blockId, mark }) => {
          const i = sources.findIndex((src) => src.blockId === blockIdOfKey(blockId));
          return [mark, i >= 0 ? sources.splice(i, 1)[0].id : undefined] as const;
        }),
      );
      setLocalAnchors((prev) => {
        const next: typeof prev = {};
        for (const [blockId, list] of Object.entries(prev)) {
          const stored = anchorHighlightsRef.current[blockId] ?? [];
          const kept = list
            .map((h) => (ids.get(h) ? { ...h, sourceId: ids.get(h) } : h))
            .filter((h) => !h.sourceId || !stored.some((c) => c.sourceId === h.sourceId));
          if (kept.length > 0) next[blockId] = kept;
        }
        return next;
      });
      router.refresh();
    } catch (err) {
      setLocalAnchors((prev) => {
        let next = prev;
        for (const { blockId, mark } of optimistic) {
          next = { ...next, [blockId]: (next[blockId] ?? []).filter((h) => h !== mark) };
        }
        return next;
      });
      const reason = err instanceof Error ? err.message : t("reader.annotationFailed");
      if (input.comment) {
        // The words are still in the draft: the box opens again with them.
        setPopover(shown);
        setSubmenu("comment");
        setCommentError({ text: reason, from: anchor });
      } else {
        // The toolbar opens again on the words, the reason under the colors.
        reportError(reason, documentId);
        setPopover(shown);
        setSubmenu(null);
        setToolError({ text: reason, from: anchor, at: "highlight" });
      }
    } finally {
      setBusy(false);
    }
  }

  // Two-ended link, phase 1: hold this selection as the first end.
  function beginLink() {
    if (!popover) return;
    void flushLiveBlock(popover.anchor.blockId);
    broadcastPendingLink({ fromDocumentId: documentId, anchor: popover.anchor });
    setPopover(null);
    setSubmenu(null);
    window.getSelection()?.removeAllRanges();
  }

  // Phase 2: an anchor is the other end — from a selection directly, or from
  // the popover's option. Both ends paint and navigate to each other; the
  // pair lists in the Annotations tab. Same-article ends are allowed.
  // top: where this end sits in the pane; the link card docks beside it.
  async function completeLinkTo(to: Anchor, top: number): Promise<boolean> {
    const pending = pendingLinkRef.current;
    if (!pending || busy) return false;
    const from = pending.anchor;
    if (
      pending.fromDocumentId === documentId &&
      from.blockId === to.blockId &&
      from.startOffset === to.startOffset
    ) {
      showToast(t("reader.samePassage"));
      return false;
    }
    setBusy(true);
    try {
      await flushLiveBlock(to.blockId);
      // A link started on an annotation or a note (pending.noteId): the
      // server reads the note's own quote when the pending link has no block.
      const created = await api<{ id: string }>("/api/links", "POST", {
        fromDocumentId: pending.fromDocumentId,
        toDocumentId: documentId,
        ...(from.blockId ? { anchor: from } : {}),
        ...(pending.noteId ? { fromNoteId: pending.noteId } : {}),
        toAnchor: to,
      });
      broadcastPendingLink(null);
      // Similar links (SPEC.md §13): the link's one run, in the background.
      askSimilarLinks(notebookId, created.id);
      window.getSelection()?.removeAllRanges();
      // Both ends paint at once, sweeping in, in every pane that shows one —
      // the event reaches the other pane of a split view. The server's copy
      // replaces them on refresh.
      markFreshSpan(to.blockId, to.startOffset, to.endOffset);
      if (pending.fromDocumentId === documentId && from.blockId) {
        markFreshSpan(from.blockId, from.startOffset, from.endOffset);
      }
      const fromTitle =
        pending.fromDocumentId === documentId
          ? title
          : (attachedDocuments.find((d) => d.id === pending.fromDocumentId)?.title ??
            t("reader.anotherDocument"));
      window.dispatchEvent(
        new CustomEvent("dissect:link-created", {
          detail: {
            linkId: created.id,
            fromDocumentId: pending.fromDocumentId,
            fromTitle,
            from,
            toDocumentId: documentId,
            toTitle: title,
            to,
          },
        }),
      );
      // The link card: what is this link about?
      const slot = claimSideSlot("link", top, to);
      setLinkCard({
        linkId: created.id,
        anchor: to,
        fromQuote: from.quotedText,
        toQuote: to.quotedText,
        ...slot,
        draft: "",
        busy: false,
      });
      router.refresh();
      // No toast: the link card that opens says the link is made.
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.linkFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // A pick (lib/links/pick.ts): the selection becomes the link's end, and
  // the graph opens on the link again, where Specific quote was pressed.
  async function completePick(pick: LinkPick, to: Anchor): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    try {
      await flushLiveBlock(to.blockId);
      const body = {
        blockId: blockIdOfKey(to.blockId),
        startOffset: to.startOffset,
        endOffset: to.endOffset,
        quotedText: to.quotedText,
        prefix: to.prefix,
        suffix: to.suffix,
      };
      await api(`/api/links/${pick.linkId}`, "PATCH", pick.end === "from" ? { anchor: body } : { toAnchor: body });
      storeLinkPick(null);
      window.getSelection()?.removeAllRanges();
      markFreshSpan(to.blockId, to.startOffset, to.endOffset);
      router.refresh();
      window.dispatchEvent(new CustomEvent(OPEN_GRAPH_EVENT, { detail: { a: pick.a, b: pick.b, linkId: pick.linkId } }));
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.linkFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function completeLink() {
    if (!popover) return;
    if (pickHere) {
      if (await completePick(pickHere, popover.anchor)) {
        setPopover(null);
        setSubmenu(null);
      }
      return;
    }
    const done = await completeLinkTo(popover.anchor, popover.yTop);
    if (done) {
      setPopover(null);
      setSubmenu(null);
    }
  }


  // A link closed in this pane or the other one: the ends in this document
  // paint now, before the refresh delivers the server's copy.
  useEffect(() => {
    const onCreated = (e: Event) => {
      const d = (
        e as CustomEvent<{
          linkId: string;
          fromDocumentId: string;
          fromTitle: string;
          from: Anchor;
          toDocumentId: string;
          toTitle: string;
          to: Anchor;
        }>
      ).detail;
      const mine: LocalLink[] = [];
      if (d.fromDocumentId === documentIdRef.current) {
        mine.push({
          linkId: d.linkId,
          blockId: d.from.blockId,
          start: d.from.startOffset,
          end: d.from.endOffset,
          href: `/n/${notebookId}?doc=${d.toDocumentId}&link=${d.linkId}`,
          title: d.toTitle,
          reason: null,
        });
      }
      if (d.toDocumentId === documentIdRef.current) {
        mine.push({
          linkId: d.linkId,
          blockId: d.to.blockId,
          start: d.to.startOffset,
          end: d.to.endOffset,
          href: `/n/${notebookId}?doc=${d.fromDocumentId}&link=${d.linkId}`,
          title: d.fromTitle,
          reason: null,
        });
      }
      if (mine.length > 0) setLocalLinks((prev) => [...prev, ...mine]);
    };
    window.addEventListener("dissect:link-created", onCreated);
    return () => window.removeEventListener("dissect:link-created", onCreated);
  }, [notebookId]);

  // The assistant engine: command → server-validated plan → approval → the
  // normal API routes.
  async function runAssistant(commandText?: string) {
    const command = (commandText ?? aiTyped()).trim();
    if (!command || aiBusy || !popover) return;
    const sent = popover;
    const { anchor } = sent;
    setAiBusy(true);
    // The question leaves the field for the line above it: the next one can
    // be typed while this one runs (SPEC.md §6).
    setAiSent({ text: command, from: anchor, toolbar: sent });
    setAiError(null);
    if (!commandText) setAiCommand("");
    // A selected image gives the caret to the text after it, so the image's
    // own toolbar does not cover the words the assistant puts under it.
    const editor = sent.figure && !anchor.quotedText ? pageEditorIn(containerRef.current) : null;
    if (editor && !editor.isDestroyed && editor.isEditable) {
      const { from, to } = editor.state.selection;
      if (to === from + 1 && editor.state.doc.nodeAt(from)?.attrs.blockId === anchor.blockId) {
        editor.commands.setTextSelection(to);
      }
    }
    const controller = new AbortController();
    chatAbortRef.current = controller;
    try {
      await flushLiveBlock(anchor.blockId);
      const turn = await assistantTurn(command, anchor, [], null, controller.signal);
      // The reader may have moved on to other words while the answer ran:
      // their toolbar and selection stay. Only the toolbar that sent the
      // question closes.
      // The reader still in its box goes on typing in the card's box.
      const inBox =
        popoverRef.current?.anchor === sent.anchor &&
        !!document.activeElement?.closest("[data-selection-popover]");
      if (popoverRef.current?.anchor === sent.anchor) {
        setPopover(null);
        setSubmenu(null);
        window.getSelection()?.removeAllRanges();
      }
      // The card opens beside the words where they are now; words the reader
      // scrolled away from get a toast that brings the card and the words back.
      const pane = containerRef.current;
      const box = pane ? passageBox(pane, anchor) : null;
      const inView =
        !pane || !box || (box.bottom > pane.scrollTop + 24 && box.top < pane.scrollTop + pane.clientHeight - 24);
      // The answer landed, so the question's draft goes (SPEC.md §6, toolbar
      // drafts) — unless the box already holds a next question typed while
      // this one ran: that one stays, or, with the reader in the box and the
      // card opening, moves into the card's box, which keeps it as its draft.
      const typed = aiTyped().trim();
      const carried = inBox && inView && turn.noteId && typed && typed !== command ? aiTyped() : "";
      if (typed === "" || typed === command || carried) {
        clearToolbarDraft("assistant", documentId, anchor, command);
        if (typed === command || carried) setAiCommand("");
      }
      // The conversation continues in a chat card docked beside the article.
      markFreshAnchor(anchor);
      if (turn.noteId) addLocalAnchor(anchor, "assistant");
      const chat = (top: number): AssistantChat => ({
        anchor,
        noteId: turn.noteId,
        ...claimSideSlot("assistant", top, anchor),
        messages: [
          { role: "user", content: command },
          { role: "assistant", content: turn.reply, suggestKey: turn.suggestKey },
        ],
        input: carried,
        busy: false,
      });
      if (inView) {
        setAssistantChat(chat(box?.top ?? sent.yTop));
        if (inBox) setChatFocusTick((n) => n + 1);
      } else {
        showToast(
          t("reader.answerReady"),
          {
            label: t("reader.showCard"),
            run: () => {
              hideToast();
              const now = containerRef.current ? passageBox(containerRef.current, anchor) : null;
              // The words come into view first, at once, so the card opens
              // beside them and nothing lifts it into a pane still scrolling.
              if (now && containerRef.current) {
                containerRef.current.scrollTo({ top: Math.max(0, now.top - 120) });
              }
              setAssistantChat(chat(now?.top ?? sent.yTop));
            },
          },
          12000,
        );
      }
    } catch (err) {
      // Stopped, not failed: the question comes back to the box to edit or
      // resend, unless the reader typed a new one meanwhile.
      if (!commandText && !aiTyped().trim()) setAiCommand(command);
      if (controller.signal.aborted) return;
      const message = failureLine(err, t);
      // The error shows in the box that asked, once (not in the article's
      // error log as well); with that box gone, as a toast.
      if (popoverRef.current?.anchor === sent.anchor) {
        setAiError({ text: message, from: anchor });
      } else showError(message);
    } finally {
      if (chatAbortRef.current === controller) chatAbortRef.current = null;
      setAiBusy(false);
      setAiSent(null);
    }
  }

  // The assistant's bar (SPEC.md §29): a chip or the typed instruction runs
  // through the selection chat's request, and the answer's suggestions land
  // in the text. A follow-up takes the place of the edit still pending; a
  // turn with no suggestions (an answer, a plan) goes on in the chat card.
  // Closing the bar stops nothing: what lands stays pending, with its cards.
  const barRef = useRef(bar);
  barRef.current = bar;
  const barAbortRef = useRef<AbortController | null>(null);

  // The bar's field is a toolbar draft (SPEC.md §6, §29): each keystroke is
  // kept by the words it is on, so Escape, a press elsewhere, or a reload
  // never throws the instruction away, and the bar opens on the same words
  // with it. It goes once the command's answer lands.
  function setBarInput(input: string) {
    const open = barRef.current;
    if (open) writeToolbarDraft("assistant", documentId, open.anchor, input);
    setBar((b) => (b ? { ...b, input } : b));
  }

  // The starter (SPEC.md §7): the one question the bar's empty box shows
  // about the words it opened on, from the cheapest model
  // (POST /api/assistant/starter); Tab puts it in the box. Asked once per
  // selection, a moment after the bar opens with nothing typed, and kept
  // for the page, so the bar opened again on the same words asks nothing.
  // null: no starter for these words (no key, an answer that did not fit).
  const [starters, setStarters] = useState<Record<string, string | null>>({});
  const starterQuote = bar && !bar.figure ? segmentsOf(bar.anchor).map((s) => s.quotedText).join("\n").trim() : "";
  const starterKey =
    bar && starterQuote && !bar.busy && bar.messages.length === 0 && bar.input === ""
      ? `${bar.anchor.blockId}:${bar.anchor.startOffset}:${starterQuote.length}:${starterQuote.slice(0, 80)}`
      : null;
  const starterKnown = starterKey !== null && starterKey in starters;
  useEffect(() => {
    if (!starterKey || starterKnown) return;
    const open = barRef.current;
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch("/api/assistant/starter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          notebookId,
          documentId,
          quote: starterQuote.slice(0, 20_000),
          before: open.anchor.prefix.slice(-2000),
          after: open.anchor.suffix.slice(0, 2000),
        }),
      })
        .then((res) => (res.ok ? (res.json() as Promise<{ question?: unknown }>) : null))
        .then((answer) => {
          const question = typeof answer?.question === "string" ? answer.question : null;
          setStarters((all) => ({ ...all, [starterKey]: question }));
        })
        // Closed first, or offline: the next opening asks again.
        .catch(() => {});
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // starterQuote follows starterKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starterKey, starterKnown, notebookId, documentId]);
  // A figure's bar opens from its block, with no selection under it: its
  // words' bottom is its top.
  function openBar(
    target: Pick<Popover, "anchor" | "yTop"> & Partial<Pick<Popover, "y" | "side" | "x">>,
    figure = false,
  ): AssistantBar {
    // In the page editor the toolbox stands in the card column, pulled up to
    // fit the pane, so its place says nothing of the words': the words'
    // bottom is the selection's last line (PAGE13-03).
    const container = containerRef.current;
    const editor = figure ? null : pageEditorIn(container);
    let selectionBottom: number | null = null;
    let wordsTo: number | null = null;
    if (container && editor && !editor.isDestroyed && !editor.state.selection.empty) {
      wordsTo = editor.state.selection.to;
      const bottom = editor.view.coordsAtPos(wordsTo, -1).bottom;
      selectionBottom = bottom - container.getBoundingClientRect().top + container.scrollTop;
    }
    const opened: AssistantBar = {
      key: queuedKey(),
      anchor: target.anchor,
      figure,
      yTop: target.yTop,
      wordsBottom:
        selectionBottom ?? (target.y === undefined ? target.yTop : target.y - (target.side === "below" ? 14 : 6)),
      side: figure ? undefined : target.side,
      x: target.x,
      wordsTo,
      noteId: null,
      messages: [],
      input: readToolbarDraft("assistant", documentId, target.anchor) ?? "",
      busy: false,
      error: null,
    };
    setPopover(null);
    setSubmenu(null);
    setBar(opened);
    return opened;
  }
  const openBarRef = useRef(openBar);
  openBarRef.current = openBar;

  // The bar's edit: its last command's suggestions.
  const barRunKey = (b: AssistantBar) => b.messages.findLast((m) => m.suggestKey)?.suggestKey ?? null;

  async function runBar(current: AssistantBar, chip?: Chip) {
    const text = chip ? t(chip.key) : current.input.trim();
    if (current.busy || !text) return;
    const { key, anchor, messages, noteId } = current;
    const pending = barRunKey(current);
    const replacing = pending ? suggestRunsRef.current.get(pending)?.ids : undefined;
    const same = (b: AssistantBar | null): b is AssistantBar => b?.key === key;
    setBar({ ...current, busy: true, sent: text, error: null, input: chip ? current.input : "" });
    // The passage keeps the thin mark alone while the command runs (SPEC.md
    // §6): the selection's gray fill goes as the command is sent.
    const editor = pageEditorIn(containerRef.current);
    if (editor && !editor.isDestroyed && !editor.state.selection.empty) {
      editor.commands.setTextSelection(editor.state.selection.to);
    }
    const controller = new AbortController();
    barAbortRef.current = controller;
    try {
      await flushLiveBlock(anchor.blockId);
      const turn = await assistantTurn(text, anchor, messages, noteId, controller.signal, undefined, undefined, chip?.name, replacing);
      // The instruction has its answer: its draft is done.
      if (!chip) clearToolbarDraft("assistant", documentId, anchor, text);
      if (turn.noteId) addLocalAnchor(anchor, "assistant");
      const done: AssistantBar = {
        ...current,
        noteId: turn.noteId ?? noteId,
        busy: false,
        sent: undefined,
        messages: [...messages, { role: "user", content: text }, { role: "assistant", content: turn.reply, suggestKey: turn.suggestKey }],
      };
      // Away: the suggestions are in the text with their cards, and the bar
      // stays closed.
      if (turn.suggestKey) setBar((b) => (same(b) ? (b.away ? null : { ...done, input: b.input }) : b));
      else if (same(barRef.current)) barToCard(done);
    } catch (err) {
      // Stopped: a typed instruction comes back to the field.
      const error = controller.signal.aborted ? null : failureLine(err, t);
      // Away: the bar shows again, with why and the instruction.
      setBar((b) => (same(b) ? { ...b, busy: false, sent: undefined, away: false, error, input: b.input || (chip ? "" : text) } : b));
    } finally {
      if (barAbortRef.current === controller) barAbortRef.current = null;
    }
  }
  const runBarRef = useRef(runBar);
  runBarRef.current = runBar;

  // The bar's conversation goes on in the chat card beside the words.
  // Words typed in the bar while the command ran go into the card's box, and
  // the reader in the bar goes on typing there.
  function barToCard(b: AssistantBar) {
    const typed = barRef.current?.key === b.key ? barRef.current.input : "";
    const inBar = !!document.activeElement?.closest("[data-assistant-bar]");
    setBar(null);
    const slot = claimSideSlot("assistant", b.yTop, b.anchor);
    setAssistantChat({ anchor: b.anchor, noteId: b.noteId, ...slot, messages: b.messages, input: typed, busy: false });
    if (inBar) setChatFocusTick((n) => n + 1);
  }

  // The box stands at the words (SPEC.md §29), at the toolbox's width:
  // beside the page where the toolbox stood, pulled up to fit the pane,
  // else under the words. Once its edit lands it stands under its own
  // cards, and it is placed again on every edit, as the words grow, so it
  // never covers the words it acts on or the cards of its edit.
  const barBoxRef = useRef<HTMLDivElement | null>(null);
  const barWordsToRef = useRef<number | null>(null);
  const barRevealRef = useRef(false);
  function placeBar() {
    const el = barBoxRef.current;
    const container = containerRef.current;
    const b = barRef.current;
    if (!el || !container || !b) return;
    const crect = container.getBoundingClientRect();
    const toPane = (y: number) => y - crect.top + container.scrollTop;
    let w = Number(el.dataset.width);
    const cw = container.clientWidth;
    const shift = docsShiftRef.current;
    // The page slides to the shift this box asked for, and the box is placed
    // again before it is there: the page's place is read with the shift it
    // shows now. Read with the shift asked for, the page seems not to have
    // moved, the box asks for the same room again, and so on without end.
    const geo = pageGeometry(container, shownShift(container, shift));
    let left: number | null = null;
    if (b.side === "right" && geo) {
      left = toolbarLeft(geo, shift, w);
      const need = left === null ? toolbarShift(geo, shift, w) : null;
      // The page moves left to give the box its room; it is placed again then.
      if (need !== null && need > shift) {
        setDocsShift(need);
        return;
      }
      // No room at its width: the toolbox's own width, as Viewing's box keeps.
      if (left === null) {
        left = toolbarLeft(geo, shift, Number(el.dataset.restWidth));
        if (left !== null) w = Number(el.dataset.restWidth);
      }
    }
    el.style.width = `${w}px`;
    const h = el.offsetHeight;
    const beside = left !== null;
    const x =
      left ?? Math.max(6, Math.min(b.x !== undefined ? b.x - w / 2 : geo ? geo.textLeft - shift : 6, cw - w - 6));
    // The words' end, and the words its edit struck and wrote.
    let wordsBottom = b.wordsBottom;
    const editor = b.figure ? null : pageEditorIn(container);
    const to = barWordsToRef.current;
    if (editor && !editor.isDestroyed && to !== null && to <= editor.state.doc.content.size) {
      wordsBottom = toPane(editor.view.coordsAtPos(to, -1).bottom);
    }
    let cardsBottom = -Infinity;
    const key = barRunKey(b);
    for (const id of key ? (suggestRunsRef.current.get(key)?.ids ?? []) : []) {
      const q = CSS.escape(id);
      for (const mark of container.querySelectorAll(`.ProseMirror [data-suggestion="${q}"]`)) {
        wordsBottom = Math.max(wordsBottom, toPane(mark.getBoundingClientRect().bottom));
      }
      const r = container.querySelector(`[data-suggestion-card="${q}"]`)?.getBoundingClientRect();
      if (r && r.height > 0 && r.right > crect.left + x && r.left < crect.left + x + w) {
        cardsBottom = Math.max(cardsBottom, toPane(r.bottom));
      }
    }
    const header = container.querySelector(".docs-header")?.getBoundingClientRect().bottom;
    const shownTop = container.scrollTop + Math.max(8, header !== undefined ? header - crect.top + 8 : 8);
    const shownBottom = container.scrollTop + container.clientHeight - 8;
    let top = Math.max(beside ? b.yTop : wordsBottom + 8, cardsBottom + 8);
    if (beside && cardsBottom === -Infinity && top + h > shownBottom) top = Math.max(shownTop, shownBottom - h);
    el.style.left = `${x}px`;
    el.style.top = `${top}px`;
    // Opened, or its edit landed: the box's foot comes into view.
    if (barRevealRef.current) {
      barRevealRef.current = false;
      const over = top + h - shownBottom;
      if (over > 0) container.scrollBy({ top: over, behavior: "smooth" });
    }
  }
  const placeBarRef = useRef(placeBar);
  placeBarRef.current = placeBar;
  const barOpenKey = bar && !bar.away ? bar.key : null;
  useLayoutEffect(() => {
    if (!barOpenKey) return;
    const editor = barRef.current?.figure ? null : pageEditorIn(containerRef.current);
    barWordsToRef.current = barRef.current?.wordsTo ?? null;
    barRevealRef.current = true;
    let raf = 0;
    // After the layer has placed its cards (a frame after the edit).
    const later = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => placeBarRef.current())));
    };
    type Edit = { docChanged: boolean; mapping: { map: (pos: number, assoc?: number) => number } };
    const onTransaction = ({ transaction }: { transaction: Edit }) => {
      const to = barWordsToRef.current;
      if (to !== null && transaction.docChanged) barWordsToRef.current = transaction.mapping.map(to, -1);
      later();
    };
    editor?.on("transaction", onTransaction);
    const resize = new ResizeObserver(later);
    if (barBoxRef.current) resize.observe(barBoxRef.current);
    if (editor) resize.observe(editor.view.dom);
    window.addEventListener("resize", later);
    placeBarRef.current();
    return () => {
      cancelAnimationFrame(raf);
      editor?.off("transaction", onTransaction);
      resize.disconnect();
      window.removeEventListener("resize", later);
    };
  }, [barOpenKey]);
  const barLanded = bar ? barRunKey(bar) : null;
  useLayoutEffect(() => {
    if (!barOpenKey) return;
    if (barLanded) barRevealRef.current = true;
    placeBarRef.current();
  }, [barOpenKey, barLanded, docsShift]);

  // A press anywhere but the bar closes it.
  const barOpen = bar !== null && !bar.away;
  useEffect(() => {
    if (!barOpen) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-assistant-bar]")) return;
      setBar(leftBar);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [barOpen]);

  // One assistant turn: command + history → reply text. Plans route through the
  // plan card, and the chat narrates it.
  async function assistantTurn(
    command: string,
    anchor: Anchor | null,
    history: ChatMessage[],
    conversationNoteId: string | null,
    signal?: AbortSignal,
    // A tool conversation (SPEC.md §21): the turn continues from the tool's
    // annotation; the server takes the selection and the turns from it.
    toolNoteId?: string,
    // A side chat (SPEC.md §7): the conversation it branched from and the
    // quote it started on. Its turns persist on a note of its own.
    sideChat?: { of: string; quote: string },
    // A command chip (SPEC.md §29): the act route runs it with no chat model.
    suggestCommand?: SuggestCommand,
    // A follow-up's suggestions take the place of these, still pending.
    replacing?: readonly string[],
  ): Promise<{ reply: string; noteId: string | null; suggestKey?: string }> {
    // A figure with no words (an image) has no quote to anchor to: the
    // request names it by its block id (SPEC.md §7, words from a figure).
    const figureOnly = anchor && !toolNoteId && !anchor.quotedText ? anchor.blockId : undefined;
    const res = await aiFetch("/api/assistant/act", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        notebookId,
        documentId,
        command,
        anchor: anchor && !toolNoteId && !figureOnly ? anchorBody(anchor) : undefined,
        ...(anchor && !toolNoteId && !figureOnly ? segmentsBody(anchor) : {}),
        figureBlockId: figureOnly,
        history: history.slice(-12).map(({ role, content }) => ({ role, content })),
        conversationNoteId: conversationNoteId ?? undefined,
        toolNoteId,
        sideChatOf: sideChat?.of,
        sideChatQuote: sideChat?.quote,
        suggestCommand,
        thinking,
        web,
      }),
    });
    const plan = (await res.json().catch(() => null)) as
      | (AssistantPlan & { suggestions?: SuggestResult; error?: string })
      | null;
    if (!res.ok || !plan)
      throw new Error(plan?.error ?? noReason(res, t));
    const parts: string[] = [];
    if (plan.reply) parts.push(plan.reply);
    // Words for under a figure wait there as the assistant's suggestion.
    const actions = offerFigureSuggestions(plan.actions);
    if (actions.length < plan.actions.length) parts.push(t("reader.figureSuggestionOffered"));
    if (actions.length > 0) {
      const n = actions.length;
      // Every plan waits for approval (SPEC.md §1: nothing applies unaccepted).
      const planThread = toolNoteId ?? plan.conversationNoteId ?? conversationNoteId;
      parkPlan(planThread);
      parkedPlansRef.current.delete(planThread ?? "");
      setAiPlan({ ...plan, actions });
      setPlanChecked(new Set(actions.map((_, i) => i)));
      setPlanFrom(toolNoteId ? "tool" : "chat");
      setPlanNoteId(planThread);
      // The plan under the answer and its Apply say the count; a plan with
      // no reply says it in the turn.
      if (!plan.reply) parts.push(t("assistant.proposedActions", { n, s: plural(n) }));
    }
    // The assistant's suggestions land in the text: pending by construction
    // until an editor accepts them.
    const suggestKey = plan.suggestions
      ? await landSuggestions(plan.suggestions, anchor ? `${command}\n\n${passageText(anchor)}` : command, replacing)
      : undefined;
    if (suggestKey && anchor) collapseSelectionAfterLanding(suggestKey);
    // An action the plan dropped says why, under the reply too: the plan
    // card shows the warnings only when it has actions.
    if (!plan.suggestions && actions.length === 0 && parts.length > 0) parts.push(...plan.warnings);
    if (parts.length === 0) parts.push(plan.suggestions?.summary || (plan.warnings[0] ?? t("reader.noActions")));
    // The anchored conversation persisted server-side; refresh paints its mark.
    if (plan.conversationNoteId) router.refresh();
    return { reply: parts.join("\n\n"), noteId: plan.conversationNoteId ?? null, suggestKey };
  }

  // The assistant's suggestions (SPEC.md §29): every command's run, by key.
  // The rows under its turn (suggestion-row.tsx) read what publishRun gives
  // them; the count follows the text as anyone accepts or rejects one.
  const suggestRunsRef = useRef(new Map<string, SuggestionRun>());
  const suggestWatchRef = useRef<{ editor: Editor; off: () => void } | null>(null);
  // Once this reader closes, its runs keep their count and lose their buttons.
  const readerClosedRef = useRef(false);

  function publishRun(key: string) {
    const run = suggestRunsRef.current.get(key);
    if (!run) return;
    publishSuggestRun(key, {
      running: run.running,
      count: run.count,
      skipped: [...run.skipped],
      notes: [...run.notes],
      summary: run.summary,
      rating: {
        input: run.input,
        output: `${run.summary}\n\n${JSON.stringify(run.ops)}`.slice(0, 12_000),
        notebookId,
        documentId,
      },
      act: readerClosedRef.current
        ? undefined
        : { stop: () => run.controller?.abort(), review: () => reviewRun(run), settle: (accept) => void settleRun(run, accept) },
    });
  }

  function startRun(key: string, input: string, controller: AbortController | null): SuggestionRun {
    const run: SuggestionRun = { input, ops: [], ids: [], count: 0, skipped: [], notes: [], summary: "", running: true, controller };
    suggestRunsRef.current.set(key, run);
    publishRun(key);
    return run;
  }

  // Ops land as the assistant's suggestions, authored for this reader (the
  // page switches Viewing mode to Editing to show them).
  async function landOps(key: string, ops: ResolvedOp[], warnings: string[], replacing: readonly string[] = []) {
    const run = suggestRunsRef.current.get(key);
    if (!run) return;
    run.skipped.push(...warnings);
    // No page to land on: the row says so, never "No suggestions".
    const closed = () => {
      if (ops.length > 0 && !run.notes.includes(t("docsSuggest.pageClosed"))) run.notes.push(t("docsSuggest.pageClosed"));
      publishRun(key);
    };
    const editor = pageEditorIn(containerRef.current);
    if (!editor) return closed();
    // An import another account's project holds too takes no edits: nothing
    // lands, and the row says why.
    const shared = t("api.importShared");
    if (richTextRef.current?.imported?.shared) {
      if (ops.length > 0 && !run.notes.includes(shared)) run.notes.push(shared);
    } else if (ops.length > 0) {
      const code = await suggestCode();
      if (editor.isDestroyed) return closed();
      const landed = code.applyAssistantOps(editor, ops, assistantAuthor(myId), replacing);
      run.ops.push(...ops);
      run.ids.push(...landed.ids);
      // The page's own skips read as the server's: the words changed, or hold an object.
      for (const { i, reason } of landed.skipped) {
        const why = ops.find((op) => op.i === i)?.why ?? "";
        run.skipped.push(
          t(
            reason === "object"
              ? "docsSuggest.skipObject"
              : reason === "overlap"
                ? "api.suggestSkipOverlap"
                : reason === "notText"
                  ? "api.suggestSkipNotText"
                  : "docsSuggest.skipChanged",
            { why },
          ),
        );
      }
      watchRuns(editor, code.readSuggestions);
      run.count = countRun(run, code.readSuggestions(editor.state.doc));
    }
    publishRun(key);
  }

  // One answer's suggestions from the act route: a chip, or a typed command
  // the assistant turned into suggestions.
  async function landSuggestions(result: SuggestResult, input: string, replacing?: readonly string[]): Promise<string> {
    const key = queuedKey();
    const run = startRun(key, input, null);
    run.summary = result.summary;
    await landOps(key, result.ops, result.warnings, replacing);
    run.running = false;
    publishRun(key);
    openReview(run);
    return key;
  }

  // A command on selected words landed suggestions in the page editor: the
  // selection collapses to its end. The reader picked the passage to have it
  // changed, not to keep it selected, and the moment the page takes the focus
  // back a long passage drawn blue over the suggestions in the assistant's
  // color is a block of color over the very words to review. The caret lands
  // after the passage, where the page's own commands leave it; the page is
  // not focused, so nothing scrolls. A plain answer lands no suggestion and
  // moves nothing; the panel's command over the document (suggestDocument)
  // runs on no selection and never comes here.
  function collapseSelectionAfterLanding(key: string) {
    const run = suggestRunsRef.current.get(key);
    const editor = pageEditorIn(containerRef.current);
    if (!run || run.ids.length === 0 || !editor || editor.isDestroyed) return;
    const { selection } = editor.state;
    if (selection.empty) return;
    editor.commands.setTextSelection(selection.to);
  }

  function countRun(run: SuggestionRun, present: readonly { id: string }[]): number {
    const ids = new Set(present.map((s) => s.id));
    return run.ids.filter((id) => ids.has(id)).length;
  }

  // While runs are held, every change of the text recounts them.
  function watchRuns(editor: Editor, read: (doc: Editor["state"]["doc"]) => readonly { id: string }[]) {
    if (suggestWatchRef.current?.editor === editor) return;
    suggestWatchRef.current?.off();
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return;
      const present = read(editor.state.doc);
      for (const [key, run] of suggestRunsRef.current) {
        const count = countRun(run, present);
        if (count === run.count) continue;
        run.count = count;
        publishRun(key);
      }
    };
    editor.on("transaction", onTransaction);
    suggestWatchRef.current = { editor, off: () => editor.off("transaction", onTransaction) };
  }

  // Review suggested edits over this command's suggestions, the first one selected.
  function reviewRun(run: SuggestionRun) {
    pageEditorIn(containerRef.current)?.view.dom.dispatchEvent(
      new CustomEvent("docs:review-suggestions", {
        detail: { ids: run.ids, summary: run.summary, skipped: [...run.skipped, ...run.notes], assistant: true },
      }),
    );
  }

  // The assistant's suggestions landed: the page's review box opens on them
  // (components/docs/suggest/review.tsx), so the reader sees each change and
  // accepts or rejects it, and reads why a change did not land. A run that
  // landed nothing and skipped nothing opens no box.
  function openReview(run: SuggestionRun) {
    if (readerClosedRef.current || (run.ids.length === 0 && run.skipped.length === 0 && run.notes.length === 0)) return;
    reviewRun(run);
  }

  // Accept all or Reject all of this command: one undo step.
  async function settleRun(run: SuggestionRun, accept: boolean) {
    const editor = pageEditorIn(containerRef.current);
    if (!editor) return;
    const { settleSuggestions } = await suggestCode();
    settleSuggestions(editor, accept, run.ids);
  }

  // The panel's command over this document (SPEC.md §29): the suggest route
  // answers one window at a time, and each window's ops land as it arrives.
  // Stop keeps what landed; another document opening stops the run.
  async function suggestDocument(request: SuggestRequest) {
    const controller = new AbortController();
    const run = startRun(request.key, `${request.command}\n\n${request.instruction}`, controller);
    // An import another account's project holds too takes no edits.
    if (richTextRef.current?.imported?.shared) {
      run.notes.push(t("api.importShared"));
      run.running = false;
      run.controller = null;
      publishRun(request.key);
      return;
    }
    try {
      await flushEditRef.current?.();
      const caret = pageEditorIn(containerRef.current)?.state.selection.$from.parent.attrs.blockId;
      const res = await aiFetch(`/api/documents/${documentId}/suggest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          notebookId,
          command: request.command,
          instruction: request.instruction,
          blockIds: request.blockIds,
          sections: request.sections,
          reorder: request.reorder,
          caretBlockId: typeof caret === "string" && caret ? caret : undefined,
          material: request.material,
          history: request.history,
          thinking,
        }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(json?.error ?? noReason(res, t));
      }
      // The stream ends with done or an error; an end with neither (the
      // connection cut, the server stopped) says so.
      let ended = false;
      for await (const event of readNdjson<SuggestEvent>(res)) {
        if ("ops" in event) {
          // The windows' summaries until the run's own: a stopped run keeps them.
          if (event.ops.length > 0) run.summary = [run.summary, event.summary].filter(Boolean).join(" ");
          // One window that fails to land leaves the next windows to land.
          try {
            await landOps(request.key, event.ops, event.warnings);
          } catch (err) {
            console.error("[suggest] a window did not land:", err);
            run.notes.push(t("assistant.failedServer"));
          }
        } else if ("done" in event) {
          ended = true;
          run.summary = event.summary;
          run.notes.push(...event.warnings);
        } else if ("error" in event) {
          if (!("window" in event)) ended = true;
          run.notes.push(event.error);
        }
      }
      if (!ended && !controller.signal.aborted) run.notes.push(t("docsSuggest.streamEnded"));
    } catch (err) {
      if (!controller.signal.aborted) run.notes.push(failureLine(err, t));
    } finally {
      run.running = false;
      run.controller = null;
      publishRun(request.key);
      openReview(run);
    }
  }
  const suggestDocumentRef = useRef(suggestDocument);
  suggestDocumentRef.current = suggestDocument;
  useEffect(() => {
    const onSuggest = (e: Event) => {
      const request = (e as CustomEvent<SuggestRequest>).detail;
      if (request.documentId !== documentId || !richTextRef.current) return;
      // One pane takes the command: a split view may show this document twice.
      e.stopImmediatePropagation();
      void suggestDocumentRef.current(request);
    };
    window.addEventListener(SUGGEST_EVENT, onSuggest);
    return () => window.removeEventListener(SUGGEST_EVENT, onSuggest);
  }, [documentId]);
  // The reader closes: every run stops, and keeps what landed.
  useEffect(() => {
    readerClosedRef.current = false;
    const runs = suggestRunsRef.current;
    return () => {
      readerClosedRef.current = true;
      suggestWatchRef.current?.off();
      suggestWatchRef.current = null;
      for (const [key, run] of runs) {
        run.controller?.abort();
        run.running = false;
        publishRun(key);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The side chat on screen in the card, and the note the open thread saves
  // on: what a comment is written under.
  // The queues drain one message per finished answer, in order — after a
  // Stop too: a queued message was sent to go out next (SPEC.md §7).
  const chatQueueHead = assistantChat && !assistantChat.busy ? (assistantChat.queue?.[0] ?? null) : null;
  useEffect(() => {
    if (chatQueueHead) void sendChatMessage(chatQueueHead);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatQueueHead]);
  const explainQueueHead = bubble && !bubble.busy && !bubble.streaming ? (bubble.queue[0] ?? null) : null;
  useEffect(() => {
    if (explainQueueHead) void sendToolMessage("explain", explainQueueHead);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explainQueueHead]);
  const simplifyQueueHead = simplifyCard && !simplifyCard.busy && !simplifyCard.streaming ? (simplifyCard.queue[0] ?? null) : null;
  useEffect(() => {
    if (simplifyQueueHead) void sendToolMessage("simplify", simplifyQueueHead);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simplifyQueueHead]);
  const removeQueuedChat = (key: string) =>
    setAssistantChat((c) => (c ? { ...c, queue: (c.queue ?? []).filter((q) => q.key !== key) } : c));
  const removeQueuedTool = (kind: "explain" | "simplify", key: string) =>
    setToolChat(kind, (c) => ({ queue: c.queue.filter((q) => q.key !== key) }));

  const chatOpenSide = assistantChat?.openKey
    ? ((assistantChat.sideChats ?? []).find((s) => s.key === assistantChat.openKey) ?? null)
    : null;
  const chatNoteId = chatOpenSide ? chatOpenSide.noteId : (assistantChat?.noteId ?? null);
  // The thread on screen has a plan waiting: it comes back, and the plan it
  // replaces waits under its own thread (TOOL13-03).
  useEffect(() => {
    if (!chatNoteId || (aiPlan && planNoteId === chatNoteId)) return;
    const parked = parkedPlansRef.current.get(chatNoteId);
    if (!parked) return;
    parkedPlansRef.current.delete(chatNoteId);
    parkPlan(chatNoteId);
    setAiPlan(parked.plan);
    setPlanChecked(parked.checked);
    setPlanFrom(parked.from);
    setPlanNoteId(chatNoteId);
  }, [chatNoteId, aiPlan, planNoteId]);
  // A comment on an answer keeps its draft by the thread's note and the quote.
  const chatCommentKey = chatNoteId && chatCommentQuote ? cardCommentKey(chatNoteId, chatCommentQuote) : null;
  // The comment box closes with its card; its words wait in the draft for
  // the same words of the answer.
  if (assistantChat === null && chatCommentQuote !== null) setChatCommentQuote(null);

  // A conversation reopened from its mark brings its side chats with it.
  useEffect(() => {
    const noteId = assistantChat?.noteId ?? null;
    if (!noteId || sideChatsLoadedFor.current === noteId) return;
    sideChatsLoadedFor.current = noteId;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/assistant/conversation?noteId=${encodeURIComponent(noteId)}`);
        const json = (await res.json().catch(() => null)) as {
          sideChats?: { id: string; quote: string; turns: ChatMessage[] }[];
        } | null;
        if (cancelled || !res.ok || !json?.sideChats) return;
        const loaded: ReaderSideChat[] = json.sideChats.map((s) => ({
          key: s.id,
          noteId: s.id,
          quote: s.quote,
          messages: s.turns,
        }));
        setAssistantChat((c) => {
          if (!c || c.noteId !== noteId) return c;
          // A side chat started in this card and not yet saved keeps its place.
          const unsaved = (c.sideChats ?? []).filter((s) => !s.noteId);
          return { ...c, sideChats: [...loaded, ...unsaved] };
        });
      } catch {
        // Offline: the conversation reads the same, with no side chats listed.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [assistantChat?.noteId]);

  // The comments on the open thread's answers, counted for the line that
  // leads to them in the Annotations tab.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!chatNoteId) {
        setChatComments([]);
        return;
      }
      try {
        const res = await fetch(`/api/replies?noteId=${encodeURIComponent(chatNoteId)}`);
        const json = (await res.json().catch(() => null)) as {
          replies?: AnswerComment[];
        } | null;
        if (cancelled || !res.ok || !json) return;
        setChatComments(shownComments(json.replies ?? []));
      } catch {
        // Offline: the thread reads the same, with no comments under it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chatNoteId]);

  // The selection's three actions in the card, the panel's three.
  // The browser's own selection goes — the box that opens takes focus — and
  // the words stay marked by the tint until the reader is done with them.
  function takeAnswerSelection(): string {
    return holdAnswerSelection();
  }
  // The quote goes, and the words it marked stop being marked.
  function dropChatQuote() {
    setAssistantChat((c) => (c ? { ...c, quote: null } : c));
    clearAnswerSelection();
  }
  function startChatSideChat() {
    const text = takeAnswerSelection();
    if (!text || !assistantChat?.noteId) return;
    const key = `side-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setAssistantChat((c) =>
      c
        ? {
            ...switchThread(
              { ...c, sideChats: [...(c.sideChats ?? []), { key, noteId: null, quote: text, messages: [] }] },
              key,
            ),
            quote: text,
          }
        : c,
    );
    setChatCommentQuote(null);
    setChatFocusTick((n) => n + 1);
  }
  function askAboutThisInChat() {
    const text = takeAnswerSelection();
    if (!text) return;
    setAssistantChat((c) => (c ? { ...c, quote: text } : c));
    setChatCommentQuote(null);
    setChatFocusTick((n) => n + 1);
  }
  function openChatComment() {
    const text = takeAnswerSelection();
    if (!text || !chatNoteId) return;
    setChatCommentQuote(text);
  }
  async function postChatComment(text: string) {
    if (!chatNoteId || chatCommentBusy) return;
    setChatCommentBusy(true);
    try {
      const res = await fetch("/api/replies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId: chatNoteId, content: quoteMessage(chatCommentQuote ?? "", text) }),
      });
      const json = (await res.json().catch(() => null)) as (AnswerComment & { error?: string }) | null;
      if (!res.ok || !json?.id) throw callFailure(res, json, t("common.notSaved"));
      // Posted: the comment's draft is done.
      setCardDraft(cardCommentKey(chatNoteId, chatCommentQuote ?? ""), null);
      setChatComments((list) => [...list, json]);
      setChatCommentQuote(null);
      clearAnswerSelection();
      // The Annotations tab lists the comment under the conversation.
      router.refresh();
    } catch (err) {
      showError(callLine(err, t("common.notSaved")));
    } finally {
      setChatCommentBusy(false);
    }
  }
  // A message of the assistant card that did not go (a failed request, Stop,
  // offline): its words go back to the box of the thread it was sent in, with
  // the reason under the box; with the card closed, to the thread's draft
  // (rule zero: typed words are kept until the server has them).
  function returnChatWords(
    sentFrom: { noteId: string | null; openKey: string | null; sideNoteId: string | null },
    text: string,
    typed: string,
    quote: string | null,
    error: string | null,
  ) {
    const open = assistantChatRef.current;
    const sameCard =
      open !== null &&
      (open.noteId === sentFrom.noteId || (sentFrom.noteId === null && open.anchor !== null)) &&
      (sentFrom.openKey === null || (open.sideChats ?? []).some((s) => s.key === sentFrom.openKey));
    if (!sameCard) {
      const key = sentFrom.openKey ? sentFrom.sideNoteId : sentFrom.noteId;
      if (key) returnToCardDraft(key, text);
      return;
    }
    setAssistantChat((c) => {
      if (!c) return c;
      const key = sentFrom.openKey;
      const unsent: AssistantChat = key
        ? {
            ...c,
            sideChats: (c.sideChats ?? []).map((s) => (s.key === key ? { ...s, messages: withoutSent(s.messages, text) } : s)),
          }
        : { ...c, messages: withoutSent(c.messages, text) };
      const back = { ...unsent, busy: false };
      // The thread on screen takes the words (and the quote they were on);
      // another thread keeps them for when it opens.
      if ((c.openKey ?? null) === key) {
        return { ...back, input: joinWords(typed, c.input), quote: quote ?? c.quote ?? null, sendError: error };
      }
      return { ...back, inputs: { ...c.inputs, [key ?? ""]: joinWords(text, c.inputs?.[key ?? ""] ?? "") } };
    });
  }

  async function sendChatMessage(queued?: QueuedText & { openKey: string | null }, typedNow?: string) {
    const chat = assistantChat;
    // typedNow: the box's words as the press found them (kept-field.tsx).
    const typed = queued ? queued.content : (typedNow ?? chat?.input)?.trim();
    if (!chat || !typed) return;
    // While an answer runs the message queues (SPEC.md §7); a queued message
    // sends once the answer lands, into the thread it was queued for.
    if (chat.busy && !queued) {
      const content = chat.quote ? quoteMessage(chat.quote, typed) : typed;
      if (chat.quote) clearAnswerSelection();
      setAssistantChat((c) =>
        c
          ? {
              ...c,
              input: "",
              quote: null,
              sendError: null,
              queue: [...(c.queue ?? []), { key: queuedKey(), content, openKey: c.openKey ?? null }],
            }
          : c,
      );
      return;
    }
    if (chat.busy) return;
    // Offline nothing goes: the words stay in the box, and the box says why
    // (SPEC.md §17). A queued message comes back to its thread's box.
    if (isOffline()) {
      const offline = t("common.offlineAi");
      if (queued) {
        setAssistantChat((c) => (c ? { ...c, queue: (c.queue ?? []).filter((q) => q.key !== queued.key) } : c));
        returnChatWords(
          { noteId: chat.noteId, openKey: queued.openKey, sideNoteId: (chat.sideChats ?? []).find((s) => s.key === queued.openKey)?.noteId ?? null },
          queued.content,
          queued.content,
          null,
          offline,
        );
      } else setAssistantChat((c) => (c ? { ...c, sendError: offline } : c));
      return;
    }
    // The quote the reader took from an answer rides in the message.
    const text = queued ? queued.content : chat.quote ? quoteMessage(chat.quote, typed) : typed;
    const openKey = queued ? queued.openKey : (chat.openKey ?? null);
    const open = openKey ? (chat.sideChats ?? []).find((s) => s.key === openKey) ?? null : null;
    if (openKey && !open) return;
    const history = open ? open.messages : chat.messages;
    // A side chat needs the conversation it branched from; without a saved
    // note there is nothing to branch from.
    if (open && !chat.noteId) return;
    if (chat.quote && !queued) clearAnswerSelection();
    const queue = queued ? (chat.queue ?? []).filter((q) => q.key !== queued.key) : chat.queue;
    const pushUser = (c: AssistantChat): AssistantChat =>
      open
        ? {
            ...c,
            ...(queued ? { queue } : { input: "", quote: null }),
            busy: true,
            sendError: null,
            sideChats: (c.sideChats ?? []).map((s) =>
              s.key === open.key ? { ...s, messages: [...s.messages, { role: "user", content: text }] } : s,
            ),
          }
        : {
            ...c,
            ...(queued ? { queue } : { input: "", quote: null }),
            busy: true,
            sendError: null,
            messages: [...c.messages, { role: "user", content: text }],
          };
    setAssistantChat((c) => (c ? pushUser(c) : c));
    const controller = new AbortController();
    chatAbortRef.current = controller;
    // A follow-up's suggestions take the place of the thread's pending ones.
    const pending = history.findLast((m) => m.suggestKey)?.suggestKey;
    try {
      const turn = await assistantTurn(
        text,
        chat.anchor,
        history,
        open ? open.noteId : chat.noteId,
        controller.signal,
        undefined,
        open && chat.noteId ? { of: chat.noteId, quote: open.quote } : undefined,
        undefined,
        pending ? suggestRunsRef.current.get(pending)?.ids : undefined,
      );
      if (turn.noteId && chat.anchor && !open) addLocalAnchor(chat.anchor, "assistant");
      setAssistantChat((c) => {
        if (!c) return c;
        if (open) {
          return {
            ...c,
            busy: false,
            sideChats: (c.sideChats ?? []).map((s) =>
              s.key === open.key
                ? {
                    ...s,
                    noteId: turn.noteId ?? s.noteId,
                    messages: [...s.messages, { role: "assistant", content: turn.reply, suggestKey: turn.suggestKey }],
                  }
                : s,
            ),
          };
        }
        return {
          ...c,
          busy: false,
          noteId: turn.noteId ?? c.noteId,
          messages: [...c.messages, { role: "assistant", content: turn.reply, suggestKey: turn.suggestKey }],
        };
      });
    } catch (err) {
      // Stopped or failed: nothing was stored, so the words go back to the
      // box (Stop says nothing more; a failure says why).
      const message = controller.signal.aborted ? null : failureLine(err, t);
      returnChatWords(
        { noteId: chat.noteId, openKey, sideNoteId: open?.noteId ?? null },
        text,
        queued ? text : typed,
        queued ? null : (chat.quote ?? null),
        message,
      );
    } finally {
      if (chatAbortRef.current === controller) chatAbortRef.current = null;
    }
  }

  // A tool conversation (SPEC.md §21): Continue opens the box at the bottom
  // of the Explain, Analyze, Visualize, or Simplify card; the card becomes
  // Explain+ (Simplify+, …) and every turn goes deeper on the output. The
  // turns persist on the tool's annotation, so the card reopens with them
  // and the mark's symbol gains its plus.
  // The turns sent this session, by the tool annotation's note id: what a
  // reopened card shows until the refresh delivers the server's copy.
  const toolConversationsRef = useRef<Record<string, ChatTurn[]>>({});
  // noteId: change the card only while it shows that annotation; a card
  // reopened on other words since is another conversation.
  function setToolChat(
    kind: "explain" | "simplify",
    update: (c: ToolChat) => Partial<ToolChat>,
    noteId?: string,
  ) {
    const mine = (c: { noteId: string | null }) => noteId === undefined || c.noteId === noteId;
    if (kind === "explain") setBubble((b) => (b && mine(b) ? { ...b, ...update(b) } : b));
    else setSimplifyCard((c) => (c && mine(c) ? { ...c, ...update(c) } : c));
  }
  // A message that did not go (a failed request, Stop, offline): its words
  // go back to the box of the card it was sent from, with the reason under
  // the box; with that card closed, to the card's draft, which its mark
  // opens with (rule zero: typed words are kept until the server has them).
  function returnToolWords(kind: "explain" | "simplify", noteId: string, text: string, error: string | null) {
    const open = kind === "explain" ? bubbleRef.current : simplifyCardRef.current;
    if (open?.noteId !== noteId) {
      returnToCardDraft(noteId, text);
      return;
    }
    setToolChat(
      kind,
      (c) => ({
        busy: false,
        sendError: error,
        conversation: withoutSent(c.conversation, text),
        input: joinWords(text, c.input),
      }),
      noteId,
    );
  }
  // Continuing a tool's output into a conversation is Unitos Ultra (TIERS.md):
  // the button and the box are offered to every account, and a non-Ultra
  // press answers with the plain Ultra message, like Visualize.
  function openToolChat(kind: "explain" | "simplify") {
    if (!ultra) {
      showToast(t("reader.continueNeedsUltra"), plansAction);
      return;
    }
    setToolChat(kind, () => ({ chatOpen: true }));
  }
  function stopToolChat(kind: "explain" | "simplify") {
    toolChatAbortRef.current[kind]?.abort();
    toolChatAbortRef.current[kind] = null;
    setToolChat(kind, () => ({ busy: false }));
  }
  async function sendToolMessage(kind: "explain" | "simplify", queued?: QueuedText, typedNow?: string) {
    if (!ultra) {
      showToast(t("reader.continueNeedsUltra"), plansAction);
      return;
    }
    const card = kind === "explain" ? bubble : simplifyCard;
    // typedNow: the box's words as the press found them (kept-field.tsx).
    const text = queued ? queued.content : (typedNow ?? card?.input)?.trim();
    if (!card || !text || !card.noteId) return;
    const noteId = card.noteId;
    // While a turn runs the message queues (SPEC.md §7).
    if ((card.busy || card.streaming) && !queued) {
      setToolChat(kind, (c) => ({ input: "", sendError: null, queue: [...c.queue, { key: queuedKey(), content: text }] }), noteId);
      return;
    }
    if (card.busy || card.streaming) return;
    // Offline nothing goes: the words stay in the box, and the box says why
    // (SPEC.md §17). A queued message waits in the queue.
    if (isOffline()) {
      if (queued) {
        setToolChat(kind, (c) => ({ queue: c.queue.filter((q) => q.key !== queued.key), input: joinWords(text, c.input), sendError: t("common.offlineAi") }), noteId);
      } else setToolChat(kind, () => ({ sendError: t("common.offlineAi") }), noteId);
      return;
    }
    const history = card.conversation;
    setToolChat(
      kind,
      (c) => ({
        ...(queued ? { queue: c.queue.filter((q) => q.key !== queued.key) } : { input: "" }),
        busy: true,
        chatOpen: true,
        sendError: null,
        conversation: [...c.conversation, { role: "user", content: text }],
      }),
      noteId,
    );
    const controller = new AbortController();
    toolChatAbortRef.current[kind] = controller;
    try {
      const turn = await assistantTurn(text, card.anchor, history, null, controller.signal, noteId);
      // The turn is stored on the annotation; the card shows it if open.
      toolConversationsRef.current[noteId] = [
        ...history,
        { role: "user", content: text },
        { role: "assistant", content: turn.reply },
      ];
      setToolChat(
        kind,
        (c) => {
          const conversation: ChatTurn[] = [...c.conversation, { role: "assistant", content: turn.reply }];
          toolConversationsRef.current[noteId] = conversation;
          return { busy: false, conversation };
        },
        noteId,
      );
    } catch (err) {
      // Stopped or failed: nothing was stored, so the words go back to the
      // box (Stop says nothing more; a failure says why).
      const message = controller.signal.aborted ? null : failureLine(err, t);
      returnToolWords(kind, noteId, text, message);
    } finally {
      if (toolChatAbortRef.current[kind] === controller) toolChatAbortRef.current[kind] = null;
    }
  }

  // How long the Undo toast stays after the plan's actions run: the notes'
  // Undo pill's 12 s, one Undo time everywhere.
  const UNDO_MS = 12000;

  // Every applied action records the request that takes it back; Undo runs
  // them newest first. A block's text and kind come from the article as it
  // is now; the rest from the ids the write routes return.
  async function executePlan(actions: AssistantAction[], warnings: string[] = []): Promise<boolean> {
    // The routes edit what is stored: typing on screen is saved first.
    await flushEditRef.current?.();
    const sectionIdByTitle = new Map(
      sectionChoices.map((c) => [c.label.toLowerCase(), c.id] as const),
    );
    const undo: { description: string; run: () => Promise<unknown> }[] = [];
    let applied = 0;
    const failed: string[] = [];
    // The titles of the documents the plan made, for the toast.
    const madeDocuments: string[] = [];
    // A block as the plan's earlier actions left it: the routes answer with it.
    const changed = new Map<string, BlockData>();
    const current = (id: string) => changed.get(id) ?? blocks.find((b) => b.id === id);
    // New blocks after one block land in the plan's order: each after the one before.
    const lastInserted = new Map<string, string>();
    for (const action of actions) {
      try {
        switch (action.type) {
          case "add_section": {
            const created = await api<{ id: string }>("/api/sections", "POST", {
              notebookId,
              title: action.title,
              parentId: null,
            });
            sectionIdByTitle.set(action.title.toLowerCase(), created.id);
            undo.push({ description: action.description, run: () => api(`/api/sections/${created.id}`, "DELETE") });
            break;
          }
          case "edit_block": {
            const before = current(action.blockId)?.text ?? null;
            const saved = await api<BlockData>(`/api/blocks/${action.blockId}`, "PATCH", { text: action.newText });
            changed.set(action.blockId, saved);
            if (before !== null) {
              undo.push({
                description: action.description,
                run: () => api(`/api/blocks/${action.blockId}`, "PATCH", { text: before }),
              });
            }
            break;
          }
          case "insert_paragraph": {
            const place = action.afterBlockId ?? "";
            const created = await api<{ id: string }>("/api/blocks", "POST", {
              documentId,
              afterBlockId: lastInserted.get(place) ?? action.afterBlockId,
              text: action.text,
              ...(action.kind ? { kind: action.kind } : {}),
            });
            lastInserted.set(place, created.id);
            undo.push({ description: action.description, run: () => api(`/api/blocks/${created.id}`, "DELETE") });
            break;
          }
          case "move_block": {
            // The answer names the block it stood after: Undo moves it back.
            const moved = await api<{ previousAfterBlockId: string | null }>(`/api/blocks/${action.blockId}/move`, "POST", {
              afterBlockId: action.afterBlockId,
            });
            undo.push({
              description: action.description,
              run: () => api(`/api/blocks/${action.blockId}/move`, "POST", { afterBlockId: moved.previousAfterBlockId }),
            });
            break;
          }
          case "remove_block": {
            const removed = await api<{ editId: string }>(`/api/blocks/${action.blockId}`, "DELETE");
            undo.push({
              description: action.description,
              run: () => api("/api/blocks/restore", "POST", { editId: removed.editId }),
            });
            break;
          }
          case "highlight": {
            const note = await api<{ id: string }>("/api/annotations", "POST", {
              notebookId,
              documentId,
              anchor: action.anchor,
              color: action.color,
              comment: action.comment,
            });
            undo.push({ description: action.description, run: () => api(`/api/notes/${note.id}`, "DELETE") });
            break;
          }
          case "comment": {
            const note = await api<{ id: string }>("/api/annotations", "POST", {
              notebookId,
              documentId,
              anchor: action.anchor,
              comment: action.comment,
            });
            undo.push({ description: action.description, run: () => api(`/api/notes/${note.id}`, "DELETE") });
            break;
          }
          case "add_note": {
            let sectionId =
              action.sectionId ??
              (action.sectionTitle
                ? sectionIdByTitle.get(action.sectionTitle.toLowerCase())
                : undefined);
            if (!sectionId) {
              const title = action.sectionTitle ?? t("reader.defaultSectionTitle");
              const created = await api<{ id: string }>("/api/sections", "POST", {
                notebookId,
                title,
                parentId: null,
              });
              sectionId = created.id;
              sectionIdByTitle.set(title.toLowerCase(), created.id);
              undo.push({ description: action.description, run: () => api(`/api/sections/${created.id}`, "DELETE") });
            }
            // Assistant notes carry their authorship. The plan was approved,
            // so the note lands accepted (SPEC.md §1).
            // A note that draws on several blocks sends every passage as a
            // segment, the source first: each becomes a source of the note.
            const segments = action.source && action.moreSources?.length
              ? [action.source, ...action.moreSources].map((a) => ({ blockId: a.blockId, startOffset: a.startOffset, endOffset: a.endOffset, quotedText: a.quotedText, prefix: a.prefix, suffix: a.suffix }))
              : undefined;
            const note = await api<{ id: string }>("/api/notes", "POST", {
              sectionId,
              content: action.content,
              source: action.source,
              ...(segments ? { segments } : {}),
              origin: "assistant",
              pending: false,
            });
            undo.push({ description: action.description, run: () => api(`/api/notes/${note.id}`, "DELETE") });
            break;
          }
          case "link": {
            if (action.href !== undefined) {
              // A web address on the words: the answer names the address
              // they had before, and Undo puts it back ("" takes it off).
              const range = { startOffset: action.anchor.startOffset, endOffset: action.anchor.endOffset };
              const linked = await api<{ previous: string | null }>(`/api/blocks/${action.anchor.blockId}/link`, "POST", {
                ...range,
                href: action.href,
              });
              undo.push({
                description: action.description,
                run: () => api(`/api/blocks/${action.anchor.blockId}/link`, "POST", { ...range, href: linked.previous ?? "" }),
              });
              break;
            }
            const link = await api<{ id: string }>("/api/links", "POST", {
              fromDocumentId: documentId,
              toDocumentId: action.toDocumentId,
              anchor: action.anchor,
            });
            undo.push({ description: action.description, run: () => api(`/api/links/${link.id}`, "DELETE") });
            break;
          }
          case "format_block": {
            // A list's markers change with its kind (the route writes them),
            // so Undo sends the text back with the kind.
            const block = current(action.blockId);
            const before = block ? formatKind(block.type, block.html, block.text) : null;
            const saved = await api<BlockData>(`/api/blocks/${action.blockId}`, "PATCH", { kind: action.kind });
            changed.set(action.blockId, saved);
            if (block && before !== null && before !== action.kind) {
              undo.push({
                description: action.description,
                run: () => api(`/api/blocks/${action.blockId}`, "PATCH", { kind: before, text: block.text }),
              });
            }
            break;
          }
          case "join_lines": {
            // A transcript's lines (SPEC.md §11): the answer names the edit,
            // and Undo gives both lines back as they were.
            const joined = await api<{ editId: string }>("/api/blocks/lines", "POST", {
              op: "join",
              blockId: action.blockId,
              nextBlockId: action.nextBlockId,
            });
            undo.push({ description: action.description, run: () => api("/api/blocks/lines", "POST", { op: "undo", editId: joined.editId }) });
            break;
          }
          case "split_line": {
            // The place as the line reads now: the plan's earlier actions may
            // have changed its words.
            const text = current(action.blockId)?.text;
            const at = text?.indexOf(action.quote) ?? -1;
            const cut = await api<{ editId: string }>("/api/blocks/lines", "POST", {
              op: "split",
              blockId: action.blockId,
              offset: at > 0 ? at : action.offset,
            });
            undo.push({ description: action.description, run: () => api("/api/blocks/lines", "POST", { op: "undo", editId: cut.editId }) });
            break;
          }
          case "set_speaker": {
            const set = await api<{ previous: string | null }>("/api/blocks/lines", "POST", {
              op: "speaker",
              blockId: action.blockId,
              speakerId: action.speakerId,
            });
            undo.push({
              description: action.description,
              run: () => api("/api/blocks/lines", "POST", { op: "speaker", blockId: action.blockId, speakerId: set.previous }),
            });
            break;
          }
          case "rename_speaker": {
            await api(`/api/documents/${documentId}/speakers`, "PATCH", { speakerId: action.speakerId, name: action.name });
            undo.push({
              description: action.description,
              run: () => api(`/api/documents/${documentId}/speakers`, "PATCH", { speakerId: action.speakerId, name: action.previousName }),
            });
            break;
          }
          case "create_document": {
            // A new document of the project (SPEC.md §7): written from the
            // markdown with its quotes linked back to this document, attached
            // beside it. Undo deletes it.
            const created = await api<{ id: string; title: string }>("/api/documents/generated", "POST", {
              notebookId,
              fromDocumentId: documentId,
              title: action.title,
              markdown: action.markdown,
              quotes: action.quotes,
              command: action.description,
            });
            madeDocuments.push(created.title);
            undo.push({ description: action.description, run: () => api(`/api/documents/${created.id}`, "DELETE") });
            break;
          }
          case "style": {
            // The style route toggles the span: the same request takes it back.
            const body = {
              startOffset: action.anchor.startOffset,
              endOffset: action.anchor.endOffset,
              style: action.style,
            };
            await api(`/api/blocks/${action.anchor.blockId}/style`, "POST", body);
            undo.push({
              description: action.description,
              run: () => api(`/api/blocks/${action.anchor.blockId}/style`, "POST", body),
            });
            break;
          }
        }
        applied += 1;
      } catch {
        failed.push(action.description);
      }
    }
    router.refresh();
    const summary = [
      t("reader.actionsApplied", { n: applied, s: plural(applied) }),
      ...madeDocuments.map((title) => t("reader.documentCreated", { title })),
      ...(failed.length > 0 ? [t("reader.failedPrefix", { what: failed[0] })] : []),
      ...(warnings.length > 0 ? [warnings[0]] : []),
    ].join(" · ");
    if (undo.length === 0) showToast(summary);
    else showToast(summary, { label: t("reader.undo"), run: () => void undoPlan(undo) }, UNDO_MS);
    return failed.length === 0;
  }
  const executePlanRef = useRef(executePlan);
  executePlanRef.current = executePlan;

  // Words from a figure (SPEC.md §7): a plan's new blocks right after a
  // figure are the assistant's suggestion under it (figure-suggestion.tsx);
  // Accept runs them as the plan card's Apply does, Reject drops them. The
  // other actions go on to the plan card.
  function offerFigureSuggestions(actions: AssistantAction[]): AssistantAction[] {
    const { byFigure, rest } = splitFigureSuggestions(
      actions,
      (id) => blocksRef.current.find((b) => b.id === id)?.type === "FIGURE",
    );
    for (const [blockId, list] of byFigure) {
      publishFigureSuggestion(documentId, blockId, {
        actions: list,
        settle: async (accept) => (accept ? executePlanRef.current(list) : true),
      });
    }
    return rest;
  }
  const offerFigureSuggestionsRef = useRef(offerFigureSuggestions);
  offerFigureSuggestionsRef.current = offerFigureSuggestions;

  // Undo, pressed in time: every applied action taken back, newest first.
  async function undoPlan(undo: { description: string; run: () => Promise<unknown> }[]) {
    hideToast();
    let undone = 0;
    const failed: string[] = [];
    for (const step of [...undo].reverse()) {
      try {
        await step.run();
        undone += 1;
      } catch {
        failed.push(step.description);
      }
    }
    router.refresh();
    showToast(
      [
        t("reader.actionsUndone", { n: undone, s: plural(undone) }),
        ...(failed.length > 0 ? [t("reader.failedPrefix", { what: failed[0] })] : []),
      ].join(" · "),
    );
  }

  async function approvePlan() {
    if (!aiPlan) return;
    const actions = aiPlan.actions.filter((_, i) => planChecked.has(i));
    setAiPlan(null);
    await executePlan(actions, aiPlan.warnings);
  }

  // Leaving edit mode: whatever is being typed saves first, then the mode and
  // its toolbar go. Escape, Done, and a press outside the article all come
  // here, so the bar never outlives the mode.
  function leaveEditMode() {
    const active = document.activeElement as HTMLElement | null;
    const editingId = active?.dataset.editBlock;
    if (editingId) {
      const live = active?.textContent ?? "";
      const stored = blocksRef.current.find((b) => b.id === editingId);
      if (stored && live !== stored.text) void saveBlockEdit(editingId, live);
    }
    editModeRef.current = false;
    setEditMode(false);
  }
  const leaveEditModeRef = useRef(leaveEditMode);
  leaveEditModeRef.current = leaveEditMode;

  // A press anywhere outside the article, its format bar, the edit-mode
  // controls, and the selection tools leaves edit mode: the reader clicked
  // away, so the bar goes with the mode.
  useEffect(() => {
    if (!editMode) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (
        target?.closest(
          "article.reader-prose, [data-edit-toolbar], [data-edit-control], [data-selection-popover]",
        )
      ) {
        return;
      }
      leaveEditModeRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [editMode]);

  // Undo and redo for the article (SPEC.md §6). The note editor keeps its own
  // history inside the editable; the article's edits are server calls, so the
  // history here is a stack of steps, each knowing how to take itself back and
  // how to do itself again. Typing is one step per block: the text the block
  // held before this run of typing, against the text it holds now.
  const undoStack = useRef<{ undo: () => Promise<void>; redo: () => Promise<void> }[]>([]);
  const redoStack = useRef<typeof undoStack.current>([]);
  const [historyDepth, setHistoryDepth] = useState({ undo: 0, redo: 0 });
  const syncHistory = () =>
    setHistoryDepth({ undo: undoStack.current.length, redo: redoStack.current.length });
  // True while a step is being undone or redone: the calls it makes must not
  // record steps of their own.
  const stepping = useRef(false);

  function record(step: { undo: () => Promise<void>; redo: () => Promise<void> }) {
    if (stepping.current) return;
    undoStack.current = [...undoStack.current.slice(-99), step];
    redoStack.current = [];
    syncHistory();
  }

  async function runStep(back: boolean) {
    // Typing that has not been saved yet is a step of its own, so Cmd+Z after
    // typing takes the typing back rather than the change before it.
    await flushEditRef.current?.();
    const from = back ? undoStack.current : redoStack.current;
    const step = from[from.length - 1];
    if (!step) return;
    stepping.current = true;
    try {
      await (back ? step.undo() : step.redo());
      if (back) {
        undoStack.current = undoStack.current.slice(0, -1);
        redoStack.current = [...redoStack.current, step];
      } else {
        redoStack.current = redoStack.current.slice(0, -1);
        undoStack.current = [...undoStack.current, step];
      }
      syncHistory();
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.editFailed"));
    } finally {
      stepping.current = false;
    }
  }
  // The article's editor hands back a way to save what is being typed, so undo
  // can settle it first.
  const flushEditRef = useRef<(() => Promise<void>) | null>(null);
  // The voice command saves a blank document's typing first (layer/flush.ts).
  useEffect(() => {
    if (!blankDocument) return;
    return registerDocumentFlush(documentId, () => flushEditRef.current?.() ?? Promise.resolve());
  }, [blankDocument, documentId]);

  // Cmd+Z and Shift+Cmd+Z, Ctrl elsewhere (Ctrl+Y too). The article's history
  // answers in edit mode and after it: leaving the mode is not a reason for
  // the last change to stop being undoable. Two things keep their own undo and
  // are left to the browser: a text box or an editable the reader is typing in
  // — a note, the assistant's box, any input — and every key with nothing in
  // the stack to take back, which the browser then handles as it always would.
  // The article's own editable is the exception: its typing is recorded here,
  // so the browser's undo of the same typing would fight this one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const redo = key === "y" || (key === "z" && e.shiftKey);
      if (key !== "z" && !redo) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && !active.closest("[data-edit-block]") && isTextEntry(active)) return;
      if ((redo ? redoStack.current : undoStack.current).length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      void runStep(!redo);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The history belongs to the open document: its steps name that document's
  // blocks. Opening another document starts an empty one; entering and leaving
  // edit mode does not, so Cmd+Z still takes back what the last session typed.
  useEffect(() => {
    undoStack.current = [];
    redoStack.current = [];
    syncHistory();
  }, [documentId]);

  // Edit mode: the whole body is editable in place. Every change goes through
  // the same routes as the assistant's, so history and healing stay uniform.
  function toggleEditMode() {
    setPopover(null);
    setSubmenu(null);
    setBubble(null);
    setSimplifyCard(null);
    editModeRef.current = !editMode;
    setEditMode(!editMode);
  }

  async function formatBlock(blockId: string, kind: FormatKind, text?: string) {
    const was = blocksRef.current.find((b) => b.id === blockId);
    const wasKind = blockFormatKind(was);
    const wasText = was?.text;
    try {
      await api(`/api/blocks/${blockId}`, "PATCH", {
        kind,
        ...(text !== undefined ? { text } : {}),
      });
      if (wasKind) {
        record({
          undo: () => formatBlock(blockId, wasKind, text !== undefined ? wasText : undefined),
          redo: () => formatBlock(blockId, kind, text),
        });
      }
      refreshWhenOnline(router);
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.formatFailed"));
    }
  }

  async function toggleStyleSpan(
    blockId: string,
    start: number,
    end: number,
    style: ToggleStyle,
  ) {
    try {
      await api(`/api/blocks/${blockId}/style`, "POST", {
        startOffset: start,
        endOffset: end,
        style,
      });
      // A style is its own opposite: the same span, the same style, off again.
      const again = () => toggleStyleSpan(blockId, start, end, style);
      record({ undo: again, redo: again });
      router.refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.styleFailed"));
    }
  }

  async function setFont(next: string) {
    try {
      await api(`/api/documents/${documentId}`, "PATCH", { font: next });
      router.refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.fontFailed"));
    }
  }

  async function insertBlock(afterBlockId: string): Promise<string | null> {
    try {
      const res = await fetch("/api/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId, afterBlockId }),
      });
      const json = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!res.ok || !json?.id)
        throw new Error(json?.error ?? t("reader.insertFailedStatus", { status: res.status }));
      // Redoing an insert makes a new block; the step follows it, so a second
      // undo removes the one that is actually there.
      let id = json.id;
      record({
        undo: () => deleteBlock(id),
        redo: () => insertBlock(afterBlockId).then((next) => {
          if (next) id = next;
        }),
      });
      router.refresh();
      return json.id;
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.insertFailed"));
      return null;
    }
  }

  // A dropped or pasted image lands as a figure right after the block it was
  // dropped on (SPEC.md §16), the same insert path a new paragraph takes, and
  // Undo takes it out again.
  async function insertImageBlock(afterBlockId: string, image: DroppedImage): Promise<string> {
    const res = await fetch("/api/blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId,
        afterBlockId,
        type: "FIGURE",
        text: image.name,
        html: imageFigureHtml(image.url, image.name),
      }),
    });
    const json = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
    if (!res.ok || !json?.id) {
      throw new Error(json?.error ?? t("reader.insertFailedStatus", { status: res.status }));
    }
    let id = json.id;
    record({
      undo: () => deleteBlock(id),
      redo: () =>
        insertImageBlock(afterBlockId, image).then((next) => {
          id = next;
          router.refresh();
        }),
    });
    return json.id;
  }

  // Images drop into the article, in reading and in edit mode alike: a file,
  // or an image dragged from another page, dropped on a block of the text
  // lands right after that block, and the drop line under the block says so
  // while the drag is over it. A drop anywhere else, and a file that is not
  // an image, keeps travelling to the window, which adds dropped files as
  // documents (document-bar.tsx). A transcript, slides, sheets, and a
  // handwritten document's pages take no figure.
  const figureDrop = canEdit && !richText && !transcript;
  const dropAfterRef = useRef<string | null>(null);
  const [dropLine, setDropLine] = useState<{ top: number; left: number; width: number } | null>(null);
  const dropLineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideDropLine = () => {
    if (dropLineTimer.current) clearTimeout(dropLineTimer.current);
    dropLineTimer.current = null;
    setDropLine(null);
  };
  /** The block of the text that a figure dropped at `target` follows. */
  const figureTarget = (target: EventTarget | null): HTMLElement | null => {
    if (!figureDrop || !(target instanceof Element) || !target.closest("article.reader-prose")) return null;
    const el = target.closest<HTMLElement>("[data-edit-block], [data-block-id]");
    const id = el?.dataset.editBlock ?? el?.dataset.blockId;
    const blocks = blocksRef.current;
    if (!el || !id || blocks.some((b) => NO_NEW_BLOCKS.has(b.type))) return null;
    const block = blocks.find((b) => b.id === id);
    return block && block.type !== "PAGE" ? el : null;
  };
  const imageDrop = useNoteDrop({
    premium,
    enabled: figureDrop,
    pageImages: true,
    t,
    onError: showToast,
    onImages: async (images) => {
      const afterId = dropAfterRef.current;
      if (!afterId) return;
      // Each figure lands after the one before it, so several images keep the
      // order they were dropped in.
      let after = afterId;
      for (const image of images) after = await insertImageBlock(after, image);
      router.refresh();
    },
  });
  const onArticleDragOver = (e: React.DragEvent) => {
    const el = figureTarget(e.target);
    if (!el) {
      hideDropLine();
      return;
    }
    imageDrop.handlers.onDragOver(e);
    const container = containerRef.current;
    if (!e.defaultPrevented || !container) return;
    const box = container.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setDropLine({ top: r.bottom - box.top + container.scrollTop + 2, left: r.left - box.left, width: r.width });
    // dragover comes every 350 ms or so while the pointer holds still.
    if (dropLineTimer.current) clearTimeout(dropLineTimer.current);
    dropLineTimer.current = setTimeout(() => setDropLine(null), 600);
  };
  const onArticleDrop = (e: React.DragEvent) => {
    hideDropLine();
    const el = figureTarget(e.target);
    if (!el) return;
    dropAfterRef.current = el.dataset.editBlock ?? el.dataset.blockId ?? null;
    void imageDrop.handlers.onDrop(e);
  };
  // An image pasted while a block is being edited lands after that block.
  const onArticlePaste = (e: React.ClipboardEvent) => {
    const el = editMode ? figureTarget(e.target) : null;
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => isImageFile(f) || isHeicFile(f));
    const html = e.clipboardData?.getData("text/html") ?? "";
    if (!el || files.length === 0 || html.replace(/<[^>]*>|&nbsp;/g, "").trim()) return;
    e.preventDefault();
    dropAfterRef.current = el.dataset.editBlock ?? el.dataset.blockId ?? null;
    void imageDrop.takeFiles(files);
  };

  async function deleteBlock(blockId: string) {
    try {
      // Through api(), so offline the removal queues (SPEC.md §17); a queued
      // removal has no edit yet, so it leaves no undo step.
      const json = await api<{ editId?: string }>(`/api/blocks/${blockId}`, "DELETE");
      // The removal's own edit puts the block back with its id, so anchors on
      // it heal rather than orphan.
      const editId = json?.editId;
      if (editId) {
        record({
          undo: async () => {
            await api("/api/blocks/restore", "POST", { editId });
            router.refresh();
          },
          redo: () => deleteBlock(blockId),
        });
      }
      refreshWhenOnline(router);
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.removeFailed"));
    }
  }

  async function saveBlockEdit(blockId: string, text: string) {
    const before = blocksRef.current.find((b) => b.id === blockId)?.text;
    try {
      await api(`/api/blocks/${blockId}`, "PATCH", { text });
      if (before !== undefined && before !== text) {
        record({
          undo: () => saveBlockEdit(blockId, before),
          redo: () => saveBlockEdit(blockId, text),
        });
      }
      refreshWhenOnline(router);
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.editFailed"));
    }
  }
  // A slide's line or a sheet's cell edited in place (replica-edit.ts): the
  // same text route, the same Undo step. The piece hears whether the server
  // took the words, and goes back to what it was when it did not.
  async function saveReplicaEdit(blockId: string, text: string): Promise<boolean> {
    const before = blocksRef.current.find((b) => b.id === blockId)?.text;
    try {
      await api(`/api/blocks/${blockId}`, "PATCH", { text });
      if (before !== undefined && before !== text) {
        record({
          undo: () => saveBlockEdit(blockId, before),
          redo: () => saveBlockEdit(blockId, text),
        });
      }
      hintPlayed();
      refreshWhenOnline(router);
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : t("reader.editFailed"));
      return false;
    }
  }
  const saveReplicaEditRef = useRef(saveReplicaEdit);
  saveReplicaEditRef.current = saveReplicaEdit;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  useEffect(() => {
    const onSave = (e: Event) => {
      const { blockId, text, settle } = (e as CustomEvent<ReplicaSave>).detail;
      // Only this pane's block: a split view has two readers listening.
      if (!blocksRef.current.some((b) => b.id === blockId)) return;
      void saveReplicaEditRef.current(blockId, text).then(settle);
    };
    // A piece that does not open (a formula's cell) says why.
    const onNotice = (e: Event) => {
      const { blockId, text } = (e as CustomEvent<ReplicaNotice>).detail;
      if (blocksRef.current.some((b) => b.id === blockId)) showToastRef.current(text);
    };
    window.addEventListener(REPLICA_SAVE_EVENT, onSave);
    window.addEventListener(REPLICA_NOTICE_EVENT, onNotice);
    return () => {
      window.removeEventListener(REPLICA_SAVE_EVENT, onSave);
      window.removeEventListener(REPLICA_NOTICE_EVENT, onNotice);
    };
  }, []);

/** The format a stored block is in, for a step that puts it back. */
/** A block's format as Undo restores it: a code block is code again. */
function blockFormatKind(block: { type: string; html: string | null; text: string } | undefined): FormatKind | null {
  return block ? formatKind(block.type, block.html, block.text) : null;
}

  // The assistant is changing the passage the chat is on: a message is in
  // flight, or the last answer landed suggestions (SPEC.md §29). A reader
  // who selects a long passage for a command does not want it kept as a
  // block of color while the suggestions, in the assistant's color, land in
  // it and are reviewed — unlike a passage selected to annotate. So while
  // this holds the passage keeps the thin mark a closed conversation has
  // (block-view.tsx tool-mark: the underline and no fill), and the card
  // keeps its connector line; a plain answer brings the fill back.
  const assistantEditing =
    assistantChat !== null && (assistantChat.busy || assistantChat.messages.at(-1)?.suggestKey !== undefined);
  // The spans of the chat's passage, as the local marks key them.
  const chatSpans = new Set(
    assistantChat?.anchor ? segmentsOf(assistantChat.anchor).map((s) => `${s.blockId}:${s.startOffset}:${s.endOffset}`) : [],
  );
  // The assistant's thin mark on a span: the mark a stored conversation
  // paints with its card closed.
  const thinAssistantMark = (start: number, end: number): Highlight => ({
    sourceId: null,
    start,
    end,
    kind: "anchor",
    annotation: true,
    tool: "assistant",
    open: false,
  });

  // Merge anchor, extraction, term, and link layers per block.
  const highlightsByBlock: Record<string, Highlight[]> = {};
  for (const [blockId, list] of Object.entries(anchorHighlights)) {
    // A deleted note's marks fade first, then unpaint (removedNotes).
    highlightsByBlock[blockId] = list
      .filter((h) => removedNotes[h.noteId] !== "gone" && !(commentsHidden && h.comment))
      .map((h) => {
        // A stored AI annotation carries the symbol of the tool that made it —
        // Explain's question mark, Simplify's lines, the assistant's sparkle —
        // at the end of the highlighted text, in every view; the symbol opens
        // the card (SPEC.md §6). Comments keep their own icon.
        const stored = annotationBubbles[h.sourceId];
        const tool = stored && stored.kind !== "comment" ? stored.kind : undefined;
        // A tool's output continued into a conversation: the symbol gains its
        // plus (SPEC.md §21). An open card's turns count before the refresh.
        const openTurns =
          bubble?.noteId === h.noteId
            ? bubble.conversation.length
            : simplifyCard?.noteId === h.noteId
              ? simplifyCard.conversation.length
              : 0;
        const plus =
          tool !== undefined &&
          tool !== "assistant" &&
          ((stored?.conversation.length ?? 0) > 0 ||
            openTurns > 0 ||
            (toolConversationsRef.current[h.noteId]?.length ?? 0) > 0);
        // Its card open: the mark keeps the fill (block-view.tsx open). The
        // assistant's loses it while the assistant is changing the passage.
        const open =
          bubble?.noteId === h.noteId ||
          simplifyCard?.noteId === h.noteId ||
          (assistantChat?.noteId === h.noteId && !assistantEditing) ||
          commentCard?.noteId === h.noteId;
        // A highlight that holds a comment (typed in its card) carries the
        // comment's chip, so the reader sees which highlights hold one. A pure
        // highlight stores its quote as its content.
        const summary = h.color ? annotationsBySource[h.sourceId] : undefined;
        const holdsComment = summary !== undefined && summary.content !== (summary.quotedText ?? "");
        return {
          ...h,
          comment: h.comment || holdsComment,
          kind: "anchor" as const,
          tool,
          chipless: stored?.chipless ?? false,
          plus,
          open,
          leaving: removedNotes[h.noteId] === "leaving",
        };
      });
  }
  for (const [blockId, list] of Object.entries(localAnchors)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list.map((h) => ({
        sourceId: null,
        start: h.start,
        end: h.end,
        color: h.color,
        annotation: Boolean(h.comment) || h.tool !== undefined,
        comment: h.comment,
        kind: "anchor" as const,
        // The assistant's local mark fills only as the stored one would: its
        // chat open on this passage, and the assistant not changing it.
        tool: h.tool,
        open: h.tool !== undefined && chatSpans.has(`${blockId}:${h.start}:${h.end}`) && !assistantEditing,
      })),
    ];
  }
  for (const [blockId, list] of Object.entries(stylesByBlock)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list.map((r) => ({
        sourceId: null,
        start: r.start,
        end: r.end,
        kind: "style" as const,
        styleKind: r.style,
      })),
    ];
  }
  for (const [blockId, list] of Object.entries(editedByBlock)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list.map((r) => ({ sourceId: null, start: r.start, end: r.end, kind: "edited" as const })),
    ];
  }
  for (const [blockId, list] of Object.entries(linksByBlock)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list
        .filter((l) => stitchLinksShown || l.stitch !== "passage")
        .map((l) => ({
          sourceId: null,
          start: l.start,
          end: l.end,
          kind: "link" as const,
          href: l.href,
          linkTitle: l.title,
          linkId: l.linkId,
          linkReason: linkReasons[l.linkId] ?? l.reason,
          ...(l.stitch ? { stitchLink: true } : {}),
        })),
    ];
  }
  // Links closed in this session, until the server's copy lands.
  for (const l of localLinks) {
    const existing = highlightsByBlock[l.blockId] ?? [];
    if (existing.some((h) => h.kind === "link" && h.linkId === l.linkId)) continue;
    highlightsByBlock[l.blockId] = [
      ...existing,
      {
        sourceId: null,
        start: l.start,
        end: l.end,
        kind: "link" as const,
        href: l.href,
        linkTitle: l.title,
        linkId: l.linkId,
        linkReason: linkReasons[l.linkId] ?? l.reason,
      },
    ];
  }
  // A citation's card on hover (bibliography.tsx referenceCard): the block
  // reader's citation carries it in its highlight; the page editor's reads
  // it from the cards set here.
  const referenceById = new Map(references.map((r) => [r.id, r]));
  for (const [blockId, list] of Object.entries(citationsByBlock)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list.map((c) => {
        const reference = referenceById.get(c.referenceId);
        return {
          sourceId: null,
          start: c.start,
          end: c.end,
          kind: "citation" as const,
          referenceId: c.referenceId,
          referenceText: reference ? referenceCard(reference) : undefined,
        };
      }),
    ];
  }
  const citationsInPage = richText !== null;
  useEffect(() => {
    if (citationsInPage) setReferenceCards(documentId, references);
  }, [citationsInPage, documentId, references]);
  for (const [blockId, list] of Object.entries(contentsLinksByBlock)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list.map((l) =>
        l.targetBlockId
          ? {
              sourceId: null,
              start: l.start,
              end: l.end,
              kind: "toc" as const,
              targetBlockId: l.targetBlockId,
            }
          : {
              sourceId: null,
              start: l.start,
              end: l.end,
              kind: "weblink" as const,
              href: l.href,
            },
      ),
    ];
  }
  for (const [blockId, list] of Object.entries(weblinksByBlock)) {
    // A span already marked as a citation or a link stays what it is.
    const taken = [
      ...(citationsByBlock[blockId] ?? []),
      ...(linksByBlock[blockId] ?? []),
      ...(contentsLinksByBlock[blockId] ?? []),
    ];
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list
        .filter((w) => !taken.some((t) => t.start < w.end && t.end > w.start))
        .map((w) => ({
          sourceId: null,
          start: w.start,
          end: w.end,
          kind: "weblink" as const,
          href: w.href,
        })),
    ];
  }
  if (simplifyCard) {
    // With a pressed sentence, only its source sentences tint — the mirroring.
    // Otherwise the whole selection keeps the light tint. The sentences
    // number on through the passage, block after block, as the prompt
    // numbers them (lib/sentences.ts: a block boundary is a sentence
    // boundary), so a pressed sentence finds its sources in whichever block
    // holds them.
    const pressed =
      simplifyCard.active !== null && simplifyCard.sentences
        ? simplifyCard.sentences[simplifyCard.active]
        : null;
    let number = 0;
    for (const s of segmentsOf(simplifyCard.anchor)) {
      const existing = highlightsByBlock[s.blockId] ?? [];
      const sourceSpans: (SentenceSpan & { n: number })[] = splitSentences(s.quotedText).map((span) => ({
        ...span,
        n: ++number,
      }));
      const ranges = pressed
        ? sourceSpans
            .filter((span) => pressed.refs.includes(span.n))
            .map((span) => ({
              sourceId: null,
              start: s.startOffset + span.start,
              end: s.startOffset + span.end,
              kind: "simplify" as const,
            }))
        : [];
      highlightsByBlock[s.blockId] = [
        ...existing,
        ...(pressed
          ? ranges
          : [{ sourceId: null, start: s.startOffset, end: s.endOffset, kind: "simplify" as const }]),
      ];
    }
  }
  // Extraction layers: the origin phrase and its revealing passages, each
  // carrying the extraction's label chip. Unresolvable spans stay unpainted.
  for (const extraction of allExtractions) {
    const entries = [
      ...(!extraction.origin.orphaned ? [{ span: extraction.origin, isOrigin: true }] : []),
      ...extraction.spans.filter((s) => !s.orphaned).map((span) => ({ span, isOrigin: false })),
    ];
    entries.forEach(({ span, isOrigin }) => {
      const existing = highlightsByBlock[span.blockId] ?? [];
      highlightsByBlock[span.blockId] = [
        ...existing,
        {
          sourceId: null,
          start: span.start,
          end: span.end,
          kind: "extract" as const,
          extractId: extraction.id,
          extractLabel: extraction.label,
          extractOrigin: isOrigin,
        },
      ];
    });
  }
  // A span jumped to (a distilled quote, an extract origin) keeps its exact
  // range tinted while the reader lands on it.
  if (spanFlash) {
    const existing = highlightsByBlock[spanFlash.blockId] ?? [];
    highlightsByBlock[spanFlash.blockId] = [
      ...existing,
      {
        sourceId: null,
        start: spanFlash.start,
        end: spanFlash.end,
        kind: "anchor" as const,
      },
    ];
  }
  // While an Explanation, Assistant, or Comment card is open, its anchor keeps
  // the anchor tint — the same mark its stored annotation paints after refresh.
  // Spans the server already marks are skipped, so the text never double-marks.
  // The assistant's passage keeps the thin mark instead while the assistant
  // is changing it (assistantEditing above).
  for (const anchor of [bubble?.anchor, assistantChat?.anchor, commentCard?.anchor]) {
    if (!anchor) continue;
    const thin = anchor === assistantChat?.anchor && assistantEditing;
    for (const s of segmentsOf(anchor)) {
      const existing = highlightsByBlock[s.blockId] ?? [];
      const marked = existing.some(
        (h) => h.kind === "anchor" && h.start === s.startOffset && h.end === s.endOffset,
      );
      if (marked) continue;
      highlightsByBlock[s.blockId] = [
        ...existing,
        thin
          ? thinAssistantMark(s.startOffset, s.endOffset)
          : { sourceId: null, start: s.startOffset, end: s.endOffset, kind: "anchor" as const },
      ];
    }
  }
  // The text under the open toolbar keeps the selection tint (block-view.tsx
  // kind "selection"): the browser's own selection goes the moment the
  // assistant's command box or the comment box takes focus; the mark stays
  // until the toolbar closes. Every block of the passage keeps it, so the
  // tint is the selection, whole, from the moment the pointer lifts. The
  // Link here chip's highlight keeps it the same way. The page editor keeps
  // its own selection drawn, blue or gray (SPEC.md §29): no tint, so opening
  // the toolbar never repaints the page, and a repaint cannot put back a
  // selection the keys have just moved. A core's words (SPEC.md §28) are
  // drawn over the page, not its text: they keep the tint. From the moment
  // the toolbar's command box sends to the assistant (aiBusy), the passage
  // keeps the assistant's thin mark in place of the tint: the toolbar stays
  // open with its thinking indicator until the answer lands, and the reader
  // asked for the passage to be worked on, not to look at it tinted. A
  // figure keeps the tint: its tint is the ring around it, not a fill.
  const toolbarAnchor = popover?.anchor ?? null;
  const underToolbar = richText && !(toolbarAnchor && isCoreKey(toolbarAnchor.blockId)) ? null : toolbarAnchor;
  if (underToolbar) {
    const running = aiBusy && popover !== null && underToolbar === aiSent?.from && !popover.figure;
    for (const s of segmentsOf(underToolbar)) {
      const existing = highlightsByBlock[s.blockId] ?? [];
      highlightsByBlock[s.blockId] = [
        ...existing,
        running
          ? thinAssistantMark(s.startOffset, s.endOffset)
          : { sourceId: null, start: s.startOffset, end: s.endOffset, kind: "selection" as const },
      ];
    }
  }
  // The toolbar that sent the assistant a question closed before the answer
  // (a press elsewhere, Escape): the run goes on, its passage keeps the
  // assistant's mark, pulsing, and a click on the mark opens the toolbar
  // again with the question and the thinking indicator.
  // The page editor's bar the same: its passage keeps the mark while its
  // command runs, pulsing once the bar is closed.
  // The page editor draws no tint under its open toolbar (above): there the
  // passage keeps the mark while the toolbar is open too.
  const toolbarAway = popover?.anchor !== aiSent?.from;
  const toolbarRun =
    aiBusy && aiSent && !aiSent.toolbar.figure && (toolbarAway || (richText && !isCoreKey(aiSent.from.blockId)))
      ? aiSent.from
      : null;
  const barRun = bar?.busy && !bar.figure ? bar.anchor : null;
  const runAnchor = toolbarRun ?? barRun;
  const runAway = toolbarRun !== null ? toolbarAway : bar?.away === true;
  if (runAnchor) {
    segmentsOf(runAnchor).forEach((s, i) => {
      highlightsByBlock[s.blockId] = [
        ...(highlightsByBlock[s.blockId] ?? []),
        {
          ...thinAssistantMark(s.startOffset, s.endOffset),
          sourceId: ASSISTANT_RUN_SOURCE,
          running: runAway,
          chipless: i > 0,
        },
      ];
    });
  }
  // The first end of a pending link stays tinted, in the pane that owns it,
  // until the link closes or the banner cancels it.
  if (pendingLink && pendingLink.fromDocumentId === documentId && pendingLink.anchor.blockId) {
    const { blockId, startOffset, endOffset } = pendingLink.anchor;
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      { sourceId: null, start: startOffset, end: endOffset, kind: "pending-link" as const },
    ];
  }
  for (const [blockId, list] of Object.entries(termsByBlock)) {
    const existing = highlightsByBlock[blockId] ?? [];
    highlightsByBlock[blockId] = [
      ...existing,
      ...list.map((h) => ({
        sourceId: null,
        start: h.start,
        end: h.end,
        kind: "term" as const,
        definition: h.definition,
      })),
    ];
  }
  // Marks made in this session sweep in left to right the first time they
  // paint (block-view.tsx mark-sweep); everything painted on load rests still.
  for (const [blockId, list] of Object.entries(highlightsByBlock)) {
    for (const h of list) {
      if (
        (h.kind === "anchor" || h.kind === "simplify" || h.kind === "link") &&
        freshSpansRef.current.has(`${blockId}:${h.start}:${h.end}`)
      ) {
        h.fresh = true;
      }
    }
  }

  // The toolbox's own box (top/left/width), in pane coordinates. The bubbles
  // anchored to it (highlight colors, Add to notes) are w-full, so the stack
  // shares one left edge and one width.
  const popoverBox = popover
    ? (() => {
        const w = toolboxWidth;
        // The page editor: a box widened by a submenu takes the room the page
        // moves left to give; with none, it keeps the toolbar's width.
        if (popover.side === "right" && popover.page) {
          const shift = toolbarShift(popover.page.geo, docsShift, w);
          const width = shift === null ? 176 : w;
          const left = toolbarLeft(popover.page.geo, shift ?? docsShift, width) ?? Math.max(6, popover.cw - width - 6);
          return { top: popover.yTop, left, width };
        }
        // Beside the words, the box stands where it stands at rest, and a
        // box widened by a field grows away from the words, into the margin,
        // as far as the margin goes: past that it keeps its width and the
        // field wraps. It never grows back over the words it was opened for.
        if (popover.side === "right") {
          const left = Math.min(popover.rightBase, popover.cw - restWidth - 6);
          return { top: popover.yTop, left, width: Math.max(restWidth, Math.min(w, popover.cw - 6 - left)) };
        }
        if (popover.side === "below") {
          const left = Math.max(6, Math.min(popover.x - w / 2, popover.cw - w - 6));
          // Above the words, the box's bottom sits over their first line, and
          // a field it opens grows it upward, off the words.
          if (popover.above && popover.wordsTop !== undefined) {
            return { top: popover.wordsTop - 8, left, width: w, translate: "0 -100%" };
          }
          return { top: popover.y, left, width: w };
        }
        const width = Math.max(restWidth, Math.min(w, popover.textLeft - 10 - 6));
        return { top: popover.yTop, left: Math.max(6, popover.textLeft - width - 10), width };
      })()
    : { top: 0, left: 0, width: 0 };
  // The toolbox is one card at every width: the colors and the voice are
  // its first row, Add to notes its second, then the tools, so it covers as
  // few lines as it can.
  // One row of the toolbox. Coarse pointers get 44px-tall rows.
  const toolRow = coarse ? "px-3.5 py-2.5 text-[14px]" : "px-2.5 py-[5px] text-[12px]";
  // On a coarse pointer two short tools share a row, each one tap: Explain
  // and Simplify, Visualize and Comment. Elsewhere the rows stand one under
  // the other (the pair's box is display: contents).
  const pairRow = (both: boolean) => (coarse && both ? "grid grid-cols-2 gap-0.5" : "contents");
  const halfRow = "px-2.5 py-2.5 text-[14px]";
  // The head icons of a card a mark opens (✓, Link, Delete, ✕): 36px on a
  // coarse pointer, as the toolbox's rows are.
  const cardIcon = coarse ? "size-9" : "size-6";
  // The assistant's bar (SPEC.md §29) takes the selection box's Assistant on
  // a blank document or an import, for a reader who can edit it, out of
  // Viewing mode. It answers a question and changes the words, so its row
  // still reads Assistant. A figure has no words to change: its Assistant
  // keeps the selection chat.
  const barOffered =
    popover !== null && !popover.figure && blankDocument && pageEditorIn(containerRef.current)?.isEditable === true;
  // The open popover's content kind and its toolbar (SPEC.md §6).
  const popoverKind: ContentKind = contentKindOf(
    popover ? blocks.find((b) => b.id === popover.anchor.blockId)?.type : undefined,
  );
  // A selection in a core (SPEC.md §28) takes every tool but Link: a link
  // joins the texts themselves. With a link pending, Link here takes Link's
  // place.
  const inCore = popover ? isCoreKey(popover.anchor.blockId) : false;
  // The passage spans more blocks than a save takes (lib/anchors/passage.ts).
  const passageTooLong = popover !== null && (popover.anchor.segments?.length ?? 1) > MAX_SEGMENTS;
  // Define shows on one word alone (offersDefine).
  const has = (tool: Tool) =>
    (canEdit || tool === "define") &&
    TOOLBARS[popoverKind].includes(tool) &&
    // A figure with no words (an image) has nothing to anchor a mark to: the
    // assistant, which reads the picture, is its one tool.
    !(popover?.figure && !popover.anchor.quotedText && tool !== "assistant") &&
    !((inCore || pendingLink || pickHere) && tool === "link") &&
    (tool !== "define" || (popover !== null && offersDefine(popover)));
  // The definition under the Define row: the open popover's own.
  const shownDefinition = definition && definition.key === popoverAnchorKey ? definition : null;
  // A row's look: the predicted lead tool reads as recommended, like the
  // figure toolbar's Analyze; every other row is plain.
  const leads = (tool: Tool) => leadTool === tool;
  // Offline, a row whose tool needs a model reads as off (SPEC.md §17).
  const aiOff = !online;
  const aiTip = (tip: string) => (aiOff ? t("common.offlineAi") : tip);
  const aiDim = aiOff ? " opacity-50" : "";
  const rowLook = (tool: Tool) =>
    leads(tool)
      ? "bg-clay-100 font-semibold text-clay-800 hover:bg-clay-200"
      : "text-sand-800 hover:bg-clay-100 hover:text-clay-800";
  // The lead row's tint says it leads; its tooltip says so in words.
  const leadTip = (tool: Tool, tip: string) => (leads(tool) ? `${tip}\n${t("reader.recommended")}` : tip);
  // The highlight colors, Add to notes, and Read aloud draw a clay ring
  // when their tool leads.
  const leadRing = (tool: Tool) => (leads(tool) ? " ring-2 ring-clay/60" : "");
  // Read aloud: the last button of the colors row.
  const voiceButton = (
    <button
      onClick={() => void speakSelection()}
      data-track="read-aloud"
      aria-label={voice === "idle" ? t("reader.readAloud") : t("reader.stopReading")}
      data-tip={voice === "idle" ? t("reader.readAloud") : t("reader.stopReading")}
      className={`flex ${coarse ? "size-7" : "size-6"} items-center justify-center rounded-full ${
        voice !== "idle" ? "bg-clay text-clay-fg hover:bg-clay-600" : "text-sand-700 hover:bg-clay-100 hover:text-clay-800"
      }${leadRing("readAloud")}`}
    >
      {voice === "loading" ? (
        <SpinnerIcon size={12} className="motion-safe:animate-spin" />
      ) : voice === "playing" ? (
        <StopIcon size={11} />
      ) : (
        <VolumeIcon size={13} />
      )}
    </button>
  );
  // Every tool card grows with its content up to the pane's height, then its
  // body scrolls (SPEC.md §6). Unmeasured (the SSR pass): no cap.
  // A pane with the article's band (h-12) gives the band's 48px too, so a
  // card the pane's height sits under it.
  const bandRoom = !split && !transcript && !embedded && !richText ? 48 : 0;
  const cardMaxHeight = paneHeight > 0 ? Math.max(200, paneHeight - 24 - bandRoom) : undefined;
  // The full conversation view lies over the pane (SPEC.md §21): the cards
  // stay open under it, out of sight, so none covers the view.
  const underView = conversationView !== null ? " invisible" : "";
  // A card capped above the card under it (settleSideCards) scrolls inside.
  const cardHeight = (kind: string) =>
    cardCaps[kind] !== undefined ? Math.min(cardMaxHeight ?? Infinity, cardCaps[kind]) : cardMaxHeight;

  // A tool conversation's turns, under the output inside the card's scroll
  // body (SPEC.md §21): the reader's messages as chat bubbles, the assistant's
  // as markdown, the same shapes as the assistant card.
  // The kind of a tool card, for its queue: the explain bubble, else Simplify.
  const kindOfCard = (card: ToolChat): "explain" | "simplify" => (card === bubble ? "explain" : "simplify");
  // The queued messages of the thread on screen: the side chat's, or the
  // conversation's own.
  const chatQueueShown = (chat: AssistantChat) => (chat.queue ?? []).filter((q) => q.openKey === (chat.openKey ?? null));
  // The plan a tool conversation proposed, under its turns in its own card.
  const toolPlan = (card: ToolChat & { noteId: string | null }) =>
    aiPlan !== null && planFrom === "tool" && card.noteId !== null && card.noteId === planNoteId ? (
      <div data-plan-in-card className="flex flex-col rounded-2xl border border-line bg-sand-50 p-3">
        {planBody}
      </div>
    ) : null;
  const toolChatTurns = (card: ToolChat & { noteId: string | null }) =>
    card.conversation.length > 0 || card.busy ? (
      <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
        {card.conversation.map((message, i) =>
          message.role === "user" ? (
            <p
              key={i}
              className="ml-6 self-end rounded-2xl bg-clay-100 px-3 py-1.5 text-[12.5px] whitespace-pre-wrap text-clay-800"
            >
              {message.content}
            </p>
          ) : (
            <div key={i} className="text-[13px]">
              <AnswerMarkdown>{message.content}</AnswerMarkdown>
            </div>
          ),
        )}
        {card.busy && <ThinkingIndicator className="py-0.5 text-[12px]" />}
        <QueuedList items={card.queue} onRemove={(key) => removeQueuedTool(kindOfCard(card), key)} />
        {toolPlan(card)}
      </div>
    ) : null;
  // The card's foot: Continue, which opens the box, or the box itself once
  // it is open. A card still streaming, failed, or unsaved has no foot.
  const toolChatFoot = (
    kind: "explain" | "simplify",
    card: ToolChat & { noteId: string | null; streaming: boolean; error: string | null },
    tool: ToolKind,
    // In the full conversation view the foot is a row of its own, so it takes
    // none of the space the card's foot leaves under the output.
    inView = false,
  ) => {
    if (!card.noteId || card.streaming || card.error) return null;
    if (!card.chatOpen) {
      // On the card Continue is a pill in the foot row (continuePill).
      if (!inView) return null;
      // Continuing into a conversation is Unitos Ultra (TIERS.md): every
      // account sees the mention at the end of the tool's output; a
      // non-Ultra press answers with the plain Ultra message, never the box.
      return (
        <button
          onClick={() => openToolChat(kind)}
          data-track={`${tool}-continue`}
          data-tip={ultra ? t("reader.continueConversationTitle") : t("reader.ultra")}
          className={`${inView ? "" : "mt-2.5"} flex w-full items-center justify-between gap-2 self-start rounded-full border border-line px-2.5 py-1 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800`}
        >
          <span className="flex items-center gap-1.5">
            <ToolSymbol tool={tool} plus size={11} />
            {t("reader.continueConversation")}
          </span>
          {!ultra && (
            <span className="flex items-center gap-1 text-[9px] font-bold tracking-[0.06em] text-sand-500 uppercase">
              <TierMark state="ultra" size={10} />
              {t("reader.ultra")}
            </span>
          )}
        </button>
      );
    }
    if (!ultra) {
      // A conversation started while the account was Ultra, since downgraded:
      // the turns above stay readable; no more can be sent.
      return (
        <p className={`${inView ? "" : "mt-2"} flex items-center gap-1.5 text-[11px] text-sand-500`}>
          <ToolSymbol tool={tool} plus size={11} />
          {t("reader.continueNeedsUltra")}
        </p>
      );
    }
    return (
      <>
      <form
        className={`${inView ? "" : "mt-2"} flex items-end gap-1.5`}
        onSubmit={(e) => {
          e.preventDefault();
          void sendToolMessage(kind, undefined, formBoxText(e.currentTarget));
        }}
      >
        <KeptTextarea
          autoFocus
          value={card.input}
          rows={1}
          onFocus={caretToEnd}
          onCommit={(value) => setToolChat(kind, () => ({ input: value, sendError: null }))}
          persist={(value) => persistCardDraftNow(card.noteId, withQueued(value, card.queue))}
          {...ime.props}
          onKeyDown={(e) => {
            if (ime.isImeEnter(e)) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendToolMessage(kind, undefined, e.currentTarget.value);
            }
          }}
          placeholder={t(card.busy ? "assistant.queuePlaceholder" : "assistant.messagePlaceholder")}
          aria-label={t("reader.messageAssistant")}
          className="field-sizing-content max-h-40 min-h-8 flex-1 resize-none rounded-xl bg-sand-100 px-3 py-1.5 text-[12.5px] outline-none placeholder:text-sand-500"
        />
        <VoiceTypingButton track={`${tool}-continue-voice-typing`} className="size-8" size={14} />
        {/* While a turn runs the button is Stop, or Queue once a message is
            composed (SPEC.md §7). */}
        <button
          type="submit"
          data-track={card.busy && card.input.trim() ? "assistant-queue" : `${tool}-continue-send`}
          onClick={(e) => {
            if (!card.busy || card.input.trim()) return;
            e.preventDefault();
            stopToolChat(kind);
          }}
          disabled={!card.busy && !card.input.trim()}
          data-tip={card.busy ? t(card.input.trim() ? "assistant.queueTitle" : "reader.stopAssistant") : t("reader.sendTitle")}
          aria-label={card.busy && !card.input.trim() ? t("reader.stopAssistant") : undefined}
          className={SEND_CLASS}
        >
          {card.busy ? (card.input.trim() ? t("assistant.queue") : <StopIcon size={11} />) : t("reader.send")}
        </button>
      </form>
      {/* Why the last message did not go; its words are back in the box. */}
      {card.sendError && (
        <p data-send-error role="alert" className="mt-1 shrink-0 text-[12px] font-medium text-red-600">
          {card.sendError}
        </p>
      )}
      </>
    );
  };
  // Continue on a tool card: a short pill in the foot row beside the rating
  // and Save as note; a press opens the box in its place (toolChatFoot). Its
  // tooltip names it whole and says when it needs Unitos Ultra.
  // Replace and Insert (SPEC.md §29): a tool's output goes into the text of
  // a blank document or an import by the reader's own press, out of Viewing
  // mode. One undo step. The card keeps its output; the button goes once
  // pressed, until the output changes.
  const outputOffered = blankDocument && pageEditorIn(containerRef.current)?.isEditable === true;
  async function placeOutput(key: string, anchor: Anchor, how: "replace" | "insert", output: string) {
    const code = await suggestCode();
    const editor = pageEditorIn(containerRef.current);
    if (!editor || !editor.isEditable) return;
    const segments = segmentsOf(anchor);
    const landed =
      how === "replace"
        ? code.replacePassage(
            editor,
            segments.map((s) => ({ blockId: s.blockId, startOffset: s.startOffset, endOffset: s.endOffset, quotedText: s.quotedText })),
            output,
          )
        : await code.insertAfterPassage(editor, segments[segments.length - 1].blockId, output);
    if (!landed) return showToast(t("reader.outputWordsChanged"));
    setPlacedOutputs((placed) => new Set(placed).add(key));
  }
  const outputButton = (noteId: string, anchor: Anchor | null, how: "replace" | "insert", output: string, tool: ToolKind, className = "") => {
    const key = `${noteId}:${output.length}`;
    if (!outputOffered || !anchor || !output.trim() || placedOutputs.has(key)) return null;
    return (
      <button
        onClick={() => void placeOutput(key, anchor, how, output)}
        data-track={`${tool}-${how}`}
        className={`rounded-full bg-clay px-2.5 py-0.5 pointer-coarse:py-1.5 text-[11px] font-semibold text-clay-fg hover:bg-clay-600 ${className}`}
      >
        {t(how === "replace" ? "reader.outputReplace" : "reader.outputInsert")}
      </button>
    );
  };
  const continuePill = (
    kind: "explain" | "simplify",
    card: ToolChat & { noteId: string | null; streaming: boolean; error: string | null },
    tool: ToolKind,
    className = "",
  ) =>
    !card.noteId || card.streaming || card.error || card.chatOpen ? null : (
      <button
        onClick={() => openToolChat(kind)}
        data-track={`${tool}-continue`}
        aria-label={t("reader.continueConversation")}
        data-tip={ultra ? t("reader.continueConversationTitle") : t("reader.ultra")}
        className={`flex items-center gap-1 rounded-full border border-line px-1.5 py-0.5 pointer-coarse:py-1.5 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 ${className}`}
      >
        {t("assistant.continue")}
        {!ultra && <TierMark state="ultra" size={10} />}
      </button>
    );
  // The assistant card's foot: the box that sends the next turn. The card
  // beside the article and the full conversation view render the same one.
  const assistantChatFoot = (chat: AssistantChat, className: string, chipsClassName: string) => (
    <>
    {chat.openKey ? (
      <SideChatHeader
        quote={chatOpenSide?.quote ?? ""}
        onBack={() => setAssistantChat((c) => (c ? switchThread(c, null) : c))}
        className={chipsClassName}
      />
    ) : (
      <SideChatChips
        // A side chat with turns, or with words typed in its box and not sent.
        sideChats={(chat.sideChats ?? []).filter((s) => s.messages.length > 0 || (chat.inputs?.[s.key] ?? "").trim())}
        onOpen={(key) =>
          setAssistantChat((c) => {
            if (!c) return c;
            const side = (c.sideChats ?? []).find((s) => s.key === key);
            return switchThread(c, key, side?.noteId ? (cardDraftsRef.current?.[side.noteId] ?? "") : "");
          })
        }
        className={chipsClassName}
      />
    )}
    {/* The comments are in the Annotations tab, under the conversation:
        one line here says how many and leads there. */}
    <CommentsPointer count={chatComments.length} noteId={chatNoteId} className={chipsClassName} />
    {/* A side chat's header already shows the quote it started on. */}
    {chat.quote && !(chat.openKey && chat.quote === chatOpenSide?.quote) && (
      <QuoteChip quote={chat.quote} onClear={dropChatQuote} className={chipsClassName} />
    )}
    {chatCommentQuote ? (
      // The comment's words are a card draft under the conversation and the
      // quote: Escape, Cancel, a closed card, or a reload keeps them.
      <CommentBox
        key={chatCommentKey ?? ""}
        quote={chatCommentQuote}
        busy={chatCommentBusy}
        draft={(chatCommentKey && cardDraftsRef.current?.[chatCommentKey]) || ""}
        onDraft={(text) => {
          if (chatCommentKey) setCardDraft(chatCommentKey, text.trim() ? text : null);
        }}
        onCancel={() => {
          setChatCommentQuote(null);
          clearAnswerSelection();
        }}
        onSubmit={(text) => void postChatComment(text)}
        className={chipsClassName}
      />
    ) : (
    <>
    {/* One composer foot (TOOL13-10): the field, then how the assistant
        answers on the left and the mic and Send on the right, as in the
        toolbar's box. */}
    <form
      className={`${className} flex-wrap`}
      onSubmit={(e) => {
        e.preventDefault();
        void sendChatMessage(undefined, formBoxText(e.currentTarget));
      }}
    >
      <KeptTextarea
        value={chat.input}
        rows={1}
        onCommit={(text) => setAssistantChat((c) => (c ? { ...c, input: text, sendError: null } : c))}
        persist={(text) => {
          const side = chat.openKey ? (chat.sideChats ?? []).find((s) => s.key === chat.openKey) : null;
          persistCardDraftNow(side ? side.noteId : chat.noteId, withQueued(text, queuedIn(chat, chat.openKey ?? null)));
        }}
        {...ime.props}
        onKeyDown={(e) => {
          if (ime.isImeEnter(e)) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void sendChatMessage(undefined, e.currentTarget.value);
          }
        }}
        placeholder={t(chat.busy ? "assistant.queuePlaceholder" : "assistant.messagePlaceholder")}
        aria-label={t("reader.messageAssistant")}
        data-chat-box=""
        className="field-sizing-content max-h-40 min-h-8 basis-full resize-none rounded-xl bg-sand-100 px-3 py-1.5 text-[12.5px] outline-none placeholder:text-sand-500"
      />
      <VoiceTypingButton track="assistant-card-voice-typing" className="ml-auto size-8" size={14} />
      {/* While an answer runs the button is Stop, or Queue once a message is
          composed (SPEC.md §7). */}
      <button
        type="submit"
        data-track={chat.busy && chat.input.trim() ? "assistant-queue" : "assistant-card-send"}
        onClick={(e) => {
          if (!chat.busy || chat.input.trim()) return;
          e.preventDefault();
          stopAssistantChat();
        }}
        disabled={!chat.busy && !chat.input.trim()}
        data-tip={chat.busy ? t(chat.input.trim() ? "assistant.queueTitle" : "reader.stopAssistant") : t("reader.sendTitle")}
        aria-label={chat.busy && !chat.input.trim() ? t("reader.stopAssistant") : undefined}
        className={SEND_CLASS}
      >
        {chat.busy ? (chat.input.trim() ? t("assistant.queue") : <StopIcon size={11} />) : t("reader.send")}
      </button>
      {/* Delete, out of the head (card-more.tsx). */}
      <CardMore
        items={
          chat.noteId
            ? [
                {
                  label: t("common.delete"),
                  tip: t("reader.deleteConversationTitle"),
                  track: "assistant-card-delete",
                  icon: <TrashIcon size={13} />,
                  danger: true,
                  onSelect: deleteAssistantConversation,
                },
              ]
            : []
        }
        className={CARD_ACTION}
      />
    </form>
    {chat.sendError && (
      <p data-send-error role="alert" className={`${chipsClassName} text-[12px] font-medium text-red-600`}>
        {chat.sendError}
      </p>
    )}
    </>
    )}
    <AnswerTint rects={answerTintRects} />
    {answerSelection && (
      <AnswerToolbar
        selection={answerSelection}
        canSideChat={assistantChat?.noteId != null}
        onSideChat={startChatSideChat}
        onAsk={askAboutThisInChat}
        onComment={openChatComment}
      />
    )}
    </>
  );
  // The card's title once its output continued into a conversation.
  const toolPlus = (card: ToolChat) => card.chatOpen || card.conversation.length > 0;

  // Expand: the conversation read whole over the pane (SPEC.md §21). The card
  // stays open under the view, so closing it puts the reader back where the
  // card was, at the scroll position the pane left.
  // The focus goes with the reader: in the card's box, Expand moves it to
  // the view's box, and closing the view moves it back.
  const focusBox = (scope: string) =>
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`${scope} textarea`)?.focus({ preventScroll: true }));
  const boxHasFocus = (scope: string) => document.activeElement?.matches(`${scope} textarea`) === true;
  function openConversationView(kind: "assistant" | "explain" | "simplify") {
    const container = containerRef.current;
    if (container && !conversationViewRef.current) {
      conversationReturnScroll.current = container.scrollTop;
      // Before the scroll: the pane at its top under the view is no reading
      // position, and the save that follows the scroll reads this.
      conversationViewRef.current = true;
      container.scrollTo({ top: 0 });
    }
    const typing = boxHasFocus(CARD_OF_LAYER[kind]);
    setConversationView(kind);
    if (typing) focusBox("[data-conversation-view]");
  }
  function closeConversationView() {
    const kind = conversationView;
    const typing = boxHasFocus("[data-conversation-view]");
    setConversationView(null);
    const container = containerRef.current;
    if (container && viewOpenedAtLoadRef.current) {
      // Opened by the load, before the page stood at the reading position:
      // the reader goes back to the position the tab kept.
      viewOpenedAtLoadRef.current = false;
      conversationReturnScroll.current = null;
      let kept: ReadingPosition | null = null;
      try {
        kept = parseReadingPosition(sessionStorage.getItem(positionStoreKey));
      } catch {
        kept = null;
      }
      if (kept) applyReadingPosition(container, kept, false);
    } else if (container && conversationReturnScroll.current !== null) {
      container.scrollTo({ top: conversationReturnScroll.current });
      conversationReturnScroll.current = null;
    }
    if (typing && kind) focusBox(CARD_OF_LAYER[kind]);
  }
  // The open cards across a full page load (lib/open-cards.ts): which stored
  // cards are open and which one is read whole, kept in the tab as they
  // change. After a load each opens again from its mark, the way a click on
  // the mark opens it, and the view opens over its card.
  const assistantNoteId = assistantChat?.noteId ?? null;
  const explainNoteId = bubble?.noteId ?? null;
  const simplifyNoteId = simplifyCard?.noteId ?? null;
  const openCardsLoadRef = useRef<{ documentId: string; kept: OpenCards | null; done: boolean } | null>(null);
  const [openCardsRestored, setOpenCardsRestored] = useState(0);
  const viewAfterLoadRef = useRef<OpenCardKind | null>(null);
  useEffect(() => {
    if (embedded) return;
    if (openCardsLoadRef.current?.documentId !== documentId) {
      openCardsLoadRef.current = { documentId, kept: readOpenCards(documentId), done: false };
      // The Extract page opens at once: it needs no mark.
      const extract = readOpenExtract(documentId);
      if (extract !== undefined && !distillOpenRef.current) openDistillPage(extract);
    }
    const load = openCardsLoadRef.current;
    if (load.done) return;
    const finish = () => {
      load.done = true;
      setOpenCardsRestored((n) => n + 1);
    };
    const kept = load.kept;
    if (!kept) {
      finish();
      return;
    }
    // The marks paint after the page stands (the page editor's later still).
    const opened = new Set<string>();
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const container = containerRef.current;
      for (const card of kept.cards) {
        if (opened.has(card.noteId) || !container) continue;
        const sourceId = Object.entries(annotationBubblesRef.current).find(([, stored]) => stored.noteId === card.noteId)?.[0];
        if (!sourceId || !markOfSource(container, sourceId)) continue;
        opened.add(card.noteId);
        window.dispatchEvent(new CustomEvent("dissect:open-annotation", { detail: { sourceId } }));
        if (kept.view === card.kind) viewAfterLoadRef.current = card.kind;
      }
      if (opened.size === kept.cards.length || tries >= 40) {
        window.clearInterval(timer);
        finish();
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [documentId, embedded]);
  useEffect(() => {
    const kind = viewAfterLoadRef.current;
    const noteId = kind === "assistant" ? assistantNoteId : kind === "explain" ? explainNoteId : kind === "simplify" ? simplifyNoteId : null;
    if (!kind || !noteId) return;
    viewAfterLoadRef.current = null;
    openConversationView(kind);
    viewOpenedAtLoadRef.current = true;
    // The reader was in the view: its box takes the focus once it is drawn.
    let frames = 0;
    const focusWhenDrawn = () => {
      const box = document.querySelector<HTMLTextAreaElement>("[data-conversation-view] textarea");
      if (box) box.focus({ preventScroll: true });
      else if ((frames += 1) < 30) requestAnimationFrame(focusWhenDrawn);
    };
    requestAnimationFrame(focusWhenDrawn);
    // openConversationView reads refs and the pane alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistantNoteId, explainNoteId, simplifyNoteId]);
  useEffect(() => {
    if (embedded || !openCardsLoadRef.current?.done || openCardsLoadRef.current.documentId !== documentId) return;
    const cards: OpenCards["cards"] = [];
    if (assistantNoteId) cards.push({ kind: "assistant", noteId: assistantNoteId });
    if (explainNoteId) cards.push({ kind: "explain", noteId: explainNoteId });
    if (simplifyNoteId) cards.push({ kind: "simplify", noteId: simplifyNoteId });
    writeOpenCards(documentId, { cards, view: conversationView });
    writeOpenExtract(documentId, distillOpen ? distillShownId : undefined);
  }, [documentId, embedded, openCardsRestored, assistantNoteId, explainNoteId, simplifyNoteId, conversationView, distillOpen, distillShownId]);
  // A document left by a click forgets its cards; a page load runs no cleanup.
  useEffect(() => {
    if (embedded) return;
    return () => {
      if (openCardsLoadRef.current?.documentId === documentId && openCardsLoadRef.current.done) {
        writeOpenCards(documentId, null);
        writeOpenExtract(documentId, undefined);
      }
    };
  }, [documentId, embedded]);
  // Expand, on the header of every card that holds a conversation.
  // Every action in a card's header is one button: a 24px circle around a
  // 13px glyph, the same on the explanation, the simplification, the
  // analysis, the visualization, and the assistant's card. The rating sits
  // at the card's foot, not in the header (SPEC.md §25). On a touch screen
  // the circle takes the toolbar's finger size.
  const CARD_ACTION =
    "flex size-6 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:size-9";
  const expandButton = (kind: "assistant" | "explain" | "simplify") => (
    <button
      // A press keeps the focus where it was, so the view's box takes it
      // from the card's box.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => openConversationView(kind)}
      data-track={`${kind}-expand`}
      className={CARD_ACTION}
      aria-label={t("reader.expandConversation")}
      data-tip={t("reader.expandConversationTitle")}
    >
      <ExpandIcon size={13} />
    </button>
  );
  // A tool card's ⋯ (card-more.tsx): Regenerate and Delete, out of the head.
  const bubbleMore = (card: ExplainBubble): CardMoreItem[] => [
    ...(!card.streaming && !card.busy && card.anchor
      ? [
          {
            label: t("common.regenerate"),
            tip: t(
              card.kind === "analyze"
                ? "reader.regenerateAnalysisTitle"
                : card.kind === "visualize"
                  ? "reader.regenerateVisualizationTitle"
                  : "reader.regenerateExplanationTitle",
            ),
            track: `${card.kind}-regenerate`,
            icon: <RegenerateIcon size={13} />,
            onSelect: () => void regenerateBubble(),
          },
        ]
      : []),
    ...(card.noteId && !card.streaming
      ? [
          {
            label: t("common.delete"),
            tip: t(
              card.kind === "analyze"
                ? "reader.deleteAnalysisTitle"
                : card.kind === "visualize"
                  ? "reader.deleteVisualizeTitle"
                  : "reader.deleteExplainTitle",
            ),
            track: `${card.kind}-delete`,
            icon: <TrashIcon size={13} />,
            danger: true,
            onSelect: deleteExplain,
          },
        ]
      : []),
  ];
  const simplifyMore = (card: SimplifyCard): CardMoreItem[] => [
    ...(!card.streaming && !card.busy
      ? [
          {
            label: t("common.regenerate"),
            tip: t("reader.regenerateSimplifyTitle"),
            track: "simplify-regenerate",
            icon: <RegenerateIcon size={13} />,
            onSelect: () => void regenerateSimplify(),
          },
        ]
      : []),
    ...(card.noteId && !card.streaming
      ? [
          {
            label: t("common.delete"),
            tip: t("reader.deleteSimplifyTitle"),
            track: "simplify-delete",
            icon: <TrashIcon size={13} />,
            danger: true,
            onSelect: deleteSimplify,
          },
        ]
      : []),
  ];

  // A pending link's banner (SPEC.md §6). The block reader's band holds it
  // between Contents and the controls, where no word sits.
  const bandBanner = !split && !transcript && !embedded && !richText;
  const linkBanner = pickHere ? (
      <div
        data-link-banner
        data-link-pick
        className={`pointer-events-auto flex max-w-full items-center gap-1 rounded-[14px] bg-card pr-1 pl-4 shadow-float ${bandBanner ? "py-0.5" : "min-w-0 py-1"}`}
      >
        <span className="min-w-0 py-[3px] text-[12.5px] leading-[18px] text-sand-700">{t("reader.pickBanner")}</span>
        <button
          onClick={() => storeLinkPick(null)}
          data-track="cancel-link-pick"
          aria-label={t("reader.cancelLink")}
          data-tip={t("reader.cancelLink")}
          className={`flex ${bandBanner ? "size-6" : "size-7"} shrink-0 items-center justify-center rounded-full text-xs text-sand-500 hover:bg-sand-100 hover:text-clay-700`}
        >
          ✕
        </button>
      </div>
  ) : (
      <Presence show={pendingLink !== null && !embedded} exit="fade">
        {pendingLink && !embedded && (
          <div
            data-link-banner
            // Too narrow a band for it: it wraps under the controls. Its
            // sentence wraps too, so the steps always show: one line is a
            // pill, more lines a rounded box.
            className={`pointer-events-auto flex max-w-full items-center gap-1 rounded-[14px] bg-card pr-1 pl-4 shadow-float ${bandBanner ? "min-w-[min(100%,24rem)] py-0.5" : "min-w-0 py-1"}`}
          >
            <span className="min-w-0 py-[3px] text-[12.5px] leading-[18px] text-sand-700">
              {t("reader.linkingBanner", {
                // In the band, a shorter quote leaves room for the steps.
                quote:
                  pendingLink.anchor.quotedText.slice(0, bandBanner ? 24 : 48) +
                  (pendingLink.anchor.quotedText.length > (bandBanner ? 24 : 48) ? "…" : ""),
              })}
            </span>
            {/* The other end can be an annotation or a note (SPEC.md §13):
                the two full pages list every one, each with Link here. */}
            <button
              onClick={() => router.push(`/n/${notebookId}/annotations?doc=${encodeURIComponent(documentId)}`)}
              data-track="link-pick-annotation"
              className="shrink-0 rounded-full bg-sand-100 px-2.5 py-0.5 text-[12px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
            >
              {t("panes.annotations")}
            </button>
            <button
              onClick={() => router.push(`/n/${notebookId}/notes?doc=${encodeURIComponent(documentId)}`)}
              data-track="link-pick-note"
              className="shrink-0 rounded-full bg-sand-100 px-2.5 py-0.5 text-[12px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
            >
              {t("panes.notes")}
            </button>
            <button
              onClick={() => broadcastPendingLink(null)}
              data-track="cancel-link"
              aria-label={t("reader.cancelLink")}
              data-tip={t("reader.cancelLink")}
              className={`flex ${bandBanner ? "size-6" : "size-7"} shrink-0 items-center justify-center rounded-full text-xs text-sand-500 hover:bg-sand-100 hover:text-clay-700`}
            >
              ✕
            </button>
          </div>
        )}
      </Presence>
  );
  // Below md, outside a split view, Contents and Collapse are rows of the
  // top menu (top-menu.tsx), so a phone's band holds Read aloud alone. The
  // Collapse button still draws while the article collapses or is collapsed:
  // the run's Stop and the way back stay one press away.
  const inTopMenu = !split && !transcript && !embedded;
  // The article menu: the Contents button (SPEC.md §26) and the list it
  // opens — the article's parts, each a jump to its block. In Normal view it
  // floats at the top left of the pane and stays there as the article
  // scrolls: a sticky block with no height, like the controls at the top
  // right, so the text runs under it, and only the controls take pointer
  // events. In a split view it sits in the pane header, always in reach,
  // and its list drops below the header from the pane's left edge, inside
  // the pane (SPEC.md §6). A transcript has the
  // video pane's own tools instead (SPEC.md §11).
  const articleMenu = (
      <div
        data-track-surface="article-menu"
        className={
          split ? "flex shrink-0 items-center" : "pointer-events-none sticky top-4 z-30 h-0 print:hidden"
        }
      >
        <div
          className={
            split
              ? "flex w-max items-start gap-1.5 [&_nav]:absolute [&_nav]:top-full [&_nav]:left-3 [&_nav]:mt-2 [&_nav]:w-[min(400px,calc(100%-24px))]"
              : "absolute top-0 left-4 flex w-[min(400px,calc(100%-32px))] flex-col items-start gap-1.5"
          }
        >
          <ContentsMenu documentId={documentId} open={contentsOpen} onOpenChange={setContentsOpen} inTopMenu={inTopMenu} />
          {/* Download and History, after Contents (document-actions.tsx). */}
          <DocumentActionsSlot documentId={documentId} look="band" />
        </div>
      </div>
  );
  // Extract: a link into the extract page. While a run is going, a progress
  // bar shows under its button. Top right of
  // the page in Normal view; the end of the pane header in a split view. A
  // transcript has none: the video pane has its own tools (SPEC.md §11).
  // On a narrow screen Extract and Collapse draw tighter, so Extract (n) and
  // Collapse NEW keep one row beside Contents on a 390 screen.
  const distillButton = (
        <>
        <div className="relative">
          <button
            onClick={() => openDistillPage(distillShownId)}
            data-track="distill-page"
            className="flex items-center gap-1.5 rounded-full bg-sand-100 px-3.5 max-sm:gap-1 max-sm:px-3 py-1.5 text-xs font-semibold text-sand-600 shadow-soft hover:text-clay-800"
            data-tip={t("reader.distillButtonTitle")}
          >
            <QuoteIcon size={13} />
            {t("reader.distill")}
            {allDistillations.length > 0 ? ` (${allDistillations.length})` : ""}
          </button>
          {distillRun && (
            <span aria-hidden className="progress-track absolute right-1.5 -bottom-[7px] left-1.5">
              <span className="progress-fill" />
            </span>
          )}
        </div>
        </>
  );

  // Collapse (SPEC.md §28): the button at the top right, beside Extract.
  // Pressed, every block shows its core and the button reads Collapsed;
  // pressed again, the article shows whole.
  function pressCollapse() {
    collapseNew.seen();
    // A page editor collapses in Viewing: Editing needs the words.
    const page = richText && !collapseOn ? pageEditorIn(containerRef.current) : null;
    // Collapse off goes back to the mode it left.
    if (page?.isEditable) fireDocs(page, DOCS_EVENT.mode, { mode: "viewing", collapse: true } satisfies ModeRequest);
    void toggleCollapse();
  }
  const topMenuRows = inTopMenu ? (
    <TopMenuRows>
      {!richText && (
        <button
          data-top-row
          role="menuitem"
          onClick={() => setContentsOpen(true)}
          data-track="top-menu:contents"
          className={TOP_ROW}
        >
          <ContentsIcon size={16} />
          {t("reader.contents")}
        </button>
      )}
      <button
        data-top-row
        role="menuitem"
        onClick={pressCollapse}
        data-track={collapseBusy ? "top-menu:collapse-stop" : collapseOn ? "top-menu:collapse-off" : "top-menu:collapse"}
        aria-pressed={collapseOn}
        className={TOP_ROW}
      >
        {collapseBusy ? <SpinnerIcon size={16} className="motion-safe:animate-spin" /> : <CollapseIcon size={16} />}
        {t(collapseBusy ? "reader.collapsing" : collapseOn ? "reader.collapsed" : "reader.collapse")}
      </button>
    </TopMenuRows>
  ) : null;
  const collapseButton = (
    <button
      onClick={pressCollapse}
      data-track={collapseBusy ? "collapse-stop" : collapseOn ? "collapse-off" : "collapse"}
      aria-pressed={collapseOn}
      data-tip={t(
        collapseBusy ? "reader.collapseStopTitle" : collapseOn ? "reader.collapseOffTitle" : "reader.collapseTitle",
      )}
      className={`flex items-center gap-1.5 rounded-full px-3.5 max-sm:gap-1 max-sm:px-3 py-1.5 text-xs font-semibold shadow-soft disabled:opacity-60 ${
        inTopMenu && !collapseOn && !collapseBusy ? "max-md:hidden " : ""
      }${
        collapseOn ? "bg-ink text-paper" : "bg-sand-100 text-sand-600 hover:text-clay-800"
      }${collapseNew.isNew ? ` ${NEW_GLOW_CLASS}` : ""}`}
    >
      {collapseBusy ? <SpinnerIcon size={13} className="motion-safe:animate-spin" /> : <CollapseIcon size={13} />}
      {/* On a narrow screen the running button is the spinner and Stop, so
          it keeps its place in the row beside Extract; under 380 px the
          button at rest is its icon, the label for screen readers, so the
          band keeps one row. */}
      <span className={collapseBusy ? "max-sm:sr-only" : "max-[380px]:sr-only"}>
        {t(collapseBusy ? "reader.collapsing" : collapseOn ? "reader.collapsed" : "reader.collapse")}
      </span>
      {collapseBusy && <StopPill />}
      {collapseNew.isNew && <NewPill />}
    </button>
  );
  // Read aloud (read-aloud.tsx): the button at the top right, before
  // Collapse. With text highlighted, a press reads the highlighted text and
  // nothing else, as the toolbar's Read aloud does. With none, a press turns
  // the pick on (read-aloud-pick.tsx): the pointer becomes the pick cursor,
  // and a click on a word reads from that word to the document's end. A
  // second press or Escape turns the pick off. While it reads, the button
  // pauses, then resumes; ✕ stops.
  function startReadAloud() {
    readAloudNew.seen();
    if (popover && passageText(popover.anchor).trim()) {
      void speakSelection();
      return;
    }
    setPopover(null);
    setSubmenu(null);
    setReadPick(!readPick);
  }
  function readFromWord(ids: string[], tail: string) {
    if (piecesFromWord(blocks, ids, tail).length === 0) return;
    setReadPick(false);
    // One voice at a time: the selection's reading stops.
    stopVoice();
    // A conversation is read in speaker voices (lib/voice/speakers.ts).
    readAloud.start(fetchSpeakerVoices(documentId, title, blocks).then((voices) => piecesFromWord(blocks, ids, tail, voices)));
  }
  const readAloudActive = readAloud.state !== "idle";
  const readAloudControl = readAloudActive ? (
    <span className="flex items-center rounded-full bg-ink text-xs font-semibold text-paper shadow-soft">
      <button
        onClick={() => (readAloud.state === "paused" ? readAloud.resume() : readAloud.pause())}
        data-track={readAloud.state === "paused" ? "read-document-resume" : "read-document-pause"}
        className="flex items-center gap-1.5 rounded-l-full py-1.5 pr-2 pl-3.5 max-sm:gap-1 max-sm:pl-3"
      >
        {readAloud.state === "loading" ? (
          <SpinnerIcon size={13} className="motion-safe:animate-spin" />
        ) : readAloud.state === "paused" ? (
          <PlayIcon size={13} />
        ) : (
          <PauseIcon size={13} />
        )}
        <span className="max-[380px]:sr-only">
          {t(readAloud.state === "paused" ? "reader.readResume" : "reader.readPause")}
        </span>
      </button>
      <button
        onClick={readAloud.stop}
        data-track="read-document-stop"
        aria-label={t("reader.stopReading")}
        className="rounded-r-full py-1.5 pr-3 pl-1.5 opacity-80 hover:opacity-100"
      >
        ✕
      </button>
    </span>
  ) : (
    <button
      onClick={startReadAloud}
      data-read-aloud
      data-track={readPick ? "read-document-pick-cancel" : "read-document"}
      aria-pressed={readPick}
      className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold shadow-soft max-sm:gap-1 max-sm:px-3 ${
        readPick ? "bg-clay text-clay-fg" : "bg-sand-100 text-sand-600 hover:text-clay-800"
      }${readAloudNew.isNew ? ` ${NEW_GLOW_CLASS}` : ""}`}
    >
      <VolumeIcon size={13} />
      {/* Alone in a phone's band, the button keeps its words at any width. */}
      <span className={inTopMenu ? undefined : "max-[380px]:sr-only"}>
        {t(readPick ? (coarse ? "reader.readPickTouch" : "reader.readPick") : "reader.readDocument")}
      </span>
      {readAloudNew.isNew && <NewPill />}
    </button>
  );
  // The speed menu opens under the button on hover (read-aloud.tsx). The
  // button and its parts carry no tooltip: the menu is where it would be.
  const readAloudButton = !readable ? null : (
    <ReadAloudSpeed label={t("reader.readSpeed")} open={readAloudActive || readPick}>
      {readAloudControl}
    </ReadAloudSpeed>
  );
  // The annotation each card over the article holds, as a reference
  // (lib/annotation-reference.ts): what its grip and a hold on it drag.
  const annotationCardReference = annotationCard
    ? annotationReference({
        noteId: annotationCard.noteId,
        sourceId: annotationCard.sourceId,
        kind: annotationCard.kind,
        quote: annotationCard.quotedText,
        content: annotationCard.saved,
      })
    : null;
  const bubbleReference =
    bubble && !bubble.streaming
      ? annotationReference({
          noteId: bubble.noteId,
          sourceId: bubble.noteId ? sourceIdOfNote(bubble.noteId) : null,
          kind: bubble.kind,
          quote: bubble.anchor ? passageText(bubble.anchor) : null,
          content: bubble.text,
          turns: bubble.conversation.length,
        })
      : null;
  const simplifyReference =
    simplifyCard && !simplifyCard.streaming
      ? annotationReference({
          noteId: simplifyCard.noteId,
          sourceId: simplifyCard.noteId ? sourceIdOfNote(simplifyCard.noteId) : null,
          kind: "simplify",
          quote: passageText(simplifyCard.anchor),
          content: simplifyCard.text,
          turns: simplifyCard.conversation.length,
        })
      : null;
  const assistantReference = assistantChat
    ? annotationReference({
        noteId: assistantChat.noteId,
        sourceId: assistantChat.noteId ? sourceIdOfNote(assistantChat.noteId) : null,
        kind: "assistant",
        quote: assistantChat.anchor ? passageText(assistantChat.anchor) : null,
        content: assistantChat.messages.map((m) => m.content).join(" "),
        turns: assistantChat.messages.length,
      })
    : null;
  // The stored comment's own card, opened from its mark: its grip and a hold
  // drag the comment like the tool cards' drag theirs.
  const commentSourceId = commentCard?.noteId ? sourceIdOfNote(commentCard.noteId) : null;
  const commentReference =
    commentCard && !commentCard.busy
      ? annotationReference({
          noteId: commentCard.noteId,
          sourceId: commentSourceId,
          kind: "comment",
          quote: commentCard.anchor ? passageText(commentCard.anchor) : null,
          content: commentCard.saved,
        })
      : null;
  // The plan's checklist and its buttons: under the answer in the chat card
  // that proposed it, or in the card at the window's foot for the panel's.
  // In a card the answer above says what the plan is, so the plan is its
  // action rows and Apply alone; the panel's card, far from its answer,
  // keeps its title and the reply.
  const planAlone = planFrom === "panel";
  const planBody = aiPlan ? (
    <>
      {planAlone && (
        <div className="mb-2 flex items-center gap-2">
          <SparkleIcon size={15} className="text-clay" />
          <span className="font-display text-[15px]">{t("reader.assistantPlan")}</span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {planAlone && aiPlan.reply && (
        <div className="mb-2 text-[13px]">
          <Markdown>{aiPlan.reply}</Markdown>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        {aiPlan.actions.map((action, i) => (
          <label
            key={i}
            className="flex cursor-pointer items-start gap-2 rounded-xl bg-sand-100 px-3 py-2 text-[12.5px]"
          >
            <input
              type="checkbox"
              className="mt-0.5 shrink-0 accent-clay pointer-coarse:size-5"
              checked={planChecked.has(i)}
              onChange={() =>
                setPlanChecked((prev) => {
                  const next = new Set(prev);
                  if (next.has(i)) next.delete(i);
                  else next.add(i);
                  return next;
                })
              }
            />
            <span className="min-w-0">
              <span className="mr-1.5 rounded-full bg-sand-200 px-2 py-0.5 text-[10px] font-semibold text-sand-700">
                {t(ACTION_LABEL_KEY[action.type])}
              </span>
              {action.description}
              {actionDetail(action, blocks, attachedDocuments, t) && (
                <span className="mt-0.5 block whitespace-pre-line text-[11px] text-sand-500">
                  {actionDetail(action, blocks, attachedDocuments, t)}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
      </div>
      {aiPlan.warnings.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
          {aiPlan.warnings.map((w, i) => (
            <li key={i} className="text-[11.5px] font-medium text-amber-700 dark:text-amber-400">
              ⚠ {w}
            </li>
          ))}
        </ul>
      )}
      <div className={`${planAlone ? "mt-3" : "mt-2"} flex items-center gap-2`}>
        <button
          disabled={planChecked.size === 0}
          onClick={() => void approvePlan()}
          data-track="plan-apply"
          data-tip={t("reader.applyActionsTitle")}
          className={ACCEPT_CLASS}
        >
          {t("reader.applyActions", { n: planChecked.size, s: plural(planChecked.size) })}
        </button>
        <button
          onClick={() => setAiPlan(null)}
          data-track="plan-cancel"
          data-tip={t("reader.discardPlanTitle")}
          className={REJECT_CLASS}
        >
          {t("common.reject")}
        </button>
      </div>
    </>
  ) : null;
  // The card that shows the plan; a plan whose card is closed waits for it.
  // A side chat shows its own plan; the main thread's waits in the main
  // thread, and a side chat with no answer yet shows none (TOOL13-03).
  const shownThreadNoteId = assistantChat?.openKey ? (chatOpenSide?.noteId ?? null) : (assistantChat?.noteId ?? null);
  const planInCard =
    aiPlan !== null &&
    planFrom === "chat" &&
    assistantChat !== null &&
    (assistantChat.openKey
      ? planNoteId !== null && shownThreadNoteId === planNoteId
      : planNoteId === null || shownThreadNoteId === null || shownThreadNoteId === planNoteId);
  // A plan lands under its answer: the turns show the answer from its start,
  // the plan under it (TOOL13-02).
  useEffect(() => {
    if (!planInCard) return;
    const raf = requestAnimationFrame(() => {
      const el = chatScrollRef.current;
      const answer = el ? [...el.querySelectorAll<HTMLElement>("[data-chat-answer]")].pop() : undefined;
      if (!el || !answer) return;
      el.scrollTop += answer.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    });
    return () => cancelAnimationFrame(raf);
  }, [planInCard, chatMessageCount]);
  // The assistant's turns (SPEC.md §7, §21): the card draws them, and the
  // full conversation view draws the same turns wider: each answer with its
  // rating and Save as note, the plan under its answer, the queue. While the
  // view is open the plan shows in the view only.
  const assistantTurns = (chat: AssistantChat, inView: boolean) => (
    <>
      {(chatOpenSide ? chatOpenSide.messages : chat.messages).map((message, i, list) =>
        message.role === "user" ? (
          <p
            key={i}
            data-chat-question
            className={`self-end rounded-2xl bg-clay-100 whitespace-pre-wrap text-clay-800 ${
              inView ? "ml-10 px-3.5 py-2 text-[13.5px]" : "ml-6 px-3 py-1.5 text-[12.5px]"
            }`}
          >
            {message.content}
          </p>
        ) : (
          <div
            key={i}
            // An older answer shows its rating row on hover or focus; a
            // tap focuses the answer on a touch screen (TOOL13-12).
            tabIndex={-1}
            data-chat-answer
            className={`group/answer outline-none ${inView ? "text-[14px]" : "text-[13px]"}`}
          >
            {/* Highlighting the answer offers the side chat, the quoted
                question, and the comment (SPEC.md §7). */}
            <div {...{ [ANSWER_MARK]: "" }}>
              <AnswerMarkdown>{message.content}</AnswerMarkdown>
            </div>
            {/* The rating (SPEC.md §25): the question and the selection
                it ran on, the answer it gave; the suggestions' row
                rates the suggestions. */}
            {message.suggestKey ? (
              <SuggestionRow runKey={message.suggestKey} />
            ) : !chat.busy && (
              <div
                className={`mt-1 flex flex-wrap items-center gap-2${
                  i < list.findLastIndex((m) => m.role === "assistant")
                    ? " opacity-0 transition-opacity group-focus-within/answer:opacity-100 group-hover/answer:opacity-100"
                    : ""
                }`}
              >
                <RatingButtons
                  tool="act"
                  input={[chat.anchor?.quotedText ?? "", list[i - 1]?.content ?? ""]
                    .filter(Boolean)
                    .join("\n\n")}
                  output={message.content}
                  notebookId={notebookId}
                  documentId={documentId}
                  noteId={chatNoteId}
                  inRow
                />
                <SaveAsNote
                  notebookId={notebookId}
                  documentId={documentId}
                  origin="act"
                  question={list[i - 1]?.content ?? ""}
                  selection={chat.anchor?.quotedText ?? ""}
                  answer={message.content}
                  className="ml-auto"
                />
              </div>
            )}
          </div>
        ),
      )}
      {chat.busy && <ThinkingIndicator className="py-0.5 text-[12px]" />}
      {/* The plan this conversation proposed, under its answer (SPEC.md
          §7): it scrolls with the turns, so a short card still shows
          the answer, and the box stays the card's last row. */}
      {planInCard && inView === (conversationView === "assistant") && (
        <div data-plan-in-card className="flex shrink-0 flex-col rounded-2xl border border-line bg-sand-50 p-3">
          {planBody}
        </div>
      )}
      <QueuedList items={chatQueueShown(chat)} onRemove={removeQueuedChat} />
    </>
  );
  const planFloats = aiPlan !== null && planFrom === "panel";
  const barKey = bar ? barRunKey(bar) : null;
  const barAsked = bar
    ? bar.busy
      ? (bar.sent ?? null)
      : barKey && !bar.error
        ? (bar.messages.findLast((m) => m.role === "user")?.content ?? null)
        : null
    : null;
  // The bar on an image (SPEC.md §7).
  const barFigure = bar?.figure === true;
  // The starter the bar's empty box shows; Tab takes it. On an image it is
  // the image's own command (the words under it), with no model asked.
  const barStarter =
    !bar || bar.busy || barKey || bar.input !== ""
      ? null
      : barFigure
        ? t(FIGURE_CHIPS[0].command)
        : starterKey
          ? (starters[starterKey] ?? null)
          : null;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* A split view's pane header (SPEC.md §6). On a transcript it carries
          the document only, one row above the scroller; on an article it
          stands inside the scroller (below). */}
      {split && transcript && <div className={PANE_HEADER}>{paneHeader}</div>}
    <div
      ref={containerRef}
      data-reader-root
      onDragOver={onArticleDragOver}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) hideDropLine();
        imageDrop.handlers.onDragLeave(e);
      }}
      onDrop={onArticleDrop}
      onPaste={onArticlePaste}
      // The inline restore script finds this pane's stored reading position by
      // its document (lib/reading-position.ts), and the account's copy here.
      // An embedded layer has none.
      data-document-id={embedded ? undefined : documentId}
      data-account-position={
        keepsAccountCopy && accountPosition ? JSON.stringify(accountPosition) : undefined
      }
      // A blank document or an import: the cards take the page editor's look,
      // and the page moves left by --docs-shift (SPEC.md §29). An import
      // keeps the notes tray open (lib/reading-position.ts).
      data-page-editor={richText ? "" : undefined}
      data-import={richText?.imported ? "" : undefined}
      data-docs-shift={richText && docsShift > 0 ? "" : undefined}
      // The column moves left to make room for a side card (SPEC.md §6, globals.css).
      data-cards-room={!richText && cardsRoom > 0 ? "" : undefined}
      style={
        richText
          ? ({ "--docs-shift": `${docsShift}px` } as React.CSSProperties)
          : cardsRoom > 0
            ? ({ "--cards-room": `${cardsRoom}px` } as React.CSSProperties)
            : undefined
      }
      // While the extract page is open it scrolls itself; the article
      // underneath must not scroll away, so the pane clips instead. An
      // embedded layer scrolls with the pane around it.
      className={
        embedded
          ? "relative min-w-0"
          : `relative min-h-0 min-w-0 flex-1 print:overflow-visible ${
              distillOpen || conversationView
                ? "overflow-hidden"
                : "overflow-y-auto"
            }`
      }
    >
      {!split && !transcript && !embedded && !richText && articleMenu}
      {/* An article's pane header — the pane's document, the article menu,
          Extract — stands over the scroller's top, in the place and height
          of the page editor's title row (docs-editor.tsx) or of the block
          article's top padding, so a view switch moves nothing (SPEC.md
          §6). The page editor keeps Collapse under its toolbar. */}
      {split && !transcript && (
        <div
          className={`${PANE_HEADER}${richText ? "" : " bg-paper"}`}
          style={{ position: "sticky", top: 0, zIndex: 40, marginBottom: -44 }}
        >
          {paneHeader}
          {/* A blank document has no Contents. */}
          {!richText && articleMenu}
          <div className="relative ml-auto flex shrink-0 items-center gap-2">
            {readAloudButton}
            {!richText && collapseButton}
            {distillButton}
            {/* The article's errors: under the buttons, over the text. */}
            <div className="absolute top-full right-0 mt-2">
              <ArticleErrors documentId={documentId} />
            </div>
          </div>
        </div>
      )}

      {topMenuRows}
      {/* The block being read aloud (read-aloud.tsx). */}
      {readAloud.blockId && <ReadAloudMark container={containerRef} blockId={readAloud.blockId} />}
      {/* The pick: a click on a word starts the reading there (read-aloud-pick.tsx). */}
      {readPick && readable && <ReadAloudPick container={containerRef} onPick={readFromWord} onCancel={() => setReadPick(false)} />}

      {/* The drop line: where an image dropped on the text lands. */}
      {dropLine && (
        <div
          aria-hidden
          data-drop-line
          className="pointer-events-none absolute z-20 h-0.5 rounded-full bg-clay"
          style={{ top: dropLine.top, left: dropLine.left, width: dropLine.width }}
        />
      )}

      {/* The controls float over the article at the top right of the pane
          and stay there as it scrolls: a sticky block with no height, so the
          text runs under them and never wraps around them. The toast sits
          under the controls, on the right, and wraps before it reaches the
          pane's left side, so the Contents button at the top left never
          covers its words; the article's errors sit under the toast. */}
      <div
        className={`pointer-events-none sticky z-10 h-0 print:hidden ${
          // A blank document's toolbar and its Unitos row hold the top; the
          // toasts sit under them (measured: under-docs-header.ts), as under
          // a split pane's header.
          richText ? "top-[112px]" : split ? "top-[60px]" : "top-4"
        }`}
        style={richText && underDocsHeader !== null ? { top: underDocsHeader } : undefined}
      >
      <div className="absolute top-0 right-4 left-4 flex flex-col items-end gap-2">
      <div
        // Below md the Contents button is in the top menu: the row takes the band's whole width.
        className={`pointer-events-auto flex max-w-[calc(100%-7rem)] flex-wrap-reverse items-center justify-end gap-2 rounded-full max-sm:gap-1.5 [&>*]:shrink-0${inTopMenu ? " max-md:max-w-full" : ""}`}
        data-nudge={!split && !transcript ? "tools" : undefined}
      >
        {bandBanner && linkBanner}
        {editMode && (
          <select
            data-edit-control
            value={font ?? "default"}
            onChange={(e) => void setFont(e.target.value)}
            aria-label={t("reader.readerFont")}
            className="rounded-full bg-sand-100 px-3 py-1.5 text-xs font-semibold text-sand-700 shadow-soft outline-none"
          >
            <option value="default">Figtree</option>
            <option value="serif">{t("reader.fontSerif")}</option>
            <option value="mono">{t("reader.fontMono")}</option>
            <option value="sans">{t("reader.fontSans")}</option>
          </select>
        )}
        {editMode && (
          <button
            data-edit-control
            onClick={toggleEditMode}
            data-track="done"
            className="rounded-full bg-clay px-3.5 py-1.5 text-xs font-semibold text-clay-fg shadow-soft hover:bg-clay-600"
            data-tip={t("reader.backToReading")}
          >
            {t("common.done")}
          </button>
        )}
        {/* Extract is in the side bar (workspace.tsx). */}
        {!split && !transcript && !embedded && !richText && readAloudButton}
        {!split && !transcript && !embedded && !richText && collapseButton}
      </div>
      {/* A pending link's banner: under the controls, beside the toast, so
          it covers no control; in the block reader it stands in the band,
          left of the controls, so it covers no line. Escape or its ✕
          cancels the link. */}
      {!bandBanner && linkBanner}
      <Presence show={toast !== null} exit="fade">
        {toast && (
          <span
            data-reader-toast
            className="pointer-events-auto flex max-w-[min(34rem,100%)] items-center gap-2 rounded-[18px] bg-ink/90 px-3 py-1.5 text-xs leading-snug text-paper"
          >
            <span className="min-w-0">{toast}</span>
            {toastAction && (
              <button
                onClick={toastAction.run}
                data-track="toast-action"
                className="shrink-0 rounded-full bg-paper/20 px-2.5 py-0.5 font-semibold hover:bg-paper/30"
              >
                {toastAction.label}
              </button>
            )}
          </span>
        )}
      </Presence>
      {!split && !transcript && !embedded && <ArticleErrors documentId={documentId} />}
      </div>
      </div>

      {/* The article's band (SPEC.md §6): Contents at the left and Collapse
          and Extract at the right stand on it, and the text scrolls under
          it, so they never sit on a word. It takes no room: the article
          starts where it did, its first line just under the band. On a
          coarse pointer the buttons are taller (34 px): the band reaches
          8 px under them and takes those 10 px of room, so no line, at the
          top or opened mid-article, touches them. */}
      {!split && !transcript && !embedded && !richText && (
        <div aria-hidden data-article-band className="pointer-events-none sticky top-0 z-[9] -mb-12 h-12 bg-paper pointer-coarse:h-[58px] print:hidden" />
      )}

      {/* Not in a split pane: the card would sit over the title. Not on a
          transcript: it has no edit mode. Under the toast, which may reach
          down over it. It yields while a toolbar is open: the stack beside
          the first lines would cut its words. */}
      {editHint && hintBeside && !editMode && !split && !transcript && !embedded && !richText && (
        <div
          onAnimationEnd={hintPlayed}
          className={`hint-fade pointer-events-none absolute top-16 right-5 z-[9] rounded-2xl bg-card px-4 py-2.5 leading-relaxed text-sand-700 shadow-lift print:hidden ${
            coarse ? "max-w-80 text-[13px]" : "max-w-64 text-[12px]"
          }${popover ? " invisible" : ""}`}
        >
          {hintWords()}
        </div>
      )}

      <Reader
        title={title}
        blocks={blocks}
        documentId={documentId}
        highlightsByBlock={highlightsByBlock}
        mode={editMode ? "edit" : "read"}
        font={font}
        columnWidth={columnWidth}
        captionGaps={captionGaps}
        figureRender={figureRender}
        stylesByBlock={stylesByBlock}
        editedByBlock={editedByBlock}
        pages={
          conversion
            ? { notebookId, canEdit, marksByBlock: pageMarksByBlock, sizeByBlock: pageSizeByBlock, conversion }
            : null
        }
        onSaveText={saveBlockEdit}
        onFormatBlock={formatBlock}
        onToggleStyle={toggleStyleSpan}
        onInsertBlock={insertBlock}
        onDeleteBlock={deleteBlock}
        history={{ canUndo: historyDepth.undo > 0, canRedo: historyDepth.redo > 0 }}
        onUndo={() => void runStep(true)}
        onRedo={() => void runStep(false)}
        flushRef={flushEditRef}
        richText={
          richText
            ? {
                ...richText,
                canEdit,
                // Read aloud and Collapse: under the toolbar's right end, as
                // at the article's top right; Extract is in the side bar
                // (workspace.tsx). In a split view each pane keeps its Read
                // aloud and Extract in the pane header.
                aiControls: !embedded ? (
                  <>
                    {!split && readAloudButton}
                    {collapseButton}
                  </>
                ) : null,
                notebookId,
                documents: attachedDocuments,
                // An import's References section stands under its pages,
                // under the page editor's header.
                footer: <Bibliography references={references} />,
                split,
              }
            : null
        }
        transcript={transcript}
        embedded={embedded}
        band={!split && !transcript && !embedded && !richText}
        banner={
          <TranslationBar
            documentId={documentId}
            text={blocks.map((b) => b.text).join("\n").slice(0, 4000)}
            available={translationAvailable}
            onTranslations={setTranslations}
          />
        }
        translations={translations}
        collapse={cores ? { cores, on: collapseOn, flipped: flippedBlocks, flip: flipBlock, off: collapseOff } : null}
        leftOffBlockId={leftOffBlockId}
        accountPositionAtOpen={accountAtOpen !== null}
      />

      {!richText && <Bibliography references={references} />}

      {richText && <CardColumn ref={setColumnHost} split={split} comments={columnComments} />}
      {inColumn(<>
      {/* The chooser of stacked annotations stands on its own, not in the
          annotation card's Presence: it opens with no card open. */}
      {stackChooser && (
        <div
          data-selection-popover
          data-stack-chooser
          role="menu"
          className={`pop-in absolute ${TOOL_LAYER} flex w-60 flex-col gap-0.5 rounded-2xl border border-line bg-card p-1.5 shadow-float`}
          style={{ left: stackChooser.left, top: stackChooser.top }}
        >
          {stackChooser.sources.map((sid) => {
            const tool = annotationBubbles[sid];
            const summary = annotationsBySource[sid];
            // A plain note on the words: its row opens the note in the tray.
            const noteId = tool || summary ? null : noteOfSource(sid);
            if (noteId) {
              const note = notesById.get(noteId);
              const line = note
                ? noteTitle(note.content) || note.gist || markdownPreview(note.content)
                : (anchorOfSource(sid)?.quotedText ?? "");
              return (
                <button
                  key={sid}
                  role="menuitem"
                  data-track="stack-chooser-note"
                  onClick={() => {
                    setStackChooser(null);
                    window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId } }));
                  }}
                  className="flex min-w-0 flex-col items-start rounded-xl px-2.5 py-1.5 text-left hover:bg-sand-100"
                >
                  <span className="text-[10.5px] font-bold tracking-[0.08em] text-clay-600 uppercase">
                    {t("reader.note")}
                  </span>
                  <span className="line-clamp-2 text-[12px] text-sand-700">{line}</span>
                </button>
              );
            }
            // A source with neither a tool nor a summary is a highlight.
            const kind = tool ? tool.kind : (summary?.kind ?? "highlight");
            // What the mark holds, not the words again: a comment's words, a
            // tool's answer, a highlight's comment (a pure highlight stores
            // its quote: its row is its hue alone).
            const held = tool
              ? markdownPreview(tool.content)
              : summary && summary.content !== (summary.quotedText ?? "")
                ? summary.content
                : "";
            return (
              <button
                key={sid}
                role="menuitem"
                data-track="stack-chooser-open"
                onClick={() => {
                  setStackChooser(null);
                  window.dispatchEvent(new CustomEvent("dissect:open-annotation", { detail: { sourceId: sid } }));
                }}
                className="flex min-w-0 flex-col items-start rounded-xl px-2.5 py-1.5 text-left hover:bg-sand-100"
              >
                <span
                  className="flex items-center gap-1.5 text-[10.5px] font-bold tracking-[0.08em] uppercase"
                  style={{ color: annotationKindColor(kind, summary?.color ?? null) }}
                >
                  {kind === "highlight" && (
                    <span
                      aria-hidden
                      className="size-2 rounded-full"
                      style={{ background: annotationKindColor(kind, summary?.color ?? null) }}
                    />
                  )}
                  {t(ANNOTATION_KIND_KEY[kind])}
                </span>
                {held && <span className="line-clamp-2 text-[12px] text-sand-700">{held}</span>}
              </button>
            );
          })}
        </div>
      )}
      {hueLabelAsk && <HueLabelBox key={`${hueLabelAsk.color}:${hueLabelAsk.left}:${hueLabelAsk.top}`} ask={hueLabelAsk} onClose={closeHueLabel} />}
      <Presence show={annotationCard !== null} exit="pop">
      {annotationCard && (
        <div
          data-selection-popover
          data-annotation-card
          // The block reader docks it like a tool card (SPEC.md §6).
          data-side-card={richText ? undefined : "annotation"}
          onPointerDown={holdAnnotation(annotationCardReference)}
          className={`group/hlcard kind-card pop-in absolute ${TOOL_LAYER} w-[300px] rounded-2xl border bg-card p-3 shadow-float${underView}`}
          // The card's border and label carry the annotation's kind color (SPEC.md §6).
          style={{
            top: annotationCard.top,
            left: annotationCard.left,
            width: annotationCard.width,
            ...kindVar(annotationKindColor(annotationCard.kind, annotationCard.color)),
          }}
        >
          {/* The head is the card's handle, as on every tool card: a drag
              moves the card, a hold carries the annotation onto a note
              (dragCard). */}
          <div
            onPointerDown={dragCard(
              () => (annotationCard ? { left: annotationCard.left, top: annotationCard.top } : null),
              (left, top) => setAnnotationCard((c) => (c ? { ...c, left, top } : c)),
              annotationCardReference,
            )}
            style={{ touchAction: "none" }}
            data-no-drag
            data-tip={annotationCardReference && dropOpen ? `${t("reader.dragToMove")}\n${t("reader.holdToNote")}` : t("reader.dragToMove")}
            className="kind-card-head flex cursor-move items-center justify-between select-none"
          >
            <span
              className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase"
              style={{ color: annotationKindColor(annotationCard.kind, annotationCard.color) }}
            >
              {annotationCard.kind === "highlight" ? t("reader.highlight") : t("reader.comment")}
            </span>
            {/* The color's label: a press names it, or renames it. */}
            {annotationCard.kind === "highlight" && (
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  const label = hueLabelOf(annotationCard.color);
                  setHueLabelAsk({
                    color: annotationCard.color ?? "clay",
                    left: box.left,
                    top: box.bottom + 6,
                    title: label?.title ?? "",
                  });
                }}
                data-track="highlight-color-label"
                data-no-drag
                data-tip={t("panels.colorLabelTitle")}
                className="ml-1.5 max-w-28 truncate rounded-full bg-sand-100 px-2 py-0.5 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
              >
                {hueLabelOf(annotationCard.color)?.title ?? t("panels.colorLabel")}
              </button>
            )}
            {/* One head for every card a mark opens (SPEC.md §6): the kind
                and Delete, away from ✕; then Link across texts (a
                highlight) and ✕. */}
            <button
              onClick={() => void deleteAnnotation()}
              data-track="annotation-delete"
              aria-label={t("common.delete")}
              data-tip={annotationCard.kind === "highlight" ? t("reader.deleteHighlightTitle") : t("reader.deleteCommentTitle")}
              disabled={annotationCard.busy}
              className={`ml-1 flex ${cardIcon} items-center justify-center rounded-full text-sand-600 hover:bg-red-50 hover:text-red-600 disabled:opacity-40`}
            >
              <TrashIcon size={coarse ? 15 : 13} />
            </button>
            <span className="ml-auto flex items-center gap-0.5">
              {/* A link across texts starts from the highlight: the next
                  words the reader selects, here or in another text, close it. */}
              {annotationCard.kind === "highlight" && (
                <button
                  onClick={(e) => {
                    window.dispatchEvent(
                      new CustomEvent("dissect:start-link", {
                        detail: { sourceId: annotationCard.sourceId, origin: e.currentTarget },
                      }),
                    );
                    setAnnotationCard(null);
                  }}
                  data-track="link-chip"
                  aria-label={t("reader.linkAcrossTexts")}
                  data-tip={t("reader.linkTitle")}
                  className={`flex ${cardIcon} items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800`}
                >
                  <UnlinkIcon size={coarse ? 15 : 13} />
                </button>
              )}
              <button
                onClick={() => setAnnotationCard(null)}
                data-track="annotation-close"
                aria-label={t("common.close")}
                data-tip={t("common.close")}
                className={`flex ${cardIcon} items-center justify-center rounded-full text-xs text-sand-500 hover:text-clay-800`}
              >
                ✕
              </button>
            </span>
          </div>
          {annotationCard.kind === "highlight" && (
            <div className={`mb-2.5 flex items-center ${coarse ? "gap-3" : "gap-2"}`}>
              {HIGHLIGHT_HUES.map((color) => (
                <button
                  key={color}
                  onClick={() => void recolorAnnotation(color)}
                  data-track={`annotation-recolor:${color}`}
                  disabled={annotationCard.busy}
                  aria-label={t("reader.recolor", { color: t(HUE_KEY[color]) })}
                  data-tip={t("reader.recolor", { color: t(HUE_KEY[color]) })}
                  className={`${coarse ? "size-7" : "size-5"} rounded-full disabled:opacity-40 ${
                    annotationCard.color === color ? "ring-2 ring-sand-600 ring-offset-2" : ""
                  }`}
                  style={{ background: HUE_DOT[color] }}
                />
              ))}
            </div>
          )}
          <KeptTextarea
            handle={annotationFieldRef}
            value={annotationCard.draft}
            saved={annotationCard.saved}
            onCommit={(text) => setAnnotationCard((c) => (c ? { ...c, draft: text } : c))}
            persist={(text) => persistCardDraftNow(annotationCard.noteId, text, annotationCard.saved)}
            onKeyDown={(e) => {
              if (isImeKey(e)) return;
              const styled = markdownStyleKey(e);
              if (styled !== null) {
                setAnnotationCard((c) => (c ? { ...c, draft: styled } : c));
                return;
              }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                const typed = e.currentTarget.value;
                if (typed.trim() !== annotationCard.saved.trim()) void saveAnnotation(typed);
                return;
              }
              if (e.key === "Escape") {
                // This card closes, and only this card (SPEC.md §6).
                e.stopPropagation();
                setAnnotationCard(null);
              }
            }}
            placeholder={t("reader.addCommentPlaceholder")}
            // One line at rest; the field grows while the reader writes, and
            // stays grown while the card holds focus or unsaved words: a
            // field that shrank on the press would move Save from under it.
            rows={1}
            className={`field-sizing-content max-h-48 min-h-9 w-full resize-none rounded-xl bg-sand-100 px-2.5 py-2 text-[13px] outline-none placeholder:text-sand-500 ${
              annotationCard.draft.trim() !== annotationCard.saved.trim()
                ? "min-h-[4.5rem]"
                : "group-focus-within/hlcard:min-h-[4.5rem]"
            }`}
          />
          {/* The mic and Save show once the reader writes: a card opened to
              recolor or delete holds no dead buttons. */}
          <div
            className={`mt-2 items-center justify-end ${
              annotationCard.draft.trim() !== annotationCard.saved.trim() ? "flex" : "hidden group-focus-within/hlcard:flex"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <VoiceTypingButton track="annotation-voice-typing" />
              <button
                onClick={() => void saveAnnotation(annotationFieldRef.current?.value())}
                data-track="annotation-save"
                disabled={annotationCard.busy || annotationCard.draft.trim() === annotationCard.saved.trim()}
                className="rounded-full bg-clay px-3 py-1 text-[11px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
              >
                {t("common.save")}
              </button>
            </span>
          </div>
          <CardReplies noteId={annotationCard.noteId} />
        </div>
      )}
      </Presence>

      <Presence show={extractCard !== null} exit="pop">
      {extractCard &&
        (() => {
          const extraction = allExtractions.find((x) => x.id === extractCard.id);
          if (!extraction) return null;
          return (
            <div
              data-selection-popover
              data-extract-card
              data-side-card={richText ? undefined : "extract"}
              className={`pop-in absolute ${TOOL_LAYER} w-[300px] rounded-2xl bg-card p-3 shadow-float${underView}`}
              style={{ top: extractCard.top, left: extractCard.left, width: extractCard.width }}
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
                  <ExtractIcon size={12} />
                  {t("reader.extractLabel", { label: extraction.label })}
                </span>
                <button
                  onClick={() => setExtractCard(null)}
                  data-track="extract-card-close"
                  aria-label={t("common.close")}
                  data-tip={t("common.close")}
                  className={`flex ${cardIcon} items-center justify-center rounded-full text-xs text-sand-500 hover:text-clay-800`}
                >
                  ✕
                </button>
              </div>
              <div className="-mr-1 max-h-[260px] overflow-y-auto pr-1">
                <p className="text-[10.5px] font-bold tracking-[0.08em] text-sand-500 uppercase">
                  {t("reader.extractCardOrigin")}
                </p>
                <div className="mt-1 flex flex-col gap-1">
                  <ExtractRow
                    span={extraction.origin}
                    origin
                    onJump={jumpToExtractSpan}
                    t={t}
                  />
                </div>
                <p className="mt-3 text-[10.5px] font-bold tracking-[0.08em] text-sand-500 uppercase">
                  {t("reader.extractCardPassages", {
                    n: extraction.spans.length,
                    s: plural(extraction.spans.length),
                  })}
                </p>
                <div className="mt-1 flex flex-col gap-1">
                  {extraction.spans.map((span, i) => (
                    <ExtractRow
                      key={`${span.blockId}:${span.start}:${i}`}
                      span={span}
                      onJump={jumpToExtractSpan}
                      t={t}
                    />
                  ))}
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <AuthorChip createdById={extraction.createdById} />
                {canEdit && (
                  <span className="flex items-center gap-3">
                    <button
                      onClick={() => deleteExtraction(extraction.id)}
                      data-track="extract-card-delete"
                      className="rounded-full px-1 text-xs font-semibold text-red-500 hover:text-red-700 pointer-coarse:px-2.5 pointer-coarse:py-2.5"
                      data-tip={t("reader.deleteExtractionTitle")}
                    >
                      {t("common.delete")}
                    </button>
                  </span>
                )}
              </div>
            </div>
          );
        })()}
      </Presence>

      {connectors.length > 0 && (
        <svg
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 z-10 w-full"
          style={{ height: connectorHeight }}
        >
          {connectors.map((line, i) => (
            <line key={i} className="connector-line" {...line} />
          ))}
        </svg>
      )}

      <Presence show={popover !== null} exit="pop">
      {popover && (
        <div
          data-selection-popover
          data-layer-toolbar
          aria-keyshortcuts="Alt+F10"
          data-track-surface="ai-toolbar"
          onMouseDown={(e) => {
            // Keep the text selection alive under the rail — but let fields
            // take focus, or the inputs could never place a caret.
            const target = e.target as HTMLElement;
            if (target.closest("textarea, input")) return;
            e.preventDefault();
          }}
          // Beside the page editor's page it fades in (docs/css/layer.css).
          className={`${popover.page && popover.side === "right" ? "docs-toolbar-in" : "pop-in"} absolute ${TOOLBOX_LAYER} flex flex-col gap-0.5 rounded-2xl bg-card p-1.5 shadow-float`}
          style={popoverBox}
        >
          {/* A passage over more blocks than an annotation or a note takes
              (MAX_SEGMENTS) says so in place of the tools, before a press
              that could only fail. */}
          {passageTooLong ? (
            <p data-passage-too-long className="max-w-56 px-2.5 py-1.5 text-[12px] leading-snug text-sand-700">
              {t("reader.passageTooLong", { n: MAX_SEGMENTS })}
            </p>
          ) : (<>
          {popover.truncated && (
            <p className="px-2.5 py-1 text-[10.5px] leading-snug text-sand-500">
              {t(popover.page ? "docsLayer.leftOut" : "reader.anchorsFirstParagraph")}
            </p>
          )}
          {popoverKind !== "text" && (
            <p className="px-2.5 py-1 text-[10.5px] leading-snug text-sand-500">
              {t(KIND_LABEL[popoverKind])}
            </p>
          )}
          {popover.term && (
            <p className="px-2.5 py-1 text-[10.5px] leading-snug text-sand-500">
              {t("reader.keyTerm")}
            </p>
          )}
          {/* With a link pending, Link here is the toolbox's first row: the
              selection is the link's other end once it is pressed. */}
          {(pendingLink || pickHere) && !inCore && (
            <button
              disabled={busy}
              onClick={() => void completeLink()}
              data-track="close-link"
              data-tip={t("reader.closeLinkTitle")}
              className={`order-first flex w-full items-center gap-1.5 rounded-full bg-sage-600 ${toolRow} text-left font-semibold text-sage-fg hover:bg-sage-700 disabled:opacity-40`}
            >
              {busy ? <SpinnerIcon size={11} className="motion-safe:animate-spin" /> : <LinkIcon size={11} />}
              {t("reader.closeLink")}
            </button>
          )}

          {/* Highlight: the color dots are the toolbox's first row, and the
              voice ends it. */}
          {has("highlight") && (
          <div
            className={`order-first flex items-center justify-around rounded-full ${coarse ? "px-2 py-2" : "px-1.5 py-1"}${leadRing("highlight")}`}
          >
            {HIGHLIGHT_HUES.map((color) => (
              <button
                key={color}
                disabled={busy}
                // A comment kept from before rides along only while its box is open.
                onClick={() => void annotate({ color, comment: (submenu === "comment" && commentNow().trim()) || undefined })}
                data-track={`highlight:${color}`}
                aria-label={t("reader.highlightIn", { color: t(HUE_KEY[color]) })}
                data-tip={
                  t(
                    submenu === "comment" && commentDraft.trim() ? "reader.highlightInWithNote" : "reader.highlightIn",
                    { color: t(HUE_KEY[color]) },
                  ) + (hueLabelOf(color) ? ` · ${hueLabelOf(color)!.title}` : "")
                }
                className={`${coarse ? "size-7" : "size-5"} rounded-full transition-transform hover:scale-110 disabled:opacity-40`}
                style={{ background: HUE_DOT[color] }}
              />
            ))}
            {has("readAloud") && voiceButton}
          </div>
          )}
          {toolError?.at === "highlight" && toolError.from === popover.anchor && (
            <p data-tool-error role="alert" className="order-first px-2 py-1 text-[12px] font-medium text-red-600">
              {toolError.text}
            </p>
          )}

          {/* Define (SPEC.md §6): the first row when the selection is one
              word, right under the highlight colors — in the compact
              toolbox, where the colors are the toolbox's first row, the row
              after them. The definition opens under the row. */}
          {has("define") && (
            <div className="-order-2 flex flex-col gap-0.5">
              <button
                onClick={() => {
                  defineNew.seen();
                  void define();
                }}
                data-track="define"
                aria-disabled={aiOff || undefined}
                aria-expanded={submenu === "define"}
                data-tip={aiTip(leadTip("define", t("reader.defineTitle")))}
                className={`flex w-full items-center justify-between gap-2 rounded-full ${toolRow} text-left ${
                  submenu === "define" ? "bg-clay-100 text-clay-800" : rowLook("define")
                }${defineNew.isNew ? ` ${NEW_GLOW_CLASS}` : ""}${aiDim}`}
              >
                <span className="flex items-center gap-1.5">
                  <DefineIcon size={coarse ? 14 : 12} />
                  {t("reader.define")}
                  {defineNew.isNew && <NewPill />}
                </span>
              </button>
              <Collapse open={submenu === "define" && shownDefinition !== null}>
                {shownDefinition && (
                  <div data-definition className="flex flex-col gap-1 px-2.5 pt-0.5 pb-1.5">
                    <span className="text-[12px] font-semibold break-words text-sand-900">
                      {defineWord(popover.anchor.quotedText)}
                    </span>
                    {/* The words show once they are all in, in one frame:
                        the rows under them move once, not with every line. */}
                    {shownDefinition.text && !shownDefinition.streaming && (
                      <p className="text-[12.5px] leading-snug break-words whitespace-pre-line text-sand-800">
                        {shownDefinition.text}
                      </p>
                    )}
                    {shownDefinition.streaming && (
                      <ThinkingIndicator
                        label={t("reader.defining")}
                        className="py-0.5 text-[11.5px]"
                        onStop={stopDefine}
                      />
                    )}
                    {shownDefinition.error && (
                      <p className="text-[11.5px] leading-snug text-red-600">{shownDefinition.error}</p>
                    )}
                    {!shownDefinition.streaming &&
                      !shownDefinition.error &&
                      !shownDefinition.glossary &&
                      shownDefinition.text && (
                        <RatingButtons
                          tool="define"
                          input={popover.anchor.quotedText}
                          output={shownDefinition.text}
                          notebookId={notebookId}
                          documentId={documentId}
                          className="self-end"
                        />
                      )}
                  </div>
                )}
              </Collapse>
            </div>
          )}

          {/* Add to notes: the toolbox's second row. With one section, one
              press makes a new note in it with the words as its quote; with
              two or more, the press opens the panel, as the ▾ half does, and
              a section's row makes the note. The new note opens in a
              floating card. The panel stands in the tools' place: the field for the note's words, the sections when there
              are two or more, and the notes to add the words to. The tools
              fold away while it is open ([&~*]:hidden); ▾ or Escape brings
              them back. */}
          {has("addToNotes") && sectionChoices.length > 0 && (
            <div
              className={`-order-1 flex flex-col gap-0.5 rounded-2xl${leadRing("addToNotes")}${
                submenu === "add" ? " [&~*]:hidden" : ""
              }`}
            >
              <div className="flex w-full items-stretch gap-px">
                <button
                  disabled={busy}
                  onClick={() =>
                    sectionChoices.length > 1
                      ? setSubmenu(submenu === "add" ? null : "add")
                      : void addToSection(sectionChoices[0].id)
                  }
                  data-track="add-to-notes"
                  data-tip={
                    sectionChoices.length > 1
                      ? t("reader.addToNotesPickTitle")
                      : t("reader.addToNotesTitle", { section: sectionChoices[0].label })
                  }
                  className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-l-full bg-clay ${toolRow} text-left font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-60`}
                >
                  <NotesIcon size={coarse ? 14 : 12} />
                  {t("reader.addToNotes")}
                </button>
                <button
                  onClick={() => setSubmenu(submenu === "add" ? null : "add")}
                  data-track="add-to-notes-more"
                  aria-expanded={submenu === "add"}
                  aria-label={t("reader.addToNotesMoreTitle")}
                  data-tip={t("reader.addToNotesMoreTitle")}
                  className={`flex items-center justify-center rounded-r-full bg-clay ${coarse ? "w-11" : "w-7"} text-clay-fg hover:bg-clay-600`}
                >
                  <ChevronDownIcon size={coarse ? 14 : 12} className={submenu === "add" ? "rotate-180" : undefined} />
                </button>
              </div>
              {toolError?.at === "add" && toolError.from === popover.anchor && (
                <p data-tool-error role="alert" className="px-2 py-0.5 text-[12px] font-medium text-red-600">
                  {toolError.text}
                </p>
              )}
          {(() => {
            // The panel: the field for the note's words on top, then "New
            // note in" and the sections (with one section the press above is
            // that row), then "Which note?" and the notes.
            const first = sectionChoices[0];
            const hasNotes = sections.some((s) =>
              [s, ...s.children].some((x) => x.notes.some((n) => n.status === "ACCEPTED")),
            );
            const smallLabel = `${coarse ? "text-[11px]" : "text-[10px]"} font-bold tracking-[0.08em] text-sand-500 uppercase`;
            // Escape folds the panel and gives the tools back, the focus on ▾.
            const foldPanel = () => {
              setSubmenu(null);
              requestAnimationFrame(() =>
                containerRef.current
                  ?.querySelector<HTMLElement>('[data-selection-popover] [data-track="add-to-notes-more"]')
                  ?.focus({ preventScroll: true }),
              );
            };
            const panel = submenu === "add" && (
              <div data-add-panel className="flex flex-col gap-0.5">
                <KeptInput
                  handle={addFieldRef}
                  autoFocus={!coarse}
                  value={addComment}
                  onCommit={setAddComment}
                  onFocus={caretToEnd}
                  {...ime.props}
                  onKeyDown={(e) => {
                    if (ime.isImeEnter(e) || isImeKey(e)) return;
                    // Enter: the fastest path, a new note in the first section.
                    if (e.key === "Enter" && !busy) {
                      e.preventDefault();
                      void addToSection(first.id);
                    }
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      foldPanel();
                    }
                  }}
                  placeholder={t("reader.addNotePlaceholder")}
                  aria-label={t("reader.addNotePlaceholder")}
                  data-tip={t("reader.addCommentTitle", { section: first.label })}
                  data-track="add-to-notes-comment"
                  className={`w-full rounded-full bg-sand-100 ${
                    coarse ? "px-3.5 py-2.5 text-[14px]" : "px-2.5 py-1.5 text-[12px]"
                  } outline-none placeholder:text-sand-500`}
                />
                {sectionChoices.length > 1 && (
                  <>
                    <span className={`px-2.5 pt-1.5 pb-0.5 ${smallLabel}`}>{t("reader.addNewNoteIn")}</span>
                    <div className="flex max-h-32 flex-col overflow-y-auto">
                      {sectionChoices.map((choice) => (
                        <button
                          key={choice.id}
                          disabled={busy}
                          onClick={() => void addToSection(choice.id)}
                          data-track="add-to-notes-section"
                          data-tip={t("reader.addPendingNote", { section: choice.label })}
                          className={`truncate rounded-full ${toolRow} text-left text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40`}
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {/* A new section, named here: the words go in as its first note. */}
                {newSection === null ? (
                  <button
                    disabled={busy}
                    onClick={() => setNewSection("")}
                    data-track="add-to-notes-new-section"
                    data-tip={t("reader.addNewSectionTitle")}
                    className={`flex items-center gap-1.5 rounded-full ${toolRow} text-left text-sand-600 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40`}
                  >
                    <PlusIcon size={coarse ? 13 : 11} />
                    {t("reader.addNewSection")}
                  </button>
                ) : (
                  <input
                    ref={focusQuietly}
                    value={newSection}
                    onChange={(e) => setNewSection(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeKey(e)) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addToNewSection(newSection);
                      }
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setNewSection(null);
                      }
                    }}
                    placeholder={t("reader.newSectionPlaceholder")}
                    aria-label={t("reader.newSectionPlaceholder")}
                    data-track="add-to-notes-new-section-name"
                    className={`w-full rounded-full bg-sand-100 ${
                      coarse ? "px-3.5 py-2.5 text-[14px]" : "px-2.5 py-1.5 text-[12px]"
                    } outline-none placeholder:text-sand-500`}
                  />
                )}
                {hasNotes && (
                  <>
                    <span
                      data-tip={t("reader.addToExistingNoteTitle")}
                      className={`px-2.5 pt-1.5 pb-0.5 ${smallLabel}`}
                    >
                      {t("reader.addPickNote")}
                    </span>
                    <NotePicker
                      sections={sections}
                      onPick={(note) => void addToNote(note)}
                      disabled={busy}
                      autoFocus={false}
                      listClassName="max-h-[min(14rem,40vh)]"
                      // Escape in an empty search folds the panel, as the field's does.
                      onEscape={foldPanel}
                    />
                  </>
                )}
              </div>
            );
            return <Collapse open={submenu === "add"}>{panel}</Collapse>;
          })()}
            </div>
          )}


          {has("assistant") && (
          <button
            onClick={() =>
              barOffered
                ? openBar(popover)
                : (() => {
                    figureBoxQuietRef.current = false;
                    setSubmenu(submenu === "ai" ? null : "ai");
                  })()
            }
            data-track="assistant"
            aria-disabled={aiOff || undefined}
            aria-expanded={submenu === "ai"}
            data-tip={aiTip(t("reader.assistantTitle"))}
            className={`flex w-full items-center gap-1.5 rounded-full ${toolRow} text-left font-semibold ${
              submenu === "ai"
                ? "bg-clay-100 text-clay-800"
                : "text-clay-700 hover:bg-clay-100 hover:text-clay-800"
            }${aiDim}`}
          >
            <SparkleIcon size={coarse ? 14 : 12} />
            {t("reader.assistant")}
          </button>
          )}
          <Collapse open={submenu === "ai"}>
          {submenu === "ai" && (
            <div className="flex flex-col gap-1.5 p-1">
              {/* The question that runs, out of the field (SPEC.md §6). */}
              {aiSent && aiSent.from === popover.anchor && (
                <p data-assistant-sent className="line-clamp-3 rounded-xl border-l-2 border-clay-300 bg-sand-50 px-2 py-1 text-[12px] text-sand-700">
                  {aiSent.text}
                </p>
              )}
              <KeptTextarea
                handle={aiFieldRef}
                autoFocus={!(popover.figure && figureBoxQuietRef.current)}
                value={aiCommand}
                onCommit={(text) => {
                  aiCommandRef.current = text;
                  setAiCommand(text);
                  if (popover) writeToolbarDraft("assistant", documentId, popover.anchor, text);
                }}
                onFocus={caretToEnd}
                {...ime.props}
                onKeyDown={(e) => {
                  if (ime.isImeEnter(e) || isImeKey(e)) return;
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void runAssistant();
                  }
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setSubmenu(null);
                    focusSelectionAfterField();
                  }
                }}
                placeholder={t(popover.figure ? "reader.figureBarPlaceholder" : "reader.assistantPlaceholder")}
                rows={2}
                // Two lines at rest, as rows draws it; Shift+Enter's lines
                // show, to six, before the box scrolls.
                className="field-sizing-content max-h-[calc(6lh+1rem)] min-h-[calc(2lh+1rem)] w-full resize-none rounded-xl bg-sand-100 p-2 text-[12px] outline-none placeholder:text-sand-500"
              />
              {popover.figure && !aiBusy && (
                <div className="flex flex-wrap items-center gap-1">
                  {FIGURE_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => void runAssistant(t(chip.command))}
                      data-track={`assistant-figure:${chip.label.slice("reader.figure".length)}`}
                      data-tip={t("reader.figureChipTitle")}
                      className="rounded-full bg-sand-100 px-2.5 py-0.5 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:py-1.5"
                    >
                      {t(chip.label)}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="ml-auto flex items-center gap-1.5">
                <VoiceTypingButton track="assistant-voice" className="size-8" size={14} />
                <button
                  disabled={!aiBusy && !aiCommand.trim()}
                  onClick={() => (aiBusy ? stopAssistantChat() : void runAssistant())}
                  data-track="assistant-run"
                  data-tip={aiBusy ? t("reader.stopAssistant") : t("reader.sendTitle")}
                  aria-label={aiBusy ? t("reader.stopAssistant") : undefined}
                  className={SEND_CLASS}
                >
                  {aiBusy ? <StopIcon size={11} /> : t("reader.send")}
                </button>
                </span>
              </div>
              {aiBusy && <ThinkingIndicator className="px-1 pb-0.5 text-[11.5px]" />}
              {/* A failed run says so here, where the reader asked (SPEC.md §6). */}
              {!aiBusy && aiError && aiError.from === popover.anchor && (
                <p data-assistant-error role="alert" className="px-1 pb-0.5 text-[12px] font-medium text-red-600">
                  {aiError.text}
                </p>
              )}
            </div>
          )}
          </Collapse>

          {/* Analyze leads the figure toolbar (SPEC.md §4): the three-section
              analysis beside the article. Never on text. */}
          {has("analyze") && (
            <button
              onClick={() => void analyze()}
              data-track="analyze"
              aria-disabled={aiOff || undefined}
              data-tip={aiTip(`${t("reader.analyzeFigureTitle")}\n${t("reader.recommended")}`)}
              className={`flex w-full items-center gap-1.5 rounded-full bg-clay-100 ${toolRow} text-left font-semibold text-clay-800 hover:bg-clay-200 disabled:opacity-40${aiDim}`}
            >
              <ChartIcon size={coarse ? 14 : 12} />
              {t("reader.analyzeFigure")}
            </button>
          )}
          <div className={pairRow(has("explain") && has("simplify"))}>
          {has("explain") && (
            <button
              onClick={() => void explain()}
              data-track="explain"
              aria-disabled={aiOff || undefined}
              data-tip={aiTip(
                leadTip("explain", popoverKind === "figure" ? t("reader.explainFigureTitle") : t("reader.explainTitle")),
              )}
              className={`flex w-full min-w-0 items-center gap-1.5 rounded-full ${
                coarse && has("simplify") ? halfRow : toolRow
              } text-left ${rowLook("explain")}${aiDim}`}
            >
              <QuestionIcon size={coarse ? 14 : 12} />
              {t("reader.explain")}
            </button>
          )}
          {has("simplify") && (
            <button
              onClick={() => void simplify()}
              data-track="simplify"
              aria-disabled={aiOff || undefined}
              data-tip={aiTip(leadTip("simplify", t("reader.simplifyTitle")))}
              className={`flex w-full min-w-0 items-center gap-1.5 rounded-full ${
                coarse && has("explain") ? halfRow : toolRow
              } text-left ${rowLook("simplify")}${aiDim}`}
            >
              <SummaryIcon size={coarse ? 14 : 12} />
              {t("reader.simplify")}
            </button>
          )}
          </div>
          <div className={pairRow(has("visualize") && has("comment"))}>
          {has("visualize") && (
            <button
              onClick={() => void visualize()}
              data-track="visualize"
              aria-disabled={aiOff || undefined}
              data-tip={aiTip(leadTip("visualize", t("reader.visualizeTitle")))}
              className={`flex w-full min-w-0 items-center justify-between gap-1.5 rounded-full ${
                coarse && has("comment") ? halfRow : toolRow
              } text-left ${rowLook("visualize")}${aiDim}`}
            >
              <span className="flex items-center gap-1.5">
                <VisualizeIcon size={coarse ? 14 : 12} />
                {t("reader.visualize")}
              </span>
              {/* Visualize is Unitos Ultra: an account without it sees the
                  tier mark (its word too, where the row has the room). */}
              {!ultra && (
                <span
                  data-tip={t("reader.ultra")}
                  className="flex items-center gap-1 text-[9px] font-bold tracking-[0.06em] text-sand-500 uppercase"
                >
                  <TierMark state="ultra" size={10} />
                  {!(coarse && has("comment")) && t("reader.ultra")}
                </span>
              )}
            </button>
          )}
          {has("comment") && (
          <button
            onClick={() => {
              if (submenu === "comment") focusPageAfterComment();
              setSubmenu(submenu === "comment" ? null : "comment");
            }}
            data-track="comment"
            aria-expanded={submenu === "comment"}
            data-tip={leadTip("comment", t("reader.commentTitle"))}
            className={`flex w-full min-w-0 items-center gap-1.5 rounded-full ${
              coarse && has("visualize") ? halfRow : toolRow
            } text-left ${submenu === "comment" ? "bg-clay-100 text-clay-800" : rowLook("comment")}`}
          >
            <CommentIcon size={coarse ? 14 : 12} />
            {t("reader.comment")}
          </button>
          )}
          </div>

          {has("comment") && (
          <Collapse open={submenu === "comment"}>
          {submenu === "comment" && (
            <form
              className="flex flex-col gap-1.5 p-1"
              onSubmit={(e) => {
                e.preventDefault();
                const typed = commentNow();
                if (typed.trim()) void annotate({ comment: typed });
              }}
            >
              <KeptTextarea
                handle={commentFieldRef}
                autoFocus
                value={commentDraft}
                onCommit={setCommentDraft}
                onFocus={caretToEnd}
                onType={() => {
                  if (commentError) setCommentError(null);
                }}
                {...ime.props}
                onKeyDown={(e) => {
                  if (ime.isImeEnter(e) || isImeKey(e)) return;
                  const styled = markdownStyleKey(e);
                  if (styled !== null) {
                    setCommentDraft(styled);
                    return;
                  }
                  const typed = e.currentTarget.value;
                  if (e.key === "Enter" && !e.shiftKey && typed.trim()) {
                    e.preventDefault();
                    void annotate({ comment: typed });
                  }
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setSubmenu(null);
                    focusSelectionAfterField();
                  }
                }}
                placeholder={t("reader.commentPlaceholder")}
                rows={2}
                className="w-full resize-none rounded-xl bg-sand-100 p-2 text-[12px] outline-none placeholder:text-sand-500"
              />
              {commentError && commentError.from === popover.anchor && (
                <p data-comment-error role="alert" className="px-1 text-[12px] font-medium text-red-600">
                  {commentError.text}
                </p>
              )}
              <span className="flex items-center justify-end gap-1.5">
                <VoiceTypingButton track="comment-voice-typing" />
                <button
                  type="submit"
                  data-track="comment-save"
                  disabled={busy || !commentDraft.trim()}
                  className="rounded-full bg-clay px-3 py-1 text-[11px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
                >
                  {t("common.save")}
                </button>
              </span>
            </form>
          )}
          </Collapse>
          )}

          {has("link") && (
          <button
            onClick={beginLink}
            data-track="link"
            data-tip={leadTip("link", t("reader.linkTitle"))}
            className={`flex w-full items-center gap-1.5 rounded-full ${toolRow} text-left ${rowLook("link")}`}
          >
            <UnlinkIcon size={coarse ? 14 : 12} />
            {t("reader.linkAcrossTexts")}
          </button>
          )}

          </>)}
        </div>
      )}
      </Presence>

      {/* The assistant's box (SPEC.md §29), at the words where the toolbox
          stood (placeBar): the status of its edit, the field, the commands,
          and the foot row Viewing's box has. */}
      <Presence show={bar !== null && !bar.away} exit="pop">
      {bar && !bar.away && (
        <div
          ref={barBoxRef}
          data-assistant-bar
          data-selection-popover
          // The page editor's own control: its header stays while the box has the focus.
          data-edit-control
          data-track-surface="ai-toolbar"
          role="dialog"
          aria-label={t("docsInsert.askAssistant")}
          className={`pop-in absolute ${TOOLBOX_LAYER} flex flex-col gap-1.5 rounded-2xl border bg-card p-2 shadow-float`}
          data-width={coarse ? 300 : 248}
          data-rest-width={restWidth}
          style={{ borderColor: annotationKindColor("assistant", null) }}
        >
          {/* The command stays in the box: the one that runs, then the one
              whose edit is in the text (SPEC.md §29). */}
          {barAsked && (
            <p data-assistant-sent className="line-clamp-3 rounded-xl border-l-2 border-clay-300 bg-sand-50 px-2 py-1 text-[12px] text-sand-700">
              {barAsked}
            </p>
          )}
          {bar.busy ? (
            <ThinkingIndicator
              label={t("assistant.suggestWriting")}
              onStop={() => barAbortRef.current?.abort()}
              className="px-1 text-[12px]"
            />
          ) : bar.error ? (
            <p className="px-1 text-[12px] font-medium text-amber-700 dark:text-amber-400">⚠ {bar.error}</p>
          ) : (
            barKey && (
              <SuggestionRow runKey={barKey} bar={{ onChat: () => barToCard(bar), onSettled: () => setBar(null) }} />
            )
          )}
          <textarea
            ref={focusQuietly}
            value={bar.input}
            onFocus={caretToEnd}
            onChange={(e) => setBarInput(e.target.value)}
            {...ime.props}
            onKeyDown={(e) => {
              if (ime.isImeEnter(e) || isImeKey(e)) return;
              // Tab takes the starter the empty box shows; nothing is sent.
              // With words in the box, Tab moves on as everywhere.
              if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && barStarter) {
                e.preventDefault();
                setBarInput(barStarter);
                return;
              }
              if (e.key !== "Enter" || e.shiftKey) return;
              e.preventDefault();
              void runBar(bar);
            }}
            data-starter={barStarter ? "" : undefined}
            aria-keyshortcuts={barStarter ? "Tab" : undefined}
            placeholder={
              barStarter
                ? t("reader.barStarter", { question: barStarter })
                : t(barFigure ? "reader.figureBarPlaceholder" : "reader.barPlaceholder")
            }
            aria-label={t(barFigure ? "reader.figureBarPlaceholder" : "reader.barPlaceholder")}
            rows={2}
            className="field-sizing-content max-h-[calc(6lh+1rem)] min-h-[calc(2lh+1rem)] w-full resize-none rounded-xl bg-sand-100 p-2 text-[12px] outline-none placeholder:text-sand-500"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="ml-auto flex items-center gap-1.5">
              <VoiceTypingButton track="assistant-voice" className="size-8" size={14} />
              <button
                type="button"
                disabled={bar.busy || !bar.input.trim()}
                onClick={() => void runBar(bar)}
                data-track="assistant-run"
                data-tip={t("reader.sendTitle")}
                className={SEND_CLASS}
              >
                {t("reader.send")}
              </button>
            </span>
          </div>
        </div>
      )}
      </Presence>


      <Presence show={bubble !== null} exit="bubble">
      {bubble && (
        <div
          data-selection-popover
          data-side-card="explain"
          onPointerDown={holdAnnotation(bubbleReference)}
          className={`kind-card bubble-in absolute ${TOOL_LAYER} flex flex-col rounded-[20px] border bg-card p-4 shadow-float${underView}`}
          style={{
            left: bubble.left,
            top: bubble.top,
            width: bubble.width,
            maxHeight: cardHeight("explain"),
            ...kindVar(annotationKindColor(bubble.kind, null)),
          }}
        >
          <div
            onPointerDown={dragCard(
              () => (bubble ? { left: bubble.left, top: bubble.top } : null),
              (left, top) => setBubble((b) => (b ? { ...b, left, top } : b)),
              bubbleReference,
            )}
            style={{ touchAction: "none" }}
            data-no-drag
            data-tip={bubbleReference && dropOpen ? `${t("reader.dragToMove")}\n${t("reader.holdToNote")}` : t("reader.dragToMove")}
            className="kind-card-head flex cursor-move items-center justify-between gap-2"
          >
            <span
              className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase"
              style={{ color: annotationKindColor(bubble.kind, null) }}
            >
              <ToolSymbol tool={bubble.kind} plus={toolPlus(bubble)} size={12} />
              {toolPlus(bubble)
                ? t(TOOL_PLUS_KEY[bubble.kind])
                : bubble.kind === "analyze"
                  ? bubble.streaming
                    ? t("reader.analyzing")
                    : t("reader.analysis")
                  : bubble.kind === "visualize"
                    ? bubble.streaming
                      ? t("reader.visualizing")
                      : t("reader.visualization")
                    : bubble.streaming
                      ? t("reader.explaining")
                      : t("reader.explanation")}
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              {bubble.streaming && (
                <button
                  onClick={stopExplain}
                  data-tip={t("reader.stopRunTitle")}
                  className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
                >
                  <StopIcon size={9} />
                  {t("common.stop")}
                </button>
              )}
              {/* A press on the picture opens it large, so a visualization
                  shows Expand once it holds a conversation. */}
              {(bubble.kind === "visualize" ? bubble.conversation.length > 0 : bubble.text || bubble.conversation.length > 0) &&
                expandButton("explain")}
              <button
                onClick={closeExplain}
                data-track={`${bubble.kind}-close`}
                className={`${CARD_ACTION} text-xs`}
                aria-label={t("common.close")}
                data-tip={t("common.close")}
              >
                ✕
              </button>
            </span>
          </div>
          {/* A failure keeps the words that had arrived, the line under them. */}
          {bubble.error && !bubble.text.trim() ? (
            <p className="text-sm break-words text-red-600">{bubble.error}</p>
          ) : bubble.unsure !== null ? (
            <div className="min-h-0 flex-1 overflow-y-auto text-sm text-sand-700">
              <p className="font-semibold">{t("reader.visualizeUnsure")}</p>
              {bubble.unsure && <p className="mt-1 text-sand-600">{bubble.unsure}</p>}
              {/* Confirm: the picture is drawn anyway, marked "May not be accurate." */}
              <button
                onClick={() => {
                  if (!bubble.anchor) return;
                  const { left, top, width, side, anchor } = bubble;
                  void runVisualize(anchor, { left, top, width, side }, null, true);
                }}
                data-track="visualize-confirm"
                className="mt-3 rounded-full bg-clay px-3.5 py-1.5 text-xs font-semibold text-clay-fg shadow-soft hover:bg-clay-600"
                data-tip={t("reader.visualizeConfirmTitle")}
              >
                {t("reader.visualizeConfirm")}
              </button>
            </div>
          ) : bubble.text ? (
            <div ref={explainBodyRef} className="min-h-0 flex-1 overflow-y-auto text-sm">
              <Markdown>{bubble.text}</Markdown>
              {bubble.error && (
                <p role="alert" className="mt-2 text-[12px] font-medium break-words text-red-600">
                  {bubble.error}
                </p>
              )}
              {bubble.runError && (
                <p data-run-error role="alert" className="mt-2 text-[12px] font-medium text-red-600">
                  {bubble.runError}
                </p>
              )}
              {bubble.runUnsure && bubble.anchor && (
                <button
                  onClick={() => {
                    if (!bubble.anchor) return;
                    void runVisualize(bubble.anchor, slotOf(bubble), { ...bubble, runError: null, runUnsure: false }, true);
                  }}
                  data-track="visualize-confirm"
                  className="mt-2 rounded-full bg-clay px-3.5 py-1.5 text-xs font-semibold text-clay-fg shadow-soft hover:bg-clay-600"
                  data-tip={t("reader.visualizeConfirmTitle")}
                >
                  {t("reader.visualizeConfirm")}
                </button>
              )}
              {toolChatTurns(bubble)}
            </div>
          ) : (
            <ThinkingIndicator className="py-1 text-[12.5px]" />
          )}
          {bubble.noteId && !bubble.streaming && !bubble.error && bubble.unsure === null && (
            <div className="mt-2 flex shrink-0 flex-wrap items-center gap-2">
              <RatingButtons
                tool={bubble.kind}
                input={bubble.anchor?.quotedText ?? ""}
                output={bubble.text}
                notebookId={notebookId}
                documentId={documentId}
                noteId={bubble.noteId}
                inRow
              />
              {/* Save as note (SPEC.md §7): the output organized into a note. */}
              {bubble.kind !== "visualize" && (
                <SaveAsNote
                  notebookId={notebookId}
                  documentId={documentId}
                  origin={bubble.kind}
                  selection={bubble.anchor?.quotedText ?? ""}
                  // A new turn is more to save: the button comes back.
                  key={bubble.conversation.length}
                  question={savedQuestion(bubble)}
                  answer={savedAnswer(bubble.text, bubble)}
                  className="ml-auto"
                />
              )}
              {(() => {
                // A visualization has no Save as note: its first button takes the row's end.
                const end = bubble.kind === "visualize" ? "ml-auto" : "";
                const insert = outputButton(bubble.noteId, bubble.anchor, "insert", stripBlockTags(stripCiteTags(bubble.text)), bubble.kind, end);
                return (
                  <>
                    {insert}
                    {continuePill("explain", bubble, bubble.kind, insert ? "" : end)}
                  </>
                );
              })()}
              <CardMore items={bubbleMore(bubble)} className={CARD_ACTION} />
            </div>
          )}
          {/* No foot row (a failed or unsure run): the ⋯ alone, so
              Regenerate stays in reach. */}
          {!(bubble.noteId && !bubble.streaming && !bubble.error && bubble.unsure === null) && !bubble.streaming && (
            <div className="mt-2 flex shrink-0 justify-end empty:hidden">
              <CardMore items={bubbleMore(bubble)} className={CARD_ACTION} />
            </div>
          )}
          {bubble.unsure === null && toolChatFoot("explain", bubble, bubble.kind)}
        </div>
      )}
      </Presence>

      <Presence show={simplifyCard !== null} exit="bubble">
      {simplifyCard && (
        <div
          key={`${simplifyCard.anchor.blockId}:${simplifyCard.anchor.startOffset}`}
          data-selection-popover
          data-side-card="simplify"
          onPointerDown={holdAnnotation(simplifyReference)}
          className={`kind-card bubble-in absolute ${TOOL_LAYER} flex flex-col rounded-[20px] border bg-card p-4 shadow-float${underView}`}
          style={{
            top: simplifyCard.top,
            left: simplifyCard.left,
            width: simplifyCard.width,
            maxHeight: cardHeight("simplify"),
            ...kindVar(annotationKindColor("simplify", null)),
          }}
        >
          <div
            onPointerDown={dragCard(
              () => (simplifyCard ? { left: simplifyCard.left, top: simplifyCard.top } : null),
              (left, top) => setSimplifyCard((c) => (c ? { ...c, left, top } : c)),
              simplifyReference,
            )}
            style={{ touchAction: "none" }}
            data-no-drag
            data-tip={simplifyReference && dropOpen ? `${t("reader.dragToMove")}\n${t("reader.holdToNote")}` : t("reader.dragToMove")}
            className="kind-card-head flex cursor-move items-center justify-between gap-2"
          >
            <span
              className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase"
              style={{ color: annotationKindColor("simplify", null) }}
            >
              <ToolSymbol tool="simplify" plus={toolPlus(simplifyCard)} size={12} />
              {toolPlus(simplifyCard)
                ? t(TOOL_PLUS_KEY.simplify)
                : simplifyCard.streaming
                  ? t("reader.simplifying")
                  : t("reader.simplified")}
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              {simplifyCard.streaming && (
                <button
                  onClick={stopSimplify}
                  data-tip={t("reader.stopRunTitle")}
                  className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
                >
                  <StopIcon size={9} />
                  {t("common.stop")}
                </button>
              )}
              {simplifyCard.conversation.length > 0 && expandButton("simplify")}
              <button
                onClick={closeSimplify}
                data-track="simplify-close"
                className={`${CARD_ACTION} text-xs`}
                aria-label={t("common.close")}
                data-tip={t("common.close")}
              >
                ✕
              </button>
            </span>
          </div>
          {/* A failure keeps the words that had arrived, the line under them. */}
          {simplifyCard.error && !simplifyCard.text.trim() ? (
            <p className="text-sm break-words text-red-600">{simplifyCard.error}</p>
          ) : (
          <div ref={simplifyBodyRef} className="min-h-0 flex-1 overflow-y-auto">
          {simplifyCard.sentences ? (
            <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap">
              {simplifyCard.sentences.map((sentence, i) => {
                const lead = /^\s*/.exec(sentence.text)![0];
                return (
                  <Fragment key={i}>
                    {lead}
                    <span
                      onClick={() =>
                        setSimplifyCard((c) =>
                          c ? { ...c, active: c.active === i ? null : i } : c,
                        )
                      }
                      data-tip={t("reader.sentenceTitle")}
                      className={
                        simplifyCard.active === i
                          ? "simplify-sentence simplify-sentence-active"
                          : "simplify-sentence"
                      }
                    >
                      {sentence.text.slice(lead.length)}
                    </span>
                  </Fragment>
                );
              })}
            </p>
          ) : (
            <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap">
              {stripSimplifyMarkers(simplifyCard.text) || (
                <ThinkingIndicator className="py-1 text-[12.5px]" />
              )}
            </p>
          )}
          {simplifyCard.error && (
            <p role="alert" className="mt-2 text-[12px] font-medium break-words text-red-600">
              {simplifyCard.error}
            </p>
          )}
          {simplifyCard.runError && (
            <p data-run-error role="alert" className="mt-2 text-[12px] font-medium text-red-600">
              {simplifyCard.runError}
            </p>
          )}
          {toolChatTurns(simplifyCard)}
          </div>
          )}
          {simplifyCard.noteId && !simplifyCard.streaming && !simplifyCard.error && (
            <div className="mt-2 flex shrink-0 flex-wrap items-center gap-2">
              <RatingButtons
                tool="simplify"
                input={simplifyCard.anchor.quotedText}
                output={simplifyCard.text}
                notebookId={notebookId}
                documentId={documentId}
                noteId={simplifyCard.noteId}
                inRow
              />
              <SaveAsNote
                notebookId={notebookId}
                documentId={documentId}
                origin="simplify"
                selection={simplifyCard.anchor.quotedText}
                key={simplifyCard.conversation.length}
                question={savedQuestion(simplifyCard)}
                answer={savedAnswer(stripSimplifyMarkers(simplifyCard.text), simplifyCard)}
                className="ml-auto"
              />
              {outputButton(simplifyCard.noteId, simplifyCard.anchor, "replace", stripSimplifyMarkers(simplifyCard.text), "simplify")}
              {continuePill("simplify", simplifyCard, "simplify")}
              <CardMore items={simplifyMore(simplifyCard)} className={CARD_ACTION} />
            </div>
          )}
          {/* No foot row (a failed run): the ⋯ alone, so Regenerate stays in reach. */}
          {!(simplifyCard.noteId && !simplifyCard.streaming && !simplifyCard.error) && !simplifyCard.streaming && (
            <div className="mt-2 flex shrink-0 justify-end empty:hidden">
              <CardMore items={simplifyMore(simplifyCard)} className={CARD_ACTION} />
            </div>
          )}
          {toolChatFoot("simplify", simplifyCard, "simplify")}
        </div>
      )}
      </Presence>

      {/* The log card (SPEC.md §21): the conversation's condensed log, where
          its card would open, while the pointer rests on the mark. */}
      <Presence show={logCard !== null} exit="fade">
      {logCard && (
        <div
          data-log-card="log"
          data-selection-popover
          className={`kind-card bubble-in absolute ${TOOL_LAYER} flex flex-col rounded-[20px] border bg-card p-4 shadow-float${underView}`}
          style={{
            left: logCard.left,
            top: logCard.top,
            width: logCard.width,
            maxHeight: cardMaxHeight,
            ...kindVar(annotationKindColor(logCard.tool, null)),
          }}
        >
          <div className="kind-card-head flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-clay-800 uppercase">
              <ToolSymbol tool={logCard.tool} plus={logCard.tool !== "assistant"} size={12} />
              {logCard.tool === "assistant" ? t("reader.assistant") : t(TOOL_PLUS_KEY[logCard.tool])}
            </span>
            <span className="text-[10px] font-semibold tracking-[0.08em] text-sand-500 uppercase">
              {t("reader.log")}
            </span>
          </div>
          {logCard.log ? (
            <ol className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
              {logCard.log.lines.map((line, i) =>
                line.role === "user" ? (
                  <li
                    key={i}
                    className="ml-6 self-end rounded-2xl bg-clay-100 px-2.5 py-1 text-[12px] whitespace-pre-wrap text-clay-800"
                  >
                    {line.text}
                  </li>
                ) : (
                  <li key={i} className="text-[12.5px] leading-snug text-sand-800">
                    {line.text}
                  </li>
                ),
              )}
            </ol>
          ) : logCard.failed ? (
            <p className="text-[12.5px] text-sand-600">{t("reader.logUnavailable")}</p>
          ) : (
            <ThinkingIndicator className="py-1 text-[12.5px]" />
          )}
          <p className="mt-2 text-[11px] text-sand-500">{t("reader.logOpenHint")}</p>
        </div>
      )}
      </Presence>

      <Presence show={commentCard !== null} exit="bubble">
      {commentCard && richText && commentCard.noteId ? (
        // The page editor's comment card is Google Docs' (SPEC.md §29).
        <CommentCard
          key={commentCard.noteId}
          noteId={commentCard.noteId}
          sourceId={commentSourceId}
          link={annotationReferenceHref(notebookId, {
            annotationId: commentCard.noteId,
            documentId,
            sourceId: commentSourceId,
            kind: "comment",
          })}
          draft={commentCard.draft}
          saved={commentCard.saved}
          busy={commentCard.busy}
          // Its place is the card column's (suggest/layer.tsx).
          className={`bubble-in absolute ${TOOL_LAYER}${underView}`}
          style={{ maxHeight: cardMaxHeight, borderColor: annotationKindColor("comment", null) }}
          onPointerDown={holdAnnotation(commentReference)}
          onDraft={(draft) => setCommentCard((c) => (c ? { ...c, draft } : c))}
          onSave={() => void saveCommentCard()}
          onDelete={() => void deleteCommentCard()}
          onClose={closeCommentCard}
        />
      ) : commentCard && (
        <div
          data-selection-popover
          data-side-card="comment"
          onPointerDown={holdAnnotation(commentReference)}
          className={`group/cmcard kind-card bubble-in absolute ${TOOL_LAYER} flex flex-col rounded-[20px] border bg-card p-4 shadow-float${underView}`}
          style={{
            left: commentCard.left,
            top: commentCard.top,
            width: commentCard.width,
            maxHeight: cardHeight("comment"),
            ...kindVar(annotationKindColor("comment", null)),
          }}
        >
          <div
            onPointerDown={dragCard(
              () => (commentCard ? { left: commentCard.left, top: commentCard.top } : null),
              (left, top) => setCommentCard((c) => (c ? { ...c, left, top } : c)),
              commentReference,
            )}
            style={{ touchAction: "none" }}
            data-no-drag
            data-tip={commentReference && dropOpen ? `${t("reader.dragToMove")}\n${t("reader.holdToNote")}` : t("reader.dragToMove")}
            className="kind-card-head flex cursor-move items-center justify-between"
          >
            <span
              className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase"
              style={{ color: annotationKindColor("comment", null) }}
            >
              <CommentIcon size={12} />
              {t("reader.comment")}
            </span>
            {/* One head for every card a mark opens (SPEC.md §6): the kind
                and Delete, away from ✕; then Resolve and ✕. */}
            {commentCard.noteId && (
              <button
                onClick={() => void deleteCommentCard()}
                data-track="comment-card-delete"
                aria-label={t("common.delete")}
                data-tip={t("reader.deleteCommentTitle")}
                disabled={commentCard.busy}
                className={`ml-1 flex ${cardIcon} items-center justify-center rounded-full text-sand-600 hover:bg-red-50 hover:text-red-600 disabled:opacity-40`}
              >
                <TrashIcon size={coarse ? 15 : 13} />
              </button>
            )}
            <span className="ml-auto flex items-center gap-0.5">
              {commentCard.noteId && canEdit && (
                <button
                  onClick={() => void resolveCommentCard()}
                  data-track="comment-card-resolve"
                  aria-label={t("common.resolve")}
                  data-tip={t("docsLayer.resolveTitle")}
                  className={`flex ${cardIcon} items-center justify-center rounded-full text-sand-600 hover:bg-sage-100 hover:text-sage-700`}
                >
                  <CheckIcon size={coarse ? 16 : 14} />
                </button>
              )}
              <button
                onClick={closeCommentCard}
                data-track="comment-card-close"
                className={`flex ${cardIcon} items-center justify-center rounded-full text-xs text-sand-500 hover:text-clay-700`}
                aria-label={t("common.close")}
                data-tip={t("common.close")}
              >
                ✕
              </button>
            </span>
          </div>
          {commentCard.noteId ? (
            <>
              <KeptTextarea
                handle={commentCardFieldRef}
                value={commentCard.draft}
                saved={commentCard.saved}
                onCommit={(text) => setCommentCard((c) => (c ? { ...c, draft: text } : c))}
                persist={(text) => persistCardDraftNow(commentCard.noteId, text, commentCard.saved)}
                onKeyDown={(e) => {
                  if (isImeKey(e)) return;
                  const styled = markdownStyleKey(e);
                  if (styled !== null) {
                    setCommentCard((c) => (c ? { ...c, draft: styled } : c));
                    return;
                  }
                  if (e.key === "Escape") {
                    // This card closes, and only this card (SPEC.md §6).
                    e.stopPropagation();
                    setCommentCard(null);
                  }
                }}
                rows={1}
                className="field-sizing-content min-h-0 w-full flex-1 resize-none rounded-xl bg-sand-100 px-2.5 py-2 text-[13px] outline-none placeholder:text-sand-500"
              />
              {/* The mic and Save show once the reader writes. The quote is
                  the lit words beside the card. */}
              <div
                className={`mt-2 items-center justify-end ${
                  commentCard.draft.trim() !== commentCard.saved.trim() ? "flex" : "hidden group-focus-within/cmcard:flex"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <VoiceTypingButton track="comment-card-voice-typing" />
                  <button
                    onClick={() => void saveCommentCard()}
                    data-track="comment-card-save"
                    disabled={commentCard.busy || commentCard.draft.trim() === commentCard.saved.trim()}
                    className="rounded-full bg-clay px-3 py-1 text-[11px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
                  >
                    {t("common.save")}
                  </button>
                </span>
              </div>
              <CardReplies noteId={commentCard.noteId} />
            </>
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto text-[13px]">
                <Markdown>{commentCard.draft}</Markdown>
              </div>
            </>
          )}
        </div>
      )}
      </Presence>

      {/* The card a closed link opens: both ends, and a box for what the
          link is about. Save stores it as the link's reason; ✕ or Escape
          leaves the link as it is. */}
      <Presence show={linkCard !== null} exit="bubble">
      {linkCard && (
        <div
          data-selection-popover
          data-side-card="link"
          className={`kind-card bubble-in absolute ${TOOL_LAYER} flex flex-col rounded-[20px] border bg-card p-4 shadow-float${underView}`}
          style={{ left: linkCard.left, top: linkCard.top, width: linkCard.width, maxHeight: cardHeight("link"), ...kindVar(LINK_KIND_VAR) }}
        >
          <div
            onPointerDown={dragCard(
              () => (linkCard ? { left: linkCard.left, top: linkCard.top } : null),
              (left, top) => setLinkCard((c) => (c ? { ...c, left, top } : c)),
            )}
            style={{ touchAction: "none" }}
            data-no-drag
            data-tip={t("reader.dragToMove")}
            className="kind-card-head flex cursor-move items-center justify-between"
          >
            <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase" style={{ color: LINK_KIND_VAR }}>
              <LinkIcon size={12} />
              {t("reader.linkCard")}
            </span>
            <button
              onClick={closeLinkCard}
              data-track="link-card-close"
              className={`flex ${cardIcon} items-center justify-center rounded-full text-xs text-sand-500 hover:text-clay-700`}
              aria-label={t("common.close")}
              data-tip={t("common.close")}
            >
              ✕
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <p className="line-clamp-2 border-l-2 border-sage-300 pl-2 text-xs text-sand-500">
              {linkCard.fromQuote}
            </p>
            <p className="mt-1.5 line-clamp-2 border-l-2 border-sage-300 pl-2 text-xs text-sand-500">
              {linkCard.toQuote}
            </p>
            <textarea
              ref={focusQuietly}
              value={linkCard.draft}
              onChange={(e) => setLinkCard((c) => (c ? { ...c, draft: e.target.value } : c))}
              {...ime.props}
              onKeyDown={(e) => {
                if (ime.isImeEnter(e) || isImeKey(e)) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void saveLinkCard();
                }
                if (e.key === "Escape") {
                  // This card closes, and only this card (SPEC.md §6).
                  e.stopPropagation();
                  closeLinkCard();
                }
              }}
              placeholder={t("reader.linkAboutPlaceholder")}
              rows={2}
              className="field-sizing-content mt-2.5 min-h-0 w-full resize-none rounded-xl bg-sand-100 px-2.5 py-2 text-[13px] outline-none placeholder:text-sand-500"
            />
          </div>
          {/* ✕ and Escape keep the link as it is: no Skip beside them. */}
          <div className="mt-2 flex items-center justify-end">
            <span className="flex items-center gap-1.5">
              <VoiceTypingButton track="link-card-voice-typing" />
              <button
                onClick={() => void saveLinkCard()}
                data-track="link-card-save"
                disabled={linkCard.busy || !linkCard.draft.trim()}
                data-tip={t("reader.linkAboutSaveTitle")}
                className="rounded-full bg-clay px-3 py-1 text-[11px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
              >
                {t("common.save")}
              </button>
            </span>
          </div>
        </div>
      )}
      </Presence>

      <Presence show={assistantChat !== null} exit="bubble">
      {assistantChat && (
        <div
          data-selection-popover
          data-side-card="assistant"
          onPointerDown={holdAnnotation(assistantReference)}
          className={`kind-card kind-card-flush bubble-in absolute ${TOOL_LAYER} flex resize flex-col overflow-hidden rounded-[20px] border bg-card shadow-float${underView}`}
          style={{
            left: assistantChat.left,
            top: assistantChat.top,
            width: assistantChat.width,
            minWidth: 260,
            maxWidth: paneWidth > 0 ? Math.max(260, Math.min(680, paneWidth - assistantChat.left - 8)) : 680,
            maxHeight: cardHeight("assistant"),
            ...kindVar(annotationKindColor("assistant", null)),
          }}
        >
          <div
            onPointerDown={dragCard(
              () => (assistantChat ? { left: assistantChat.left, top: assistantChat.top } : null),
              (left, top) => setAssistantChat((c) => (c ? { ...c, left, top } : c)),
              assistantReference,
            )}
            style={{ touchAction: "none" }}
            data-no-drag
            data-tip={assistantReference && dropOpen ? `${t("reader.dragToMove")}\n${t("reader.holdToNote")}` : t("reader.dragToMove")}
            className="kind-card-head flex cursor-move items-center justify-between"
          >
            <span
              className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase"
              style={{ color: annotationKindColor("assistant", null) }}
            >
              <SparkleIcon size={12} />
              {t("reader.assistant")}
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              {assistantChat.messages.length > 0 && expandButton("assistant")}
              <button
                onClick={closeAssistantChat}
                data-track="assistant-card-close"
                className={`${CARD_ACTION} text-xs`}
                aria-label={t("common.close")}
                data-tip={t("common.close")}
              >
                ✕
              </button>
            </span>
          </div>
          <div ref={chatScrollRef} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-2">
            {assistantTurns(assistantChat, false)}
          </div>
          {assistantChatFoot(assistantChat, "flex items-end gap-1.5 px-3 pb-3", "px-3 pb-1.5")}
        </div>
      )}
      </Presence>
      </>)}

      {/* The voice outlives the toolbar: with the selection dismissed while
          reading, this floating control stops it. */}
      <Presence show={voice !== "idle" && !popover} exit="fade">
      {voice !== "idle" && !popover && (
        <button
          onClick={stopVoice}
          data-track="stop-reading"
          className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full bg-card px-4 py-2 text-[12.5px] font-semibold text-sand-700 shadow-float hover:text-clay-800"
        >
          {voice === "loading" ? (
            <SpinnerIcon size={13} className="motion-safe:animate-spin" />
          ) : (
            <VolumeIcon size={14} className="text-clay" />
          )}
          {t("reader.stopReading")}
        </button>
      )}
      </Presence>

      <Presence show={planFloats} exit="pop">
      {/* The plan card grows with the reply and the actions up to the
          window's height, then scrolls inside. */}
      {planFloats && (
        <div className="fixed bottom-6 left-1/2 z-40 flex max-h-[calc(100vh-3rem)] w-[440px] max-w-[92vw] -translate-x-1/2 flex-col rounded-[24px] bg-card p-4 shadow-float">
          {planBody}
        </div>
      )}
      </Presence>

      {/* The conversation read whole, over the pane (SPEC.md §21). The card
          stays open under it and the same box sends from either place. */}
      <Presence show={conversationView !== null} exit="fade">
      {conversationView === "assistant" && assistantChat && (
        <ConversationView
          title={t("reader.assistant")}
          icon={<SparkleIcon size={12} />}
          messages={chatOpenSide ? chatOpenSide.messages : assistantChat.messages}
          turns={assistantTurns(assistantChat, true)}
          busy={assistantChat.busy}
          foot={assistantChatFoot(assistantChat, "flex items-end gap-1.5", "pb-1.5")}
          onClose={closeConversationView}
        />
      )}
      {conversationView === "explain" && bubble && (
        <ConversationView
          title={
            toolPlus(bubble)
              ? t(TOOL_PLUS_KEY[bubble.kind])
              : t(
                  bubble.kind === "analyze"
                    ? "reader.analysis"
                    : bubble.kind === "visualize"
                      ? "reader.visualization"
                      : "reader.explanation",
                )
          }
          icon={<ToolSymbol tool={bubble.kind} plus={toolPlus(bubble)} size={12} />}
          output={bubble.text}
          messages={bubble.conversation}
          busy={bubble.busy}
          after={
            <>
              <QueuedList items={bubble.queue} onRemove={(key) => removeQueuedTool("explain", key)} />
              {toolPlan(bubble)}
            </>
          }
          foot={
            bubble.unsure === null ? toolChatFoot("explain", bubble, bubble.kind, true) : null
          }
          onClose={closeConversationView}
        />
      )}
      {conversationView === "simplify" && simplifyCard && (
        <ConversationView
          title={toolPlus(simplifyCard) ? t(TOOL_PLUS_KEY.simplify) : t("reader.simplified")}
          icon={<ToolSymbol tool="simplify" plus={toolPlus(simplifyCard)} size={12} />}
          output={stripSimplifyMarkers(simplifyCard.text)}
          messages={simplifyCard.conversation}
          busy={simplifyCard.busy}
          after={
            <>
              <QueuedList items={simplifyCard.queue} onRemove={(key) => removeQueuedTool("simplify", key)} />
              {toolPlan(simplifyCard)}
            </>
          }
          foot={toolChatFoot("simplify", simplifyCard, "simplify", true)}
          onClose={closeConversationView}
        />
      )}
      </Presence>


      <Presence show={distillOpen} exit="fade">
      {distillOpen && (
        <DistillPage
          documentId={documentId}
          distillations={allDistillations}
          shownId={distillShownId}
          running={distillRun}
          error={distillError}
          canAddNotes={sectionChoices.length > 0}
          addNoteHint={
            sectionChoices.length === 0
              ? t("reader.addSectionFirst")
              : t("reader.addPendingNote", { section: sectionChoices[0].label })
          }
          onRun={(question, replaceId) => void runDistill(question, replaceId)}
          onCancel={cancelDistill}
          onOpen={(id) => {
            setDistillShownId(id);
            setDistillError(null);
          }}
          onAsk={() => setDistillShownId(null)}
          onClose={closeDistillPage}
          onDelete={(id) => deleteDistillation(id)}
          onDeleteMany={(ids) => deleteDistillations(ids)}
          onJump={jumpToQuote}
          onAddNote={addQuoteNote}
          onAddSelection={(text, quote) => addSelectionNote(text, quote)}
        />
      )}
      </Presence>

      {/* Jottings (SPEC.md §33): the pen's handwriting over the pane, and the
          Jot bar at the pane's foot. An embedded layer has none: the pane
          around it carries them. */}
      {/* The finger selection (SPEC.md §33): a finger drawn along a line
          selects its words; the toolbar opens when it lifts. */}
      {!embedded && <FingerSelect container={containerRef} />}
      {!embedded && (
        <JottingLayer
          key={`${notebookId}:${documentId}`}
          container={containerRef}
          documentId={documentId}
          notebookId={notebookId}
          canEdit={canEdit}
          myId={myId}
          hidden={distillOpen || conversationView !== null}
        />
      )}
    </div>
      {/* The hint where the article's margin cannot hold it (a tablet, a
          phone, a narrow window): a row under the pane, which takes its
          height from the pane's foot, so it covers no word and the lines
          the reader reads stay where they are. */}
      {editHint && !hintBeside && !editMode && !split && !transcript && !embedded && !richText && (
        <div
          data-edit-hint
          onAnimationEnd={hintPlayed}
          className={`hint-fade pointer-events-none shrink-0 border-t border-line bg-card px-4 py-2.5 leading-relaxed text-sand-700 print:hidden ${
            coarse ? "text-[13px]" : "text-[12px]"
          }`}
        >
          {hintWords()}
        </div>
      )}
    </div>
  );
}
