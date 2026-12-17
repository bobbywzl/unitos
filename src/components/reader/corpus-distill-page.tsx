"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { splitStreamError } from "@/lib/derive/config";
import { useRouter } from "@/lib/held-router";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { quoteMarkdown } from "@/lib/quote-drag";
import { DISTILL_REGENERATE_MAX, type CorpusDistillation, type CorpusDistillationView } from "@/lib/types";
import { failureLine, modelFetch, noReason } from "@/components/assistant/failure";
import { useCollab } from "@/components/collab/collab-context";
import { AuthorChip } from "@/components/collab/person-badge";
import { ChevronLeftIcon } from "@/components/icons";
import { useLang, useT } from "@/components/lang-provider";
import { deleteWithUndo, resumeDeletes } from "@/lib/deferred-delete";
import { clearExtractDraft, useExtractDraft } from "@/components/reader/extract-draft";
import { ExtractionList } from "@/components/reader/extraction-list";
import { jumpUnlessSelecting as onQuoteClick, SelectionNotes } from "@/components/reader/selection-notes";
import {
  IngestProgress,
  advanceIngestSteps,
  initialIngestSteps,
  type IngestStep,
} from "@/components/reader/ingest-progress";
import { readStaged } from "@/lib/derive/stages";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";

type CorpusQuoteView = CorpusDistillationView["quotes"][number];

