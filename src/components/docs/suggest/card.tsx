"use client";

import { useEditorState, type Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { memo, type ReactNode } from "react";
import { useAuthor, useCollab } from "@/components/collab/collab-context";
import { PersonBadge } from "@/components/collab/person-badge";
import { replyTime } from "@/components/collab/reply-thread";
import { focusSuggestion, readSuggestions, settleSuggestions, suggestionAt, type Suggestion } from "@/components/docs/ext/suggest";
import { CheckIcon, CloseIcon } from "@/components/docs/icons";
import { openLine } from "@/components/docs/layer/comment-card";
import { whyOf } from "@/components/docs/suggest/assistant";
import { useCardsUnderWords } from "@/components/docs/suggest/under-words";
import { blockStyle } from "@/components/docs/toolbar/styles";
import { STYLE_LABEL } from "@/components/docs/toolbar/styles-menu";
import { useLang, useT } from "@/components/lang-provider";
import { askerOf, ASSISTANT_SUGGEST, isAssistantAuthor } from "@/lib/docs/assistant-suggestions";
import { suggestionAuthor, suggestionTime, type RichMark } from "@/lib/docs/schema";
import type { TFunc, TKey } from "@/lib/i18n/dictionaries";
import { personColor, type Person } from "@/lib/person";

// A suggestion's card (SPEC.md §29): the comment card's look.

const OBJECTS: Record<string, TKey> = {
  image: "docsInsert.itemImage",
  table: "docsInsert.itemTable",
  horizontalRule: "docsInsert.itemHorizontalLine",
  pageBreak: "docsInsert.itemPageBreak",
  blockMath: "docsInsert.itemEquation",
  tableOfContents: "docsInsert.itemTableOfContents",
};
const MARKS: Record<string, TKey> = {
  bold: "docs.bold",
  italic: "docs.italic",
  underline: "docs.underline",
  strike: "docsTyping.scStrike",
  subscript: "docsTyping.scSubscript",
  superscript: "docsTyping.scSuperscript",
  link: "docsInsert.link",
};
const TEXT_STYLES: Record<string, TKey> = {
  color: "docs.textColor",
  backgroundColor: "docs.highlightColor",
  fontFamily: "docs.font",
  fontSize: "docs.fontSize",
};
const ALIGNS: Record<string, TKey> = {
  left: "docs.alignLeft",
  center: "docs.alignCenter",
  right: "docs.alignRight",
  justify: "docs.alignJustify",
};
const BLOCK_ATTRS: Record<string, TKey> = {
  lineSpacing: "docs.lineSpacing",
  spaceBefore: "docs.lineSpacing",
  spaceAfter: "docs.lineSpacing",
  indentLeft: "docsSuggest.indent",
  indentRight: "docsSuggest.indent",
  indentFirstLine: "docsSuggest.indent",
  borderTop: "docs.bordersAndShading",
  borderBottom: "docs.bordersAndShading",
  borderLeft: "docs.bordersAndShading",
  borderRight: "docs.bordersAndShading",
  borderBetween: "docs.bordersAndShading",
  shading: "docs.bordersAndShading",
  chart: "docsInsert.chart",
  drawing: "docsInsert.drawing",
  suppressLineNumbers: "docsPage.suppressLineNumbers",
  mask: "docsInsert.maskImage",
};
const LISTS: Record<string, TKey> = {
  bulletList: "docs.bulletedList",
  orderedList: "docs.numberedList",
  taskList: "docs.checklist",
};

type MarkJson = RichMark | null;

const off = (name: string, t: TFunc) => t("docsSuggest.formatOff", { name: name.toLocaleLowerCase() });

/** A mark put on or taken off words, by name; for text style, the
    attribute that changed. */
function markName(previous: MarkJson, next: MarkJson, t: TFunc): string {
  const type = (next ?? previous)?.type ?? "";
  const style =
    type === "textStyle"
      ? Object.keys(TEXT_STYLES).find((a) => (next?.attrs?.[a] ?? null) !== (previous?.attrs?.[a] ?? null))
      : undefined;
  const name = t((style ? TEXT_STYLES[style] : MARKS[type]) ?? "docsSuggest.otherFormat");
  return next ? name : off(name, t);
}

/** A block's change, by name: its list, paragraph style, alignment,
    spacing, indent, or tick. */
function blockName(node: PMNode, attrName: unknown, newValue: unknown, t: TFunc): string {
  if (attrName === null && LISTS[String(newValue)]) return t(LISTS[String(newValue)]);
  if (attrName === null || attrName === "level" || attrName === "docStyle") return t(STYLE_LABEL[blockStyle(node)]);
  if (attrName === "textAlign") return t(ALIGNS[String(newValue)] ?? "docs.alignLeft");
  if (attrName === "checked") return t(newValue ? "docsSuggest.checked" : "docsSuggest.unchecked");
  return t(BLOCK_ATTRS[String(attrName)] ?? "docsSuggest.otherFormat");
}

/** Blocks changed where their words stand: [the list before, the list
    after]; the same list is a change of level. */
function listName([before, after]: [string, string], t: TFunc): string {
  if (after && after !== before) return t(LISTS[after]);
  if (before && !after) return off(t(LISTS[before]), t);
  return t(before ? "docsSuggest.indent" : "docsSuggest.otherFormat");
}

/** A side's words, quoted: an object by name, a line break as ↵. */
function words(pieces: (string | PMNode)[], t: TFunc): string {
  const piece = (p: string | PMNode) =>
    typeof p === "string"
      ? p
      : OBJECTS[p.type.name]
        ? t(OBJECTS[p.type.name])
        : p.type.name === "hardBreak"
          ? "↵"
          : p.type.name === "inlineMath"
            ? `$${String(p.attrs.latex ?? "")}$`
            : p.textContent;
  const text = pieces.map(piece).join("");
  return `“${text.length > 120 ? `${text.slice(0, 120)}…` : text}”`;
}

/** What a suggestion does, a line each: Add, Delete, Replace, or Move with
    its words; Format with the names of its format changes. */
/** What a suggestion changes, in lines: the card's and the review box's. */
export function describe(s: Suggestion, t: TFunc): ReactNode[] {
  const lines: ReactNode[] = [];
  // An equation's TeX and a figure's caption are words: their change reads
  // as a replacement.
  const formats = s.formats.flatMap(({ mark, node }) => {
    const { type, attrName, previousValue, newValue } = mark.attrs;
    if (type === "attr" && (attrName === "latex" || attrName === "caption")) {
      lines.push(
        <>
          <b>{t("docsSuggest.replace")}</b> <i>{words([String(previousValue ?? "")], t)}</i> {t("docsSuggest.replaceWith")} <i>{words([String(newValue ?? "")], t)}</i>
        </>,
      );
      return [];
    }
    return [type === "mark" ? markName(previousValue as MarkJson, newValue as MarkJson, t) : blockName(node, attrName, newValue, t)];
  });
  // Whole blocks with no words (an empty line) read as "¶".
  const side = (pieces: (string | PMNode)[], blocks: [number, number][]) => (pieces.length || !blocks.length ? pieces : ["¶"]);
  const [plus, minus] = [side(s.added, s.blocks.added), side(s.removed, s.blocks.removed)];
  // A footnote added: its number and its words.
  const footnote = s.added.findIndex((p) => typeof p !== "string" && p.type.name === "footnoteReference");
  if (footnote >= 0 && !s.removed.length) {
    lines.push(<><b>{t("docsSuggest.addFootnote")}</b> <i>{words(s.added.filter((p, i) => i !== footnote && p !== "¶"), t)}</i></>);
  } else if (s.same === "move") {
    lines.push(<><b>{t("docsSuggest.move")}</b> <i>{words(s.added, t)}</i></>);
  } else if (s.same) {
    formats.unshift(listName(s.same, t));
  } else if (plus.length || minus.length) {
    const [added, removed] = [plus.length > 0, minus.length > 0];
    lines.push(
      <>
        <b>{t(added && removed ? "docsSuggest.replace" : added ? "docsSuggest.add" : "docsSuggest.delete")}</b>{" "}
        <i>{words(removed ? minus : plus, t)}</i>
        {added && removed && <> {t("docsSuggest.replaceWith")} <i>{words(plus, t)}</i></>}
      </>,
    );
  }
  if (formats.length) lines.push(<><b>{t("docsSuggest.format")}</b> {[...new Set(formats)].join(", ")}</>);
  return lines;
}

const samePiece = (a: string | PMNode, b: string | PMNode) => a === b || (typeof a !== "string" && typeof b !== "string" && a.eq(b));
const samePieces = (a: (string | PMNode)[], b: (string | PMNode)[]) => a.length === b.length && a.every((p, i) => samePiece(p, b[i]));

/** Two readings of a suggestion draw the same card. */
function sameCard(a: Suggestion | null, b: Suggestion | null): boolean {
  if (!a || !b) return a === b;
  return (
    String(a.same) === String(b.same) &&
    samePieces(a.added, b.added) &&
    samePieces(a.removed, b.removed) &&
    a.formats.length === b.formats.length &&
    a.formats.every((f, i) => f.mark.eq(b.formats[i].mark) && f.node.sameMarkup(b.formats[i].node))
  );
}

/** The keys reach one suggestion (SPEC.md §29): the caret goes into it,
    its card opens, and the focus takes the card's Accept, after the card
    has drawn. Tab moves to Reject, Enter presses, Escape goes back to the
    caret. */
export function focusSuggestionCard(editor: Editor, id: string): void {
  focusSuggestion(editor, id);
  const pane = editor.view.dom.closest("[data-reader-root]") ?? document;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      pane.querySelector<HTMLElement>(`[data-suggestion-card="${CSS.escape(id)}"][data-active] [data-track="suggestion-accept"]`)?.focus();
    }),
  );
}

