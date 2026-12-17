"use client";

import { useState } from "react";
import { useRouter } from "@/lib/held-router";
import { readNdjson } from "@/lib/ndjson";
import { parseYouTubeId } from "@/lib/video/youtube";
import { useT } from "@/components/lang-provider";
import { throwIfDuplicate, useDuplicateAsk } from "@/components/reader/duplicate-ask";
import { DuplicateDocumentError } from "@/lib/documents/duplicate-answer";
import {
  advanceIngestSteps,
  completeIngestSteps,
  initialIngestSteps,
  IngestProgress,
  type IngestStep,
} from "@/components/reader/ingest-progress";

// The add's failure line: the route's words for a refusal it words (a 4xx),
// "Upload too large for the server." for a 413, else "Not added. Try again."
// The status and the server's text go to the console.
function failedLine(t: ReturnType<typeof useT>, status: number, said: string | undefined): string {
  console.warn("Not added:", status, said ?? "");
  if (status === 413) return t("panes.uploadTooLarge");
  if (said && status >= 400 && status < 500) return said;
  return t("works.shareAddFailed");
}

export type SharePayload =
  | { kind: "url"; url: string }
  | { kind: "file"; uploadId: string; filename: string; fileKind: "pdf" | "video" }
  // A page sent from the browser (SPEC.md §15): staged HTML, its title, its address.
  | { kind: "page"; uploadId: string; title: string; url: string | null };

type IngestEvent = { stage: string; detail?: string } | { id: string } | { error: string; duplicate?: unknown };

// The share landing form: what arrived, which project it goes to, Add. Runs
// the same ingestion as the reader's header (URL → /api/documents; staged
// file → /api/uploads/complete) and opens the document when it lands. A
// file or a link the account already has asks first (SPEC.md §15): Add
// again adds it once more, confirmed (the staged file is still there);
// Open the one I have opens it.
export function ShareAdd({
  projects,
  payload,
}: {
  projects: { id: string; title: string }[];
  payload: SharePayload;
}) {
  const t = useT();
  const router = useRouter();
  const [notebookId, setNotebookId] = useState(projects[0].id);
  const [steps, setSteps] = useState<IngestStep[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useDuplicateAsk();

  const label = payload.kind === "url" ? payload.url : payload.kind === "page" ? payload.title : payload.filename;

  async function add(confirmDuplicate = false) {
    setError(null);
    const stepKind =
      payload.kind === "url"
        ? parseYouTubeId(payload.url)
          ? "youtube"
          : "url"
        : payload.kind === "page"
          ? "url"
          : payload.fileKind;
    setSteps(initialIngestSteps(stepKind));
    try {
      const res =
        payload.kind === "url"
          ? await fetch("/api/documents", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: payload.url, notebookId, ...(confirmDuplicate ? { confirmDuplicate } : {}) }),
            })
          : payload.kind === "page"
            ? await fetch("/api/uploads/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  uploadId: payload.uploadId,
                  filename: payload.title,
                  notebookId,
                  kind: "page",
                  ...(payload.url ? { url: payload.url } : {}),
                  ...(confirmDuplicate ? { confirmDuplicate } : {}),
                }),
              })
            : await fetch("/api/uploads/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  uploadId: payload.uploadId,
                  filename: payload.filename,
                  notebookId,
                  kind: payload.fileKind,
                  ...(confirmDuplicate ? { confirmDuplicate } : {}),
                }),
              });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throwIfDuplicate(detail, t("panes.duplicateTitle"));
        throw new Error(failedLine(t, res.status, detail?.error));
      }
      let result: IngestEvent | null = null;
      for await (const event of readNdjson<IngestEvent>(res)) {
        if ("stage" in event) {
          setSteps((prev) => (prev ? advanceIngestSteps(prev, event.stage, event.detail) : prev));
        } else {
          result = event;
        }
      }
      if (result && "error" in result) throwIfDuplicate(result, t("panes.duplicateTitle"));
      if (!result || "error" in result) {
        throw new Error(result && "error" in result ? result.error : t("panes.uploadFailed"));
      }
      setSteps((prev) => (prev ? completeIngestSteps(prev) : prev));
      router.push(`/n/${notebookId}?doc=${result.id}`);
      router.refresh();
    } catch (err) {
      setSteps(null);
      if (!(err instanceof DuplicateDocumentError)) {
        // No answer at all (the network): the one line, never "Failed to fetch".
        if (err instanceof TypeError) console.warn("Not added:", err.message);
        setError(err instanceof Error && !(err instanceof TypeError) ? err.message : t("works.shareAddFailed"));
        return;
      }
      const choice = await ask(err.documents);
      if (choice === "again") return add(true);
      if (choice !== "open") return;
      const match = err.documents[0];
      // In no project (the Library): it goes into the chosen project first.
      const target = match.notebookId ?? notebookId;
      if (match.notebookId === null) {
        const res = await fetch(`/api/notebooks/${notebookId}/documents`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentId: match.id }),
        });
        if (!res.ok) {
          const detail = (await res.json().catch(() => null)) as { error?: string } | null;
          setError(failedLine(t, res.status, detail?.error));
          return;
        }
      }
      router.push(`/n/${target}?doc=${match.id}`);
      router.refresh();
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-2xl bg-card px-4 py-3 text-sm break-all shadow-soft">{label}</p>
      <select
        value={notebookId}
        onChange={(e) => setNotebookId(e.target.value)}
        aria-label={t("works.shareAddChoose")}
        disabled={steps !== null}
        className="w-full rounded-full bg-card px-4 py-2.5 text-sm shadow-soft outline-none"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
      {steps === null ? (
        <button
          onClick={() => void add()}
          className="rounded-full bg-clay px-5 py-2.5 text-sm font-semibold text-clay-fg hover:bg-clay-600"
        >
          {t("common.add")}
        </button>
      ) : (
        <IngestProgress fileLabel={label} steps={steps} />
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
      {dialog}
    </div>
  );
}
