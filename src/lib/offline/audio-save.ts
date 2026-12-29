"use client";

import { fetchSpeakerVoices, readPieces, type ReadPiece } from "@/components/reader/read-aloud";
import { ACCOUNT_HEADER } from "@/lib/constants";
import { clipUrl, forKeeping, kept, savedMarkUrl, voicesUrl } from "@/lib/offline/audio-clips";
import { PROJECT_CACHE_PREFIX, offlineSupported } from "@/lib/offline/saved";
import { tabAccount } from "@/lib/tab-account";
import { readVoiceChoice } from "@/lib/voice/choice";
import { fetchSpeech, pcmRate } from "@/lib/voice/pcm";

// Offline audio (SPEC.md §17): a document's audio made and kept in the
// project's offline copy. The server counts the document against the
// month's limit (POST /api/documents/<id>/offline-audio) and answers the
// document's blocks; the browser cuts them into the pieces Read aloud reads
// (readPieces), asks /api/speech for each, and keeps each answer
// (lib/offline/audio-clips.ts). A piece already kept is not asked for again,
// so a save that stopped goes on where it stopped.

/** Pieces asked for at the same time. */
const AT_ONCE = 3;

export type AudioCount = { used: number; limit: number | null; has: boolean };
export type AudioSave = { documentId: string; done: number; total: number };
type Answer = AudioCount & { title: string; blocks: { id: string; type: string; text: string }[]; maxChars: number };

const headers = (): Record<string, string> => {
  const account = tabAccount();
  return account ? { [ACCOUNT_HEADER]: account } : {};
};

/** The month's count, and whether the server counted this document. */
export async function audioCount(documentId: string): Promise<AudioCount | null> {
  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/offline-audio`, { headers: headers() });
    return res.ok ? ((await res.json()) as AudioCount) : null;
  } catch {
    return null;
  }
}

/** Whether the document's audio in the picked voice is in an offline copy. */
export async function audioSaved(documentId: string): Promise<boolean> {
  return (await kept(savedMarkUrl(documentId, readVoiceChoice()))) !== null;
}

// The saves under way in this tab, one per document.
let running: ReadonlyMap<string, AudioSave> = new Map();
const NONE: ReadonlyMap<string, AudioSave> = new Map();
const promises = new Map<string, Promise<AudioCount>>();
const listeners = new Set<() => void>();
export function subscribeAudio(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function audioSaves(): ReadonlyMap<string, AudioSave> {
  return running;
}
export function noAudioSaves(): ReadonlyMap<string, AudioSave> {
  return NONE;
}
function set(documentId: string, save: AudioSave | null) {
  const next = new Map(running);
  if (save) next.set(documentId, save);
  else next.delete(documentId);
  running = next;
  for (const l of listeners) l();
}

/** Save a document's audio into the project's offline copy, or join the
    save of it under way. Rejects with the server's reason (`status` 403 when
    the month's limit is used). */
export function saveAudio(projectId: string, documentId: string): Promise<AudioCount> {
  const now = promises.get(documentId);
  if (now) return now;
  set(documentId, { documentId, done: 0, total: 0 });
  const promise = make(projectId, documentId).finally(() => {
    promises.delete(documentId);
    set(documentId, null);
  });
  promises.set(documentId, promise);
  return promise;
}

async function make(projectId: string, documentId: string): Promise<AudioCount> {
  if (!offlineSupported()) throw new Error("no offline copy in this browser");
  const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/offline-audio`, { method: "POST", headers: headers() });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: unknown } | null;
    const error = new Error(detail && typeof detail.error === "string" ? detail.error : `Request failed (${res.status})`);
    (error as Error & { status: number }).status = res.status;
    throw error;
  }
  const answer = (await res.json()) as Answer;
  // No words to read: nothing is made and nothing was counted.
  if (!answer.has) return { used: answer.used, limit: answer.limit, has: false };
  const cache = await caches.open(PROJECT_CACHE_PREFIX + projectId);
  const voice = readVoiceChoice();
  // The speaker voices Read aloud would read with, kept so a reading with no
  // network cuts the same pieces.
  const voices = await fetchSpeakerVoices(documentId, answer.title, answer.blocks);
  await cache.put(voicesUrl(documentId), Response.json(voices));
  // The document's pieces, cut off at the limit's length.
  const pieces: ReadPiece[] = [];
  let chars = 0;
  for (const piece of readPieces(answer.blocks, null, voices)) {
    if (chars + piece.text.length > answer.maxChars) break;
    chars += piece.text.length;
    pieces.push(piece);
  }
  let done = 0;
  set(documentId, { documentId, done, total: pieces.length });
  let next = 0;
  const worker = async () => {
    while (next < pieces.length) {
      const piece = pieces[next++];
      const url = await clipUrl(piece.text, voice, piece.speaker);
      if (!(await cache.match(url))) {
        const speech = await fetchSpeech(piece.text, undefined, piece.speaker);
        if (!speech.ok) throw new Error(`voice failed (${speech.status})`);
        await cache.put(url, await forKeeping(speech, pcmRate(speech)));
      }
      set(documentId, { documentId, done: ++done, total: pieces.length });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  await cache.put(savedMarkUrl(documentId, voice), Response.json({ pieces: pieces.length, savedAt: Date.now() }));
  return { used: answer.used, limit: answer.limit, has: true };
}
