"use client";

import { useEffect, useRef, useState } from "react";
import type { NoteAssistantAnswer } from "@/app/api/notes/[noteId]/assistant/route";
import { api } from "@/lib/api";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { splitNote } from "@/lib/note-title";
import { quotesOf } from "@/lib/notes/quote-sources";
import { failureLine } from "@/components/assistant/failure";
import { ACCEPT_CLASS, REJECT_CLASS, SEND_CLASS } from "@/components/assistant/decision-classes";
import { useThinking } from "@/components/assistant/thinking-chips";
import { useWeb } from "@/components/assistant/web-chip";
import { QuoteChip, quoteMessage } from "@/components/assistant/answer-tools";
import { SparkleIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { Markdown } from "@/components/markdown";
import { AnswerFold } from "@/components/assistant/answer-fold";
import { ThinkingIndicator } from "@/components/thinking";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";
import { ClearConversation } from "@/components/assistant/clear-conversation";
import { readChatDraft, useKeptChat, writeChatDraft, type KeptTurn } from "@/lib/kept-chat";
import type { QuoteDrag } from "@/lib/quote-drag";

// The note's assistant (SPEC.md §6): a panel docked at the bottom of an open
// note, the way Gemini sits at the bottom of a Google Doc — a sparkle and a
// close at its head, the conversation above, and one box: "Describe any
// changes you want to make…". A message is a question about the note or a
// change to make to it (`POST /api/notes/[noteId]/assistant`); the answer
// reads the note as the editor holds it, its document whole, the words the
// reader selected in the reader (the quote chip over the box), the reader's
// other notes with their documents, and the project's other documents
// through the project lookup, as the sidebar assistant does. A change comes back as the note as it should read,
// shown under the reply with Apply and Discard. Apply puts it into the
// editor's draft, which saves like any edit, and makes each new quote of
// the change a source of the note, as a quote dropped into it; Undo puts the draft back while
// the note still reads as the change left it (after that the row reads
// Accepted alone), and Cancel on the note restores what it said before the
// editor opened. The panel never writes to the note itself.
//
// The panel shows under every open note; ✕ folds it to one Assistant chip,
// a press opens it, and the choice is remembered in this browser. The words typed in the box are kept in this browser until they
// are sent, so a reload never loses them, and a note with words waiting in
// the box opens with the panel open. The hint under the head shows while
// the box is empty and has the caret.
// The conversation is kept for the account per note (lib/kept-chat.ts):
// closing the note, leaving the page, or a reload keeps it; Clear
// conversation removes it.
const OPEN_KEY = "unitos-note-assistant";
// The plain key the box's words were kept under before they named the account.
const DRAFT_KEY = "unitos-note-assistant-draft:";

// The change an answer proposes, and what became of it.
type Proposal = {
  content: string;
  warnings: string[];
  state: "open" | "applied" | "discarded";
  before?: string;
  // The change's new quotes, each with its place in its document.
  quotes?: QuoteDrag[];
};
type Turn = KeptTurn & { data?: { proposal?: Proposal } };

function readOpen(): boolean {
  try {
    // Open until the reader folds it: a browser that never chose shows it.
    return localStorage.getItem(OPEN_KEY) !== "closed";
  } catch {
    return true;
  }
}

function writeOpen(open: boolean) {
  try {
    localStorage.setItem(OPEN_KEY, open ? "open" : "closed");
  } catch {
    // A blocked store only loses the memory of the choice.
  }
}

// The box's typed words are kept under the account (lib/kept-chat.ts). Words
// kept before that under the plain key name no account: they move to the
// account that opens the note and show in its box (CLAUDE.md rule zero 6).
function readTyped(noteId: string): string {
  const key = `note:${noteId}`;
  const typed = readChatDraft(key);
  let old: string | null = null;
  try {
    old = localStorage.getItem(DRAFT_KEY + noteId);
  } catch {
    return typed;
  }
  if (!old) return typed;
  const moved = !typed.trim() || typed === old ? old : `${typed}\n\n${old}`;
  writeChatDraft(key, moved);
  if (readChatDraft(key) !== moved) return moved;
  try {
    localStorage.removeItem(DRAFT_KEY + noteId);
  } catch {
    // The old copy stays; it moves again on the next open.
  }
  return moved;
}

function writeTyped(noteId: string, text: string) {
  writeChatDraft(`note:${noteId}`, text);
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
/** The note still reads as the change left it (spacing aside). */
const readsAs = (draft: string, content: string) =>
  draft.replace(/\s+/g, " ").trim() === content.replace(/\s+/g, " ").trim();

/** How many of the note's quotes the change takes out. */
function quotesLost(before: string, after: string): number {
  const kept = new Set(quotesOf(after).map(normalize));
  return quotesOf(before).filter((q) => normalize(q).length >= 8 && !kept.has(normalize(q))).length;
}

// The words the reader selected in the reader, kept while the caret is in
// the box: a press in the box takes the browser's selection away, and the
// message still carries the words. A press in the reader that selects
// nothing drops them. A selection in a note is the note's (data-anchor-skip).
const MAX_SELECTION = 8000;
type ReaderSelection = { text: string; documentId: string | undefined };

function useReaderSelection(on: boolean): [ReaderSelection | null, () => void] {
  const [selection, setSelection] = useState<ReaderSelection | null>(null);
  useEffect(() => {
    if (!on) return;
    const onSelection = () => {
      const sel = document.getSelection();
      const node = sel?.anchorNode;
      if (!sel || !node) return;
      const el = node instanceof Element ? node : node.parentElement;
      if (!el?.closest("[data-reader-root]") || el.closest("[data-anchor-skip], [data-note-id], [data-note-assistant]")) return;
      const text = sel.toString().trim();
      setSelection(
        text
          ? {
              text: text.slice(0, MAX_SELECTION),
              documentId: new URLSearchParams(window.location.search).get("doc") ?? undefined,
            }
          : null,
      );
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, [on]);
  return [selection, () => setSelection(null)];
}

export function NoteAssistant({
  notebookId,
  noteId,
  draft,
  onApply,
  className = "",
}: {
  notebookId: string;
  noteId: string;
  /** The note as the editor holds it: title line and body. */
  draft: string;
  /** Put this content into the editor's draft; `quotes` are the change's
      new quotes, each to become a source of the note. */
  onApply: (content: string, quotes?: QuoteDrag[]) => void;
  className?: string;
}) {
  const t = useT();
  const ime = useImeGuard();
  const thinking = useThinking();
  const web = useWeb();
  const [open, setOpen] = useState(false);
  const [selection, dropSelection] = useReaderSelection(open);
  const kept = useKeptChat<Turn>(notebookId, `note:${noteId}`);
  const { turns, setTurns, busy } = kept;
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // The browser's memory after the first render, so the server's render and
  // the first client render agree.
  useEffect(() => {
    const typed = readTyped(noteId);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(readOpen() || typed.trim().length > 0);
    setInput(typed);
  }, [noteId]);

  // Back online: the offline line goes, as the header's offline pill does.
  useEffect(() => {
    const offline = t("common.offlineAi");
    const onOnline = () => setError((line) => (line === offline ? null : line));
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [t]);

  // The newest turn in view: the conversation scrolls to its end, and the
  // panel into the tray's view when the card runs past it.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (turns.length > 0) sectionRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns, busy]);

  function toggle(next: boolean) {
    setOpen(next);
    writeOpen(next);
    if (next) requestAnimationFrame(() => inputRef.current?.focus());
  }

  function type(text: string) {
    setInput(text);
    writeTyped(noteId, text);
  }

  async function send() {
    const message = input.trim();
    if (!message || busy) return;
    const quoted = selection;
    setError(null);
    const history = turns.map((turn) => ({
      role: turn.role,
      content:
        turn.role === "assistant" && turn.data?.proposal
          ? `${turn.content}\n\n(The note as proposed:)\n${turn.data.proposal.content}`
          : turn.content,
    }));
    // The turn shows the quote over the words, as the panel's does.
    const shown = quoted ? quoteMessage(quoted.text, message) : message;
    setTurns((prev) => [...prev, { role: "user", content: shown }]);
    dropSelection();
    // The document open in the reader (?doc=): the note's own document wins
    // on the server.
    const documentId = quoted?.documentId ?? new URLSearchParams(window.location.search).get("doc") ?? undefined;
    // The box empties now; the browser's draft holds the words until the
    // answer lands, and a failure puts them back in the box.
    setInput("");
    const controller = kept.begin();
    try {
      const answer = await api<NoteAssistantAnswer>(
        `/api/notes/${noteId}/assistant`,
        "POST",
        { message, draft, history, documentId, selection: quoted?.text, thinking, web },
        { signal: controller.signal },
      );
      // Answered: the draft holds what the box holds now.
      writeTyped(noteId, inputRef.current?.value ?? "");
      setTurns((prev) => [
        ...prev,
        {
          role: "assistant",
          content: answer.reply,
          ...(answer.content !== null
            ? {
                data: {
                  proposal: {
                    content: answer.content,
                    warnings: answer.warnings,
                    state: "open" as const,
                    ...(answer.quotes?.length ? { quotes: answer.quotes } : {}),
                  },
                },
              }
            : {}),
        },
      ]);
      if (answer.content === null && answer.warnings.length > 0) setError(answer.warnings.join(" "));
    } catch (err) {
      // Nothing was answered: the message goes back into the box, after
      // whatever was typed since.
      setTurns((prev) => (prev[prev.length - 1]?.content === shown ? prev.slice(0, -1) : prev));
      const now = inputRef.current?.value ?? "";
      type(now.trim() ? `${now}\n\n${message}` : message);
      if (!controller.signal.aborted) setError(failureLine(err, t));
    } finally {
      kept.end(controller);
    }
  }

  const stop = kept.stop;

  function settle(index: number, state: "applied" | "discarded" | "open") {
    const turn = turns[index];
    const proposal = turn?.role === "assistant" ? turn.data?.proposal : undefined;
    if (!proposal) return;
    let next: typeof proposal;
    if (state === "applied") {
      // The quotes go once: an Undo and a second Accept attach none again.
      onApply(proposal.content, proposal.quotes);
      next = { ...proposal, state, before: draft, quotes: undefined };
    } else {
      // Undo: the draft as it stood before Apply — only while the note still
      // reads as the change left it, so Undo never takes out words written
      // after the change (CLAUDE.md rule zero 1).
      if (state === "open") {
        if (!readsAs(draft, proposal.content)) return;
        if (proposal.before !== undefined) onApply(proposal.before);
      }
      next = { ...proposal, state, before: undefined };
    }
    setTurns((prev) =>
      prev.map((t, i) => (i === index && t.role === "assistant" ? { ...t, data: { ...t.data, proposal: next } } : t)),
    );
  }

  if (!open) {
    return (
      <div className={`flex shrink-0 justify-end ${className}`}>
        <button
          type="button"
          data-no-drag
          onClick={() => toggle(true)}
          data-track="note-assistant-open"
          data-tip={t("assistant.noteAssistantTitle")}
          className="flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1 text-xs font-semibold text-sand-700 shadow-soft hover:text-clay-800"
        >
          <SparkleIcon size={13} className="text-[var(--kind-assistant)]" />
          {t("assistant.noteAssistant")}
        </button>
      </div>
    );
  }

  const canSend = input.trim().length > 0 && !busy;
  return (
    <section
      ref={sectionRef}
      data-no-drag
      data-note-assistant=""
      aria-label={t("assistant.noteAssistant")}
      className={`flex max-h-[min(55vh,460px)] min-h-0 min-w-0 max-w-full pointer-coarse:max-h-[min(55vh,460px,calc(var(--note-edit-limit,100vh)*0.55))] shrink-0 flex-col rounded-2xl border border-[color-mix(in_srgb,var(--kind-assistant)_28%,transparent)] bg-card shadow-soft ${className}`}
    >
      <div className="flex items-center gap-2 px-3 pt-2">
        <SparkleIcon size={16} className="text-[var(--kind-assistant)]" />
        <span className="sr-only">{t("assistant.noteAssistant")}</span>
        <span className="ml-auto" />
        {turns.length > 0 && !busy && <ClearConversation onClear={kept.clear} track="note-assistant-clear" />}
        <button
          type="button"
          onClick={() => toggle(false)}
          data-track="note-assistant-close"
          aria-label={t("assistant.noteAssistantClose")}
          data-tip={t("assistant.noteAssistantClose")}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-sm text-sand-500 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:size-9"
        >
          ✕
        </button>
      </div>

      {(turns.length > 0 || busy) && (
        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 pt-1 pb-2 text-[13px]">
          {turns.map((turn, i) =>
            turn.role === "user" ? (
              <p
                key={i}
                className="ml-8 self-end rounded-2xl bg-clay-100 px-3 py-1.5 whitespace-pre-wrap text-clay-800"
              >
                {turn.content}
              </p>
            ) : (
              <div key={i} className="flex flex-col gap-2 text-sand-800">
                {turn.content && (
                  <AnswerFold key={turn.content.slice(0, 40)}>
                    <Markdown>{turn.content}</Markdown>
                  </AnswerFold>
                )}
                {turn.data?.proposal && (
                  <ProposalCard
                    proposal={turn.data.proposal}
                    lost={quotesLost(turn.data.proposal.before ?? draft, turn.data.proposal.content)}
                    onApply={() => settle(i, "applied")}
                    onDiscard={() => settle(i, "discarded")}
                    onUndo={readsAs(draft, turn.data.proposal.content) ? () => settle(i, "open") : null}
                  />
                )}
              </div>
            ),
          )}
          {busy && <ThinkingIndicator className="text-xs" onStop={stop} />}
        </div>
      )}

      {selection && <QuoteChip quote={selection.text} onClear={dropSelection} className="mx-3 mt-1" />}
      <div className="flex items-end gap-2 border-t border-line px-3 py-2">
        <textarea
          ref={inputRef}
          value={input}
          rows={1}
          onChange={(e) => type(e.target.value)}
          {...ime.props}
          onKeyDown={(e) => {
            if (ime.isImeEnter(e) || isImeKey(e)) return;
            // The note editor's own keys stay the note's: Enter sends here.
            e.stopPropagation();
            if (ime.isSendEnter(e)) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={t("assistant.noteAssistantPlaceholder")}
          className="max-h-32 min-h-[34px] flex-1 resize-none bg-transparent py-1.5 text-[13.5px] text-ink outline-none placeholder:text-sand-500 [field-sizing:content]"
        />
        <VoiceTypingButton field={inputRef} track="note-assistant-voice-typing" className="mb-0.5 size-8" size={14} />
        <button
          type="button"
          onClick={() => void send()}
          disabled={!canSend}
          data-track="note-assistant-send"
          data-tip={t("reader.sendTitle")}
          // The card's Send (reader-interactions.tsx): one size and color.
          className={`mb-1 shrink-0 ${SEND_CLASS}`}
        >
          {t("assistant.send")}
        </button>
      </div>
      {/* Why the message did not go, under the box that sent it; its words
          are still in the box (SPEC.md §7). */}
      {error && (
        <p role="alert" className="-mt-1 px-3.5 pb-2 text-[12px] font-medium text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}

function ProposalCard({
  proposal,
  lost,
  onApply,
  onDiscard,
  onUndo,
}: {
  proposal: Proposal;
  lost: number;
  onApply: () => void;
  onDiscard: () => void;
  /** Null once the note moved on from the change: the row reads Accepted alone. */
  onUndo: (() => void) | null;
}) {
  const t = useT();
  const shown = splitNote(proposal.content);
  return (
    <div className="shrink-0 rounded-xl border border-line bg-paper/60">
      <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-[11px] font-bold tracking-[0.06em] text-sand-500 uppercase">
        {t("assistant.noteAssistantChange")}
      </div>
      {/* The note as it will read: its title row, then its body, the way
          the note card draws them. */}
      <div className={`note-body px-3 py-2 ${proposal.state === "discarded" ? "opacity-50" : ""}`}>
        {shown.title && <h3 className="note-title mb-1">{shown.title}</h3>}
        {shown.body.trim() !== "" && <Markdown breaks>{shown.body}</Markdown>}
      </div>
      {(proposal.warnings.length > 0 || (lost > 0 && proposal.state === "open")) && (
        <ul className="mx-3 mb-2 flex flex-col gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5">
          {lost > 0 && proposal.state === "open" && (
            <li className="text-[11.5px] font-medium text-amber-700 dark:text-amber-400">
              ⚠ {t("assistant.noteAssistantQuotesLost", { n: String(lost), s: lost === 1 ? "" : "s" })}
            </li>
          )}
          {proposal.warnings.map((w, j) => (
            <li key={j} className="text-[11.5px] font-medium text-amber-700 dark:text-amber-400">
              ⚠ {w}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 px-3 pb-2">
        {proposal.state === "open" && (
          <>
            <button
              type="button"
              onClick={onApply}
              data-track="note-assistant-apply"
              className={ACCEPT_CLASS}
            >
              {t("common.accept")}
            </button>
            <button
              type="button"
              onClick={onDiscard}
              data-track="note-assistant-discard"
              className={REJECT_CLASS}
            >
              {t("common.reject")}
            </button>
          </>
        )}
        {proposal.state === "applied" && (
          <>
            <span className="text-[11.5px] text-sage-700">{t("assistant.noteAssistantApplied")}</span>
            {onUndo && (
              <button
                type="button"
                onClick={onUndo}
                data-track="note-assistant-undo"
                className={REJECT_CLASS}
              >
                {t("assistant.noteAssistantUndo")}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
