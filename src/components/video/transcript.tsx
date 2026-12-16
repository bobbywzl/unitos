"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import { SpinnerIcon } from "@/components/icons";
import { StopPill } from "@/components/thinking";
import { useCollab } from "@/components/collab/collab-context";
import { useT } from "@/components/lang-provider";
import { readPastedTranscript } from "@/lib/video/paste";
import { formatTimeRange } from "@/lib/video/types";

// The transcript under the player (SPEC.md §11), in article form. The lines
// themselves render through the reader (reader.tsx TranscriptBody): they are
// the document's blocks, so every text tool of an article works on them — the
// selection toolbar, marks, links. This file keeps the transcript's frame: the
// view bar above the lines, and the states shown when there are no lines.

// When there are no lines and no run, the pane shows the transcript box
// beside Retry: the reader pastes the transcription or drops a file — the
// one rung that never depends on the server's network.

// The view bar over the text under the player (SPEC.md §11): one tab per view
// — the transcription, and the formalized article once there is one — and the
// active view's actions on the right. The tabs are the text's title: whichever
// tab is lit names what is under the bar.
export function ViewBar({
  views,
  view,
  onView,
  actions,
}: {
  views: { id: string; label: string }[];
  view: string;
  onView: (id: string) => void;
  actions: React.ReactNode;
}) {
  return (
    <div className="mt-7 mb-3 flex items-center gap-1">
      {views.map((v) => (
        <button
          key={v.id}
          onClick={() => onView(v.id)}
          data-track={`media-view-${v.id}`}
          aria-pressed={v.id === view}
          className={
            v.id === view
              ? "rounded-full bg-clay-100 px-3 py-1 text-[12px] font-bold text-clay-800"
              : "rounded-full px-3 py-1 text-[12px] font-semibold text-sand-600 hover:bg-sand-100 hover:text-clay-800"
          }
        >
          {v.label}
        </button>
      ))}
      <div className="ml-auto flex items-center gap-1">{actions}</div>
    </div>
  );
}

// The view bar's actions while the transcription shows: Detect speakers, then
// Transcribe again. Detect speakers reads the recording again and says who
// speaks each line; a transcription finds them on its own, so this is for a
// transcript that landed before, or one that was pasted. While it runs its
// label is Stop: a press ends the run, and nothing is saved. Both write to
// the document, so a viewer sees neither.
export function TranscriptActions({
  audio,
  busy,
  note,
  onTranscribe,
  onDetectSpeakers,
  onStopSpeakers,
}: {
  audio: boolean;
  /** The speakers pass is running: its own label stands in for the button. */
  busy: boolean;
  /** What the last speakers run said — the count, or why it found nothing. */
  note: string | null;
  onTranscribe: () => void;
  onDetectSpeakers: (() => void) | null;
  /** Stop the speakers pass that runs. */
  onStopSpeakers: () => void;
}) {
  const t = useT();
  const { canEdit } = useCollab();
  const action =
    "rounded-full px-2 py-0.5 text-[11px] font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800";
  const line = note && <span className="px-1 text-[11px] text-sand-500">{note}</span>;
  if (!canEdit) return line || null;
  return (
    <>
      {line}
      {busy ? (
        <button
          onClick={onStopSpeakers}
          data-track="video-detect-speakers-stop"
          className={`flex items-center gap-1.5 ${action}`}
          data-tip={t("video.speakersStopTitle")}
        >
          <SpinnerIcon size={11} className="text-clay motion-safe:animate-spin" />
          {t("video.detectingSpeakers")}
          <StopPill />
        </button>
      ) : (
        onDetectSpeakers && (
          <button
            onClick={onDetectSpeakers}
            data-track="video-detect-speakers"
            className={action}
            data-tip={t("video.detectSpeakersTitle")}
          >
            {t("video.detectSpeakers")}
          </button>
        )
      )}
      <button
        onClick={onTranscribe}
        data-track="video-transcribe-again"
        className={action}
        data-tip={t(audio ? "video.transcribeAgainTitleAudio" : "video.transcribeAgainTitle")}
      >
        {t("video.transcribeAgain")}
      </button>
    </>
  );
}

// The largest file the box reads (lib/video/transcript-file.ts).
const FILE_MAX_BYTES = 4 * 1024 * 1024;

