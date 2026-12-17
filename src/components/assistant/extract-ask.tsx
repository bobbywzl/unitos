"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ACCEPT_CLASS, REJECT_CLASS } from "@/components/assistant/decision-classes";
import { failureLine, modelFetch, noReason } from "@/components/assistant/failure";
import { useT } from "@/components/lang-provider";
import {
  advanceIngestSteps,
  IngestProgress,
  initialIngestSteps,
  type IngestStep,
} from "@/components/reader/ingest-progress";
import { api } from "@/lib/api";
import { splitStreamError } from "@/lib/derive/config";
import { readStaged } from "@/lib/derive/stages";
import { useRouter } from "@/lib/held-router";
import type { TFunc } from "@/lib/i18n/dictionaries";
import type { ExtractAsk } from "@/lib/types";

// Extract from the sidebar assistant (SPEC.md §7): the card under an answer
// that offers Extract. It asks first: the question, Extract, and No.
// Extract runs the reader's Extract (DISTILL, SPEC.md §4) on the open
// document or on the project, with the same progress card, then the
// extraction becomes a new document of the project and the card links to it.
// The run lives outside the component, by the ask's key, so it goes on while
// the panel shows another conversation or another document.

type Run =
  | { state: "running"; steps: IngestStep[]; startedAt: number; abort: AbortController }
  | { state: "done"; documentId: string; title: string }
  | { state: "failed"; message: string }
  | { state: "declined" };

const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function setRun(key: string, run: Run | null) {
  if (run) runs.set(key, run);
  else runs.delete(key);
  listeners.forEach((l) => l());
}

async function runExtract(key: string, notebookId: string, ask: ExtractAsk, t: TFunc, refresh: () => void) {
  if (runs.get(key)?.state === "running") return;
  const project = ask.scope === "project" || !ask.documentId;
  const abort = new AbortController();
  setRun(key, { state: "running", steps: initialIngestSteps(project ? "extractProject" : "extract"), startedAt: Date.now(), abort });
  try {
    const res = await modelFetch(
      "/api/derive",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify(
          project
            ? { type: "DISTILL", scope: "corpus", notebookId, question: ask.question, progress: true }
            : { type: "DISTILL", documentId: ask.documentId, notebookId, question: ask.question, progress: true },
        ),
      },
      t,
    );
    if (!res.ok || !res.body) {
      const detail = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(detail?.error ?? noReason(res, t));
    }
    const raw = await readStaged(res, (stage) => {
      const now = runs.get(key);
      if (now?.state === "running") setRun(key, { ...now, steps: advanceIngestSteps(now.steps, stage) });
    });
    const { text, error } = splitStreamError(raw);
    if (error) throw new Error(error);
    let distillationId: string | null = null;
    try {
      distillationId = (JSON.parse(text.trim()) as { distillation?: { id?: string } }).distillation?.id ?? null;
    } catch {
      distillationId = null;
    }
    if (!distillationId) throw new Error(t("reader.distillUnfinished"));
    if (abort.signal.aborted) return;
    const made = await api<{ id: string; title: string }>("/api/documents/extraction", "POST", {
      notebookId,
      documentId: project ? undefined : ask.documentId,
      distillationId,
    });
    setRun(key, { state: "done", documentId: made.id, title: made.title });
    // The document list and the Extract tab show what the run made.
    refresh();
  } catch (err) {
    // Stopped, not failed: the card asks again.
    if (abort.signal.aborted) setRun(key, null);
    else setRun(key, { state: "failed", message: failureLine(err, t) });
  }
}

export function ExtractAskCard({ askKey, notebookId, ask, canEdit }: { askKey: string; notebookId: string; ask: ExtractAsk; canEdit: boolean }) {
  const t = useT();
  const router = useRouter();
  const run = useSyncExternalStore(subscribe, () => runs.get(askKey) ?? null, () => null);
  if (run?.state === "declined") return null;
  const project = ask.scope === "project" || !ask.documentId;
  return (
    <div data-track-surface="assistant-extract" className="mt-3 rounded-xl border border-line p-3">
      <p className="text-[12px] font-semibold text-sand-600">
        {t("panes.distill")} · {t(project ? "assistant.scopeProjectLabel" : "assistant.scopeDocumentLabel")}
      </p>
      <p className="mt-1 text-[13.5px] leading-snug text-ink">{ask.question}</p>
      {run?.state === "running" ? (
        <div className="mt-2.5">
          <IngestProgress inline fileLabel="" steps={run.steps} startedAt={run.startedAt} onStop={() => run.abort.abort()} />
        </div>
      ) : run?.state === "done" ? (
        <Link
          href={`/n/${notebookId}?doc=${encodeURIComponent(run.documentId)}`}
          data-track="assistant-extract-open"
          className={`${ACCEPT_CLASS} mt-2.5 inline-block`}
        >
          {t("assistant.extractOpen")}
        </Link>
      ) : (
        <>
          {run?.state === "failed" && <p className="mt-2 text-[12.5px] text-red-600">{run.message}</p>}
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => void runExtract(askKey, notebookId, ask, t, () => router.refresh())}
              data-track="assistant-extract-run"
              className={ACCEPT_CLASS}
            >
              {t("panes.distill")}
            </button>
            <button type="button" onClick={() => setRun(askKey, { state: "declined" })} data-track="assistant-extract-no" className={REJECT_CLASS}>
              {t("assistant.extractNo")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
