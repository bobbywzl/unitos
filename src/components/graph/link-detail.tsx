"use client";

import { useEffect, useRef, useState } from "react";
import { AnnotationKindIcon } from "@/components/annotation-kind-icon";
import { NotesIcon, PageIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { Markdown } from "@/components/markdown";
import { ANNOTATION_KIND_KEY, annotationKindColor } from "@/lib/annotations/kind";
import type { LinkConversation, LinkNote } from "@/lib/types";

// An expanded link (SPEC.md §13) reads like a note: its title, which an
// editor types over (LinkTitleField), then each end as a
// card — a label that says what the end is made of (Document, Annotation,
// or Note), the document's title, the annotation's or the note's own words
// when the end is one, the passage the quote sits in with the quote lit
// (Whole document when the end is the document), the other annotations and
// notes on the quote, and a button that opens the reader there. A
// conversation shows as one box per message. For an editor in
// the links panel an end also moves: Specific quote opens the document so
// the reader selects the words, and Whole document makes the end the
// document again. The links panel and the Recommended links list both
// expand a link this way.

export type LinkDetailLink = {
  id: string;
  fromDocumentId: string;
  fromTitle: string;
  toDocumentId: string;
  toTitle: string;
  quotedText: string;
  toQuotedText: string | null;
  /** The context line of each end. Absent or null: none. */
  fromContext?: string | null;
  toContext?: string | null;
  fromBlockText: string | null;
  toBlockText: string | null;
  fromWhole: boolean;
  fromNotes: LinkNote[];
  toNotes: LinkNote[];
  reason: string | null;
  title: string | null;
};

export type LinkEndName = "from" | "to";

/** What an end of a link is made of (SPEC.md §13): the document's own
    words, an annotation, or a note. The end is an annotation or a note when
    the link was made with one there. */
export type LinkEndSource = "document" | "annotation" | "note";

/** The annotation or the note the link was made with at an end. */
function linkedNote(notes: LinkNote[]): LinkNote | undefined {
  return notes.find((n) => n.linked);
}

export function linkEndSource(notes: LinkNote[]): LinkEndSource {
  const linked = linkedNote(notes);
  return !linked ? "document" : linked.kind === "note" ? "note" : "annotation";
}

const SOURCE_KEY = {
  document: "panes.linkEndDocument",
  annotation: "panes.linkEndAnnotation",
  note: "panes.linkEndNote",
} as const;

/** The color an end's label and edge carry: a document clay, an annotation
    its kind color, a note sage. */
export function linkEndColor(source: LinkEndSource, note?: Pick<LinkNote, "kind" | "color">): string {
  if (source === "document") return "var(--clay-600)";
  if (source === "note" || !note || note.kind === "note") return "var(--sage-600)";
  return annotationKindColor(note.kind, note.color);
}

/** The label that says what an end is made of: its icon and Document,
    Annotation, or Note, in the end's color. */
export function LinkEndLabel({
  source,
  color,
  kind,
  small,
}: {
  source: LinkEndSource;
  color: string;
  /** The annotation's kind: its icon. */
  kind?: LinkNote["kind"];
  small?: boolean;
}) {
  const t = useT();
  const size = small ? 10 : 11;
  return (
    <span
      data-link-end-source={source}
      className={`link-end-label${small ? " link-end-label-small" : ""}`}
      style={{ "--end": color } as React.CSSProperties}
    >
      {source === "document" ? (
        <PageIcon size={size} />
      ) : source === "note" || !kind || kind === "note" ? (
        <NotesIcon size={size} />
      ) : (
        <AnnotationKindIcon kind={kind} size={size} />
      )}
      {t(SOURCE_KEY[source])}
    </span>
  );
}

// How much of the block shows on each side of the quote.
const CONTEXT_CHARS = 260;

function clipStart(text: string): string {
  const line = text.replace(/\s+/g, " ");
  if (line.length <= CONTEXT_CHARS) return line;
  const tail = line.slice(line.length - CONTEXT_CHARS);
  const space = tail.indexOf(" ");
  return `…${space > 0 ? tail.slice(space + 1) : tail}`;
}

function clipEnd(text: string): string {
  const line = text.replace(/\s+/g, " ");
  if (line.length <= CONTEXT_CHARS) return line;
  const head = line.slice(0, CONTEXT_CHARS);
  const space = head.lastIndexOf(" ");
  return `${space > 0 ? head.slice(0, space) : head}…`;
}

/** The passage around a quote: the block's words before and after it, the
    quote lit between them. The quote alone when the block is gone or does
    not hold it. */
function Passage({ quote, blockText }: { quote: string; blockText: string | null }) {
  const at = blockText ? blockText.indexOf(quote) : -1;
  if (!blockText || at < 0) {
    return (
      <p className="text-[12.5px] leading-relaxed text-sand-700">
        <mark className="link-detail-quote">{quote}</mark>
      </p>
    );
  }
  return (
    <p className="text-[12.5px] leading-relaxed text-sand-700">
      {clipStart(blockText.slice(0, at))}
      <mark className="link-detail-quote">{quote}</mark>
      {clipEnd(blockText.slice(at + quote.length))}
    </p>
  );
}

/** A conversation at an end: one box per message, each named by who said it
    — the reader's messages set in from the left, the assistant's across the
    whole width. A citation in an answer opens the reader at its block. */
function Conversation({
  conversation,
  onOpenBlock,
}: {
  conversation: LinkConversation;
  onOpenBlock: (documentId: string, blockId: string) => void;
}) {
  const t = useT();
  const { turns, more, cited } = conversation;
  const pressed = useRef(false);
  const openRef = useRef(onOpenBlock);
  useEffect(() => {
    openRef.current = onOpenBlock;
  });
  // A citation's chip sends dissect:flash-block, which the reader under the
  // graph answers. The chips pressed in this conversation open their own
  // document instead. Capture: before the reader's listener on the window.
  useEffect(() => {
    const onChip = (e: Event) => {
      const blockId = (e as CustomEvent<{ blockId?: string }>).detail?.blockId;
      if (!pressed.current || !blockId || !cited[blockId]) return;
      e.stopImmediatePropagation();
      openRef.current(cited[blockId], blockId);
    };
    window.addEventListener("dissect:flash-block", onChip, true);
    return () => window.removeEventListener("dissect:flash-block", onChip, true);
  }, [cited]);
  return (
    <div
      data-link-conversation
      className="flex flex-col gap-2"
      onClickCapture={() => {
        pressed.current = true;
        setTimeout(() => (pressed.current = false), 0);
      }}
    >
      {turns.map((turn, i) => (
        <div
          key={i}
          data-link-turn={turn.role}
          className={`rounded-xl border px-3 py-2 ${
            turn.role === "user" ? "ml-8 border-sand-300 bg-sand-100" : "border-clay-200 bg-card"
          }`}
        >
          <p className={`text-[11px] font-bold ${turn.role === "user" ? "text-sand-700" : "text-clay-700"}`}>
            {t(turn.role === "user" ? "assistant.you" : "panes.assistant")}
          </p>
          {turn.role === "user" ? (
            <p className="mt-0.5 text-[14px] leading-normal break-words whitespace-pre-wrap text-ink">{turn.content}</p>
          ) : (
            <div className="mt-0.5 break-words text-ink">
              <Markdown>{turn.content}</Markdown>
            </div>
          )}
        </div>
      ))}
      {more && <p className="px-1 text-[12px] text-sand-600">{t("panes.linkConversationMore")}</p>}
    </div>
  );
}

/** An annotation or a note at an end: a kind box with its words, whole, or
    with its conversation as one box per message. */
function EndNote({ note, onOpenBlock }: { note: LinkNote; onOpenBlock: (documentId: string, blockId: string) => void }) {
  const t = useT();
  const kind = note.kind;
  return (
    <div
      data-link-note={note.id}
      className="kind-box"
      style={{ "--kind": kind === "note" ? "var(--sand-500)" : annotationKindColor(kind, note.color) } as React.CSSProperties}
    >
      <div className="kind-box-head" style={{ minHeight: 26, padding: "2px 10px" }}>
        <span className="kind-box-name">
          <span className="kind-box-icon">
            {kind === "note" ? <NotesIcon size={12} /> : <AnnotationKindIcon kind={kind} size={12} />}
          </span>
          {kind === "note" ? t("reader.note") : t(ANNOTATION_KIND_KEY[kind])}
        </span>
      </div>
      {note.text && <p className="px-2.5 py-1.5 text-[12.5px] leading-snug break-words text-ink">{note.text}</p>}
      {note.conversation && (
        <div className="p-2">
          <Conversation conversation={note.conversation} onOpenBlock={onOpenBlock} />
        </div>
      )}
    </div>
  );
}

const END_BUTTON =
  "shrink-0 rounded-full bg-card px-2.5 py-0.5 text-[11px] font-semibold text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

function LinkEnd({
  title,
  quote,
  context,
  blockText,
  notes,
  onOpen,
  onOpenBlock,
  onPick,
  onWhole,
  busy,
}: {
  title: string;
  /** Null: the end is the document as a whole, or a note alone. */
  quote: string | null;
  /** The context line: what the quote is about, under the quote. */
  context?: string | null;
  blockText: string | null;
  notes: LinkNote[];
  onOpen: () => void;
  /** Open the reader at a block a conversation cites. */
  onOpenBlock: (documentId: string, blockId: string) => void;
  /** Open the document so the reader selects the end's quote. Absent: the end does not move here. */
  onPick?: () => void;
  /** Make the end the document as a whole. Absent: it is, or it cannot be. */
  onWhole?: () => void;
  busy: boolean;
}) {
  const t = useT();
  // The end's card: a label that says what the end is made of — the
  // document, an annotation, or a note — then the content from it. An
  // annotation's or a note's own words come first, the passage it quotes
  // under them.
  const linked = linkedNote(notes);
  const source = linkEndSource(notes);
  const color = linkEndColor(source, linked);
  return (
    <div data-link-end={source} className="link-end-card" style={{ "--end": color } as React.CSSProperties}>
      <div className="flex items-center gap-2">
        <LinkEndLabel source={source} color={color} kind={linked?.kind} />
        <span className="flex-1" />
        <button
          onClick={onOpen}
          data-track="graph-link-open"
          data-tip={t("panes.openLinkEnd", { title })}
          className={END_BUTTON}
        >
          {t("panes.linkOpenDocument")}
        </button>
      </div>
      <span className="text-[12px] leading-snug font-semibold break-words text-ink">{title}</span>
      {linked?.text && (
        <p data-link-note={linked.id} className="text-[13px] leading-normal break-words text-ink">
          {linked.text}
        </p>
      )}
      {linked?.conversation && <Conversation conversation={linked.conversation} onOpenBlock={onOpenBlock} />}
      {quote ? (
        <>
          <Passage quote={quote} blockText={blockText} />
          {context && (
            <p data-link-context className="border-t border-sand-200 pt-1 text-[12px] leading-snug break-words text-sand-600">
              {context}
            </p>
          )}
        </>
      ) : (
        !linked && <p className="text-[12px] text-sand-500">{t("panes.linkEndWholeDocument")}</p>
      )}
      {notes
        .filter((note) => note !== linked)
        .map((note) => (
          <EndNote key={note.id} note={note} onOpenBlock={onOpenBlock} />
        ))}
      {(onPick || onWhole) && (
        <div className="flex items-center gap-1.5">
          {onPick && (
            <button onClick={onPick} disabled={busy} data-track="graph-link-pick-quote" className={END_BUTTON}>
              {t("panes.linkPickQuote")}
            </button>
          )}
          {onWhole && (
            <button onClick={onWhole} disabled={busy} data-track="graph-link-whole" className={END_BUTTON}>
              {t("panes.linkEndWholeDocument")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** An open link's title, as a note's title: plain bold words an editor
    types over. Enter or leaving the field saves. `base` is the title the
    link shows now: its own, else its link title. Words equal to `base` are
    not saved, so a link title AI wrote stays AI's until the reader changes it. */
export function LinkTitleField({
  base,
  draft,
  onSave,
  onDraft,
}: {
  base: string;
  /** A recommended link: what was typed before, kept until Accept. */
  draft?: string;
  /** Takes the title when the field is left with other words. */
  onSave?: (title: string) => void;
  /** Takes every change. */
  onDraft?: (title: string) => void;
}) {
  const t = useT();
  const [value, setValue] = useState(draft ?? base);
  return (
    <textarea
      value={value}
      onChange={(e) => {
        setValue(e.target.value);
        onDraft?.(e.target.value);
      }}
      onBlur={() => {
        if (onSave && value.trim() !== base) onSave(value.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      placeholder={t("panes.linkTitle")}
      aria-label={t("panes.linkTitle")}
      maxLength={2000}
      rows={1}
      data-link-title
      style={{ fieldSizing: "content" } as React.CSSProperties}
      className="link-title-field"
    />
  );
}

export function LinkDetail({
  link,
  onOpen,
  edit,
}: {
  link: LinkDetailLink;
  /** Open the reader on this link, in the document of one end, or at a
      block a conversation cites. */
  onOpen: (documentId: string, blockId?: string) => void;
  /** For an editor in the links panel: an end of a link moves (onPick,
      onWhole). Absent: the ends stay. */
  edit?: {
    busy: boolean;
    onPick?: (end: LinkEndName) => void;
    onWhole?: (end: LinkEndName) => void;
  };
}) {
  // A link inside one document keeps a quote at each end.
  const sameDocument = link.fromDocumentId === link.toDocumentId;
  const toWhole = link.toQuotedText === null && !link.toNotes.some((n) => n.linked);
  return (
    <div className="flex flex-col gap-2" data-track-surface="link-detail">
      <LinkEnd
        title={link.fromTitle}
        quote={link.fromWhole ? null : link.quotedText}
        context={link.fromContext}
        blockText={link.fromBlockText}
        notes={link.fromNotes}
        onOpen={() => onOpen(link.fromDocumentId)}
        onOpenBlock={onOpen}
        onPick={edit?.onPick && link.fromWhole ? () => edit.onPick?.("from") : undefined}
        onWhole={edit?.onWhole && !link.fromWhole && !sameDocument ? () => edit.onWhole?.("from") : undefined}
        busy={edit?.busy ?? false}
      />
      <LinkEnd
        title={link.toTitle}
        quote={link.toQuotedText}
        context={link.toContext}
        blockText={link.toBlockText}
        notes={link.toNotes}
        onOpen={() => onOpen(link.toDocumentId)}
        onOpenBlock={onOpen}
        onPick={edit?.onPick && toWhole ? () => edit.onPick?.("to") : undefined}
        onWhole={edit?.onWhole && !toWhole && !sameDocument ? () => edit.onWhole?.("to") : undefined}
        busy={edit?.busy ?? false}
      />
    </div>
  );
}