// No lines yet: transcribing (with the rungs tried so far, when a run has
// moved past its first), or the transcript box: the reader pastes the
// transcription or drops a file on it (a PDF, a Word file, a text, SRT, or
// WebVTT file), and Save stores it. Times are read by rules
// (lib/video/paste.ts) and the line under the box says what was found before
// Save: how many times and the range they cover, or that the text has none.
// Text without times is stored as it is, matched to no moment.
export function TranscriptEmpty({
  documentId,
  audio,
  pending,
  tried = [],
  failedMessage,
  onTranscribe,
  onPaste,
  pasteHelp,
}: {
  documentId: string;
  audio: boolean;
  pending: boolean;
  /** The rungs the running attempt tried and why each failed, described. */
  tried?: { rung: string; reason: string }[];
  failedMessage: string | null;
  onTranscribe: () => void;
  /** Stores a pasted transcript; resolves true when it landed. */
  onPaste: (text: string) => Promise<boolean>;
  /** How to copy the transcription from where the video is; null = no tip. */
  pasteHelp: string | null;
}) {
  const t = useT();
  const { canEdit } = useCollab();
  const [pasteText, setPasteText] = useState("");
  const [savingPaste, setSavingPaste] = useState(false);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // What the rules read in the box, a moment after the last key.
  const deferred = useDeferredValue(pasteText);
  const found = useMemo(() => {
    if (deferred.trim() === "") return null;
    try {
      const read = readPastedTranscript(deferred);
      if (!read.timed) return t("video.pasteNoTimes");
      const first = read.segments[0];
      const last = read.segments[read.segments.length - 1];
      return t("video.pasteTimes", { n: read.segments.length, range: formatTimeRange(first.start, last.start) });
    } catch {
      return null;
    }
  }, [deferred, t]);

  async function savePaste() {
    if (savingPaste || pasteText.trim() === "") return;
    setSavingPaste(true);
    try {
      if (await onPaste(pasteText)) setPasteText("");
    } finally {
      setSavingPaste(false);
    }
  }

  // A file becomes the box's text: a text file is read here, a PDF or a
  // Word file on the server. The reader sees the text before Save.
  async function readFile(file: File) {
    if (reading) return;
    setFileError(null);
    if (file.size > FILE_MAX_BYTES) {
      setFileError(t("video.fileTooLarge"));
      return;
    }
    setReading(true);
    try {
      const res = await fetch(`/api/documents/${documentId}/transcript/file`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      const detail = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!res.ok || !detail?.text) throw new Error(detail?.error ?? t("video.requestFailedStatus", { status: res.status }));
      setPasteText(detail.text);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="rounded-2xl bg-card px-4 py-4 shadow-soft">
      {pending ? (
        <div className="flex flex-col gap-1.5">
          <p className="flex items-center gap-2 text-[13px] text-sand-600">
            <SpinnerIcon size={14} className="shrink-0 text-clay motion-safe:animate-spin" />
            {t(audio ? "video.transcribingLongAudio" : "video.transcribingLong")}
          </p>
          {tried.length > 0 && (
            <p className="text-xs text-sand-500">
              {t("video.triedSoFar", { list: tried.map((r) => r.rung).join(" · ") })}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {/* One line: the reason when a run failed, else that none has run. */}
          <div className="flex flex-wrap items-center gap-2">
            {failedMessage ? (
              <p className="text-[13px] leading-relaxed text-red-500">{failedMessage}</p>
            ) : (
              <p className="text-[13px] leading-relaxed text-sand-600">{t("video.transcriptFailedBody")}</p>
            )}
            {/* Retry writes to the document: not for a viewer. */}
            {canEdit && (
              <button
                onClick={onTranscribe}
                data-track="video-transcribe-retry"
                className="rounded-full px-3 py-1 text-xs font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800"
              >
                {t("common.retry")}
              </button>
            )}
          </div>
          {canEdit && (
            <div
              className="flex flex-col gap-2"
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
              }}
              onDrop={(e) => {
                const file = e.dataTransfer.files[0];
                if (!file) return;
                e.preventDefault();
                setOver(false);
                void readFile(file);
              }}
            >
              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={t("video.pastePlaceholder")}
                aria-label={t("video.pastePlaceholder")}
                data-tip={pasteHelp ?? undefined}
                rows={8}
                className={`w-full resize-y rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed outline-none placeholder:text-sand-500 ${
                  over ? "bg-clay-100 ring-2 ring-clay" : "bg-sand-100"
                }`}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void savePaste()}
                  disabled={savingPaste || reading || pasteText.trim() === ""}
                  data-track="video-transcript-paste-save"
                  className="rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-50"
                >
                  {savingPaste ? t("common.saving") : t("common.save")}
                </button>
                <button
                  onClick={() => fileInput.current?.click()}
                  disabled={reading}
                  data-track="video-transcript-file"
                  className="flex items-center gap-1.5 rounded-full bg-card px-4 py-1.5 text-xs font-semibold text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800 disabled:opacity-50"
                >
                  {reading && <SpinnerIcon size={12} className="text-clay motion-safe:animate-spin" />}
                  {t("video.chooseFile")}
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  accept=".pdf,.docx,.txt,.md,.srt,.vtt,.ttml,.xml,text/plain,application/pdf"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void readFile(file);
                  }}
                />
                {fileError ? (
                  <span className="text-xs text-red-500">{fileError}</span>
                ) : (
                  found && <span className="text-xs tabular-nums text-sand-600">{found}</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