// The corpus distilled page (SPEC.md §13): one question, quotes pulled from
// every document in the corpus, each cited to its document. Same shape as the
// document distilled page: ask view lists stored corpus distillations; show
// view renders one. Clicking a quote opens its document; Add to notes lands
// the quote pending. Quotes whose words changed say "Anchor unresolved".
export function CorpusDistillPage({
  notebookId,
  activeDocumentId,
  distillations,
  shownId,
  sectionChoices,
  onClose,
}: {
  notebookId: string;
  activeDocumentId: string | null;
  distillations: CorpusDistillationView[];
  shownId: string | null; // null = ask view
  sectionChoices: { id: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const t = useT();
  const lang = useLang();
  const ime = useImeGuard();
  const { canEdit } = useCollab();
  const dateLocale = lang === "zh" ? "zh-CN" : undefined;
  // The question box keeps a draft per project until its extraction lands
  // (extract-draft.ts).
  const draftScope = `project:${notebookId}`;
  const draft = useExtractDraft(draftScope);
  const question = draft.text;
  const [currentId, setCurrentId] = useState<string | null>(shownId);
  const [running, setRunning] = useState<{ question: string; steps: IngestStep[]; startedAt: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [local, setLocal] = useState<CorpusDistillationView[]>([]);
  // Deleted or replaced: gone from the list at once, before the page reloads.
  // A delete still pending from before a reload stays hidden and goes again.
  const [gone, setGone] = useState<Set<string>>(() => new Set(resumeDeletes((u) => u === `/api/notebooks/${notebookId}`)));
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape that dismisses a pinyin candidate list stays the IME's.
      if (isImeKey(e)) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      abortRef.current?.abort();
    };
  }, [onClose]);

  const all = [...local.filter((d) => !distillations.some((p) => p.id === d.id)), ...distillations].filter(
    (d) => !gone.has(d.id),
  );
  const shown = currentId ? (all.find((d) => d.id === currentId) ?? null) : null;

  // replaceId: the extraction this run regenerates — it goes once the new one
  // is stored (SPEC.md §4).
  async function run(q: string, replaceId?: string) {
    const trimmed = q.trim();
    if (!trimmed || running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    draft.flush();
    setRunning({ question: trimmed, steps: initialIngestSteps("extractProject"), startedAt: Date.now() });
    setError(null);
    setCurrentId(null);
    try {
      // A dropped connection or a server failure reads as the plain line;
      // the status and the server's text go to the console (failure.ts).
      const res = await modelFetch(
        "/api/derive",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ type: "DISTILL", scope: "corpus", notebookId, question: trimmed, replaceId, progress: true }),
        },
        t,
      );
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? noReason(res, t));
      }
      // Heartbeat spaces while the model works, with the run's stages
      // between them (lib/derive/stages.ts); the payload is the trailer —
      // the distillation JSON, or the in-band error.
      const raw = await readStaged(res, (stage) =>
        setRunning((run) => (run ? { ...run, steps: advanceIngestSteps(run.steps, stage) } : run)),
      );
      const { text, error: streamError } = splitStreamError(raw);
      if (streamError) throw new Error(streamError);
      let payload: { distillation?: CorpusDistillation } | null = null;
      try {
        payload = JSON.parse(text.trim()) as { distillation?: CorpusDistillation };
      } catch {
        payload = null;
      }
      if (!payload?.distillation) throw new Error(t("reader.distillUnfinished"));
      if (controller.signal.aborted) return;
      const fresh: CorpusDistillationView = {
        ...payload.distillation,
        quotes: payload.distillation.quotes.map((quote) => ({
          ...quote,
          orphaned: false,
          documentTitle: "",
        })),
      };
      setLocal((prev) => [fresh, ...prev]);
      setCurrentId(fresh.id);
      // The question landed: its draft in the box goes.
      clearExtractDraft(draftScope, trimmed);
      // The route dropped the replaced extraction with the new one's arrival.
      if (replaceId) setGone((prev) => new Set(prev).add(replaceId));
      router.refresh();
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(failureLine(err, t));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setRunning(null);
    }
  }

  function remove(id: string) {
    removeMany([id]);
  }

  // The selected extractions go in one call (SPEC.md §13), with no ask: they
  // leave the page at once, the pill offers Undo, and the PATCH waits for
  // the pill to go (lib/deferred-delete.ts).
  function removeMany(ids: string[]) {
    if (ids.length === 0) return;
    const setGoneIds = (isGone: boolean) =>
      setGone((prev) => {
        const next = new Set(prev);
        for (const id of ids) {
          if (isGone) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    deleteWithUndo({
      url: `/api/notebooks/${notebookId}`,
      body: { removeDistillationIds: ids },
      ids,
      message:
        ids.length === 1 ? t("reader.extractionDeleted") : t("reader.extractionsDeleted", { n: ids.length }),
      gone: () => {
        setGoneIds(true);
        if (currentId && ids.includes(currentId)) setCurrentId(null);
      },
      back: () => setGoneIds(false),
      failed: () => setError(t("common.notSaved")),
    });
  }

  // Clicking a quote opens its document; the same document just closes the page.
  function jump(quote: CorpusQuoteView) {
    if (quote.documentId !== activeDocumentId) {
      router.push(`/n/${notebookId}?doc=${quote.documentId}`);
    }
    onClose();
  }

  async function addNote(distillation: CorpusDistillationView, quote: CorpusQuoteView, key: string) {
    if (savingKey !== null || saved.has(key) || sectionChoices.length === 0) return;
    setSavingKey(key);
    try {
      await api("/api/notes", "POST", {
        sectionId: sectionChoices[0].id,
        // The quote shows in the note as Add to notes writes it, the
        // caption under it.
        content: `${quoteMarkdown(quote.quotedText)}\n\n${quote.caption}`,
        origin: "distill",
        source: {
          documentId: quote.documentId,
          blockId: quote.blockId,
          startOffset: quote.start,
          endOffset: quote.end,
          quotedText: quote.quotedText,
          prefix: quote.prefix,
          suffix: quote.suffix,
        },
      });
      setSaved((prev) => new Set(prev).add(key));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setSavingKey(null);
    }
  }

  // Text highlighted on this page lands as a pending note, anchored to the
  // quote it was highlighted inside when there is one (SPEC.md §6).
  async function addSelectionNote(text: string, quoteKey: string | null): Promise<boolean> {
    if (sectionChoices.length === 0) return false;
    const quote = shown && quoteKey ? (shown.quotes[Number(quoteKey.split(":")[1])] ?? null) : null;
    try {
      await api("/api/notes", "POST", {
        sectionId: sectionChoices[0].id,
        content: text,
        origin: "distill",
        ...(quote && !quote.orphaned
          ? {
              source: {
                documentId: quote.documentId,
                blockId: quote.blockId,
                startOffset: quote.start,
                endOffset: quote.end,
                quotedText: quote.quotedText,
                prefix: quote.prefix,
                suffix: quote.suffix,
              },
            }
          : {}),
      });
      router.refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
      return false;
    }
  }

  return (
    <div
      ref={surfaceRef}
      data-selection-popover
      data-track-surface="tray"
      className="content-in fixed inset-0 z-50 overflow-y-auto bg-paper"
    >
      <SelectionNotes
        surface={surfaceRef}
        canAdd={canEdit && sectionChoices.length > 0}
        hint={
          sectionChoices.length === 0
            ? t("reader.addSectionFirst")
            : t("reader.addPendingNote", { section: sectionChoices[0].label })
        }
        onAdd={addSelectionNote}
      />
      <div className="mx-auto max-w-2xl px-8 py-8">
        <div className="mb-6 flex items-center gap-2">
          {shown && !running ? (
            <button
              onClick={() => setCurrentId(null)}
              data-track="distill-corpus-back"
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800"
            >
              <ChevronLeftIcon size={14} />
              {t("panes.distillCorpus")}
            </button>
          ) : (
            <span className="font-display text-[18px]">{t("panes.distillCorpus")}</span>
          )}
          <span className="ml-auto flex items-center gap-3">
            {shown && !running && canEdit && (
              <button
                onClick={() => void run(shown.question, shown.id)}
                data-track="distill-corpus-regenerate"
                disabled={(shown.regenerations ?? 0) >= DISTILL_REGENERATE_MAX}
                className="text-xs font-semibold text-sand-600 pointer-coarse:py-2.5 hover:text-clay-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-sand-600"
                data-tip={
                  (shown.regenerations ?? 0) >= DISTILL_REGENERATE_MAX
                    ? t("panes.distillAgainLimit", { n: DISTILL_REGENERATE_MAX })
                    : t("panes.distillAgainTitle", {
                        left: DISTILL_REGENERATE_MAX - (shown.regenerations ?? 0),
                      })
                }
              >
                {t("common.regenerate")}
              </button>
            )}
            {shown && !running && canEdit && (
              <button
                onClick={() => remove(shown.id)}
                data-track="distill-corpus-delete"
                className="text-xs font-semibold text-red-500 hover:text-red-700 pointer-coarse:py-2.5"
                data-tip={t("panes.deleteDistillation")}
              >
                {t("common.delete")}
              </button>
            )}
            <button
              onClick={onClose}
              data-track="distill-corpus-close"
              aria-label={t("common.close")}
              data-tip={t("common.close")}
              className="flex size-8 pointer-coarse:size-9 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-700"
            >
              ✕
            </button>
          </span>
        </div>

        {running ? (
          <div>
            <h1 className="font-display text-[26px] leading-snug text-ink">{running.question}</h1>
            <div className="mt-5">
              <IngestProgress
                inline
                fileLabel=""
                steps={running.steps}
                startedAt={running.startedAt}
                onStop={() => abortRef.current?.abort()}
              />
            </div>
          </div>
        ) : shown ? (
          <div>
            <h1 className="font-display text-[26px] leading-snug text-ink">{shown.question}</h1>
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-sand-500">
              {t(shown.quotes.length === 1 ? "panes.quoteCount1" : "panes.quoteCountN", {
                n: shown.quotes.length,
              })}{" "}
              · {new Date(shown.createdAt).toLocaleDateString(dateLocale)}
              <AuthorChip createdById={shown.createdById} />
            </p>
            <div className="mt-5 flex flex-col gap-3">
              {shown.quotes.map((quote, i) => {
                const key = `${shown.id}:${i}`;
                return (
                  <div key={key} data-quote-key={key} className="rounded-2xl bg-card p-4 shadow-soft">
                    {quote.documentTitle && (
                      <span className="mb-2 inline-block max-w-full truncate rounded-full bg-clay-100 px-2.5 py-0.5 text-[11px] font-semibold text-clay-800">
                        {quote.documentTitle}
                      </span>
                    )}
                    {quote.orphaned ? (
                      <blockquote className="border-l-2 border-sand-300 pl-3 text-[14px] leading-relaxed text-sand-600">
                        “{quote.quotedText}”
                      </blockquote>
                    ) : (
                      <button
                        onClick={(e) => onQuoteClick(e, () => jump(quote))}
                        data-track="distill-corpus-jump"
                        data-tip={t("panes.jumpToPassage")}
                        className="group block w-full cursor-text text-left select-text"
                      >
                        <blockquote className="border-l-2 border-clay-300 pl-3 text-[14px] leading-relaxed text-sand-800 group-hover:border-clay-500 group-hover:text-ink">
                          “{quote.quotedText}”
                        </blockquote>
                      </button>
                    )}
                    <p className="mt-2 text-[12.5px] leading-relaxed text-sand-600">{quote.caption}</p>
                    <div className="mt-2.5 flex items-center gap-3">
                      {quote.orphaned && (
                        <span className="text-[11px] font-medium text-amber-700">
                          {t("panes.anchorUnresolvedChanged")}
                        </span>
                      )}
                      {saved.has(key) ? (
                        <span className="text-[11.5px] font-semibold text-sage-700">
                          {t("panes.addedPendingInNotes")}
                        </span>
                      ) : (
                        canEdit && (
                          <button
                            onClick={() => void addNote(shown, quote, key)}
                            data-track="distill-corpus-add-to-notes"
                            data-tip={
                              sectionChoices.length === 0
                                ? t("reader.addSectionFirst")
                                : t("reader.addPendingNote", { section: sectionChoices[0].label })
                            }
                            disabled={savingKey !== null || sectionChoices.length === 0}
                            className="rounded-full border border-line px-3 py-1 text-[11.5px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
                          >
                            {savingKey === key ? t("panes.adding") : t("panes.addToNotes")}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div>
            <form
              className={canEdit ? "" : "hidden"}
              onSubmit={(e) => {
                e.preventDefault();
                if (question.trim()) void run(question);
              }}
            >
              <textarea
                autoFocus
                value={question}
                onChange={(e) => draft.change(e.target.value)}
                {...ime.props}
                onKeyDown={(e) => {
                  if (!ime.isSendEnter(e)) return;
                  e.preventDefault();
                  if (question.trim()) void run(question);
                }}
                placeholder={t("panes.corpusAskPlaceholder")}
                rows={2}
                className="field-sizing-content max-h-72 min-h-[calc(2lh+2rem)] w-full resize-none rounded-2xl bg-card p-4 font-display text-[20px] leading-snug shadow-soft outline-none placeholder:text-sand-400"
              />
              <p className="mt-2 text-xs text-sand-500">{t("panes.corpusAskHint")}</p>
              {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
              <div className="mt-3 flex items-center gap-1.5">
                <button
                  type="submit"
                  data-track="distill-corpus-run"
                  disabled={!question.trim()}
                  className="rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
                >
                  {t("panes.distill")}
                </button>
                <VoiceTypingButton track="distill-corpus-voice-typing" />
              </div>
            </form>

            {all.length > 0 && (
              <ExtractionList
                rows={all.map((d) => ({
                  id: d.id,
                  question: d.question,
                  quoteCount: d.quotes.length,
                  createdAt: d.createdAt,
                  createdById: d.createdById,
                }))}
                canEdit={canEdit}
                openTrack="distill-corpus-open"
                onOpen={setCurrentId}
                onDelete={(id) => remove(id)}
                onDeleteMany={(ids) => removeMany(ids)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
