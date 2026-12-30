"use client";

import type { BlockType } from "@prisma/client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChartIcon,
  CommentIcon,
  LinkIcon,
  PlusIcon,
  QuestionIcon,
  SparkleIcon,
  SummaryIcon,
  VisualizeIcon,
} from "@/components/icons";
import { useCollab } from "@/components/collab/collab-context";
import { useT } from "@/components/lang-provider";
import dynamic from "next/dynamic";
import { OPEN_LINK_EVENT } from "@/lib/links/pick";
import { useReplicaEdit } from "@/components/reader/replica-edit";
import { MediaHtml } from "@/components/reader/figure-media";
import {
  bindTableMarkClicks,
  clickEndsDrag,
  markStack,
  marksSignature,
  paintTableMarks,
  pressMark,
} from "@/components/reader/table-marks";
import { pageImageUrl } from "@/lib/handwritten/page-url";
import { endSweep } from "@/lib/mark-sweep";
import { OFFICE_CSS } from "@/lib/office-css";
import { googleFontsUrl, parseFontList, webFontFamilies } from "@/lib/office-fonts";
import type { TFunc, TKey } from "@/lib/i18n/dictionaries";
import { watchTableHeads } from "@/lib/table-head";
import { themedHtml } from "@/lib/theme-color";
import { colorClass, customCss, isColorStyle, isHighlightStyle, parsedStyleClass, type TextStyle } from "@/lib/text-style";
import { joinClass, underFill } from "@/lib/annotations/mark-fill";

// KaTeX (264KB raw) loads with the first EQUATION block, not with every
// document: the server renders the equation, and the chunk comes with the
// page only when the document has one. Until it lands on a soft open, the
// TeX shows as text.
const Equation = dynamic(() => import("@/components/reader/equation").then((m) => m.Equation), {
  loading: () => <pre className="my-4 overflow-x-auto rounded-2xl bg-sand-200 p-4 text-sm" />,
});

export const CHAIN_BUTTON =
  "link-chain mx-0.5 inline-flex size-[16px] items-center justify-center rounded-full bg-clay-100 align-text-top text-clay-700 hover:bg-clay-200 hover:text-clay-800";
// The symbol of a mark — the tool that made the annotation, or the comment
// bubble (globals.css .mark-chip); clicking it opens the card. SVG only, so
// the block's DOM text stays exactly the stored text (SPEC.md §5). In the
// block reader a chip takes no room in the line: it stands right of the text
// column, level with the line its mark ends on (data-margin-chip,
// layMarginChips), as the page editor's chips do.
export const MARK_CHIP =
  "mark-chip inline-flex items-center justify-center rounded-full bg-clay-100 text-clay-700 hover:bg-clay-200 hover:text-clay-800";
// The extraction's label at the end of its quote; a click opens its card.
export const EXTRACT_CHIP =
  "mx-0.5 inline-flex h-4 items-center rounded-full bg-clay-100 px-1.5 align-text-top text-[9.5px] font-bold text-clay-700 hover:bg-clay-200 hover:text-clay-800";
// A glossary key term (SPEC.md §8 Phase 7): a dotted underline. The pointer
// on it shows its definition; a press opens the selection toolbar on it.
export const TERM_MARK = "glossary-term cursor-pointer border-b-2 border-dotted border-clay-400 hover:border-clay-600";

let chipFrame = 0;
let chipResize: ResizeObserver | null = null;
/** The chips in the margin (data-margin-chip, globals.css): the chips on one
    line stand side by side, and where the margin has no room for the next one
    it stands under the one before. A block's width changing (the tray opens,
    the window narrows) lays them again. */
export function layMarginChips(): void {
  if (chipFrame || typeof window === "undefined") return;
  chipFrame = requestAnimationFrame(() => {
    chipFrame = 0;
    chipResize ??= new ResizeObserver(() => layMarginChips());
    let row = { parent: null as Element | null, top: NaN, x: 0, y: 0 };
    for (const chip of document.querySelectorAll<HTMLElement>("[data-margin-chip]")) {
      const parent = chip.offsetParent;
      if (!(parent instanceof HTMLElement)) continue;
      chipResize.observe(parent);
      const right = parent.getBoundingClientRect().right;
      const room = (chip.closest("[data-reader-root]")?.getBoundingClientRect().right ?? window.innerWidth) - right - 8;
      const start = 0;
      if (parent !== row.parent || Math.abs(chip.offsetTop - row.top) >= 4) {
        row = { parent, top: chip.offsetTop, x: start, y: 0 };
      }
      const width = chip.offsetWidth + 4;
      if (row.x > start && row.x + width > room) row = { ...row, x: start, y: row.y + 19 };
      // A chip wider than the margin (a match's label on a phone) moves left
      // until it ends inside the screen.
      if (row.x + chip.offsetWidth > room) {
        row = { ...row, x: Math.min(row.x, room - chip.offsetWidth) };
      }
      const at = `${row.x}px`;
      const down = `${row.y}px`;
      if (chip.style.getPropertyValue("--chip-at") !== at) chip.style.setProperty("--chip-at", at);
      if (chip.style.getPropertyValue("--chip-down") !== down) chip.style.setProperty("--chip-down", down);
      row.x += width;
    }
  });
}

/** A key term's hover: its definition in the reader's language, when the
    glossary has one, then how to open its tools. */
export function termTip(definition: string | undefined, t: TFunc): string {
  return definition ? `${definition}\n\n${t("panes.clickForTools")}` : t("panes.clickForTools");
}

export type BlockData = {
  id: string;
  type: BlockType;
  text: string;
  html: string | null;
};

