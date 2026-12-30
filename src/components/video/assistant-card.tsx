"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useRouter } from "@/lib/held-router";
import { useImeGuard } from "@/lib/ime";
import { useThinking } from "@/components/assistant/thinking-chips";
import { useWeb } from "@/components/assistant/web-chip";
import { SaveAsNote } from "@/components/assistant/save-as-note";
import { QueuedList, queuedKey, type QueuedText } from "@/components/assistant/queued-list";
import { SparkleIcon, StopIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { ReaderInteractions } from "@/components/reader/reader-interactions";
import { setRevealFlag } from "@/components/reader/reveal";
import type { ArticleLayer } from "@/components/video/video-pane";
import { Markdown } from "@/components/markdown";
import { AnswerFold } from "@/components/assistant/answer-fold";
import { StopPill, ThinkingIndicator } from "@/components/thinking";
import { runFormalize } from "@/lib/video/formalize-client";
import { formatTimeRange, type Region } from "@/lib/video/types";
import type { AssistantPlan, FormalizedArticle, FormalizeFormat } from "@/lib/types";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";
import { readChatDraft, useChatDraft, useKeptChat, writeChatDraft } from "@/lib/kept-chat";
import { ClearConversation } from "@/components/assistant/clear-conversation";
import { failureLine, modelFetch } from "@/components/assistant/failure";
import { isOffline } from "@/lib/offline/queue";

// The assistant on the media pane (SPEC.md §11): a chat card under the tool
// bar, document scope — the model reads the whole timed transcript. Facing
// video and audio it carries two skills as suggestion chips: Formalize into an
// article (stores on the attachment, shows under the player as the article
// view) and Formalize into bullet-point notes (PENDING notes with time
// sources). Typed commands go to /api/assistant/act like the reader's chat.
// The conversation is kept for the account per document (lib/kept-chat.ts):
// closing the card, leaving the page, or a reload keeps it; Clear
// conversation removes it. The words typed in the box, and the messages
// queued behind a running answer, are kept in this browser until they are
// sent. A send that fails stores nothing: its message goes back into the
// box, the one failure line shows under it, and the queue waits until the
// next send.

type ChatMessage = { role: "user" | "assistant"; content: string };

export function MediaAssistant({
  notebookId,
  documentId,
  hasTranscript,
  sectionChoices,
  spot,
  captureFrame,
  onArticle,
  onClose,
}: {
  notebookId: string;
  documentId: string;
  hasTranscript: boolean;
  sectionChoices: { id: string; label: string }[];
  /** A formalized article landed: the pane switches to the article view. */
  onArticle: () => void;
  // The circled spot on the player, if one is open: commands carry it — the
  // frame, the time range, the drawn region — so the model sees what the
  // reader circled. The chip's ✕ sends commands without it.
  spot: { startTime: number; endTime: number; region: Region | null } | null;
  captureFrame: (region: Region | null, time: number) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const ime = useImeGuard();
  // Auto, Fast, or Deep Thinking (SPEC.md §7): one choice for every
  // assistant surface, remembered in this browser.
  const thinking = useThinking();
  const web = useWeb();
  const kept = useKeptChat<ChatMessage>(notebookId, `media:${documentId}`);
  const messages = kept.turns;
  const busy = kept.busy;
  const draftKey = `media:${notebookId}:${documentId}`;
  const [input, setInputState] = useState("");
  useChatDraft(draftKey, setInputState);
  function setInput(text: string) {
    setInputState(text);
    writeChatDraft(draftKey, text);
  }
  // Messages sent while an answer runs (SPEC.md §7): they go out in order.
  // Kept in this browser with the box's words, so a reload or the card
  // closed and opened again sends them still.
  const [queue, setQueueState] = useState<QueuedText[]>([]);
  const queueKey = `media-queue:${notebookId}:${documentId}`;
  function setQueue(update: (list: QueuedText[]) => QueuedText[]) {
    setQueueState((list) => {
      const next = update(list);
      writeChatDraft(queueKey, next.length > 0 ? JSON.stringify(next.map((q) => q.content)) : "");
      return next;
    });
  }
  useEffect(() => {
    try {
      const kept = JSON.parse(readChatDraft(queueKey) || "[]") as unknown;
      if (Array.isArray(kept) && kept.length > 0) {
        const list = kept.filter((c): c is string => typeof c === "string" && c.trim() !== "");
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setQueueState(list.map((content) => ({ key: queuedKey(), content })));
      }
    } catch {
      // Nothing kept.
    }
  }, [queueKey]);
  // A failed send holds the queue until the reader sends again.
  const [held, setHeld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The running send() or skill lives with the kept conversation, so Stop
  // works from a card opened again: the reply never lands, but the sent
  // message stays in the transcript.
  const stopSend = kept.stop;
  // A cleared chip stays cleared until a new spot is circled.
  const [spotCleared, setSpotCleared] = useState(false);
  const spotKey = spot ? `${spot.startTime}-${spot.endTime}` : null;
  const [prevSpotKey, setPrevSpotKey] = useState(spotKey);
  if (prevSpotKey !== spotKey) {
    setPrevSpotKey(spotKey);
    setSpotCleared(false);
  }
  const activeSpot = spot && !spotCleared ? spot : null;

  useEffect(() => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages, busy]);

  // Kept, not component state: a reply that lands after the card closed
  // still lands in the conversation.
  const { setTurns } = kept;
  function push(message: ChatMessage) {
    setTurns((m) => [...m, message]);
  }
  /** Take a sent message back out: its answer failed, nothing is stored. */
  function unpush(content: string) {
    setTurns((m) => {
      for (let i = m.length - 1; i >= 0; i--) {
        if (m[i].role === "user" && m[i].content === content) return [...m.slice(0, i), ...m.slice(i + 1)];
      }
      return m;
    });
  }
  /** The one failure line (SPEC.md §7); the technical reason goes to the console. */
  function fail(err: unknown) {
    setError(isOffline() ? t("common.offlineAi") : failureLine(err, t));
  }

  // One skill run: the chip label lands as the reader's turn, the outcome as
  // the assistant's, and the pane refreshes to show what was made.
  async function runSkill(format: FormalizeFormat) {
    if (busy || !hasTranscript) return;
    setError(null);
    const label = t(format === "article" ? "video.skillArticle" : "video.skillNotes");
    push({ role: "user", content: label });
    const controller = kept.begin();
    try {
      const result = await runFormalize(
        {
          documentId,
          notebookId,
          format,
          sectionId: format === "notes" ? sectionChoices[0]?.id : undefined,
        },
        controller.signal,
      );
      push({
        role: "assistant",
        content:
          format === "article"
            ? t("video.articleReady")
            : t("video.notesReady", {
                n: result.noteCount ?? 0,
                section: result.sectionTitle ?? "",
              }),
      });
      router.refresh();
      // The article shows under the player, where the reader is (SPEC.md §11):
      // the view bar switches to it. Open as document opens its own document.
      if (format === "article") onArticle();
    } catch (err) {
      // Stopped, not failed: the skill line stays, no outcome lands.
      if (controller.signal.aborted) return;
      // Failed: the skill line goes, the failure line shows.
      unpush(label);
      fail(err);
    } finally {
      kept.end(controller);
    }
  }

  async function send(queued?: QueuedText) {
    const command = queued ? queued.content : input.trim();
    if (!command) return;
    // While an answer runs the message queues (SPEC.md §7).
    if (busy && !queued) {
      setInput("");
      setQueue((list) => [...list, { key: queuedKey(), content: command }]);
      return;
    }
    if (busy) return;
    const history = messages.slice(-12);
    if (queued) setQueue((list) => list.filter((q) => q.key !== queued.key));
    else {
      setInput("");
      setHeld(false);
    }
    setError(null);
    push({ role: "user", content: command });
    const controller = kept.begin();
    try {
      // The circled spot rides along: frame captured now, at the spot's start.
      let video: { startTime: number; endTime: number; region?: Region; frame?: string } | undefined;
      if (activeSpot) {
        const frame = await captureFrame(activeSpot.region, activeSpot.startTime);
        video = {
          startTime: activeSpot.startTime,
          endTime: activeSpot.endTime,
          region: activeSpot.region ?? undefined,
          frame,
        };
      }
      const res = await modelFetch(
        "/api/assistant/act",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ notebookId, documentId, command, history, video, thinking, web }),
        },
        t,
      );
      const plan = (await res.json().catch(() => null)) as
        | (AssistantPlan & { error?: string })
        | null;
      if (!res.ok || !plan || plan.error) {
        throw new Error(plan?.error ?? t("assistant.failedServer"));
      }
      const reply = plan.reply ?? t("video.assistantNoReply");
      // The media pane executes no plan actions yet; the reply still answers.
      const notice = plan.actions.length > 0 ? `\n\n${t("video.assistantActionsUnsupported")}` : "";
      push({ role: "assistant", content: reply + notice });
    } catch (err) {
      // Stopped, not failed: the sent message stays, no reply lands.
      if (controller.signal.aborted) return;
      // Failed: nothing is stored. The message goes back into the box (before
      // any words typed since), and the queue waits for the next send.
      unpush(command);
      const typed = inputRef.current?.value.trim() ?? "";
      setInput(typed ? `${command} ${typed}` : command);
      setHeld(true);
      fail(err);
    } finally {
      kept.end(controller);
      inputRef.current?.focus();
    }
  }

  // The queue drains one message per finished answer, in order — after a
  // Stop too: a queued message was sent to go out next (SPEC.md §7).
  const queueHead = !busy && !held ? (queue[0] ?? null) : null;
  useEffect(() => {
    if (!queueHead) return;
    // Sent from a task of its own, so the effect settles before the send.
    const id = setTimeout(() => void send(queueHead), 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueHead]);

  const chip =
    "rounded-full border border-line px-3 py-1.5 text-[11.5px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

  return (
    <div className="mt-3 rounded-2xl bg-card p-4 shadow-float">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-clay-800 uppercase">
          <SparkleIcon size={12} />
          {t("video.assistant")}
        </span>
        {messages.length > 0 && (
          <ClearConversation onClear={kept.clear} track="video-assistant-clear" className="ml-auto" />
        )}
        <button
          data-track="video-assistant-close"
          // A turn still in flight keeps running: its reply lands in the kept
          // conversation, and the card shows it when it opens again.
          onClick={onClose}
          aria-label={t("common.close")}
          data-tip={t("common.close")}
          className={`${messages.length > 0 ? "" : "ml-auto "}rounded-full px-1.5 text-sand-500 hover:text-clay-800`}
        >
          ✕
        </button>
      </div>

      {/* The skills: systematic transcript rewrites, one click each. */}
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <button
          onClick={() => void runSkill("article")}
          data-track="video-skill-article"
          disabled={busy || !hasTranscript}
          data-tip={hasTranscript ? t("video.skillArticleTitle") : t("video.skillNeedsTranscript")}
          className={chip}
        >
          {t("video.skillArticle")}
        </button>
        <button
          onClick={() => void runSkill("notes")}
          data-track="video-skill-notes"
          disabled={busy || !hasTranscript}
          data-tip={hasTranscript ? t("video.skillNotesTitle") : t("video.skillNeedsTranscript")}
          className={chip}
        >
          {t("video.skillNotes")}
        </button>
      </div>

      {activeSpot && (
        <div className="mb-2.5 flex items-center">
          <span className="flex items-center gap-1.5 rounded-full bg-clay-100 px-3 py-1 text-[11.5px] font-semibold text-clay-800">
            {t("video.assistantSpotChip", {
              range: formatTimeRange(activeSpot.startTime, activeSpot.endTime),
            })}
            <button
              onClick={() => setSpotCleared(true)}
              data-track="video-spot-clear"
              aria-label={t("video.assistantSpotClear")}
              data-tip={t("video.assistantSpotClear")}
              className="rounded-full px-0.5 text-clay-700 hover:text-clay-900"
            >
              ✕
            </button>
          </span>
        </div>
      )}

      {/* The conversation grows with its replies up to most of the window,
          then scrolls inside. */}
      {messages.length > 0 && (
        <div
          ref={scrollRef}
          className="mb-2.5 flex max-h-[calc(100vh-14rem)] flex-col gap-2.5 overflow-y-auto"
        >
          {messages.map((message, i) =>
            message.role === "user" ? (
              <p
                key={i}
                className="self-end rounded-2xl bg-sand-100 px-3.5 py-2 text-[13px] whitespace-pre-wrap text-sand-800"
              >
                {message.content}
              </p>
            ) : (
              <div key={i} className="text-[13px] leading-relaxed text-sand-800">
                <AnswerFold key={message.content.slice(0, 40)}>
                  <Markdown>{message.content}</Markdown>
                </AnswerFold>
                {/* Save as note (SPEC.md §7): the answer organized into a note. */}
                {!(busy && i === messages.length - 1) && message.content.trim() && (
                  <SaveAsNote
                    notebookId={notebookId}
                    documentId={documentId}
                    origin="act"
                    question={messages[i - 1]?.content ?? ""}
                    answer={message.content}
                    className="mt-1.5 items-end"
                  />
                )}
              </div>
            ),
          )}
          {busy && <ThinkingIndicator className="text-xs" />}
          <QueuedList items={queue} onRemove={(key) => setQueue((list) => list.filter((q) => q.key !== key))} />
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="flex items-end gap-2"
      >
        {/* Enter sends and Shift+Enter starts a new line, as in every
            assistant box (SPEC.md §7); the box grows with its lines. */}
        <textarea
          ref={inputRef}
          autoFocus
          value={input}
          rows={1}
          onChange={(e) => setInput(e.target.value)}
          {...ime.props}
          onKeyDown={(e) => {
            if (!ime.isSendEnter(e)) return;
            e.preventDefault();
            void send();
          }}
          placeholder={t(busy ? "assistant.queuePlaceholder" : "video.assistantPlaceholder")}
          aria-label={t("video.assistant")}
          className="field-sizing-content max-h-32 min-w-0 flex-1 resize-none rounded-2xl bg-sand-100 px-4 py-2 text-[13px] outline-none placeholder:text-sand-500"
        />
        <VoiceTypingButton field={inputRef} track="video-assistant-voice-typing" className="mb-[3.5px] size-8" size={14} />
        {/* While an answer runs the button is Stop, or Queue once a message is
            composed (SPEC.md §7). */}
        <button
          type="submit"
          data-track={busy && input.trim() ? "assistant-queue" : "video-assistant-send"}
          onClick={(e) => {
            if (!busy || input.trim()) return;
            e.preventDefault();
            stopSend();
          }}
          disabled={!busy && input.trim() === ""}
          data-tip={busy ? t(input.trim() ? "assistant.queueTitle" : "video.stopAssistant") : t("reader.sendTitle")}
          aria-label={busy && !input.trim() ? t("video.stopAssistant") : undefined}
          className="mb-[3.5px] rounded-full bg-clay px-4 py-2 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
        >
          {busy ? (input.trim() ? t("assistant.queue") : <StopIcon size={12} />) : t("video.assistantSend")}
        </button>
      </form>
      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
    </div>
  );
}

// The formalized article's actions, for the view bar over it (SPEC.md §11):
// the article is one of the views under the player, and its actions sit on
// the bar that switches views. Open as document opens the article's own
// document in the corpus; Copy takes the markdown out for publishing;
// Regenerate overwrites, like summaries — the same document's blocks rewrite.
// While the rewrite runs, Regenerate reads Stop: a press ends the request and
// the model call, and the article stays as it was.
export function useArticleActions({
  notebookId,
  documentId,
  article,
  canEdit,
}: {
  notebookId: string;
  documentId: string;
  article: FormalizedArticle | null;
  canEdit: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The rewrite on its way: Stop ends it, and so does leaving the document.
  const regenerateAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      regenerateAbort.current?.abort();
      regenerateAbort.current = null;
    },
    [documentId],
  );

  async function regenerate() {
    if (busy) {
      regenerateAbort.current?.abort();
      return;
    }
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    regenerateAbort.current = controller;
    try {
      await runFormalize({ documentId, notebookId, format: "article" }, controller.signal);
      router.refresh();
    } catch (err) {
      // Stopped, not failed: no message.
      if (controller.signal.aborted) return;
      setError(failureLine(err, t));
    } finally {
      if (regenerateAbort.current === controller) regenerateAbort.current = null;
      setBusy(false);
    }
  }

  // Articles stored before they became documents get one on first open —
  // parsed from the stored markdown, no model call.
  async function open() {
    if (!article || opening) return;
    if (article.documentId) {
      // A generated article opens with the first-open reveal (reveal.tsx).
      setRevealFlag(article.documentId);
      router.push(`/n/${notebookId}?doc=${article.documentId}`);
      return;
    }
    setOpening(true);
    setError(null);
    try {
      const result = await api<{ articleDocumentId: string }>(
        `/api/documents/${documentId}/article`,
        "POST",
        { notebookId },
      );
      // A generated article opens with the first-open reveal (reveal.tsx).
      setRevealFlag(result.articleDocumentId);
      router.push(`/n/${notebookId}?doc=${result.articleDocumentId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setOpening(false);
    }
  }

  async function copy() {
    if (!article) return;
    try {
      await navigator.clipboard.writeText(`# ${article.title}\n\n${article.markdown}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError(t("video.copyFailed"));
    }
  }

  const action =
    "rounded-full px-2 py-0.5 text-[11px] font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

  const actions = article ? (
    <>
      {(article.documentId || canEdit) && (
        <button
          onClick={() => void open()}
          data-track="video-article-open"
          disabled={opening}
          className="rounded-full px-2 py-0.5 text-[11px] font-bold text-clay-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
          data-tip={t("video.openArticleTitle")}
        >
          {opening ? t("common.working") : t("video.openArticle")}
        </button>
      )}
      <button
        onClick={() => void copy()}
        data-track="video-article-copy"
        className={action}
        data-tip={t("video.copyMarkdownTitle")}
      >
        {copied ? t("video.copied") : t("video.copyMarkdown")}
      </button>
      {canEdit && (
        <button
          onClick={() => void regenerate()}
          data-track={busy ? "video-article-regenerate-stop" : "video-article-regenerate"}
          className={`flex items-center gap-1.5 ${action}`}
          data-tip={t(busy ? "video.regenerateArticleStopTitle" : "video.regenerateArticleTitle")}
        >
          {busy ? t("common.working") : t("common.regenerate")}
          {busy && <StopPill />}
        </button>
      )}
    </>
  ) : null;

  return { actions, error };
}

// The formalized article's body, under the player when the view bar picks it
// (SPEC.md §11). It renders through the article's own reader layer, in the
// same article form as the transcript, so the selection toolbar, marks,
// links, and edit mode work on it in place.
export function ArticleBody({
  notebookId,
  article,
  layer,
  sectionChoices,
  error,
}: {
  notebookId: string;
  article: FormalizedArticle | null;
  /** The article's own reader layer (SPEC.md §11). Null for an article stored
      before it became a document; that one renders as markdown until Open as
      document gives it one. */
  layer: ArticleLayer | null;
  sectionChoices: { id: string; label: string }[];
  error: string | null;
}) {
  if (!article) return null;
  return (
    <section>
      {layer ? (
        <ReaderInteractions
          embedded
          documentId={layer.documentId}
          notebookId={notebookId}
          sectionChoices={sectionChoices}
          title={layer.title}
          blocks={layer.blocks}
          translationAvailable={false}
          {...layer.reader}
        />
      ) : (
        <div className="mx-auto w-full max-w-[720px]">
          <h3 className="mb-3 text-[26px] font-display text-sand-900">{article.title}</h3>
          <Markdown>{article.markdown}</Markdown>
        </div>
      )}
      {error && <p className="mt-2 px-1 text-xs text-red-500">{error}</p>}
    </section>
  );
}
