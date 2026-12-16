"use client";

import dynamic from "next/dynamic";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookmarkIcon, PlusIcon, RedoIcon, UndoIcon } from "@/components/icons";
import { setQuoteDragImage, writeQuoteDrag } from "@/lib/quote-drag";
import { isImeKey } from "@/lib/ime";
import { styleShortcut } from "@/lib/markdown-style";
import {
  DEFAULT_HIGHLIGHT,
  colorClass,
  customCssText,
  hexStyle,
  isColorStyle,
  isHighlightStyle,
  parsedStyleClass,
  sameSlot,
  type NamedColor,
  type TextStyle,
  type ToggleStyle,
} from "@/lib/text-style";
import { NOTE_WRAP_EVENT, wrapBands, type NoteWrapChange, type NoteWrapSpacer } from "@/lib/note-wrap";
import { NoteWrapGaps } from "@/components/reader/note-wrap-gap";
import { useT } from "@/components/lang-provider";
import {
  BlockView,
  layoutClass,
  layoutTokens,
  type BlockData,
  type Highlight,
} from "@/components/reader/block-view";
import { FigurePlace, type FigureRenderInfo } from "@/components/reader/figure-capture";
import { Reveal, inactiveReveal, useReveal, type RevealContext } from "@/components/reader/reveal";
import { TranslationLine } from "@/components/reader/translation-bar";
import { FigureSuggestionCard } from "@/components/reader/figure-suggestion";
import { CoreBlock, CoreToggle } from "@/components/reader/core-block";
import { coreKey } from "@/lib/anchors/core-key";
import { useLang } from "@/components/lang-provider";
import { CircleGlow } from "@/components/reader/circle-glow";
import type { TKey } from "@/lib/i18n/dictionaries";
import { ConversionStrip, type ConversionInfo } from "@/components/reader/conversion-strip";
import { PageBlock, type PageMark } from "@/components/reader/page-block";
import type { PageSize } from "@/lib/handwritten/pages";
import { DocumentTitle } from "@/components/reader/document-title";
import { formatTime, transcriptParagraphs, type Speaker, type TranscriptLine } from "@/lib/video/types";
import type { PageSetup, RichNode } from "@/lib/docs/schema";
import { DocsFrame } from "@/components/docs/frame";
import type { DocsMedia, Imported } from "@/components/docs/docs-editor";

// The page editor (SPEC.md §29) loads with a blank document or an import
// only: its editor library stays out of every other document's bundle.
// Until it has loaded, its frame stands there.
const DocsFrameContext = createContext<{ title: string; pageSetup: PageSetup; split: boolean } | null>(null);
const DocsEditor = dynamic(() => import("@/components/docs/docs-editor").then((m) => m.DocsEditor), {
  ssr: false,
  loading: function Loading() {
    const frame = useContext(DocsFrameContext);
    return frame && <DocsFrame {...frame} />;
  },
});

const TEXT_TYPES = new Set(["PARAGRAPH", "HEADING", "LIST", "CODE", "EQUATION"]);
// The article's horizontal padding (px-6 on both sides), added to the
// page's text column width for the column.
const ARTICLE_PADDING_PX = 48;

// A video document's transcript as the reader's body (SPEC.md §11): the
// blocks are the transcript lines, grouped into paragraphs that read as an
// article, with the player and the video tools above them. Every line is an
// anchor — click to seek, hover for the moment's tools — and every text tool
// of an article works on the lines through the same selection toolbar.
export type TranscriptVariant = {
  lines: TranscriptLine[];
  activeLineId: string | null;
  // The voices heard (SPEC.md §11): every row is headed by the name of the
  // voice speaking it. Empty = one voice, and the rows carry the time alone.
  speakers: Speaker[];
  /** Rename one voice, from its name on a row. Absent for a viewer. */
  onRenameSpeaker?: (speakerId: string, name: string) => Promise<void>;
  onSeek: (line: TranscriptLine) => void;
  // Lines covered by a time-anchored annotation: underlined, like a
  // highlighted span in an article.
  annotatedLineIds: Set<string>;
  // The line's tool, in the margin beside a hovered line: an annotated line opens
  // its annotation. Null when the line has none.
  lineTools: (line: TranscriptLine) => React.ReactNode;
  // Above the lines: the player, the tool bar, and the view bar. Below:
  // whatever the view bar's other views show.
  prelude: React.ReactNode;
  epilogue: React.ReactNode;
  // The view bar's transcription view is the one showing (video-pane.tsx).
  // Another view — the article — renders in the epilogue instead, so only one
  // text body sits under the player at a time.
  showLines: boolean;
  // The column's width: the player's, not the article's 720px.
  columnStyle?: React.CSSProperties;
  // The lines carry no times (a transcript pasted without them): every line
  // is its own paragraph, with no time before it, and a click seeks nowhere.
  untimed?: boolean;
  // Edit is on (the view bar's button): every line is a text box, and
  // leaving a box saves its words. Resolves false when the save failed.
  editing?: boolean;
  onEditLine?: (lineId: string, text: string) => Promise<boolean>;
};

// The transcript's lines under the player, in article form (SPEC.md §11):
// no box and no inner scroll — the lines read as an article's paragraphs, at
// the article's measure, so every text tool works on them with room to see
// what it is working on. Playback follows along by scrolling the pane the
// smallest amount that brings the spoken line into view, and holds still for
// a few seconds after the reader scrolls by hand.
const FOLLOW_PAUSE_MS = 4000;
// The line stays this far clear of the pane's edges before the follow moves.
const FOLLOW_MARGIN_PX = 96;

// The pane the article scrolls in (reader-interactions.tsx), or null when
// nothing above the lines scrolls.
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return null;
}