export type Highlight = {
  sourceId: string | null;
  start: number;
  end: number;
  // "selection": the text under the open toolbar, tinted like the browser's
  // selection so the tint survives a text box taking focus. "pending-link":
  // the first end of a link waiting for its other end.
  kind:
    | "anchor"
    | "salience"
    | "simplify"
    | "term"
    | "link"
    | "citation"
    | "weblink"
    | "edited"
    | "style"
    | "toc"
    | "extract"
    | "selection"
    | "pending-link";
  // kind "style" only
  styleKind?: TextStyle;
  definition?: string; // glossary hover text, kind "term" only
  color?: string | null; // highlight hue ("clay" | "sage" | "gold" | "plum"), kind "anchor" only
  annotation?: boolean; // anchor belongs to an annotation; click focuses its card
  comment?: boolean; // comment annotation: a comment icon renders after the span
  noteId?: string; // owning note; on a regular note's mark, click jumps to the note in the tray
  // The stored AI annotation's tool symbol renders at the end of the span, in
  // every view; the symbol opens the card. Kind "anchor" only.
  tool?: "explain" | "simplify" | "analyze" | "visualize" | "assistant";
  // Another block of a passage across blocks: it paints as the tool's mark
  // and opens its card, and the symbol stays on the passage's first block.
  chipless?: boolean;
  // The stored AI annotation's card is open: the mark keeps the clay fill.
  // Closed, a stored AI annotation is its underline and its symbol alone,
  // so it never reads as the live selection (globals.css .tool-mark).
  open?: boolean;
  // The assistant is answering on these words and its toolbar is closed
  // (reader-interactions.tsx ASSISTANT_RUN_SOURCE): the mark pulses, and a
  // click opens the toolbar again.
  running?: boolean;
  // The tool's output continued into a conversation — Explain+, Simplify+,
  // Analyze+, Visualize+ (SPEC.md §21): the symbol carries a plus.
  plus?: boolean;
  href?: string; // navigation target, kinds "link" and "weblink"
  linkTitle?: string; // the other end's document title, kind "link" only
  linkId?: string; // for arrival flashing via ?link=, kind "link" only
  stitchLink?: boolean; // a Stitch link: drawn lighter (lib/links/stitch-link.ts), kind "link" only
  referenceId?: string; // target reference entry, kind "citation" only
  referenceText?: string; // the reference text, shown on hover, kind "citation" only
  targetBlockId?: string; // Contents entry target: click scrolls to the block, kind "toc" only
  figureLabel?: string | null; // "A1"… label on an annotated figure/table/equation anchor
  // kind "extract": the extraction this span belongs to. The span and its
  // label chip both open the match card.
  extractId?: string;
  extractLabel?: string;
  extractOrigin?: boolean;
  fresh?: boolean; // made in this session: the mark sweeps in left to right
  freshDelay?: number; // ms before the sweep starts; staggers a layer's spans
  // Its note was just deleted: the mark fades out (globals.css .mark-out) and
  // takes no clicks; it unpaints once the fade ends. Kind "anchor" only.
  leaving?: boolean;
  // kind "link": what the link is about, typed after Link here.
  linkReason?: string | null;
};

export function anchorClass(anchor: Highlight): string {
  if (anchor.color === "sage") return "hl-sage";
  if (anchor.color === "gold") return "hl-gold";
  if (anchor.color === "plum") return "hl-plum";
  // A stored AI annotation carries its tool's kind color (SPEC.md §6,
  // globals.css .tool-mark-*): its card closed, the underline and the
  // symbol alone, no fill; open, the fill in the same color.
  if (anchor.annotation && anchor.tool) {
    return `${anchor.open ? "anchor-mark" : "tool-mark"} tool-mark-${anchor.tool}${anchor.running ? " tool-mark-running" : ""}`;
  }
  // A comment's mark fills in the comment color.
  if (anchor.annotation && anchor.comment && !anchor.color) return "comment-mark";
  return "anchor-mark";
}

// Each AI tool's symbol, at the end of its highlighted text — the glyph on
// the toolbar button and on the group label in the Annotations tab.
export type ToolKind = "explain" | "simplify" | "analyze" | "visualize" | "assistant";
const TOOL_ICON: Record<ToolKind, (props: { size?: number }) => React.ReactNode> = {
  explain: QuestionIcon,
  simplify: SummaryIcon,
  analyze: ChartIcon,
  visualize: VisualizeIcon,
  assistant: SparkleIcon,
};
export const TOOL_KEY: Record<ToolKind, TKey> = {
  explain: "panes.openExplanation",
  simplify: "panes.openSimplified",
  analyze: "panes.openAnalysis",
  visualize: "panes.openVisualization",
  assistant: "panes.openConversation",
};
// The same symbols with the plus: the output continued into a conversation.
export const TOOL_PLUS_KEY: Record<ToolKind, TKey> = {
  explain: "panes.openExplanationPlus",
  simplify: "panes.openSimplifiedPlus",
  analyze: "panes.openAnalysisPlus",
  visualize: "panes.openVisualizationPlus",
  assistant: "panes.openConversation",
};

/** The tool's symbol, with the plus when its output continued into a
    conversation (SPEC.md §21): the same glyph on the mark's chip, a figure's
    side label, the card's title, and the Continue button. */
export function ToolSymbol({ tool, plus, size }: { tool: ToolKind; plus?: boolean; size: number }) {
  const ToolIcon = TOOL_ICON[tool];
  if (!plus) return <ToolIcon size={size} />;
  return (
    <span className="tool-plus inline-flex items-center">
      <ToolIcon size={size} />
      <PlusIcon size={Math.max(6, Math.round(size * 0.7))} className="tool-plus-sign" />
    </span>
  );
}

function headingLevel(html: string | null): 1 | 2 | 3 | 4 | 5 | 6 {
  const m = html?.match(/^<h([1-6])/);
  return m ? (Number(m[1]) as 1 | 2 | 3 | 4 | 5 | 6) : 2;
}

// Each heading level's margins and size, h1 first. A PDF whose numbering
// runs four levels deep ("1) Implementation:" under "A." under "III.")
// gives h4, and each step down is smaller, down to the body's 17px.
const HEADING_CLASSES = [
  "mt-10 mb-3 text-[26px]",
  "mt-8 mb-2.5 text-[22px]",
  "mt-6 mb-2.5 text-[20px]",
  "mt-5 mb-2 text-[18px]",
  "mt-5 mb-2 text-[17px]",
  "mt-4 mb-2 text-[17px]",
];

