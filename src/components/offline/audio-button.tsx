"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "@/components/lang-provider";
import { audioSaved, audioSaves, noAudioSaves, saveAudio, subscribeAudio } from "@/lib/offline/audio-save";
import { listSaved, offlineSupported, subscribeSaved } from "@/lib/offline/saved";

// Save audio (SPEC.md §17): the button beside Read aloud in a project saved
// for offline. A press makes the open document's audio and keeps it in the
// offline copy; while it runs the button shows how far it is, and once the
// audio is kept the button is filled. Not shown in a project that is not
// saved for offline, and not with no network.
export function OfflineAudioButton({
  projectId,
  documentId,
  onNote,
}: {
  projectId: string;
  documentId: string;
  /** A one-line note for the reader: saved, the limit, a failure. */
  onNote: (message: string) => void;
}) {
  const t = useT();
  const [inCopy, setInCopy] = useState(false);
  const [has, setHas] = useState(false);
  const save = useSyncExternalStore(subscribeAudio, audioSaves, noAudioSaves).get(documentId);
  const saving = save !== undefined;

  useEffect(() => {
    if (!offlineSupported()) return;
    let live = true;
    const update = () =>
      void listSaved().then((rows) => {
        if (live) setInCopy(rows.some((r) => r.id === projectId));
      });
    update();
    const stop = subscribeSaved(update);
    return () => {
      live = false;
      stop();
    };
  }, [projectId]);
  useEffect(() => {
    if (!inCopy || saving) return;
    let live = true;
    void audioSaved(documentId).then((yes) => {
      if (live) setHas(yes);
    });
    return () => {
      live = false;
    };
  }, [inCopy, saving, documentId]);

  if (!inCopy) return null;
  const press = () => {
    if (saving || has) return;
    saveAudio(projectId, documentId).then(
      (count) =>
        count.has &&
        onNote(count.limit === null ? t("works.audioSaved") : t("works.audioSavedLeft", { n: Math.max(0, count.limit - count.used) })),
      (err: unknown) => onNote((err as { status?: number }).status === 403 && err instanceof Error ? err.message : t("works.audioFailed")),
    );
  };
  const percent = save && save.total > 0 ? Math.round((save.done / save.total) * 100) : 0;
  return (
    <button
      onClick={press}
      disabled={saving}
      data-track="save-audio"
      data-audio-saved={has || undefined}
      aria-label={t(has ? "works.audioSaved" : "works.saveAudio")}
      data-tip={t(has ? "works.audioSaved" : "works.saveAudio")}
      className={`flex h-[30px] min-w-[30px] items-center justify-center rounded-full px-2 text-[11px] font-semibold tabular-nums shadow-soft ${
        has ? "bg-ink text-paper" : "bg-sand-100 text-sand-600 hover:text-clay-800"
      }`}
    >
      {saving ? `${percent}%` : <HeadphonesIcon />}
    </button>
  );
}

function HeadphonesIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <rect x="3" y="14" width="4" height="6" rx="1.5" />
      <rect x="17" y="14" width="4" height="6" rx="1.5" />
    </svg>
  );
}