/** Settle one suggestion from its card. Settled from the keys (Enter or
    Space on Accept or Reject): the next suggestion's Accept takes the
    focus, or the page when none is left. */
function settleCard(editor: Editor, id: string, accept: boolean, e?: React.MouseEvent) {
  const order = readSuggestions(editor.state.doc).map((s) => s.id);
  settleSuggestions(editor, accept, id);
  if (e?.detail !== 0) return;
  const left = new Set(readSuggestions(editor.state.doc).map((s) => s.id));
  const next = [...order.slice(order.indexOf(id) + 1), ...order].find((other) => left.has(other));
  if (next) focusSuggestionCard(editor, next);
  else editor.view.focus();
}

const samePerson = (a: Person | undefined, b: Person | undefined) =>
  a === b ||
  (!!a && !!b && a.id === b.id && a.name === b.name && a.symbol === b.symbol && a.color === b.color && a.picture === b.picture && a.tier === b.tier);

/** The open card's head: the badge, the name, the time, who asked, Accept
    and Reject. It draws again only when one of those changes, not on every
    key typed into the suggestion. */
const CardHead = memo(
  function CardHead({
    editor,
    id,
    person,
    asker,
    canSettle,
  }: {
    editor: Editor;
    id: string;
    person: Person | undefined;
    asker: string | undefined;
    canSettle: boolean;
  }) {
    const t = useT();
    const lang = useLang();
    return (
      <div className="docs-comment-head">
        {person && <PersonBadge person={person} size={32} />}
        <div className="docs-comment-who">
          {person && <div className="docs-comment-name">{person.name}</div>}
          <div className="docs-comment-time">{replyTime(new Date(suggestionTime(id)).toISOString(), lang)}</div>
          {asker && <div className="docs-comment-time">{t("docsSuggest.askedBy", { name: asker })}</div>}
        </div>
        {canSettle && (
          <div className="docs-comment-buttons">
            <button
              type="button"
              onClick={(e) => settleCard(editor, id, true, e)}
              data-track="suggestion-accept"
              aria-label={t("docsSuggest.acceptSuggestion")}
              data-tip={t("docsSuggest.acceptSuggestion")}
              className="docs-comment-button docs-comment-resolve"
            >
              <CheckIcon size={20} />
            </button>
            <button
              type="button"
              onClick={(e) => settleCard(editor, id, false, e)}
              data-track="suggestion-reject"
              aria-label={t("docsSuggest.rejectSuggestion")}
              data-tip={t("docsSuggest.rejectSuggestion")}
              className="docs-comment-button docs-comment-resolve"
            >
              <CloseIcon size={20} />
            </button>
          </div>
        )}
      </div>
    );
  },
  (a, b) => a.editor === b.editor && a.id === b.id && samePerson(a.person, b.person) && a.asker === b.asker && a.canSettle === b.canSettle,
);