// Layout tokens: the class tokens on a text block's first tag. The parser
// stores `<p class="kicker center">`, `<h2 class="center">`,
// `<ol class="contents">` for a page's masthead, contents list, pull quote,
// or caption; the reader lays the block out by them (SPEC.md §6). One token
// decides a block's look, in the order below; center, right, and justify
// (a PDF's alignment) only align.
export type LayoutToken =
  | "center"
  | "right"
  | "justify"
  | "kicker"
  | "meta"
  | "label"
  | "contents"
  | "display"
  | "quote"
  | "caption"
  | "footnote";
const LAYOUT_TOKENS = new Set<string>([
  "center",
  "right",
  "justify",
  "kicker",
  "meta",
  "label",
  "contents",
  "display",
  "quote",
  "caption",
  "footnote",
]);

export function layoutTokens(html: string | null): Set<LayoutToken> {
  const tokens = new Set<LayoutToken>();
  const m = html?.match(/^<[a-z][a-z0-9]*\b[^>]*?\bclass=(?:"([^"]*)"|'([^']*)')/i);
  for (const token of (m?.[1] ?? m?.[2] ?? "").split(/\s+/)) {
    if (LAYOUT_TOKENS.has(token)) tokens.add(token as LayoutToken);
  }
  return tokens;
}

// Small mono uppercase, muted: the kicker, the meta line, and a label.
const MONO_LINE = "font-mono text-[12px] text-sand-600 uppercase";

/** The block's classes for its layout tokens; base is the plain block's. */
export function layoutClass(tokens: Set<LayoutToken>, base: string): string {
  const center = tokens.has("center") ? " text-center" : tokens.has("right") ? " text-right" : tokens.has("justify") ? " text-justify" : "";
  if (tokens.has("kicker")) return `${MONO_LINE} tracking-[0.22em] mt-0 mb-4${center}`;
  if (tokens.has("meta")) return `${MONO_LINE} tracking-[0.14em] my-3${center}`;
  if (tokens.has("label")) {
    return `${MONO_LINE} tracking-[0.14em] mt-10 mb-2 border-b border-line pb-2${center}`;
  }
  if (tokens.has("display")) return `my-10 text-[28px] leading-[1.35]${center}`;
  if (tokens.has("quote")) return `my-5 border-l-2 border-sand-300 pl-4 text-sand-700${center}`;
  if (tokens.has("caption")) return `-mt-2 mb-6 text-[13px] leading-[1.6] text-sand-600${center}`;
  // A footnote stands under the block that cites it, in small text.
  if (tokens.has("footnote")) return `-mt-2 mb-3 text-[13px] leading-[1.6] text-sand-700${center}`;
  // The contents list: globals.css .reader-contents.
  if (tokens.has("contents")) return `reader-contents mt-0 mb-10${center}`;
  return `${base}${center}`;
}

// Split block text into plain and <mark> segments. Declarative painting: highlights are part
// of the React tree, never DOM mutation after render (anchor offsets stay stable).
/** The caret under a point: where a selection may start or end. */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = doc.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

/** A press on a link mark. The browser starts no selection on a link, so a
    drag that starts there selects its words here: the selection follows the
    pointer until it lifts, and the selection toolbar opens on the words as
    for any drag (SPEC.md §6). A plain click opens the link card. */
function pressLink(e: React.MouseEvent<HTMLAnchorElement>): void {
  pressMark(e);
  if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
  const start = caretAt(e.clientX, e.clientY);
  const selection = window.getSelection();
  if (!start || !selection) return;
  e.preventDefault();
  selection.collapse(start.node, start.offset);
  const onMove = (ev: MouseEvent) => {
    const at = caretAt(ev.clientX, ev.clientY);
    if (at) selection.extend(at.node, at.offset);
  };
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp, true);
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp, true);
}

