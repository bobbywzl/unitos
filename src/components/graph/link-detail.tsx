"use client";

import { useState } from "react";
import { AnnotationKindIcon } from "@/components/annotation-kind-icon";
import { NotesIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { ANNOTATION_KIND_KEY, annotationKindColor } from "@/lib/annotations/kind";
import type { LinkNote } from "@/lib/types";

// An expanded link (SPEC.md §13): what the link is about, then each end —
// the document's title, the passage the quote sits in with the quote lit
// (Whole document when the end is the document), the annotations and notes
// at the end, and a button that opens the reader there. For an editor in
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
  fromBlockText: string | null;
  toBlockText: string | null;
  fromWhole: boolean;
  fromNotes: LinkNote[];
  toNotes: LinkNote[];
  reason: string | null;
};

export type LinkEndName = "from" | "to";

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

/** An annotation or a note at an end: a kind box with its words, whole. */
function EndNote({ note }: { note: LinkNote }) {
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
      <p className="px-2.5 py-1.5 text-[12.5px] leading-snug break-words text-ink">{note.text}</p>
    </div>
  );
}

const END_BUTTON =
  "shrink-0 rounded-full bg-card px-2.5 py-0.5 text-[11px] font-semibold text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

function LinkEnd({
  title,
  quote,
  blockText,
  notes,
  onOpen,
  onPick,
  onWhole,
  busy,
}: {
  title: string;
  /** Null: the end is the document as a whole, or a note alone. */
  quote: string | null;
  blockText: string | null;
  notes: LinkNote[];
  onOpen: () => void;
  /** Open the document so the reader selects the end's quote. Absent: the end does not move here. */
  onPick?: () => void;
  /** Make the end the document as a whole. Absent: it is, or it cannot be. */
  onWhole?: () => void;
  busy: boolean;
}) {
  const t = useT();
  const linked = notes.some((n) => n.linked);
  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-sand-100 p-2.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-[12px] leading-snug font-semibold break-words text-ink">{title}</span>
        <button
          onClick={onOpen}
          data-track="graph-link-open"
          data-tip={t("panes.openLinkEnd", { title })}
          className={END_BUTTON}
        >
          {t("panes.linkOpenDocument")}
        </button>
      </div>
      {quote ? (
        <Passage quote={quote} blockText={blockText} />
      ) : (
        !linked && <p className="text-[12px] text-sand-500">{t("panes.linkEndWholeDocument")}</p>
      )}
      {notes.map((note) => (
        <EndNote key={note.id} note={note} />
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

export function LinkDetail({
  link,
  onOpen,
  edit,
}: {
  link: LinkDetailLink;
  /** Open the reader on this link, in the document of one end. */
  onOpen: (documentId: string) => void;
  /** The links panel, for an editor: the description is typed here and an
      end moves. Absent: the link is read only. */
  edit?: {
    busy: boolean;
    onReason: (reason: string) => void;
    onPick: (end: LinkEndName) => void;
    onWhole: (end: LinkEndName) => void;
  };
}) {
  const t = useT();
  const [reason, setReason] = useState(link.reason ?? "");
  // A link inside one document keeps a quote at each end.
  const sameDocument = link.fromDocumentId === link.toDocumentId;
  const toWhole = link.toQuotedText === null && !link.toNotes.some((n) => n.linked);
  const saveReason = () => {
    if (edit && reason.trim() !== (link.reason ?? "")) edit.onReason(reason.trim());
  };
  return (
    <div className="flex flex-col gap-2" data-track-surface="link-detail">
      {edit && (
        // The description shows whole: the box grows with its words.
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onBlur={saveReason}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          placeholder={t("panes.linkDescription")}
          aria-label={t("panes.linkDescription")}
          maxLength={2000}
          rows={1}
          data-link-description
          style={{ fieldSizing: "content" } as React.CSSProperties}
          className="resize-none rounded-2xl bg-sand-100 px-3 py-1.5 text-[13px] leading-snug outline-none placeholder:text-sand-500 focus:ring-2 focus:ring-clay-300"
        />
      )}
      <LinkEnd
        title={link.fromTitle}
        quote={link.fromWhole ? null : link.quotedText}
        blockText={link.fromBlockText}
        notes={link.fromNotes}
        onOpen={() => onOpen(link.fromDocumentId)}
        onPick={edit && link.fromWhole ? () => edit.onPick("from") : undefined}
        onWhole={edit && !link.fromWhole && !sameDocument ? () => edit.onWhole("from") : undefined}
        busy={edit?.busy ?? false}
      />
      <LinkEnd
        title={link.toTitle}
        quote={link.toQuotedText}
        blockText={link.toBlockText}
        notes={link.toNotes}
        onOpen={() => onOpen(link.toDocumentId)}
        onPick={edit && toWhole ? () => edit.onPick("to") : undefined}
        onWhole={edit && !toWhole && !sameDocument ? () => edit.onWhole("to") : undefined}
        busy={edit?.busy ?? false}
      />
    </div>
  );
}