/** One suggestion's card in the margin: the one the caret stands in shows
    whole, with Accept and Reject for an editor; the others show one line,
    and a press opens them. With no card column (a narrow pane, a split
    view) the open card draws as that one line too, with Accept and Reject
    at its end: it stands under the caret's line and covers one line of the
    words, not four. The layer places it. A card reads its own
    suggestion, and draws again only when what it shows changed. The
    assistant's card names who asked, in a shared project, and says why
    under the change while the page that landed it is open. */
export const SuggestionCard = memo(function SuggestionCard({
  editor,
  id,
  canSettle,
}: {
  editor: Editor;
  id: string;
  /** Accept and Reject show: an editor, out of Viewing mode. */
  canSettle: boolean;
}) {
  const { suggestion, active } = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      suggestion: readSuggestions(e.state.doc).find((s) => s.id === id) ?? null,
      active: suggestionAt(e.state) === id,
    }),
    equalityFn: (a, b) => a.active === b?.active && sameCard(a.suggestion, b.suggestion),
  });
  const t = useT();
  const lang = useLang();
  const authorOf = useAuthor();
  const { shared } = useCollab();
  const under = useCardsUnderWords();
  if (!suggestion) return null;
  const author = suggestionAuthor(id);
  const person = authorOf(author);
  const asker = shared && isAssistantAuthor(author) ? authorOf(askerOf(author)) : undefined;
  const why = whyOf(id);
  const lines = describe(suggestion, t);
  const settle = (accept: boolean, e?: React.MouseEvent) => settleCard(editor, id, accept, e);
  // Escape on the card's buttons: back to the caret.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !(e.target instanceof HTMLButtonElement)) return;
    e.preventDefault();
    e.stopPropagation();
    editor.view.focus();
  };
  const style = { borderColor: isAssistantAuthor(author) ? ASSISTANT_SUGGEST : (person?.color ?? personColor(author)) };
  if (!active || under) {
    const settleHere = active && canSettle;
    return (
      <div
        data-selection-popover
        data-suggestion-card={id}
        data-active={active || undefined}
        role={active ? "group" : "button"}
        tabIndex={-1}
        aria-label={t("docsSuggest.suggestion")}
        data-tip={active ? replyTime(new Date(suggestionTime(id)).toISOString(), lang) : undefined}
        onMouseDown={(e) => (active ? e.preventDefault() : openLine(e, () => focusSuggestion(editor, id)))}
        onKeyDown={onKeyDown}
        className="docs-comment docs-suggest-card docs-card-line absolute z-30"
        style={style}
      >
        {person && <PersonBadge person={person} size={20} />}
        <span className="docs-card-line-text">
          {person && <b className="docs-comment-name">{person.name}</b>} {lines.map((line, i) => <span key={i}>{line} </span>)}
        </span>
        {settleHere && (
          <div className="docs-comment-buttons">
            <button
              type="button"
              onClick={(e) => settle(true, e)}
              data-track="suggestion-accept"
              aria-label={t("docsSuggest.acceptSuggestion")}
              data-tip={t("docsSuggest.acceptSuggestion")}
              className="docs-comment-button docs-comment-resolve"
            >
              <CheckIcon size={18} />
            </button>
            <button
              type="button"
              onClick={(e) => settle(false, e)}
              data-track="suggestion-reject"
              aria-label={t("docsSuggest.rejectSuggestion")}
              data-tip={t("docsSuggest.rejectSuggestion")}
              className="docs-comment-button docs-comment-resolve"
            >
              <CloseIcon size={18} />
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      data-selection-popover
      data-suggestion-card={id}
      data-active
      role="group"
      aria-label={t("docsSuggest.suggestion")}
      // The caret stays in the suggestion, so the card stays.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
      className="docs-comment docs-suggest-card bubble-in absolute z-40"
      style={style}
    >
      <CardHead editor={editor} id={id} person={person} asker={asker?.name} canSettle={canSettle} />
      {lines.map((line, i) => (
        <p key={i} className="docs-suggest-what">
          {line}
        </p>
      ))}
      {why && <p className="docs-suggest-what">{why}</p>}
    </div>
  );
});