export function markedText(blockId: string, text: string, highlights: Highlight[], t: TFunc) {
  const bounds = new Set<number>([0, text.length]);
  for (const h of highlights) {
    bounds.add(Math.max(0, Math.min(h.start, text.length)));
    bounds.add(Math.max(0, Math.min(h.end, text.length)));
  }
  const points = [...bounds].sort((a, b) => a - b);
  const parts: React.ReactNode[] = [];
  const over = (i: number) =>
    i < 0 || i >= points.length - 1 ? [] : highlights.filter((h) => h.start <= points[i] && h.end >= points[i + 1]);
  for (let i = 0; i < points.length - 1; i++) {
    const [from, to] = [points[i], points[i + 1]];
    if (from === to) continue;
    const covering = over(i);
    const segment = text.slice(from, to);
    if (covering.length === 0) {
      parts.push(segment);
      continue;
    }
    const link = covering.find((h) => h.kind === "link");
    const citation = covering.find((h) => h.kind === "citation");
    const weblink = covering.find((h) => h.kind === "weblink");
    const toc = covering.find((h) => h.kind === "toc");
    const edited = covering.some((h) => h.kind === "edited");
    const bold = covering.some((h) => h.kind === "style" && h.styleKind === "bold");
    const italic = covering.some((h) => h.kind === "style" && h.styleKind === "italic");
    const underlined = covering.some((h) => h.kind === "style" && h.styleKind === "underline");
    const code = covering.some((h) => h.kind === "style" && h.styleKind === "code");
    const parsed = parsedStyleClass(covering.flatMap((h) => (h.kind === "style" && h.styleKind ? [h.styleKind] : [])));
    // The later span wins where two colors or two highlights overlap (lib/text-style.ts).
    const colored = covering.findLast((h) => h.kind === "style" && h.styleKind !== undefined && isColorStyle(h.styleKind))?.styleKind;
    const highlighted = covering.findLast((h) => h.kind === "style" && h.styleKind !== undefined && isHighlightStyle(h.styleKind))?.styleKind;
    const named = colored ? colorClass(colored) : null;
    const editedClass = `${edited ? " edited-text" : ""}${bold ? " font-bold" : ""}${italic ? " italic" : ""}${underlined ? " underline" : ""}${named ? ` ${named}` : ""}${code ? " code-mark" : ""}${parsed}`;
    // A wheel color or a highlight is inline CSS on the words themselves.
    const custom = customCss(colored, highlighted);
    const inner = custom ? <span style={custom}>{segment}</span> : segment;
    // The notes and annotations on these words: the one the mark paints, and
    // every one a click can open (table-marks.ts markStack).
    const { anchors, anchor, stack } = markStack(covering);
    // Where annotations overlap, every one's color shows (lib/annotations/mark-fill.ts).
    const join = joinClass(over(i - 1), covering, over(i + 1));
    const underOf = (named: Highlight | undefined) => {
      const shadow = underFill(covering, named);
      return shadow ? { boxShadow: shadow } : undefined;
    };
    const salience = covering.find((h) => h.kind === "salience");
    const simplify = covering.find((h) => h.kind === "simplify");
    const term = covering.find((h) => h.kind === "term");
    const extract = covering.find((h) => h.kind === "extract");
    const selection = covering.find((h) => h.kind === "selection" || h.kind === "pending-link");
    const selectionClass = selection
      ? selection.kind === "pending-link"
        ? " link-pending-mark"
        : " selection-mark"
      : "";
    if (link) {
      // The tip names the other document and, when the reader typed one, what
      // the link is about.
      const linkTip = [
        link.linkTitle ? t("panes.linkedTo", { title: link.linkTitle }) : null,
        link.linkReason,
      ]
        .filter((s): s is string => Boolean(s))
        .join("\n");
      parts.push(
        <a
          key={from}
          href={link.href}
          data-link-id={link.linkId}
          data-source-id={anchor?.sourceId ?? undefined}
          data-tip={linkTip || undefined}
          // A drag that starts on a link selects its words, as a drag inside
          // any mark does (SPEC.md §6): the link is not dragged away, and the
          // click that ends a drag follows no link.
          draggable={false}
          onMouseDown={pressLink}
          onClick={(e) => {
            if (clickEndsDrag(e)) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            // A plain click opens the link card (SPEC.md §13); the chain at
            // the words' end goes to the other end, and so does a click
            // with Ctrl, ⌘, or Shift held, as on any link.
            if (!link.linkId || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(
              new CustomEvent(OPEN_LINK_EVENT, { detail: { linkId: link.linkId, element: e.currentTarget } }),
            );
          }}
          className={`link-mark${link.stitchLink ? " link-mark-stitch" : ""} rounded-[4px]${join}${link.fresh ? " mark-sweep" : ""}${selectionClass}${editedClass}`}
          data-under-fill={underOf(undefined) ? "" : undefined}
          style={underOf(undefined)}
          onAnimationEnd={
            link.fresh
              ? (e) => {
                  if (e.animationName !== "mark-sweep") return;
                  link.fresh = false;
                  endSweep(e.currentTarget, { blockId, start: link.start, end: link.end });
                }
              : undefined
          }
        >
          {inner}
        </a>,
      );
      // A completed link carries a closed chain at its right side.
      if (link.end === to) {
        parts.push(
          <a
            key={`chain-${from}`}
            href={link.href}
            data-anchor-skip
            data-margin-chip
            aria-label={link.linkTitle ? t("panes.linkedTo", { title: link.linkTitle }) : t("panes.linked")}
            data-tip={link.linkTitle ? t("panes.linkedTo", { title: link.linkTitle }) : t("panes.linked")}
            className={link.stitchLink ? `${CHAIN_BUTTON} link-chain-stitch` : CHAIN_BUTTON}
          >
            <LinkIcon size={10} />
          </a>,
        );
      }
    } else if (citation) {
      // In-text citation: click jumps to its entry in the References section.
      parts.push(
        <a
          key={from}
          href={`#reference-${citation.referenceId}`}
          data-source-id={anchor?.sourceId ?? undefined}
          data-tip={citation.referenceText}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(
              new CustomEvent("dissect:open-reference", {
                detail: { referenceId: citation.referenceId, origin: e.currentTarget },
              }),
            );
          }}
          className={`citation-mark rounded-[4px]${editedClass}`}
        >
          {inner}
        </a>,
      );
    } else if (toc) {
      // Contents entry: click scrolls the reader to its section heading.
      parts.push(
        <a
          key={from}
          href={`#block-${toc.targetBlockId}`}
          data-source-id={anchor?.sourceId ?? undefined}
          data-tip={t("panes.jumpToSection")}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(
              new CustomEvent("dissect:flash-block", {
                detail: { blockId: toc.targetBlockId },
              }),
            );
          }}
          className={`toc-mark rounded-[4px]${editedClass}`}
        >
          {inner}
        </a>,
      );
    } else if (weblink) {
      // URL-shaped text: a plain hyperlink out of the app.
      parts.push(
        <a
          key={from}
          href={weblink.href}
          target="_blank"
          rel="noopener noreferrer"
          data-source-id={anchor?.sourceId ?? undefined}
          className={`weblink-mark${editedClass}`}
        >
          {inner}
        </a>,
      );
    } else if (anchor || salience || simplify || extract || selection) {
      // A leaving mark (its note just deleted) fades and takes no clicks.
      const leaving = Boolean(anchor?.leaving);
      const stacked = stack.length > 1;
      const focusable = (anchor?.annotation && anchor.sourceId && !leaving) || (stacked && !leaving);
      // A regular note's mark: click jumps to the note in the tray — the
      // link between quote and note works both ways.
      const noteMark = !focusable && !anchor?.annotation && anchor?.noteId && !leaving ? anchor.noteId : null;
      // A comment's icon sits right after its span; SVG only, so the block's
      // DOM text stays exactly the stored text (SPEC.md §5).
      const commentEnding = covering.find(
        (h) => h.kind === "anchor" && h.comment && h.sourceId && h.end === to,
      );
      // The selection tint alone marks nothing else; over a highlight it rides
      // on top of the highlight's own color.
      const markClass = simplify
        ? "simplify-mark"
        : anchor
          ? anchorClass(anchor)
          : extract
            ? extract.extractOrigin
              ? "extract-origin-mark"
              : "extract-mark"
            : salience
              ? "salience-mark"
              : "";
      // The highlight that gave the segment its class also decides the sweep:
      // fresh marks sweep in left to right (globals.css .mark-sweep). A
      // leaving mark fades instead.
      const painted = simplify ?? anchor ?? extract ?? salience;
      const sweep = painted?.fresh && !leaving;
      // An extract span opens the match card: the whole highlight is
      // pressable, not only its label chip.
      const extractMark = extract && !focusable && !noteMark ? extract : null;
      // What a click on the mark opens: its card, or on stacked words the
      // chooser of them at (x, y) (SPEC.md §6).
      const openMark = (x: number, y: number) =>
        window.dispatchEvent(
          new CustomEvent("dissect:open-annotation", {
            detail: {
              sourceId: anchor?.sourceId ?? stack[0]?.sourceId,
              ...(stacked ? { sources: stack.map((h) => h.sourceId as string), x, y } : {}),
            },
          }),
        );
      // The keyboard (SPEC.md §6): a mark's first words take the focus, named
      // by its tip, and Enter opens what a click opens. Space stays the
      // page's scroll key. A press of the pointer leaves the focus on the
      // page, not on the mark, so the keys after a click read on. The chips
      // after the words stay for the pointer and leave the Tab order.
      const markTab = focusable && (anchor?.start === from || stack.some((h) => h.start === from));
      const markTip =
        focusable && (anchor?.annotation || stack.some((h) => h.annotation))
          ? t("panes.viewAnnotation")
          : focusable || noteMark
            ? t("panes.viewNote")
            : extractMark
              ? t("panes.extractOpenCard", { label: extractMark.extractLabel ?? "" })
              : undefined;
      parts.push(
        <mark
          key={from}
          tabIndex={markTab ? 0 : undefined}
          role={markTab ? "button" : undefined}
          aria-label={markTab ? markTip : undefined}
          onKeyDown={
            markTab
              ? (e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  openMark(r.left, r.bottom - 12);
                }
              : undefined
          }
          data-source-id={anchor?.sourceId ?? undefined}
          // Stacked words: every source on them, so an annotation or a note
          // whose words another mark paints is still found by its id.
          data-source-ids={stacked ? stack.map((h) => h.sourceId).join(" ") : undefined}
          data-tip={markTip}
          // A drag inside the mark selects words: the selection toolbar
          // takes it, and only a plain click opens what the mark opens.
          onMouseDown={
            markTab
              ? (e) => {
                  pressMark(e);
                  // The press focuses the mark after this handler: the focus
                  // goes back to the page once it has.
                  const mark = e.currentTarget;
                  window.setTimeout(() => {
                    if (document.activeElement === mark) mark.blur();
                  }, 0);
                }
              : focusable || noteMark || extractMark
                ? pressMark
                : undefined
          }
          onClick={
            focusable
              ? (e) => {
                  if (clickEndsDrag(e)) return;
                  e.stopPropagation();
                  // Stacked words: the reader picks which annotation or
                  // note opens (SPEC.md §6), in a chooser at the click.
                  openMark(e.clientX, e.clientY);
                }
              : noteMark
                ? (e) => {
                    if (clickEndsDrag(e)) return;
                    e.stopPropagation();
                    window.dispatchEvent(
                      new CustomEvent("dissect:show-note", { detail: { noteId: noteMark } }),
                    );
                  }
                : extractMark
                  ? (e) => {
                      if (clickEndsDrag(e)) return;
                      e.stopPropagation();
                      window.dispatchEvent(
                        new CustomEvent("dissect:extract-chip", {
                          detail: {
                            extractId: extractMark.extractId,
                            element: e.currentTarget,
                          },
                        }),
                      );
                    }
                  : undefined
          }
          className={`${markClass}${selectionClass}${anchors.length > 1 ? " hl-stacked" : ""}${sweep ? " mark-sweep" : ""}${leaving ? " mark-out" : ""} rounded-[4px]${join} ${focusable || noteMark || extractMark ? "annotation-mark" : ""}${editedClass}`}
          data-under-fill={underOf(simplify ? undefined : anchor) ? "" : undefined}
          style={{
            ...(sweep && painted.freshDelay ? { animationDelay: `${painted.freshDelay}ms` } : null),
            ...underOf(simplify ? undefined : anchor),
          }}
          // The sweep ran: the class comes off, so the resting mark is the
          // plain mark (lib/mark-sweep.ts).
          onAnimationEnd={
            sweep
              ? (e) => {
                  if (e.animationName !== "mark-sweep") return;
                  painted.fresh = false;
                  endSweep(e.currentTarget, { blockId, start: painted.start, end: painted.end });
                }
              : undefined
          }
        >
          {inner}
        </mark>,
      );
      // An extract span carries its label chip right after the span: the chip
      // opens the match card, the same as the span itself. A block with
      // several spans of one match draws the chip once, after its last span.
      // The chip's label is DOM text the stored block text does not have —
      // data-anchor-skip keeps it out of anchor offsets (SPEC.md §5).
      const extractEnding = covering.find(
        (h) =>
          h.kind === "extract" &&
          h.end === to &&
          h.extractLabel &&
          !highlights.some((o) => o.kind === "extract" && o.extractId === h.extractId && o.end > h.end),
      );
      if (extractEnding) {
        parts.push(
          <button
            key={`extract-${from}`}
            type="button"
            data-anchor-skip
            data-margin-chip
            data-track="extract-chip"
            aria-label={t("panes.extractOpenCard", { label: extractEnding.extractLabel ?? "" })}
            data-tip={t("panes.extractOpenCard", { label: extractEnding.extractLabel ?? "" })}
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(
                new CustomEvent("dissect:extract-chip", {
                  detail: {
                    extractId: extractEnding.extractId,
                    element: e.currentTarget,
                  },
                }),
              );
            }}
            className={EXTRACT_CHIP}
          >
            {extractEnding.extractLabel}
          </button>,
        );
      }
      // A stored AI annotation's tool symbol sits at the end of its span —
      // explain, simplify, or assistant — and opens the card.
      const toolEnding = covering.find(
        (h) => h.kind === "anchor" && h.tool && !h.chipless && h.sourceId && h.end === to,
      );
      if (toolEnding?.tool) {
        const tip = t((toolEnding.plus ? TOOL_PLUS_KEY : TOOL_KEY)[toolEnding.tool]);
        parts.push(
          <button
            key={`tool-${from}`}
            type="button"
            data-anchor-skip
            data-margin-chip
            tabIndex={-1}
            data-track="tool-chip"
            data-hover-source={toolEnding.sourceId ?? undefined}
            aria-label={tip}
            data-tip={tip}
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(
                new CustomEvent("dissect:open-annotation", {
                  detail: { sourceId: toolEnding.sourceId },
                }),
              );
            }}
            className={`${MARK_CHIP} mark-chip-${toolEnding.tool}${toolEnding.plus ? " mark-chip-plus" : ""}`}
          >
            <ToolSymbol tool={toolEnding.tool} plus={toolEnding.plus} size={10} />
          </button>,
        );
      }
      if (commentEnding) {
        parts.push(
          <button
            key={`comment-${from}`}
            type="button"
            data-anchor-skip
            data-margin-chip
            tabIndex={-1}
            data-track="comment-icon"
            aria-label={t("panes.openComment")}
            data-tip={t("panes.openComment")}
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(
                new CustomEvent("dissect:open-annotation", {
                  detail: { sourceId: commentEnding.sourceId },
                }),
              );
            }}
            className={`comment-dot ${MARK_CHIP} mark-chip-comment`}
          >
            <CommentIcon size={10} />
          </button>,
        );
      }
    } else if (term) {
      // Glossary term: hover for the definition; press for the selection
      // toolbar on the term, with Extract recommended. Dispatched on mousedown
      // so the toolbar survives the selection capture on mouseup.
      parts.push(
        <span
          key={from}
          data-tip={termTip(term.definition, t)}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            window.dispatchEvent(
              new CustomEvent("dissect:term-tools", {
                detail: { start: term.start, end: term.end, origin: e.currentTarget },
              }),
            );
          }}
          className={`${TERM_MARK}${editedClass}`}
        >
          {inner}
        </span>,
      );
    } else {
      // Only decoration layers (edited, bold, italic) cover this segment.
      parts.push(
        editedClass || custom ? (
          <span key={from} className={editedClass.trim() || undefined} style={custom ?? undefined}>
            {segment}
          </span>
        ) : (
          segment
        ),
      );
    }
  }
  return parts;
}

