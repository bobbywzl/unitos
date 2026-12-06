"use client";

import { useEffect, useRef, useState } from "react";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { DISTILL_REGENERATE_MAX, type DistillationView } from "@/lib/types";
import { useCollab } from "@/components/collab/collab-context";
import { AuthorChip } from "@/components/collab/person-badge";
import { useExtractDraft } from "@/components/reader/extract-draft";
import { ExtractionList } from "@/components/reader/extraction-list";
import { ChevronLeftIcon, TrashIcon } from "@/components/icons";
import { DELETE_BUTTON_CLASS } from "@/components/reader/card-more";
import { useLang, useT } from "@/components/lang-provider";
import { jumpUnlessSelecting as jump, SelectionNotes } from "@/components/reader/selection-notes";
import { IngestProgress, type IngestStep } from "@/components/reader/ingest-progress";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";

type DistillQuoteView = DistillationView["quotes"][number];

// The distilled page: a full-pane overlay over the article (SPEC.md §4, §6).
// Ask view takes the question and lists stored distillations; show view renders
// one distillation — the question large, the quotes under it, each with its
// caption. Clicking a quote jumps the reader to it; Add to notes lands it
// pending. Quotes whose words changed say "Anchor unresolved", never silently
// point at the wrong words (SPEC.md §5).
export function DistillPage({
  documentId,
  distillations,
  shownId,
  running,
  error,
  canAddNotes,
  addNoteHint,
  onRun,
  onCancel,
  onOpen,
  onAsk,
  onClose,
  onDelete,
  onDeleteMany,
  onJump,
  onAddNote,
  onAddSelection,
}: {
  documentId: string; // the question box's draft is kept per document
  distillations: DistillationView[];
  shownId: string | null; // null = ask view
  // The running extraction: its question, and the progress card's steps
  // and start (SPEC.md §6).
  running: { question: string; steps: IngestStep[]; startedAt: number } | null;
  error: string | null;
  canAddNotes: boolean;
  addNoteHint: string; // title for the Add to notes button
  onRun: (question: string, replaceId?: string) => void; // replaceId: regenerate that extraction
  onCancel: () => void; // abort the running scan; the ask view keeps the question
  onOpen: (id: string) => void;
  onAsk: () => void;
  onClose: () => void;
  onDelete: (id: string) => void;
  onDeleteMany: (ids: string[]) => void; // the selected extractions, in one call
  onJump: (quote: DistillQuoteView) => void;
  onAddNote: (distillation: DistillationView, quote: DistillQuoteView) => Promise<boolean>;
  /** Text highlighted on this page: it lands as a pending note, anchored to
      the quote it was highlighted inside when there is one (SPEC.md §6). */
  onAddSelection: (text: string, quote: DistillQuoteView | null) => Promise<boolean>;
}) {
  const t = useT();
  const { canEdit } = useCollab();
  const lang = useLang();
  const ime = useImeGuard();
  // Dates follow the app language; English keeps the browser default.
  const dateLocale = lang === "zh" ? "zh-CN" : undefined;
  const surfaceRef = useRef<HTMLDivElement>(null);
  // The question box keeps a draft per document until its extraction lands
  // (extract-draft.ts).
  const draft = useExtractDraft(`doc:${documentId}`);
  const question = draft.text;
  const ask = (q: string) => {
    draft.flush();
    onRun(q);
  };
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Escape closes the page before anything under it reacts (capture, like the guide).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape that dismisses a pinyin candidate list stays the IME's.
      if (isImeKey(e)) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const shown = shownId ? (distillations.find((d) => d.id === shownId) ?? null) : null;

  async function addNote(distillation: DistillationView, quote: DistillQuoteView, key: string) {
    if (savingKey !== null || saved.has(key)) return;
    setSavingKey(key);
    const ok = await onAddNote(distillation, quote);
    if (ok) setSaved((prev) => new Set(prev).add(key));
    setSavingKey(null);
  }

  return (
    // The page scrolls itself: the pane's scroll stays where the article left
    // it, and content taller than the pane never spills past the background
    // onto the article. overscroll-contain keeps the wheel from chaining into
    // the article scroll at the ends. It covers the page editor's header,
    // which has the same z-index earlier in the pane (docs/css/layer.css).
    <div
      ref={surfaceRef}
      data-selection-popover
      className="content-in absolute inset-0 z-35 overflow-y-auto overscroll-contain bg-paper print:hidden"
    >
      <SelectionNotes
        surface={surfaceRef}
        canAdd={canAddNotes && canEdit}
        hint={addNoteHint}
        onAdd={(text, quoteKey) =>
          onAddSelection(
            text,
            shown && quoteKey ? (shown.quotes[Number(quoteKey.split(":")[1])] ?? null) : null,
          )
        }
      />
      <div className="mx-auto max-w-2xl px-8 py-8">
        <div className="mb-6 flex items-center gap-2">
          {shown && !running ? (
            <button
              onClick={onAsk}
              data-track="distill-page-back"
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800"
            >
              <ChevronLeftIcon size={14} />
              {t("panes.distill")}
            </button>
          ) : (
            <span className="font-display text-[18px]">{t("panes.distill")}</span>
          )}
          <span className="ml-auto flex items-center gap-3">
            {shown && !running && canEdit && (
              <button
                onClick={() => onRun(shown.question, shown.id)}
                data-track="distill-page-regenerate"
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
                onClick={() => onDelete(shown.id)}
                data-track="distill-page-delete"
                className={DELETE_BUTTON_CLASS}
                data-tip={t("panes.deleteDistillation")}
              >
                <TrashIcon size={13} />
                {t("common.delete")}
              </button>
            )}
            <button
              onClick={onClose}
              data-track="distill-page-close"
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
                onStop={onCancel}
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
                    {quote.orphaned ? (
                      <blockquote className="border-l-2 border-sand-300 pl-3 text-[14px] leading-relaxed text-sand-600">
                        “{quote.quotedText}”
                      </blockquote>
                    ) : (
                      <button
                        onClick={(e) => jump(e, () => onJump(quote))}
                        data-track="distill-page-jump"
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
                        <button
                          onClick={() => void addNote(shown, quote, key)}
                          data-track="distill-page-add-to-notes"
                          disabled={savingKey !== null || !canAddNotes || !canEdit}
                          data-tip={addNoteHint}
                          className="rounded-full border border-line px-3 py-1 text-[11.5px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
                        >
                          {savingKey === key ? t("panes.adding") : t("panes.addToNotes")}
                        </button>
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
                if (question.trim()) ask(question);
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
                  if (question.trim()) ask(question);
                }}
                placeholder={t("panes.askPlaceholder")}
                rows={2}
                className="field-sizing-content max-h-72 min-h-[calc(2lh+2rem)] w-full resize-none rounded-2xl bg-card p-4 font-display text-[20px] leading-snug shadow-soft outline-none placeholder:text-sand-400"
              />
              <p className="mt-2 text-xs text-sand-500">{t("panes.askHint")}</p>
              {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
              <div className="mt-3 flex items-center gap-1.5">
                <button
                  type="submit"
                  data-track="distill-page-run"
                  disabled={!question.trim()}
                  className="rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
                >
                  {t("panes.distill")}
                </button>
                <VoiceTypingButton track="distill-voice-typing" />
              </div>
            </form>

            {distillations.length > 0 && (
              <ExtractionList
                rows={distillations.map((d) => ({
                  id: d.id,
                  question: d.question,
                  quoteCount: d.quotes.length,
                  createdAt: d.createdAt,
                  createdById: d.createdById,
                }))}
                canEdit={canEdit}
                openTrack="distill-page-open"
                onOpen={onOpen}
                onDelete={onDelete}
                onDeleteMany={onDeleteMany}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