function TranscriptBody({
  transcript,
  blocks,
  highlightsByBlock,
  translations,
  documentId,
}: {
  transcript: TranscriptVariant;
  blocks: BlockData[];
  highlightsByBlock: Record<string, Highlight[]>;
  translations?: Record<string, string> | null;
  /** The document, for the bookmark on each line; absent in an embedded layer. */
  documentId?: string;
}) {
  const t = useT();
  const uiLang = useLang();
  const listRef = useRef<HTMLDivElement>(null);
  // A hand on the wheel stops the follow until this moment passes.
  const pausedUntilRef = useRef(0);
  const { lines, activeLineId, onSeek, annotatedLineIds, lineTools, speakers, untimed } = transcript;
  const paragraphs = useMemo(() => (untimed ? lines.map((l) => [l]) : transcriptParagraphs(lines)), [lines, untimed]);
  const blockById = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);
  const speakerById = useMemo(() => new Map(speakers.map((s) => [s.id, s])), [speakers]);
  // The name being edited: which row it was opened on, and what it is being
  // renamed to. Keyed by the row, not by the speaker — a voice heads many
  // rows, and an editor on each would take focus from the one just opened.
  const [renaming, setRenaming] = useState<{ row: number; name: string } | null>(null);
  // The line whose tools show in the margin. The first line the pointer
  // reaches shows them at once; another line takes them after the pointer
  // rests on it, so a pointer on its way to the margin, across the words
  // of the line before, keeps the tools it is going to.
  const [toolsLine, setToolsLine] = useState<string | null>(null);
  const toolsLineRef = useRef<string | null>(null);
  const toolsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointTools = (id: string | null, wait: number) => {
    clearTimeout(toolsTimer.current);
    toolsTimer.current = setTimeout(() => {
      toolsLineRef.current = id;
      setToolsLine(id);
    }, wait);
  };
  useEffect(() => () => clearTimeout(toolsTimer.current), []);

  useEffect(() => {
    const pause = () => {
      pausedUntilRef.current = Date.now() + FOLLOW_PAUSE_MS;
    };
    window.addEventListener("wheel", pause, { passive: true });
    window.addEventListener("touchmove", pause, { passive: true });
    return () => {
      window.removeEventListener("wheel", pause);
      window.removeEventListener("touchmove", pause);
    };
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (!activeLineId || !list || Date.now() < pausedUntilRef.current) return;
    const el = list.querySelector<HTMLElement>(`[data-block-id="${activeLineId}"]`);
    const box = scrollParent(list);
    if (!el || !box) return;
    const boxRect = box.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    // Already in view: the pane stays where the reader put it.
    if (rect.top >= boxRect.top + FOLLOW_MARGIN_PX && rect.bottom <= boxRect.bottom - FOLLOW_MARGIN_PX) {
      return;
    }
    // Out of view: the line lands three fifths down the pane, so the lines
    // around it read and the player above stays in view as long as it can.
    const target = box.scrollTop + (rect.top - boxRect.top) - box.clientHeight * 0.6;
    box.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }, [activeLineId]);

  // A click seeks; a drag that ends in a selection is the toolbar's, not a
  // seek. Marks inside the line stop their own clicks. After a click the
  // focus is the player's, so Space plays from the line, as the player's
  // tip says; the keys reach a line with Tab and seek with Enter. A click
  // that selected words (a double click, a drag) gives the focus to the
  // player too: the line keeps no focus, so Escape on the toolbar leaves no
  // ring on it and Space plays.
  const focusPlayer = () =>
    listRef.current?.closest("article")?.querySelector<HTMLElement>("[data-video-player]")?.focus({ preventScroll: true });
  const seek = (line: TranscriptLine, e: React.MouseEvent) => {
    if (untimed || !window.getSelection()?.isCollapsed) return;
    onSeek(line);
    if (e.detail > 0) focusPlayer();
  };

  if (transcript.editing && transcript.onEditLine) {
    return (
      <div ref={listRef} className="mx-auto flex w-full max-w-[720px] flex-col gap-2">
        {lines.map((line) => (
          <LineEditor
            key={line.id}
            line={line}
            time={untimed ? null : formatTime(line.startTime)}
            failed={t("video.lineSaveFailed")}
            onSave={transcript.onEditLine!}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      className="mx-auto w-full max-w-[720px]"
      onPointerLeave={() => pointTools(null, 300)}
      onClick={(e) => {
        if (e.detail > 0 && !window.getSelection()?.isCollapsed) focusPlayer();
      }}
    >
      {paragraphs.map((paragraph, pi) => {
        const speaker = speakerById.get(paragraph[0].speaker ?? "");
        return (
        <div key={paragraph[0].id} className={pi === 0 ? "" : "mt-5"}>
          <p className="text-sand-800 sm:relative">
            {!untimed && (
            <button
              onClick={() => onSeek(paragraph[0])}
              data-anchor-skip
              data-track="video-seek"
              data-tip={t("video.jumpHere")}
              className="mr-2 -translate-y-[2px] rounded-full bg-sand-100 px-2 py-[1px] align-middle text-[11px] font-semibold tabular-nums text-sand-500 hover:bg-clay-100 hover:text-clay-800"
            >
              {formatTime(paragraph[0].startTime)}
            </button>
            )}
            {/* Who is speaking, at the head of the row (SPEC.md §11). The
                name renames every row this voice says; the head is
                [data-anchor-skip], so the block's DOM text stays the stored
                text (SPEC.md §5). */}
            {speaker &&
              (renaming?.row === pi ? (
                <input
                  autoFocus
                  data-anchor-skip
                  value={renaming.name}
                  onChange={(e) => setRenaming({ row: pi, name: e.target.value })}
                  onBlur={() => setRenaming(null)}
                  onKeyDown={(e) => {
                    if (isImeKey(e)) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const name = renaming.name.trim();
                      setRenaming(null);
                      if (name !== "" && name !== speaker.name) {
                        void transcript.onRenameSpeaker?.(speaker.id, name);
                      }
                    }
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  aria-label={t("video.renameSpeaker")}
                  className="mr-1.5 w-32 rounded-md bg-sand-100 px-1.5 py-[1px] align-middle text-[15px] font-semibold outline-none"
                />
              ) : (
                <button
                  data-anchor-skip
                  data-track="video-speaker"
                  disabled={!transcript.onRenameSpeaker}
                  onClick={() => setRenaming({ row: pi, name: speaker.name })}
                  data-tip={transcript.onRenameSpeaker ? t("video.renameSpeakerTitle") : undefined}
                  className="mr-1.5 align-middle font-semibold text-clay-800 enabled:hover:underline"
                >
                  {speaker.name}:
                </button>
              ))}
            {paragraph.map((line) => {
              const block = blockById.get(line.id) ?? {
                id: line.id,
                type: "TRANSCRIPT" as const,
                text: line.text,
                html: null,
              };
              const annotated = annotatedLineIds.has(line.id);
              const tools = lineTools(line);
              return (
                <span key={line.id} className="group/line relative sm:static">
                  {/* The line's tools: in the margin left of the row the
                      line starts on, over no word (first in the line, so
                      that is its place); on a phone, over the line.
                      Only an annotated line has one (Open note). */}
                  {toolsLine === line.id && tools && (
                    <span className="pointer-events-none absolute bottom-full left-0 z-10 inline-flex pb-1 sm:top-auto sm:right-full sm:bottom-auto sm:left-auto sm:mr-2 sm:pb-0">
                      <span
                        data-anchor-skip
                        onPointerEnter={() => clearTimeout(toolsTimer.current)}
                        className="pointer-events-auto flex items-center gap-0.5 rounded-full bg-card px-1 py-0.5 whitespace-nowrap shadow-float"
                      >
                        {tools}
                      </span>
                    </span>
                  )}
                  {documentId && (
                    <BlockBookmark documentId={documentId} blockId={line.id} text={line.text} inline />
                  )}
                  <span
                    onClick={(e) => seek(line, e)}
                    onPointerEnter={() => pointTools(line.id, toolsLineRef.current ? 250 : 0)}
                    role={untimed ? undefined : "button"}
                    tabIndex={untimed ? undefined : 0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !untimed) {
                        e.preventDefault();
                        onSeek(line);
                      }
                    }}
                  >
                    <BlockView
                      block={block}
                      highlights={highlightsByBlock[line.id]}
                      line={{
                        className: `${untimed ? "" : "cursor-pointer "}rounded-[4px] box-decoration-clone px-0.5 py-[1px] ${
                          untimed ? "" : line.id === activeLineId ? "bg-clay-100 text-clay-900" : "hover:bg-sand-100"
                        }${annotated ? " decoration-clay-400 underline decoration-2 underline-offset-4" : ""}`,
                      }}
                    />
                  </span>{" "}
                </span>
              );
            })}
          </p>
          {translations &&
            (() => {
              const text = paragraph
                .map((line) => translations[line.id])
                .filter((s): s is string => Boolean(s))
                .join(" ");
              return text ? <TranslationLine text={text} lang={uiLang} /> : null;
            })()}
        </div>
        );
      })}
    </div>
  );
}

// One transcript line in Edit (SPEC.md §11): a text box as tall as its
// words, its time before it when it has one. Leaving the box saves the
// words; a save that fails keeps them in the box, ringed in red, and the
// next leave tries again. A line left empty goes back to its words.
function LineEditor({
  line,
  time,
  failed,
  onSave,
}: {
  line: TranscriptLine;
  time: string | null;
  failed: string;
  onSave: (lineId: string, text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(line.text);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const saved = useRef(line.text);
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  const save = async () => {
    const next = text.replace(/\s+/g, " ").trim();
    if (next === "") {
      setText(saved.current);
      return;
    }
    if (next === saved.current) {
      setText(next);
      return;
    }
    setState("saving");
    if (await onSave(line.id, next)) {
      saved.current = next;
      setText(next);
      setState("idle");
    } else {
      setState("failed");
    }
  };
  return (
    <div className="flex items-start gap-2">
      {time !== null && (
        <span className="mt-2 w-12 shrink-0 text-right text-[11px] font-semibold tabular-nums text-sand-500">{time}</span>
      )}
      <textarea
        ref={box}
        value={text}
        rows={1}
        data-line-editor={line.id}
        aria-invalid={state === "failed"}
        data-tip={state === "failed" ? failed : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void save()}
        className={`min-w-0 flex-1 resize-none overflow-hidden rounded-xl bg-card px-3 py-1.5 text-sand-800 outline-none focus:ring-2 focus:ring-clay ${
          state === "failed" ? "ring-2 ring-red-400" : "shadow-soft"
        }${state === "saving" ? " opacity-70" : ""}`}
      />
    </div>
  );
}

// The blocks whose lines flow around a wrapped note (SPEC.md §6). Everything
// else — a figure, a table, a video, a page, an equation, a code block — is one
// object that would be squeezed to a sliver beside the card, so it clears the
// card instead and takes its place above or below it.
const WRAP_FLOW_TYPES = new Set(["PARAGRAPH", "HEADING", "LIST", "TRANSCRIPT"]);

// A quoted block keeps its first characters when it is longer than a
// source's quote may be (lib/anchors/input.ts).
const BOOKMARK_QUOTE_MAX = 10_000;

// The bookmark beside a hovered block (SPEC.md §6): drag it into a note and
// the whole block lands there as a quote, its source the block, so the quote
// points back to it. A transcript line carries its own, inline. The handle
// takes the press itself, so the reader's selection never starts under it.
function BlockBookmark({
  documentId,
  blockId,
  text,
  inline = false,
}: {
  documentId: string;
  blockId: string;
  text: string;
  inline?: boolean;
}) {
  const t = useT();
  if (!text.trim()) return null;
  const quoted = text.length > BOOKMARK_QUOTE_MAX ? text.slice(0, BOOKMARK_QUOTE_MAX) : text;
  return (
    <span
      draggable
      data-anchor-skip
      data-track="block-bookmark"
      onMouseDown={(e) => e.stopPropagation()}
      onDragStart={(e) => {
        e.stopPropagation();
        writeQuoteDrag(e.dataTransfer, {
          source: {
            documentId,
            blockId,
            startOffset: 0,
            endOffset: quoted.length,
            quotedText: quoted,
            prefix: "",
            suffix: "",
          },
          text: quoted,
        });
        setQuoteDragImage(e.dataTransfer, quoted);
      }}
      data-tip={t("reader.bookmarkBlock")}
      className={
        inline
          ? "mr-1 inline-flex size-5 cursor-grab items-center justify-center rounded-full align-middle text-sand-400 opacity-0 transition-opacity group-hover/line:opacity-100 hover:bg-clay-100 hover:text-clay-700 print:hidden"
          : "absolute top-0.5 -left-8 flex size-6 cursor-grab items-center justify-center rounded-full text-sand-400 opacity-0 transition-opacity group-hover/block:opacity-100 hover:bg-clay-100 hover:text-clay-700 print:hidden"
      }
    >
      <BookmarkIcon size={13} />
    </span>
  );
}

// The left-off mark (SPEC.md §6): a small ribbon above the block where the
// reader left off, and a faint line across the column, so the place still
// shows once the reader scrolls on or away. It sits in the gap above the
// block, clear of the grip at the block's first line and the core toggle at
// its right; it takes no room and is no part of the block's text.
function LeftOffMark() {
  const t = useT();
  const label = t("reader.leftOffHere");
  return (
    <span
      data-anchor-skip
      className="pointer-events-none absolute -top-[9px] right-0 left-0 h-0 select-none motion-safe:animate-[fade-in_0.4s_ease-out_both] print:hidden"
    >
      <span
        aria-hidden
        className="absolute top-0 right-0 -left-1.5 h-[1.5px] -translate-y-1/2 bg-linear-to-r from-clay/70 to-transparent to-85%"
      />
      <span
        role="img"
        aria-label={label}
        data-tip={label}
        className="pointer-events-auto absolute -top-2.5 -left-[25px] flex size-5 items-center justify-center text-clay"
      >
        <svg aria-hidden width="10" height="13" viewBox="0 0 10 13">
          <path d="M1 0h8a1 1 0 0 1 1 1v12l-5-3.2L0 13V1a1 1 0 0 1 1-1z" fill="currentColor" />
        </svg>
      </span>
    </span>
  );
}

const FONT_STACK: Record<string, string | undefined> = {
  default: undefined,
  // CJK serif fallbacks: without them Windows falls back to SimSun for
  // Chinese glyphs, a poor long-form reading face.
  serif: "Georgia, 'Times New Roman', 'Songti SC', 'Noto Serif CJK SC', 'Source Han Serif SC', serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
  // The body keeps the app's sans; the article's data-font moves the headings
  // and the title into it too (globals.css).
  sans: undefined,
};

type Kind = "paragraph" | "h1" | "h2" | "h3" | "list" | "numbered";
// The toolbar's named text colors, one class each in globals.css
// (text-color-*); ink, the default, comes first. The color wheel beside them
// gives any other color (lib/text-style.ts).
const TEXT_COLORS: { style: NamedColor; dot: string }[] = [
  { style: "color-ink", dot: "var(--ink)" },
  { style: "color-clay", dot: "var(--clay-500)" },
  { style: "color-sage", dot: "var(--sage-600)" },
  { style: "color-gold", dot: "#d9a54a" },
  { style: "color-plum", dot: "#a78bfa" },
];
type StyleSpan = { start: number; end: number; style: TextStyle };

const COLOR_NAME_KEY: Record<NamedColor, TKey> = {
  "color-ink": "reader.colorInk",
  "color-clay": "reader.colorClay",
  "color-sage": "reader.colorSage",
  "color-gold": "reader.colorGold",
  "color-plum": "reader.colorPlum",
};

function headingLevel(html: string | null): 1 | 2 | 3 {
  const m = html?.match(/^<h([1-3])/);
  return m ? (Number(m[1]) as 1 | 2 | 3) : 2;
}

function blockKind(block: BlockData): Kind {
  if (block.type === "LIST") return /^\s*\d{1,3}[.)]\s/.test(block.text) ? "numbered" : "list";
  if (block.type !== "HEADING") return "paragraph";
  return `h${headingLevel(block.html)}` as Kind;
}

// A page's masthead (SPEC.md §6): a centered kicker or meta line opens the
// document, or its first heading is centered. The title then renders
// centered, large and light, the kicker above it and the meta line below.
function hasMasthead(blocks: BlockData[]): boolean {
  for (const block of blocks.slice(0, 2)) {
    const tokens = layoutTokens(block.html);
    if (tokens.has("center") && (tokens.has("kicker") || tokens.has("meta"))) return true;
  }
  const heading = blocks.find((b) => b.type === "HEADING");
  return heading !== undefined && layoutTokens(heading.html).has("center");
}

// List markers live in the text ("- " / "N. ", two-space indents — the parser's
// convention). Converting a block rewrites its line markers.
function stripMarkers(text: string): string {
  return text
    .split("\n")
    .map((l) => l.replace(/^(\s*)(?:-|\d{1,3}[.)])\s+/, "$1"))
    .join("\n");
}

function withMarkers(text: string, kind: "list" | "numbered"): string {
  const counters: number[] = [];
  // An empty block gets its first marker, so the list shows before anything is typed.
  if (!text.trim()) return kind === "list" ? "- " : "1. ";
  return stripMarkers(text)
    .split("\n")
    .map((line) => {
      const indent = /^\s*/.exec(line)![0];
      const body = line.slice(indent.length);
      if (!body) return line;
      if (kind === "list") return `${indent}- ${body}`;
      const depth = Math.floor(indent.length / 2);
      counters.length = depth + 1;
      counters[depth] = (counters[depth] ?? 0) + 1;
      return `${indent}${counters[depth]}. ${body}`;
    })
    .join("\n");
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Decorated text as one HTML string. React sets it once and never reconciles
// inside, so the browser owns the region while the user types — the fight
// between React and contentEditable never starts.
function decoratedHtml(text: string, spans: StyleSpan[]): string {
  const bounds = new Set<number>([0, text.length]);
  for (const s of spans) {
    bounds.add(Math.max(0, Math.min(s.start, text.length)));
    bounds.add(Math.max(0, Math.min(s.end, text.length)));
  }
  const points = [...bounds].sort((a, b) => a - b);
  let html = "";
  for (let i = 0; i < points.length - 1; i++) {
    const [from, to] = [points[i], points[i + 1]];
    if (from === to) continue;
    const segment = escapeHtml(text.slice(from, to));
    const bold = spans.some((s) => s.style === "bold" && s.start <= from && s.end >= to);
    const italic = spans.some((s) => s.style === "italic" && s.start <= from && s.end >= to);
    const underline = spans.some((s) => s.style === "underline" && s.start <= from && s.end >= to);
    const code = spans.some((s) => s.style === "code" && s.start <= from && s.end >= to);
    const parsed = parsedStyleClass(spans.filter((s) => s.start <= from && s.end >= to).map((s) => s.style));
    // The later span wins where two colors or two highlights overlap.
    const color = spans.findLast((s) => isColorStyle(s.style) && s.start <= from && s.end >= to)?.style;
    const highlight = spans.findLast((s) => isHighlightStyle(s.style) && s.start <= from && s.end >= to)?.style;
    const named = color ? colorClass(color) : null;
    const cls = `${bold ? "font-bold " : ""}${italic ? "italic " : ""}${underline ? "underline " : ""}${named ? `${named} ` : ""}${code ? "code-mark" : ""}${parsed}`.trim();
    const css = customCssText(color, highlight);
    const attrs = `${cls ? ` class="${cls}"` : ""}${css ? ` style="${css}"` : ""}`;
    html += attrs ? `<span${attrs}>${segment}</span>` : segment;
  }
  return html;
}

/** Select [start, end) inside an element's text, walking its text nodes. */
function selectRange(el: HTMLElement, start: number, end: number) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let startNode: Node | null = null;
  let startOffset = 0;
  let endNode: Node | null = null;
  let endOffset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const len = node.textContent?.length ?? 0;
    if (!startNode && offset + len >= start) {
      startNode = node;
      startOffset = start - offset;
    }
    if (offset + len >= end) {
      endNode = node;
      endOffset = end - offset;
      break;
    }
    offset += len;
  }
  if (!startNode || !endNode) return;
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

// The reading column: 720px of airy, book-like text (design 1a). Reading mode
// is exactly that. Edit mode turns the whole body into one seamlessly editable
// page — decorations render live, and format/style changes apply optimistically
// the instant they are clicked, with the server syncing behind.
export function Reader({
  title,
  blocks,
  highlightsByBlock,
  mode,
  font,
  columnWidth,
  captionGaps,
  figureRender,
  stylesByBlock,
  documentId,
  pages,
  onSaveText,
  onFormatBlock,
  onToggleStyle,
  onInsertBlock,
  onDeleteBlock,
  history,
  onUndo,
  onRedo,
  flushRef,
  banner,
  translations,
  collapse,
  transcript,
  embedded,
  band = false,
  richText,
  leftOffBlockId,
  accountPositionAtOpen = false,
}: {
  title: string;
  blocks: BlockData[];
  /** A blank document or an import (SPEC.md §29): the page editor takes the
      article's place. canEdit: the reader may type; aiControls: the Unitos
      tools at the toolbar's right end; imported: an import's page data;
      media: the figures' media and page labels of an import or its copy. */
  richText?: {
    doc: RichNode;
    rev: number;
    pageSetup: PageSetup;
    canEdit: boolean;
    aiControls?: React.ReactNode;
    notebookId: string;
    documents: { id: string; title: string }[];
    imported?: Imported | null;
    media?: DocsMedia | null;
    /** Under the pages: an import's References section. */
    footer?: React.ReactNode;
    /** A pane of a split view: the page editor starts with its title row hidden. */
    split?: boolean;
  } | null;
  /** The block the left-off mark sits above (SPEC.md §6); reading mode only. */
  leftOffBlockId?: string | null;
  /** The account had a reading position here when the document opened: the
      reader resumes there, so the first-open reveal stays off. */
  accountPositionAtOpen?: boolean;
  /** The article card in the video pane (SPEC.md §11): no column padding, no block count. */
  embedded?: boolean;
  /** The pane's band (Contents, Collapse, Extract, Done) stands over the
      article: the edit bar sits under it, so it covers none of them. */
  band?: boolean;
  /** Above the title: the Translate offer (SPEC.md §19). */
  banner?: React.ReactNode;
  /** A video document: the blocks are transcript lines (SPEC.md §11). */
  transcript?: TranscriptVariant;
  /** Translation text per block id, shown under each block in reading mode. */
  translations?: Record<string, string> | null;
  /** Collapse (SPEC.md §28): every collapsible block's core, whether the
      article is collapsed, the blocks shown the other way by their own
      button, and that button's action; null while the document has no cores. */
  collapse?: {
    cores: Record<string, string>;
    on: boolean;
    flipped: ReadonlySet<string>;
    flip: (blockId: string) => void;
    /** Collapse off: the page editor's Editing needs the words. */
    off?: () => void;
  } | null;
  highlightsByBlock: Record<string, Highlight[]>;
  mode: "read" | "edit";
  font: string | null;
  // The page's text column width in px (Document.columnWidth); null = the
  // reader's default (globals.css .reader-column).
  columnWidth: number | null;
  // The captions left without their figure and the browser render's state:
  // each such caption gets the figure's place above it (figure-capture.tsx).
  captionGaps: { id: string; label: string }[];
  figureRender: FigureRenderInfo;
  stylesByBlock: Record<string, StyleSpan[]>;
  editedByBlock: Record<string, { start: number; end: number }[]>;
  documentId?: string; // PDF figure blocks render their page via the figure image route
  // Handwritten document (SPEC.md §16): PAGE blocks render with Highlight & ask
  // and their stored marks; the conversion strip sits after the last page.
  pages?: {
    notebookId: string;
    canEdit: boolean;
    marksByBlock: Record<string, PageMark[]>;
    // The stored page image's pixels per PAGE block; missing = not known yet.
    sizeByBlock: Record<string, PageSize>;
    conversion: ConversionInfo;
  } | null;
  onSaveText: (blockId: string, text: string) => Promise<void>;
  onFormatBlock: (blockId: string, kind: Kind, text?: string) => Promise<void>;
  onToggleStyle: (blockId: string, start: number, end: number, style: ToggleStyle) => Promise<void>;
  onInsertBlock: (afterBlockId: string) => Promise<string | null>;
  /** What the bar's undo and redo can do; the steps live in reader-interactions.tsx. */
  history: { canUndo: boolean; canRedo: boolean };
  onUndo: () => void;
  onRedo: () => void;
  /** Undo settles what is being typed first; this is how it reaches the block. */
  flushRef: React.MutableRefObject<(() => Promise<void>) | null>;
  onDeleteBlock: (blockId: string) => Promise<void>;
}) {
  const t = useT();
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  // The rows' actions, the same functions for the article's life: a row is
  // drawn again only when what it shows changes (BlockRow), and the reader
  // passes new callbacks on every draw.
  const latest = useRef({ onSaveText, onInsertBlock, flip: collapse?.flip });
  useLayoutEffect(() => {
    latest.current = { onSaveText, onInsertBlock, flip: collapse?.flip };
  });
  const rowActions = useMemo<RowActions>(
    () => ({
      save: (blockId, text) => latest.current.onSaveText(blockId, text),
      insert: (afterBlockId) => latest.current.onInsertBlock(afterBlockId),
      flip: (blockId) => latest.current.flip?.(blockId),
      focus: setFocusedBlockId,
    }),
    [],
  );
  // Optimistic overrides: applied the instant a bar button is clicked, cleared
  // when the server round-trip lands (the blocks prop identity changes then).
  const [localKinds, setLocalKinds] = useState<Record<string, Kind>>({});
  const [localStyles, setLocalStyles] = useState<Record<string, StyleSpan[]>>({});
  const [localTexts, setLocalTexts] = useState<Record<string, string>>({});
  const [prevBlocks, setPrevBlocks] = useState(blocks);
  if (prevBlocks !== blocks) {
    setPrevBlocks(blocks);
    setLocalKinds({});
    setLocalStyles({});
    setLocalTexts({});
  }
  const restoreSelectionRef = useRef<{ blockId: string; start: number; end: number } | null>(null);
  // Focus a just-inserted paragraph the moment it renders.
  const pendingFocusRef = useRef<string | null>(null);
  // Keys typed while a new paragraph is on its way (the list ended with
  // Enter): held here and typed into the paragraph when it takes the caret.
  const heldTypingRef = useRef<{ text: string; stop: () => void } | null>(null);
  function holdTyping() {
    heldTypingRef.current?.stop();
    const held = { text: "", stop: () => window.removeEventListener("keydown", onKey, true) };
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (e.key.length === 1) held.text += e.key;
      else if (e.key === "Backspace") held.text = held.text.slice(0, -1);
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey, true);
    heldTypingRef.current = held;
    // Never held for long: a failed insert lets typing go again.
    setTimeout(() => {
      if (heldTypingRef.current === held) {
        held.stop();
        heldTypingRef.current = null;
      }
    }, 5000);
  }
  // Style syncs serialize: the route rewrites the block's whole styles array,
  // so two in-flight toggles would clobber each other's span.
  const styleSyncRef = useRef<Promise<unknown>>(Promise.resolve());

  const fontFamily = FONT_STACK[font ?? "default"];
  // The article column is the page's text column plus the article's own
  // padding (px-6), so the text runs as wide as it did on the page; the pane
  // still caps it (globals.css .reader-column), so the column contracts when
  // the tray opens.
  const gapById = useMemo(() => new Map(captionGaps.map((g) => [g.id, g.label])), [captionGaps]);
  const columnStyle: React.CSSProperties = columnWidth
    ? ({ "--reader-column-w": `${columnWidth + ARTICLE_PADDING_PX}px` } as React.CSSProperties)
    : {};
  // Handwritten document: the Highlight & ask hint rides the first page; the
  // conversion strip renders after the last page (SPEC.md §16).
  const firstPageIndex = blocks.findIndex((b) => b.type === "PAGE");
  const lastPageIndex = blocks.reduce((last, b, i) => (b.type === "PAGE" ? i : last), -1);
  const hasTextBlocks = blocks.some((b) => b.type !== "PAGE");
  const focusedBlock = blocks.find((b) => b.id === focusedBlockId) ?? null;
  const effectiveKind = (block: BlockData): Kind => localKinds[block.id] ?? blockKind(block);
  const effectiveStyles = (block: BlockData): StyleSpan[] =>
    localStyles[block.id] ?? stylesByBlock[block.id] ?? NO_SPANS;
  const effectiveText = (block: BlockData): string => localTexts[block.id] ?? block.text;

  // Bar buttons prevent blur, so unsaved typing must be saved by hand before a
  // format or style rebuilds the block — otherwise the typed words are lost.
  function flushFocused(): Promise<void> | null {
    if (!focusedBlockId) return null;
    const block = blocks.find((b) => b.id === focusedBlockId);
    const el = document.querySelector<HTMLElement>(`[data-edit-block="${focusedBlockId}"]`);
    if (!block || !el) return null;
    const live = el.textContent ?? "";
    if (live === effectiveText(block)) return null;
    const blockId = focusedBlockId;
    setLocalTexts((prev) => ({ ...prev, [blockId]: live }));
    return onSaveText(blockId, live);
  }

  // Undo saves the block being typed in before it steps back, so the typing is
  // the step it takes back. A blank document's page editor sets its own
  // flush (SPEC.md §29); this one must not overwrite it on every render.
  useEffect(() => {
    if (richText) return;
    flushRef.current = () => flushFocused() ?? Promise.resolve();
    return () => {
      flushRef.current = null;
    };
  });

  // The selected words of the focused block, as offsets in its text.
  function selectedRange(): { blockId: string; start: number; end: number } | null {
    if (!focusedBlockId) return null;
    const el = document.querySelector<HTMLElement>(`[data-edit-block="${focusedBlockId}"]`);
    const selection = window.getSelection();
    if (!el || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const end = start + range.toString().length;
    if (end <= start) return null;
    return { blockId: focusedBlockId, start, end };
  }

  function applyStyle(style: ToggleStyle) {
    const range = selectedRange();
    if (range) applyStyleAt(range, style);
  }

  // The color wheels open the browser's picker, which takes the selection
  // away; the range is kept from the press and styled when the picker closes.
  const wheelRangeRef = useRef<{ blockId: string; start: number; end: number } | null>(null);
  const [highlightHex, setHighlightHex] = useState<string>(DEFAULT_HIGHLIGHT);
  function applyWheel(kind: "color" | "highlight", hex: string) {
    const range = wheelRangeRef.current;
    const style = hexStyle(kind, hex);
    if (kind === "highlight") setHighlightHex(hex);
    if (!range || !style) return;
    wheelRangeRef.current = null;
    applyStyleAt(range, style);
  }

  function applyStyleAt(
    { blockId, start, end }: { blockId: string; start: number; end: number },
    style: ToggleStyle,
  ) {
    // Instant: toggle locally (repaints this block), keep the selection, then sync.
    const block = blocks.find((b) => b.id === blockId);
    if (!block) return;
    const flush = flushFocused();
    setLocalStyles((prev) => {
      const current = prev[blockId] ?? stylesByBlock[blockId] ?? [];
      const existing = current.findIndex(
        (s) => s.style === style && s.start === start && s.end === end,
      );
      // One color and one highlight per range: a new one replaces the old
      // one — mirroring the style route.
      const next =
        existing >= 0
          ? current.filter((_, i) => i !== existing)
          : [
              ...current.filter(
                (s) => !(sameSlot(s.style, style) && s.start === start && s.end === end),
              ),
              { start, end, style },
            ];
      return { ...prev, [blockId]: next };
    });
    restoreSelectionRef.current = { blockId, start, end };
    // Unsaved typing saves first — the style offsets refer to the saved text.
    styleSyncRef.current = styleSyncRef.current
      .then(() => flush)
      .then(() => onToggleStyle(blockId, start, end, style));
  }

  // `typed`: a typed shortcut ("- ", "1. ", "# ") — the block's text without
  // the typed marker, and where the caret goes after the change.
  function applyFormat(kind: Kind, typed?: { text: string; caret: number }) {
    if (!focusedBlockId) return;
    const blockId = focusedBlockId;
    const block = blocks.find((b) => b.id === blockId);
    if (!block) return;
    // Keep the caret where it was through the remount.
    const el = document.querySelector<HTMLElement>(`[data-edit-block="${blockId}"]`);
    const selection = window.getSelection();
    if (el && selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        const pre = document.createRange();
        pre.selectNodeContents(el);
        pre.setEnd(range.startContainer, range.startOffset);
        const start = pre.toString().length;
        restoreSelectionRef.current = { blockId, start, end: start + range.toString().length };
      }
    }
    const flush = typed ? null : flushFocused();
    // List conversions rewrite line markers; leaving a list strips them.
    const liveText = typed?.text ?? el?.textContent ?? effectiveText(block);
    const current = effectiveKind(block);
    let nextText: string | undefined;
    if (kind === "list" || kind === "numbered") nextText = withMarkers(liveText, kind);
    else if (current === "list" || current === "numbered") nextText = stripMarkers(liveText);
    else if (typed) nextText = liveText;
    // The caret moves with the markers added or taken away: to the end when
    // it was at the end, else by the change in length.
    const kept = restoreSelectionRef.current;
    if (typed) {
      restoreSelectionRef.current = { blockId, start: typed.caret, end: typed.caret };
    } else if (nextText !== undefined && kept && kept.blockId === blockId) {
      const caret =
        kept.end >= liveText.length
          ? nextText.length
          : Math.max(0, Math.min(nextText.length, kept.end + nextText.length - liveText.length));
      restoreSelectionRef.current = { blockId, start: caret, end: caret };
    }
    if (nextText === liveText && !typed) nextText = undefined;
    setLocalKinds((prev) => ({ ...prev, [blockId]: kind }));
    if (nextText !== undefined) {
      const text = nextText;
      setLocalTexts((prev) => ({ ...prev, [blockId]: text }));
    }
    if (flush) void flush.then(() => onFormatBlock(blockId, kind, nextText));
    else void onFormatBlock(blockId, kind, nextText);
  }

  // Indent or outdent the caret's line by two spaces (the list nesting step).
  function applyIndent(delta: 1 | -1) {
    if (!focusedBlockId) return;
    const blockId = focusedBlockId;
    const block = blocks.find((b) => b.id === blockId);
    const el = document.querySelector<HTMLElement>(`[data-edit-block="${blockId}"]`);
    if (!block || !el) return;
    const selection = window.getSelection();
    let caret = 0;
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        const pre = document.createRange();
        pre.selectNodeContents(el);
        pre.setEnd(range.startContainer, range.startOffset);
        caret = pre.toString().length;
      }
    }
    const text = el.textContent ?? "";
    const lineStart = text.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
    let next: string;
    let shift: number;
    if (delta === 1) {
      next = `${text.slice(0, lineStart)}  ${text.slice(lineStart)}`;
      shift = 2;
    } else {
      const lead = /^ {1,2}/.exec(text.slice(lineStart));
      if (!lead) return;
      next = text.slice(0, lineStart) + text.slice(lineStart + lead[0].length);
      shift = -lead[0].length;
    }
    setLocalTexts((prev) => ({ ...prev, [blockId]: next }));
    restoreSelectionRef.current = {
      blockId,
      start: Math.max(lineStart, caret + shift),
      end: Math.max(lineStart, caret + shift),
    };
    void onSaveText(blockId, next);
  }

  const barButton =
    "inline-flex items-center rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";
  const keep = (e: React.MouseEvent) => e.preventDefault();

  // The floating notes (lib/note-wrap.ts): the gap each card needs, by its
  // note, put together as bands down the article.
  const [wrapSpacers, setWrapSpacers] = useState<NoteWrapSpacer[]>([]);
  useEffect(() => {
    const onWrap = (e: Event) => {
      const { id, spacer } = (e as CustomEvent<NoteWrapChange>).detail;
      setWrapSpacers((list) => {
        const rest = list.filter((s) => s.id !== id);
        if (!spacer && rest.length === list.length) return list;
        return spacer ? [...rest, spacer] : rest;
      });
    };
    window.addEventListener(NOTE_WRAP_EVENT, onWrap);
    return () => window.removeEventListener(NOTE_WRAP_EVENT, onWrap);
  }, []);
  const bands = useMemo(() => wrapBands(wrapSpacers), [wrapSpacers]);

  // Which blocks clear a gap: the ones whose place overlaps a card's
  // height (SPEC.md §6). `clear` alone would push every figure, table, or
  // video above the card below it — the floats run from the article's top
  // down — so the blocks are measured against the gaps once per set of
  // gaps, with no block cleared, and only the overlapping ones clear, on
  // the side or sides the gap is on.
  const articleRef = useRef<HTMLElement>(null);
  const spacerKey = bands.map((b) => `${b.top}|${b.height}|${b.left}|${b.right}`).join(";");
  const [wrapClears, setWrapClears] = useState<{ key: string; ids: ReadonlyMap<string, string> }>({
    key: "",
    ids: new Map(),
  });
  const typeById = useMemo(() => new Map(blocks.map((b) => [b.id, b.type])), [blocks]);
  // An article with no mark on the Tab path is one Tab stop itself (SPEC.md
  // §6), so the keys reach it: from there Ctrl+A selects the article and
  // opens the toolbar. A press leaves the focus on the page, as a mark's does.
  const markStop = useMemo(
    () =>
      Object.values(highlightsByBlock).some((list) =>
        list.some((h) => h.kind === "anchor" && h.sourceId && h.annotation && !h.leaving),
      ),
    [highlightsByBlock],
  );
  const articleStop = mode === "read" && !embedded && !markStop;
  useLayoutEffect(() => {
    if (bands.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (wrapClears.key || wrapClears.ids.size > 0) setWrapClears({ key: "", ids: new Map() });
      return;
    }
    if (wrapClears.key === spacerKey) return;
    // New gaps: first a layout with no block cleared, so every block sits
    // where the text alone puts it; then the measure.
    if (wrapClears.ids.size > 0) {
      setWrapClears({ key: "", ids: new Map() });
      return;
    }
    const article = articleRef.current;
    if (!article) return;
    const contentTop = article.getBoundingClientRect().top + parseFloat(getComputedStyle(article).paddingTop);
    const ids = new Map<string, string>();
    for (const [id, type] of typeById) {
      if (WRAP_FLOW_TYPES.has(type)) continue;
      const el = article.querySelector<HTMLElement>(`[data-block-id="${id}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      let left = false;
      let right = false;
      for (const band of bands) {
        if (r.bottom - contentTop <= band.top || r.top - contentTop >= band.top + band.height) continue;
        left ||= band.left > 0;
        right ||= band.right > 0;
      }
      if (left || right) ids.set(id, left && right ? " clear-both" : left ? " clear-left" : " clear-right");
    }
    setWrapClears({ key: spacerKey, ids });
  }, [bands, spacerKey, wrapClears, typeById]);

  // A first open reveals the blocks as the reader scrolls (reveal.tsx);
  // reading mode only, never the transcript, never over a resume.
  const reveal = useReveal(documentId, mode === "read" && !transcript && !accountPositionAtOpen);
  const blockReveal = mode === "read" ? reveal : inactiveReveal;

  // Reading mode and edit mode draw a block differently, so a switch draws
  // every block anew, and a long document takes a moment to lay out again
  // (1,432 blocks: 700 ms). The blocks in view switch at once, before the
  // paint; the rest follow a few dozen a frame, outward from the view. The
  // blocks from lo to hi are drawn for `mode`, the rest still for the other.
  const [switched, setSwitched] = useState<{ mode: "read" | "edit"; lo: number; hi: number }>({
    mode,
    lo: 0,
    hi: Infinity,
  });
  const lookOf = (i: number): "read" | "edit" =>
    i >= switched.lo && i < switched.hi ? switched.mode : switched.mode === "read" ? "edit" : "read";
  const whole = switched.lo === 0 && switched.hi === Infinity;
  useLayoutEffect(() => {
    if (switched.mode === mode) return;
    // A switch back before the last one finished: the blocks it reached
    // switch back at once.
    const range = whole && blocks.length > SWITCH_AT_ONCE ? rowsInView(articleRef.current, blocks.length) : null;
    setSwitched(range ? { mode, lo: range[0], hi: range[1] } : { mode, lo: 0, hi: Infinity });
  }, [mode, switched.mode, whole, blocks.length]);
  useEffect(() => {
    if (whole) return;
    const count = blocks.length;
    // After the paint: a frame, then the next rows.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() =>
        setSwitched((s) => {
          const up = Math.min(s.lo, s.hi < count ? SWITCH_ROWS / 2 : SWITCH_ROWS);
          const hi = s.hi + (SWITCH_ROWS - up);
          return { mode: s.mode, lo: s.lo - up, hi: hi >= count ? Infinity : hi };
        }),
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [switched, whole, blocks.length]);

  const masthead = hasMasthead(blocks);
  // A leading kicker renders above the title, still through BlockView.
  const leadKicker =
    blocks.length > 0 && TEXT_TYPES.has(blocks[0].type) && layoutTokens(blocks[0].html).has("kicker")
      ? blocks[0]
      : null;

  // Cmd/Ctrl+B, I, U while editing: the same styling the bar's B, I and U
  // apply, on the block the caret is in (lib/markdown-style.ts). Enter in a
  // list continues it.
  function onEditKeyDown(e: React.KeyboardEvent<HTMLElement>) {
    const style = styleShortcut(e);
    if (style) {
      e.preventDefault();
      applyStyle(style);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !isImeKey(e)) continueList(e);
  }

  // The caret's offset in a block's text; null when the caret is elsewhere.
  function caretIn(el: HTMLElement): number | null {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.startContainer)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString().length;
  }

  // Enter in a list starts the next item with its marker ("- ", or the next
  // number); Enter on an empty item takes its marker away.
  function continueList(e: React.KeyboardEvent<HTMLElement>) {
    if (!focusedBlockId) return;
    const blockId = focusedBlockId;
    const block = blocks.find((b) => b.id === blockId);
    const el = document.querySelector<HTMLElement>(`[data-edit-block="${blockId}"]`);
    if (!block || !el) return;
    const kind = effectiveKind(block);
    if (kind !== "list" && kind !== "numbered") return;
    const caret = caretIn(el);
    if (caret === null) return;
    const text = el.textContent ?? "";
    const lineStart = text.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
    const lineEnd = text.indexOf("\n", caret) === -1 ? text.length : text.indexOf("\n", caret);
    const line = text.slice(lineStart, lineEnd);
    const marker = /^(\s*)(-|(\d{1,3})[.)])[ \u00a0]/.exec(line);
    if (!marker) return;
    e.preventDefault();
    let next: string;
    let at: number;
    if (line.slice(marker[0].length).trim() === "") {
      next = text.slice(0, lineStart) + text.slice(lineEnd);
      at = lineStart;
      // The list's only item, empty: the block goes back to a paragraph.
      if (!next.trim()) {
        applyFormat("paragraph", { text: "", caret: 0 });
        return;
      }
      // The last item, empty: the list ends and a new paragraph starts under it.
      if (lineEnd === text.length) {
        const kept = text.slice(0, Math.max(0, lineStart - 1));
        setLocalTexts((prev) => ({ ...prev, [blockId]: kept }));
        holdTyping();
        void onSaveText(blockId, kept).then(() =>
          onInsertBlock(blockId).then((id) => {
            if (id) pendingFocusRef.current = id;
          }),
        );
        return;
      }
    } else {
      const nextMarker = marker[3] ? `${Number(marker[3]) + 1}. ` : "- ";
      const insert = `\n${marker[1]}${nextMarker}`;
      next = text.slice(0, caret) + insert + text.slice(caret);
      at = caret + insert.length;
    }
    setLocalTexts((prev) => ({ ...prev, [blockId]: next }));
    restoreSelectionRef.current = { blockId, start: at, end: at };
    void onSaveText(blockId, next);
  }

  // Typed shortcuts at the start of a paragraph: "- ", "* " or "+ " makes a
  // bulleted list, "1. " a numbered list, "# ", "## ", "### " a heading.
  function onEditInput(e: React.FormEvent<HTMLElement>) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-edit-block]");
    const blockId = el?.dataset.editBlock;
    const block = blocks.find((b) => b.id === blockId);
    if (!el || !block || effectiveKind(block) !== "paragraph" || block.type === "CODE" || block.type === "EQUATION") return;
    const text = el.textContent ?? "";
    const m = /^([-*+]|1[.)]|#{1,3})[ \u00a0]/.exec(text);
    if (!m || caretIn(el) !== m[0].length) return;
    const rest = text.slice(m[0].length);
    if (m[1] === "-" || m[1] === "*" || m[1] === "+") applyFormat("list", { text: rest, caret: 2 });
    else if (m[1].startsWith("1")) applyFormat("numbered", { text: rest, caret: 3 });
    else applyFormat(`h${m[1].length}` as Kind, { text: rest, caret: 0 });
  }

  // A block that does not flow around the card, and whose place overlaps the
  // card, clears it, so it lands whole below the card rather than squeezed
  // beside it. A block above or below the card stays where it is.
  const wrapClear = (id: string) => (bands.length > 0 ? (wrapClears.ids.get(id) ?? "") : "");

  // One block of the reading column (BlockRow): what it shows, drawn for
  // reading or for editing as the switch has reached it.
  function renderBlock(block: BlockData, i: number) {
    const look = lookOf(i);
    const read = look === "read";
    const edit = !read && TEXT_TYPES.has(block.type);
    return (
      <BlockRow
        key={block.id}
        block={block}
        index={i}
        look={look}
        documentId={documentId}
        clear={wrapClear(block.id)}
        reveal={read ? reveal : inactiveReveal}
        gap={gapById.get(block.id)}
        figureRender={figureRender}
        leftOff={read && block.id === leftOffBlockId}
        highlights={read ? highlightsByBlock[block.id] : undefined}
        translation={read ? translations?.[block.id] : undefined}
        core={read && collapse ? collapse.cores[block.id] : undefined}
        showsCore={read && collapse ? collapse.on !== collapse.flipped.has(block.id) : false}
        coreQuiet={!collapse?.on}
        coreHighlights={read && collapse ? highlightsByBlock[coreKey(block.id)] : undefined}
        text={edit ? effectiveText(block) : ""}
        kind={edit ? effectiveKind(block) : "paragraph"}
        spans={edit ? effectiveStyles(block) : NO_SPANS}
        page={
          block.type === "PAGE" && pages
            ? {
                notebookId: pages.notebookId,
                marks: pages.marksByBlock[block.id] ?? NO_MARKS,
                size: pages.sizeByBlock[block.id] ?? null,
                canEdit: pages.canEdit,
                reading: mode === "read",
                first: i === firstPageIndex,
                eager: firstPageIndex >= 0 && i < firstPageIndex + EAGER_PAGES,
                last: i === lastPageIndex,
                conversion: pages.conversion,
                hasText: hasTextBlocks,
              }
            : null
        }
        actions={rowActions}
        restoreSelectionRef={restoreSelectionRef}
        pendingFocusRef={pendingFocusRef}
        heldTypingRef={heldTypingRef}
      />
    );
  }

  if (richText && documentId) {
    return (
      <DocsFrameContext.Provider value={{ title, pageSetup: richText.pageSetup, split: richText.split ?? false }}>
        <DocsEditor
          // A re-parse of an import stores new text, figures, and page
          // labels: the page editor is built anew on them, never patched.
          key={richText.imported ? `import:${richText.imported.importRev}` : "blank"}
          documentId={documentId}
          notebookId={richText.notebookId}
          documents={richText.documents}
          title={title}
          richText={richText.doc}
          rev={richText.rev}
          pageSetup={richText.pageSetup}
          canEdit={richText.canEdit}
          highlightsByBlock={highlightsByBlock}
          flushRef={flushRef}
          aiControls={richText.aiControls}
          imported={richText.imported ?? null}
          media={richText.media ?? null}
          footer={richText.footer}
          banner={banner}
          translations={translations ?? null}
          collapse={collapse ?? null}
          leftOffBlockId={leftOffBlockId ?? null}
          split={richText.split ?? false}
        />
      </DocsFrameContext.Provider>
    );
  }

  // A transcript: the player and its tools, then the view the view bar lit —
  // the lines in article form, or the article in the epilogue. The column is
  // the player's width.
  if (transcript) {
    return (
      <div className="reader-frame relative">
        <article
          className="reader-prose reader-column w-full px-8 py-11"
          data-font={font ?? "default"}
          style={{ ...transcript.columnStyle, fontFamily }}
        >
          {transcript.prelude}
          {transcript.showLines && blocks.length > 0 && (
            <>
              {banner}
              <TranscriptBody
                transcript={transcript}
                blocks={blocks}
                highlightsByBlock={highlightsByBlock}
                translations={translations}
                documentId={documentId}
              />
            </>
          )}
          {transcript.epilogue}
        </article>
      </div>
    );
  }

  return (
    // The frame is the pane's width: a figure wider than the column measures
    // against it (globals.css .reader-figure).
    <div className="reader-frame relative">
      <CircleGlow />
      {mode === "edit" && (
        <div
          data-edit-toolbar
          className={`sticky z-30 mx-auto flex w-fit max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-0.5 rounded-[18px] bg-card px-2 py-1.5 shadow-float print:hidden ${band ? "top-14 mt-4 pointer-coarse:top-[66px]" : "top-3"}`}
        >
          <button
            onMouseDown={keep}
            onClick={onUndo}
            disabled={!history.canUndo}
            data-track="undo"
            aria-label={t("panes.undoEdit")}
            data-tip={t("panes.undoEdit")}
            className={`${barButton} disabled:opacity-30`}
          >
            <UndoIcon size={14} />
          </button>
          <button
            onMouseDown={keep}
            onClick={onRedo}
            disabled={!history.canRedo}
            data-track="redo"
            aria-label={t("panes.redoEdit")}
            data-tip={t("panes.redoEdit")}
            className={`${barButton} disabled:opacity-30`}
          >
            <RedoIcon size={14} />
          </button>
          <span aria-hidden className="mx-1 h-4 w-px bg-line" />
          {(
            [
              ["paragraph", "¶", "panes.formatParagraph"],
              ["h1", "H1", "panes.formatHeading1"],
              ["h2", "H2", "panes.formatHeading2"],
              ["h3", "H3", "panes.formatHeading3"],
              ["list", "•", "panes.formatBulletedList"],
              ["numbered", "1.", "panes.formatNumberedList"],
            ] as const
          ).map(([kind, label, titleKey]) => (
            <button
              key={kind}
              onMouseDown={keep}
              disabled={!focusedBlock}
              onClick={() => applyFormat(kind)}
              data-track={`format:${kind}`}
              data-tip={t(titleKey)}
              className={
                focusedBlock && effectiveKind(focusedBlock) === kind
                  ? "rounded-full bg-clay-100 px-2.5 py-1 text-[11.5px] font-semibold text-clay-800"
                  : barButton
              }
            >
              {label}
            </button>
          ))}
          <span aria-hidden className="mx-1 h-4 w-px bg-line" />
          <button onMouseDown={keep} disabled={!focusedBlock} data-track="style:bold" onClick={() => applyStyle("bold")} data-tip={t("panes.bold")} className={`${barButton} font-bold`}>
            B
          </button>
          <button onMouseDown={keep} disabled={!focusedBlock} data-track="style:italic" onClick={() => applyStyle("italic")} data-tip={t("panes.italic")} className={`${barButton} italic`}>
            I
          </button>
          <button onMouseDown={keep} disabled={!focusedBlock} data-track="style:underline" onClick={() => applyStyle("underline")} data-tip={t("panes.underline")} className={`${barButton} underline`}>
            U
          </button>
          <span aria-hidden className="mx-1 h-4 w-px bg-line" />
          {TEXT_COLORS.map(({ style, dot }) => (
            <button
              key={style}
              onMouseDown={keep}
              disabled={!focusedBlock}
              onClick={() => applyStyle(style)}
              data-track="text-color"
              aria-label={t("panes.textColorIn", { color: t(COLOR_NAME_KEY[style]) })}
              data-tip={t("panes.textColorIn", { color: t(COLOR_NAME_KEY[style]) })}
              className="mx-0.5 size-[14px] rounded-full transition-transform hover:scale-110 disabled:opacity-40"
              style={{ background: dot }}
            />
          ))}
          <ColorWheel
            disabled={!focusedBlock}
            label={t("panes.textColorWheel")}
            track="text-color-wheel"
            initial="#000000"
            onOpen={() => (wheelRangeRef.current = selectedRange())}
            onPick={(hex) => applyWheel("color", hex)}
          />
          <span aria-hidden className="mx-1 h-4 w-px bg-line" />
          <button
            onMouseDown={keep}
            disabled={!focusedBlock}
            data-track="text-highlight"
            onClick={() => {
              const style = hexStyle("highlight", highlightHex);
              if (style) applyStyle(style);
            }}
            aria-label={t("panes.highlightText")}
            data-tip={t("panes.highlightText")}
            className={barButton}
          >
            <span className="rounded-[3px] px-1" style={{ backgroundColor: `color-mix(in srgb, ${highlightHex} 55%, transparent)` }}>
              A
            </span>
          </button>
          <ColorWheel
            disabled={!focusedBlock}
            label={t("panes.highlightColorWheel")}
            track="text-highlight-wheel"
            initial={highlightHex}
            onOpen={() => (wheelRangeRef.current = selectedRange())}
            onPick={(hex) => applyWheel("highlight", hex)}
          />
          <span aria-hidden className="mx-1 h-4 w-px bg-line" />
          <button onMouseDown={keep} disabled={!focusedBlock} data-track="outdent" onClick={() => applyIndent(-1)} data-tip={t("panes.outdentLine")} className={barButton}>
            ⇤
          </button>
          <button onMouseDown={keep} disabled={!focusedBlock} data-track="indent" onClick={() => applyIndent(1)} data-tip={t("panes.indentLine")} className={barButton}>
            ⇥
          </button>
          <span aria-hidden className="mx-1 h-4 w-px bg-line" />
          <button
            onMouseDown={keep}
            disabled={!focusedBlock}
            data-track="remove-paragraph"
            data-tip={t("panes.removeParagraphTitle")}
            onClick={() => {
              if (focusedBlockId && confirm(t("panes.confirmRemoveParagraph"))) {
                void onDeleteBlock(focusedBlockId);
              }
            }}
            className="rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-red-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950"
          >
            {t("panes.removeParagraph")}
          </button>
        </div>
      )}

      <article
        ref={articleRef}
        tabIndex={articleStop ? 0 : undefined}
        onMouseDown={
          articleStop
            ? (e) => {
                const article = e.currentTarget;
                window.setTimeout(() => {
                  if (document.activeElement === article) article.blur();
                }, 0);
              }
            : undefined
        }
        className={`reader-prose reader-column w-full ${embedded ? "px-0 py-0" : "px-6 py-11 print:py-0"}`}
        data-font={font ?? "default"}
        data-nudge="select"
        style={{ ...columnStyle, fontFamily }}
        onKeyDown={mode === "edit" ? onEditKeyDown : undefined}
        onInput={mode === "edit" ? onEditInput : undefined}
      >
        {/* The wrapped note's gap: the pair of floats sits at the article's
            content top, the one position the card can measure against exactly
            (lib/note-wrap.ts). */}
        {bands.length > 0 && <NoteWrapGaps bands={bands} />}
        {banner}
        {!embedded && (
          <p className="mb-2.5 text-[11px] font-bold tracking-[0.09em] text-clay-700 uppercase print:hidden">
            {t(mode === "edit" ? "panes.documentBlocksEditing" : "panes.documentBlocks", {
              n: blocks.length,
            })}
          </p>
        )}
        {leadKicker && renderBlock(leadKicker, 0)}
        <Reveal reveal={blockReveal} id="__title" order={leadKicker ? 0.5 : -1} kind="text">
          {documentId ? (
            <DocumentTitle documentId={documentId} title={title} masthead={masthead} />
          ) : (
            <h2 className={masthead ? "reader-masthead-title mb-3" : "mb-[26px] text-[33px]"}>
              {title}
            </h2>
          )}
        </Reveal>

        {blocks.map((block, i) => (block === leadKicker ? null : renderBlock(block, i)))}
        {blocks.length === 0 && (
          <p className="text-sm text-sand-600">{t("panes.noBlocks")}</p>
        )}
      </article>
    </div>
  );
}

// A color wheel: the browser's color picker behind a round swatch of every
// hue. The press keeps the selection (the picker takes focus away) and the
// color applies once, when the picker closes — not on every move of the
// pointer inside it.
function ColorWheel({
  disabled,
  label,
  track,
  initial,
  onOpen,
  onPick,
}: {
  disabled: boolean;
  label: string;
  track: string;
  initial: string;
  onOpen: () => void;
  onPick: (hex: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  });
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onChange = () => pickRef.current(input.value);
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  }, []);
  return (
    <span
      role="button"
      onMouseDown={(e) => {
        if (disabled) return;
        e.preventDefault();
        onOpen();
        const input = inputRef.current;
        if (!input) return;
        try {
          input.showPicker();
        } catch {
          input.click();
        }
      }}
      data-track={track}
      aria-label={label}
      data-tip={label}
      className={`relative mx-0.5 size-[14px] rounded-full transition-transform hover:scale-110 ${disabled ? "pointer-events-none opacity-40" : "cursor-pointer"}`}
      style={{ background: "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)" }}
    >
      <input
        ref={inputRef}
        type="color"
        defaultValue={initial}
        disabled={disabled}
        tabIndex={-1}
        className="pointer-events-none absolute inset-0 size-full opacity-0"
      />
    </span>
  );
}

const KIND_CLASS: Record<Kind, string> = {
  paragraph: "my-4",
  h1: "mt-10 mb-3 text-[26px] font-display",
  h2: "mt-8 mb-2.5 text-[22px] font-display",
  h3: "mt-6 mb-2.5 text-[20px] font-display",
  list: "my-4 pl-5",
  numbered: "my-4 pl-5",
};

// The switch between reading and edit mode (Reader): a document of up to
// SWITCH_AT_ONCE blocks switches whole; a longer one switches the rows in
// view and VIEW_MARGIN rows either side, then SWITCH_ROWS rows a frame.
const SWITCH_AT_ONCE = 120;
const VIEW_MARGIN = 20;
const SWITCH_ROWS = 80;
const NO_SPANS: StyleSpan[] = [];
const NO_MARKS: PageMark[] = [];
const NO_HIGHLIGHTS: Highlight[] = [];
const keepSelection = (e: React.MouseEvent) => e.preventDefault();

/** The rows in the window and VIEW_MARGIN rows either side, as [lo, hi) in
    block order, with the row that holds the caret; null with no rows. */
function rowsInView(article: HTMLElement | null, count: number): [number, number] | null {
  const rows = article?.querySelectorAll<HTMLElement>("[data-row]");
  if (!article || !rows || rows.length === 0) return null;
  // The rows run down the column in block order: the first row that passes
  // a test, by halves.
  const firstWhere = (from: number, test: (r: DOMRect) => boolean) => {
    let a = from;
    let b = rows.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (test(rows[m].getBoundingClientRect())) b = m;
      else a = m + 1;
    }
    return a;
  };
  const first = firstWhere(0, (r) => r.bottom >= 0);
  const under = firstWhere(first, (r) => r.top > window.innerHeight);
  const row = (el: HTMLElement) => Number(el.dataset.row);
  let lo = first < rows.length ? row(rows[first]) - VIEW_MARGIN : count;
  let hi = (under < rows.length ? row(rows[under]) : count) + VIEW_MARGIN;
  const caret = document.activeElement?.closest<HTMLElement>("[data-row]");
  if (caret && article.contains(caret)) {
    lo = Math.min(lo, row(caret));
    hi = Math.max(hi, row(caret) + 1);
  }
  return [Math.max(0, lo), hi >= count ? Infinity : hi];
}

/** What a row's editable and buttons do: the same functions for the
    article's life (Reader's rowActions). */
type RowActions = {
  save: (blockId: string, text: string) => Promise<void>;
  insert: (afterBlockId: string) => Promise<string | null>;
  flip: (blockId: string) => void;
  focus: (blockId: string) => void;
};

/** A handwritten document's page row (SPEC.md §16). */
// The pages whose images load with the document, before the reader scrolls:
// what the first screen shows.
const EAGER_PAGES = 2;

type RowPage = {
  notebookId: string;
  marks: PageMark[];
  size: PageSize | null;
  canEdit: boolean;
  /** Reading mode: Highlight & ask works on the page. */
  reading: boolean;
  /** The first page carries the Highlight & ask hint. */
  first: boolean;
  /** One of the first EAGER_PAGES pages: its image loads at once. */
  eager: boolean;
  /** The conversion strip stands under the last page. */
  last: boolean;
  conversion: ConversionInfo;
  hasText: boolean;
};

type BlockRowProps = {
  block: BlockData;
  index: number;
  /** Drawn for reading or for editing: the switch reaches the row in turn. */
  look: "read" | "edit";
  documentId: string | undefined;
  /** The note wrap's clear class, or "". */
  clear: string;
  reveal: RevealContext;
  /** A caption left without its figure: the figure's place above it. */
  gap: string | undefined;
  figureRender: FigureRenderInfo;
  leftOff: boolean;
  highlights: Highlight[] | undefined;
  translation: string | undefined;
  core: string | undefined;
  showsCore: boolean;
  /** Collapse is off: the block's core button shows only under the pointer. */
  coreQuiet: boolean;
  coreHighlights: Highlight[] | undefined;
  /** Editing: the text, the kind, and the styles the editable shows. */
  text: string;
  kind: Kind;
  spans: StyleSpan[];
  page: RowPage | null;
  actions: RowActions;
  restoreSelectionRef: React.MutableRefObject<{ blockId: string; start: number; end: number } | null>;
  pendingFocusRef: React.MutableRefObject<string | null>;
  heldTypingRef: React.MutableRefObject<{ text: string; stop: () => void } | null>;
};

/** Two objects with the same fields, each the same value. */
function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]));
}

/** Two lists of marks that draw the same: the reader builds them anew on
    every draw (reader-interactions.tsx). */
function sameHighlights(a: Highlight[] | undefined, b: Highlight[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((h, i) => sameFields(h, b[i]));
}

/** A row shows the same: a refresh brings every block anew, most of them
    unchanged. */
function sameRow(a: BlockRowProps, b: BlockRowProps): boolean {
  for (const key of Object.keys(a) as (keyof BlockRowProps)[]) {
    if (key === "highlights" || key === "coreHighlights") {
      if (!sameHighlights(a[key], b[key])) return false;
    } else if (key === "block") {
      if (a.block !== b.block && !sameFields(a.block, b.block)) return false;
    } else if (key === "page") {
      if (a.page !== b.page && !(a.page && b.page && sameFields(a.page, b.page))) return false;
    } else if (!Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

// One block of the reading column, drawn again only when what it shows
// changes: the reader draws the column on every press, and a long document
// holds more than a thousand blocks. On a first open the reveal wrapper is a
// plain div (reveal.tsx); otherwise nothing wraps, so the layout is the same.
// data-row is the row's place in the column (rowsInView).
const BlockRow = memo(function BlockRow({
  block,
  index,
  look,
  documentId,
  clear,
  reveal,
  gap,
  figureRender,
  leftOff,
  highlights,
  translation,
  core,
  showsCore,
  coreQuiet,
  coreHighlights,
  text,
  kind,
  spans,
  page,
  actions,
  restoreSelectionRef,
  pendingFocusRef,
  heldTypingRef,
}: BlockRowProps) {
  const t = useT();
  const lang = useLang();
  // The left-off mark's wrapper is the row's outer box when it has one.
  const row = leftOff ? undefined : index;
  let node: React.ReactNode;
  if (block.type === "PAGE" && page && documentId) {
    node = (
      <div data-row={row} className={clear.trim()}>
        <PageBlock
          documentId={documentId}
          notebookId={page.notebookId}
          blockId={block.id}
          text={block.text}
          marks={page.marks}
          size={page.size}
          canEdit={page.canEdit && page.reading}
          hint={page.first}
          eager={page.eager}
        />
        {page.last && (
          <ConversionStrip
            documentId={documentId}
            conversion={page.conversion}
            hasText={page.hasText}
            canEdit={page.canEdit}
          />
        )}
      </div>
    );
  } else if (look === "edit") {
    node = (
      <div data-row={row} className={`group/block${clear}`}>
        {TEXT_TYPES.has(block.type) ? (
          <EditableBlock
            block={block}
            text={text}
            kind={kind}
            spans={spans}
            restoreSelectionRef={restoreSelectionRef}
            pendingFocusRef={pendingFocusRef}
            heldTypingRef={heldTypingRef}
            onSave={actions.save}
            onFocusBlock={actions.focus}
          />
        ) : (
          <BlockView block={block} highlights={NO_HIGHLIGHTS} documentId={documentId} />
        )}
        {documentId && block.type === "FIGURE" && <FigureSuggestionCard documentId={documentId} blockId={block.id} />}
        <div className="relative -my-1.5 h-3">
          <button
            onMouseDown={keepSelection}
            data-track="insert-paragraph"
            onClick={() =>
              void actions.insert(block.id).then((id) => {
                if (id) pendingFocusRef.current = id;
              })
            }
            aria-label={t("panes.insertParagraphHere")}
            data-tip={t("panes.insertParagraphHere")}
            className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full bg-card px-2.5 py-0.5 text-[11px] font-semibold text-sand-600 opacity-0 shadow-soft transition-opacity hover:bg-clay-100 hover:text-clay-800 hover:opacity-100 focus-visible:opacity-100 group-hover/block:opacity-60"
          >
            <PlusIcon size={10} />
            {t("panes.paragraphLower")}
          </button>
        </div>
      </div>
    );
  } else {
    // Collapse (SPEC.md §28): a block with a core shows the core in its place
    // until the reader opens it; a block read whole shows as it is, with the
    // chip that folds it again under it. Reading mode only, like translations.
    // A block shows its core when the article is collapsed, unless its own
    // button flipped it — and the other way round.
    const view = <BlockView block={block} highlights={highlights} documentId={documentId} />;
    const toggle = core !== undefined && (
      <CoreToggle showsCore={showsCore} quiet={coreQuiet && !showsCore} onToggle={() => actions.flip(block.id)} />
    );
    const body =
      core === undefined ? (
        view
      ) : showsCore ? (
        <>
          <CoreBlock
            block={block}
            core={core}
            highlights={coreHighlights ?? NO_HIGHLIGHTS}
            annotated={(highlights ?? NO_HIGHLIGHTS).some((h) => h.kind === "anchor" && !h.leaving)}
          />
          {toggle}
        </>
      ) : (
        <>
          {view}
          {toggle}
        </>
      );
    // The wrapper holds the bookmark beside the block, and carries the clear
    // when the block does not flow around the card; the block keeps its own
    // margins, which collapse through it, so spacing does not change.
    node = (
      <div
        data-row={row}
        className={WRAP_FLOW_TYPES.has(block.type) ? "group/block relative" : `group/block relative ${clear.trim()}`}
      >
        {documentId && <BlockBookmark documentId={documentId} blockId={block.id} text={block.text} />}
        {body}
        {translation ? <TranslationLine text={translation} lang={lang} /> : null}
        {documentId && block.type === "FIGURE" && <FigureSuggestionCard documentId={documentId} blockId={block.id} />}
      </div>
    );
  }
  // The left-off mark: reading mode only, outside the block's hover group,
  // so pointing at it leaves the grip hidden. The wrapper has no padding or
  // border, so the block's margins collapse through it as before.
  if (leftOff) {
    node = (
      <div data-row={index} className="relative">
        <LeftOffMark />
        {node}
      </div>
    );
  }
  return (
    <Reveal reveal={reveal} id={block.id} order={index} kind={TEXT_TYPES.has(block.type) ? "text" : "object"}>
      {gap !== undefined && documentId && <FigurePlace documentId={documentId} label={gap} render={figureRender} />}
      {node}
    </Reveal>
  );
}, sameRow);

// One seamlessly editable block. Decorations (bold, italic, edited color) are
// visible WHILE editing: the initial content is decorated HTML the browser owns.
// Blur reads textContent — the decoration spans flatten back to plain text, so
// offsets stay honest.
function EditableBlock({
  block,
  text,
  kind,
  spans,
  restoreSelectionRef,
  pendingFocusRef,
  heldTypingRef,
  onSave,
  onFocusBlock,
}: {
  block: BlockData;
  text: string;
  kind: Kind;
  spans: StyleSpan[];
  restoreSelectionRef: React.MutableRefObject<{ blockId: string; start: number; end: number } | null>;
  pendingFocusRef: React.MutableRefObject<string | null>;
  heldTypingRef: React.MutableRefObject<{ text: string; stop: () => void } | null>;
  onSave: (blockId: string, text: string) => Promise<void>;
  onFocusBlock: (blockId: string) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLElement | null>(null);

  // No edited-text spans here: the saved text's edited ranges change after
  // every save, and a changed html remounts the block, which would wipe what
  // was typed since.
  const html = decoratedHtml(text, spans);
  // Remount whenever content or decorations change server- or optimistic-side.
  const key = `${block.id}:${text.length}:${html.length}:${kind}`;

  const shared = {
    ref: (el: HTMLElement | null) => {
      ref.current = el;
      // A style toggle replaced the DOM; put the selection back where it was.
      const pending = restoreSelectionRef.current;
      if (el && pending && pending.blockId === block.id) {
        restoreSelectionRef.current = null;
        requestAnimationFrame(() => {
          el.focus();
          selectRange(el, pending.start, pending.end);
        });
      }
      // A just-inserted paragraph starts focused, ready to type into.
      if (el && pendingFocusRef.current === block.id) {
        pendingFocusRef.current = null;
        const held = heldTypingRef.current;
        heldTypingRef.current = null;
        requestAnimationFrame(() => {
          held?.stop();
          el.focus();
          // What was typed while the paragraph was on its way lands in it.
          if (held?.text) document.execCommand("insertText", false, held.text);
        });
      }
    },
    contentEditable: "plaintext-only" as const,
    suppressContentEditableWarning: true,
    "data-edit-block": block.id,
    "data-placeholder": t("panes.typeHere"),
    onFocus: () => onFocusBlock(block.id),
    onBlur: () => {
      const next = ref.current?.textContent ?? "";
      if (next !== text) void onSave(block.id, next);
    },
    dangerouslySetInnerHTML: { __html: html },
  };
  const editable =
    "rounded-lg outline-none focus:bg-card/60 whitespace-pre-wrap empty:before:content-[attr(data-placeholder)] empty:before:text-sand-500";

  const isList = kind === "list" || kind === "numbered" || block.type === "LIST";
  // The block keeps its layout tokens while it is edited (block-view.tsx).
  const base = block.type === "CODE" || block.type === "EQUATION"
    ? "my-4 overflow-x-auto rounded-2xl bg-sand-200 p-4 text-sm"
    : layoutClass(layoutTokens(block.html), isList ? "my-4 pl-5" : KIND_CLASS[kind]);

  if (block.type === "CODE" || block.type === "EQUATION") {
    return <pre key={key} {...shared} className={`${base} ${editable}`} />;
  }
  if (kind === "h1") return <h1 key={key} {...shared} className={`${base} ${editable}`} />;
  if (kind === "h2") return <h2 key={key} {...shared} className={`${base} ${editable}`} />;
  if (kind === "h3") return <h3 key={key} {...shared} className={`${base} ${editable}`} />;
  if (isList) return <div key={key} {...shared} className={`${base} ${editable}`} />;
  return <p key={key} {...shared} className={`${base} ${editable}`} />;
}