const LABEL_DOT: Record<string, string> = {
  clay: "var(--clay-400)",
  sage: "var(--sage-500)",
  gold: "#d9a54a",
  plum: "#a78bfa",
};

// A highlighted figure or equation gets a side label instead of text marks
// (a table is text: its marks paint on its cells, table-marks.ts): it sits to the right of the block and jumps to the annotation. The
// label shows the block's annotation ids ("A1"), matching the chips on the
// annotation cards, behind the symbol of the tool that made the annotation
// (a color dot for a plain highlight). Outside the block element, so the
// block's DOM text stays exactly the stored text (SPEC.md §5).
function HighlightLabel({ anchors }: { anchors: Highlight[] }) {
  const t = useT();
  const focusable = anchors.find((h) => h.annotation && h.sourceId);
  const noteMark = anchors.find((h) => !h.annotation && h.noteId);
  // Notes and annotations on the same figure: the chooser lists them all,
  // as on stacked words (SPEC.md §6). The block carries the first one's id.
  const { stack } = markStack(anchors);
  const blockSourceId = anchors.find((h) => h.sourceId)?.sourceId;
  const color = anchors.find((h) => h.color)?.color ?? "clay";
  const toolAnchor = anchors.find((h) => h.tool);
  const tool = toolAnchor?.tool;
  const labels = anchors.map((h) => h.figureLabel).filter((l): l is string => Boolean(l));
  const text = labels.length > 0 ? labels.join(" · ") : t("panes.highlighted");
  return (
    <button
      data-track="figure-label"
      data-hover-source={focusable?.sourceId ?? undefined}
      onClick={
        stack.length > 1 && blockSourceId
          ? (e) =>
              window.dispatchEvent(
                new CustomEvent("dissect:open-annotation", {
                  detail: {
                    sourceId: blockSourceId,
                    sources: stack.map((h) => h.sourceId as string),
                    x: e.clientX,
                    y: e.clientY,
                  },
                }),
              )
          : focusable?.sourceId
          ? () =>
              window.dispatchEvent(
                new CustomEvent("dissect:open-annotation", {
                  detail: { sourceId: focusable.sourceId },
                }),
              )
          : noteMark?.noteId
            ? () =>
                window.dispatchEvent(
                  new CustomEvent("dissect:show-note", {
                    detail: { noteId: noteMark.noteId },
                  }),
                )
            : undefined
      }
      data-tip={
        focusable
          ? t("panes.figureAnnotatedTitle", { text })
          : t("panes.figureHighlightedTitle", { text })
      }
      className="absolute top-2 right-0 z-10 flex translate-x-[calc(100%+10px)] items-center gap-1.5 rounded-full bg-card px-2.5 py-1 text-[10.5px] font-semibold text-sand-700 shadow-soft hover:text-clay-800"
    >
      {tool ? (
        <ToolSymbol tool={tool} plus={toolAnchor?.plus} size={11} />
      ) : (
        <span aria-hidden className="size-2 rounded-full" style={{ background: LABEL_DOT[color] ?? LABEL_DOT.clay }} />
      )}
      {text}
    </button>
  );
}

// The slide and sheet styles (lib/office-css.ts) reach the page once, the
// first time a slide or a sheet renders; the web fonts a document names
// (data-fonts, lib/office-fonts.ts) load once per family.
const OFFICE_STYLE_ID = "unitos-office-css";
const loadedFonts = new Set<string>();

function ensureOfficeStyles(): void {
  if (document.getElementById(OFFICE_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = OFFICE_STYLE_ID;
  style.textContent = OFFICE_CSS;
  document.head.appendChild(style);
}

function ensureWebFonts(typefaces: string[]): void {
  for (const family of webFontFamilies(typefaces)) {
    if (loadedFonts.has(family)) continue;
    loadedFonts.add(family);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = googleFontsUrl(family);
    document.head.appendChild(link);
  }
}

// A table's, a slide's, or a sheet's html with the block's marks painted
// inside it (table-marks.ts). The html lands as one string; the marks are
// painted after it, on the DOM, and repainted only when what they depend
// on changes — a paint replaces the passage's text nodes, and the
// browser's selection with them, which the selection tint stands in for
// (reader-interactions.tsx). When the html's text is not the block text
// nothing paints and the block rings whole, as a figure does.
// A slide that came with a picture (SPEC.md §27: data-picture on its
// frame, the picture the page image route serves) draws the picture over
// the replica once it loads: the replica's words turn transparent and its
// shapes hide, the marks still paint on the words. A picture that fails
// to load leaves the replica as it is.
function MarkedHtml({
  blockId,
  documentId,
  className,
  html: stored,
  text,
  highlights,
  ring,
  editable = false,
}: {
  blockId: string;
  documentId?: string;
  className: string;
  html: string;
  text: string;
  highlights: Highlight[];
  ring: string;
  /** A slide or a sheet: an editor edits a line or a cell in place (replica-edit.ts). */
  editable?: boolean;
}) {
  const t = useT();
  const { canEdit } = useCollab();
  const ref = useRef<HTMLDivElement>(null);
  // The html's own colors, marked for dark mode (lib/theme-color.ts).
  const html = useMemo(() => themedHtml(stored), [stored]);
  useReplicaEdit(ref, blockId, text, editable && canEdit, t("reader.formulaCell"));
  const [painted, setPainted] = useState(true);
  const signature = marksSignature(highlights);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPainted(paintTableMarks(el, blockId, text, highlights, t));
    // highlights is read through its signature: the same marks, the same paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, blockId, text, signature, t]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return bindTableMarkClicks(el);
  }, []);
  // A table's header row stays in view while the table scrolls (lib/table-head.ts).
  useEffect(() => {
    const el = ref.current;
    if (!el || !el.classList.contains("reader-table")) return;
    return watchTableHeads(el);
  }, [html]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const office = el.querySelector<HTMLElement>(".slide-frame, .sheet");
    if (!office) return;
    ensureOfficeStyles();
    ensureWebFonts(parseFontList(office.dataset.fonts));
  }, [html]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !documentId) return;
    const frame = el.querySelector<HTMLElement>(".slide-frame[data-picture]");
    const slide = frame?.querySelector<HTMLElement>(".slide");
    if (!frame || !slide || slide.querySelector(".slide-picture")) return;
    const img = document.createElement("img");
    img.className = "slide-picture";
    img.alt = "";
    img.draggable = false;
    img.loading = "lazy";
    img.setAttribute("data-anchor-skip", "");
    img.addEventListener("load", () => frame.classList.add("slide-pictured"));
    img.addEventListener("error", () => img.remove());
    img.src = `/api/documents/${documentId}/page/${blockId}`;
    slide.prepend(img);
  }, [html, documentId, blockId]);
  return (
    <div
      ref={ref}
      data-block-id={blockId}
      className={painted ? className : `${className} ${ring}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// A PDF figure's visual: its page rendered by the figure image route. alt is
// empty and the image hides on error (page null, old document), so the block's
// DOM text stays exactly the caption (SPEC.md §5).
function FigureImage({ documentId, blockId }: { documentId: string; blockId: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/documents/${documentId}/figure/${blockId}`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="mb-3 max-h-[28rem] object-contain"
    />
  );
}

// Text blocks render block.text verbatim so DOM text content matches stored text
// (anchor offsets depend on this, SPEC.md §5). Tables and figures render sanitized html.
export function BlockView({
  block,
  highlights = [],
  documentId,
  line,
}: {
  block: BlockData;
  highlights?: Highlight[];
  documentId?: string;
  // A transcript line inside a paragraph (reader.tsx): the block renders as
  // one inline span, the line's own classes on it, marks and all.
  line?: { className: string };
}) {
  const t = useT();
  const shared = "reader-block";
  // The chips in the margin find their places once the words are drawn.
  useLayoutEffect(layMarginChips);

  const content = highlights.length > 0 ? markedText(block.id, block.text, highlights, t) : block.text;
  const anchorIds = highlights.filter((h) => h.kind === "anchor" && h.sourceId && !h.leaving);
  const figureAnchors = highlights.filter((h) => h.kind === "anchor" && !h.leaving);
  // A whole figure or equation under the toolbar rings like an annotated
  // one: its text is not selectable, so the ring is the tint. A table, a
  // slide, or a sheet rings only when its marks cannot paint (MarkedHtml).
  const selected = highlights.some((h) => h.kind === "selection");
  const htmlHighlighted = anchorIds.length > 0 || selected ? "rounded-lg ring-2 ring-clay-300" : "";
  const firstSourceId = anchorIds[0]?.sourceId ?? undefined;

  if (line) {
    return (
      <span data-block-id={block.id} className={`${shared} ${line.className}`}>
        {content}
      </span>
    );
  }

  switch (block.type) {
    case "HEADING": {
      const level = headingLevel(block.html);
      const cls = layoutClass(layoutTokens(block.html), HEADING_CLASSES[level - 1]);
      const Heading = `h${level}` as const;
      return <Heading data-block-id={block.id} className={`${shared} ${cls}`}>{content}</Heading>;
    }
    case "PARAGRAPH":
      // An empty paragraph (a blank document's first block, an inserted one
      // left empty) keeps a line's height, so a double-click still finds it.
      return (
        <p
          data-block-id={block.id}
          className={`${shared} ${layoutClass(layoutTokens(block.html), "my-4")} whitespace-pre-wrap${block.text ? "" : " min-h-[1.6em]"}`}
        >
          {content}
        </p>
      );
    case "LIST":
      return (
        <div
          data-block-id={block.id}
          className={`${shared} ${layoutClass(layoutTokens(block.html), "my-4 pl-5")} whitespace-pre-wrap`}
        >
          {content}
        </div>
      );
    case "CODE":
      return (
        <pre
          data-block-id={block.id}
          className={`${shared} my-4 overflow-x-auto rounded-2xl bg-sand-200 p-4 text-sm`}
        >
          {content}
        </pre>
      );
    case "EQUATION":
      return (
        <div className="relative">
          <div
            data-block-id={block.id}
            data-math-block
            data-source-id={firstSourceId}
            className={`${shared} my-4 ${htmlHighlighted}`}
          >
            <Equation tex={block.text} />
          </div>
          {figureAnchors.length > 0 && <HighlightLabel anchors={figureAnchors} />}
        </div>
      );
    case "SEPARATOR":
      return (
        <div data-block-id={block.id} className={`${shared} my-8`} aria-hidden>
          <hr className="border-t border-line" />
        </div>
      );
    // Video documents render in the video pane; these cases keep the switch
    // total for the odd place a video block meets the text renderer.
    case "TRANSCRIPT":
      return (
        <p data-block-id={block.id} className={`${shared} my-4 whitespace-pre-wrap`}>
          {content}
        </p>
      );
    case "VIDEO":
      return (
        <p data-block-id={block.id} className={`${shared} my-4 text-sm text-sand-600 italic`}>
          {t("panes.videoBlock", { text: block.text })}
        </p>
      );
    // Handwritten pages render through PageBlock in the reader (SPEC.md §16);
    // this case keeps the switch total for the odd place a PAGE block meets
    // the plain block renderer.
    case "PAGE":
      if (documentId) {
        return (
          <div data-block-id={block.id} className={`${shared} my-6`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pageImageUrl(documentId, block.id)}
              alt=""
              loading="lazy"
              draggable={false}
              className="w-full rounded-xl shadow-soft"
            />
          </div>
        );
      }
      return (
        <p data-block-id={block.id} className={`${shared} my-4 text-sm text-sand-600 italic`}>
          {content}
        </p>
      );
    // A table is text (SPEC.md §6): its marks paint on the passage inside
    // the html (table-marks.ts), never a ring around the whole table.
    case "TABLE":
      if (block.html) {
        return (
          <MarkedHtml
            blockId={block.id}
            className={`${shared} reader-table my-3 overflow-x-auto text-sm`}
            html={block.html}
            text={block.text}
            highlights={highlights}
            ring={htmlHighlighted}
          />
        );
      }
      return (
        <pre data-block-id={block.id} className={`${shared} my-3 overflow-x-auto font-mono text-sm`}>
          {content}
        </pre>
      );
    // A slide and a sheet are text (SPEC.md §27): their words are rendered
    // text inside the replica or the grid, selected and marked like a
    // table's, never rung whole.
    case "SLIDE":
      if (block.html) {
        return (
          <MarkedHtml
            blockId={block.id}
            documentId={documentId}
            className={`${shared} reader-slide my-6`}
            html={block.html}
            text={block.text}
            highlights={highlights}
            ring={htmlHighlighted}
            editable
          />
        );
      }
      return (
        <p data-block-id={block.id} className={`${shared} my-4 whitespace-pre-wrap`}>
          {content}
        </p>
      );
    case "SHEET":
      if (block.html) {
        return (
          <MarkedHtml
            blockId={block.id}
            className={`${shared} reader-sheet my-3 text-sm`}
            html={block.html}
            text={block.text}
            highlights={highlights}
            ring={htmlHighlighted}
            editable
          />
        );
      }
      return (
        <pre data-block-id={block.id} className={`${shared} my-3 overflow-x-auto font-mono text-sm`}>
          {content}
        </pre>
      );
    case "FIGURE":
      if (block.html) {
        return (
          <div className="relative">
            <MediaHtml
              blockId={block.id}
              sourceId={firstSourceId}
              className={`${shared} reader-figure my-4 ${htmlHighlighted}`}
              html={block.html}
            />
            {figureAnchors.length > 0 && <HighlightLabel anchors={figureAnchors} />}
          </div>
        );
      }
      // A PDF figure: the image route renders its page; the caption stays the
      // block's only DOM text (SPEC.md §5). Without a documentId, or when the
      // route 404s (page null), only the caption renders.
      if (documentId) {
        return (
          <div className="relative">
            <div
              data-block-id={block.id}
              data-source-id={firstSourceId}
              className={`${shared} reader-figure my-4 ${htmlHighlighted}`}
            >
              <FigureImage documentId={documentId} blockId={block.id} />
              <p className="text-sm text-sand-600 italic">{content}</p>
            </div>
            {figureAnchors.length > 0 && <HighlightLabel anchors={figureAnchors} />}
          </div>
        );
      }
      return (
        <p data-block-id={block.id} data-source-id={firstSourceId} className={`${shared} my-4 text-sm text-sand-600 italic ${htmlHighlighted}`}>
          {content}
        </p>
      );
  }
}
