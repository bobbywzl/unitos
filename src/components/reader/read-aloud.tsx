"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { READING_LINE_PX } from "@/lib/reading-position";
import { audioSounds, holdAudio, releaseAudio } from "@/lib/voice/background";
import { speakText } from "@/lib/voice/browser-voice";
import { readVoiceChoice } from "@/lib/voice/choice";
import { fetchSpeech, pcmRate, PcmVoice, voiceContext } from "@/lib/voice/pcm";
import {
  DEFAULT_SPEED,
  readVoiceSpeed,
  setAudioSpeed,
  setVoiceSpeed,
  speedLabel,
  subscribeVoiceSpeed,
  VOICE_SPEEDS,
} from "@/lib/voice/speed";
import {
  labeledSpeakers,
  speakersLikely,
  spokenAs,
  voicesOf,
  type SpeakerVoice,
  type SpeakerVoices,
} from "@/lib/voice/speakers";

// Read aloud for the whole document (SPEC.md §6, Voice): the button at the
// article's top right reads the document from the block at the reading position to the
// end, block by block, in the voice the selection's Read aloud uses
// (POST /api/speech: the voice model, Gemini 4 Live, then the free Edge
// voice, then OpenAI TTS when its key is set; the browser voice when the route answers 503, and for the rest of the
// reading after that, so no block waits on a server that cannot read). The next two blocks' audio is fetched while
// one plays, so the reading runs on without gaps. The block being read
// carries the read-aloud mark, drawn over the pane, never in the text, and
// the pane follows it while the reader has not scrolled away.
//
// A document that is a conversation is read in speaker voices
// (lib/voice/speakers.ts): each speaker's blocks in a voice of their own,
// every other block in the voice picked in Settings. The browser voice has
// one voice and reads every block in it.

/** The blocks that are read: words, not figures, code, tables, or math. */
const READ_TYPES = new Set(["PARAGRAPH", "HEADING", "LIST"]);
/** /api/speech takes at most 4096 characters; a longer block is read in pieces. */
const MAX_PIECE_CHARS = 3500;
/** The blocks fetched ahead of the one playing at 1x. A faster reading
    fetches more ahead (prefetch), since the voice model reads a block at
    about the pace it is spoken. */
const PREFETCH = 2;
const prefetch = () => Math.max(PREFETCH, Math.ceil(PREFETCH * readVoiceSpeed()));

export type ReadPiece = {
  blockId: string;
  text: string;
  /** A speaker of a conversation speaks the piece: the speaker's voice reads it. */
  speaker?: SpeakerVoice;
};
export type ReadAloudState = "idle" | "loading" | "playing" | "paused";

/** Whether the document has words to read. */
export function hasReadableBlocks(blocks: { type: string; text: string }[]): boolean {
  return blocks.some((b) => READ_TYPES.has(b.type) && b.text.trim().length > 0);
}

/** The pieces read from the block `fromId` (the first block when absent or
    not found) to the end: one per block, a long block cut at its sentence
    ends into pieces of at most MAX_PIECE_CHARS. With `voices`, a speaker's
    block is a piece in the speaker's voice, and its label is read once. */
export function readPieces(
  blocks: { id: string; type: string; text: string }[],
  fromId: string | null,
  voices: SpeakerVoices | null = null,
): ReadPiece[] {
  const start = Math.max(0, fromId ? blocks.findIndex((b) => b.id === fromId) : 0);
  const pieces: ReadPiece[] = [];
  const voiceOf = voices ? voicesOf(voices.speakers, readVoiceChoice()) : [];
  const introduced = new Set<number>();
  for (const block of blocks.slice(start)) {
    if (!READ_TYPES.has(block.type)) continue;
    const said = spokenAs(block.id, spoken(block.type, block.text), voices, introduced);
    if (!said.text) continue;
    const speaker = said.speaker === null ? undefined : voiceOf[said.speaker];
    for (const part of cut(said.text)) pieces.push({ blockId: block.id, text: part, ...(speaker ? { speaker } : {}) });
  }
  return pieces;
}

/** How long a reading waits for the document's speaker voices. */
const SPEAKER_VOICES_WAIT_MS = 8_000;

/** The document's speaker voices, for a reading that starts now; null when
    it has none. No request for a document with no sign of a conversation.
    When the answer does not come in time, the document's own labels give
    each speaker a voice, and the answer is stored for the next reading. */
export async function fetchSpeakerVoices(
  documentId: string,
  title: string,
  blocks: { id: string; type: string; text: string }[],
): Promise<SpeakerVoices | null> {
  if (!speakersLikely(title, blocks)) return null;
  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/speaker-voices`, {
      method: "POST",
      signal: AbortSignal.timeout(SPEAKER_VOICES_WAIT_MS),
    });
    if (res.ok) {
      const voices = (await res.json()) as SpeakerVoices;
      if (Array.isArray(voices.speakers) && voices.blocks) return voices.speakers.length > 0 ? voices : null;
    }
  } catch (err) {
    console.warn("[voice] no speaker voices in time:", err);
  }
  const labeled = labeledSpeakers(blocks);
  return labeled ? { speakers: labeled.names.map((name) => ({ name, gender: null })), blocks: labeled.blocks } : null;
}

/** A block's words as the voice reads them: a list's bullets go, and each
    item ends with a stop, so the items do not run together. */
function spoken(type: string, text: string): string {
  if (type !== "LIST") return text.replace(/\s+/g, " ").trim();
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•◦▪]\s+/, "").trim())
    .filter(Boolean)
    .map((line) => (/[.!?;:,。！？；：，]$/.test(line) ? line : `${line}.`))
    .join(" ");
}

function cut(text: string): string[] {
  if (text.length <= MAX_PIECE_CHARS) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_PIECE_CHARS) {
    const window = rest.slice(0, MAX_PIECE_CHARS);
    const end = Math.max(window.lastIndexOf(". "), window.lastIndexOf("。"), window.lastIndexOf("? "), window.lastIndexOf("! "));
    const at = end > MAX_PIECE_CHARS / 2 ? end + 1 : window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : MAX_PIECE_CHARS;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

// A piece's audio: a file to play (the MP3 of the Edge voice), the voice
// model's PCM, which plays while it streams, or the browser voice.
type Clip = { url: string } | { pcm: PcmVoice } | { browser: true };

/** A short silent sound: played on the button's press, it lets the audio
    element play the pieces that arrive later (Safari plays sound only from a
    press, and the element keeps that leave). */
function silence(): string {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  ascii(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

export function useReadAloud({
  onError,
  failedLine,
  unavailableLine,
  title,
}: {
  /** The document's title: the lock screen shows it while the reading runs. */
  title: string;
  /** A piece failed and the reading stopped: the reason. */
  onError: (message: string) => void;
  /** The failure line for a status the route gave no reason for. */
  failedLine: (status: number) => string;
  /** The line when the browser has no voice either. */
  unavailableLine: string;
}) {
  const [state, setState] = useState<ReadAloudState>("idle");
  const [blockId, setBlockId] = useState<string | null>(null);
  const run = useRef(0);
  const pieces = useRef<ReadPiece[]>([]);
  const clips = useRef(new Map<number, Promise<Clip>>());
  // The pieces whose audio has arrived: the button shows no spinner for them.
  const ready = useRef(new Set<number>());
  const audio = useRef<HTMLAudioElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const paused = useRef(false);
  // What plays now: the audio element, the voice model's stream, the browser
  // voice, or nothing yet.
  const playing = useRef<"audio" | "pcm" | "browser" | null>(null);
  const pcm = useRef<PcmVoice | null>(null);
  // playFrom calls itself for the next piece, through this ref.
  const playRef = useRef<(i: number, r: number) => Promise<void>>(async () => {});
  const onErrorRef = useRef(onError);
  const failedLineRef = useRef(failedLine);
  const unavailableRef = useRef(unavailableLine);
  const titleRef = useRef(title);
  // The lock screen's buttons reach pause, resume, and stop through this ref.
  const controls = useRef({ pause: () => {}, resume: () => {}, stop: () => {} });
  // The route answered 503 once: the browser voice reads the rest.
  const browserOnly = useRef(false);
  useEffect(() => {
    onErrorRef.current = onError;
    failedLineRef.current = failedLine;
    unavailableRef.current = unavailableLine;
    titleRef.current = title;
  });

  const release = useCallback(() => {
    for (const clip of clips.current.values()) {
      void clip
        .then((c) => {
          if ("url" in c) URL.revokeObjectURL(c.url);
          if ("pcm" in c) c.pcm.stop();
        })
        .catch(() => {});
    }
    clips.current.clear();
    ready.current.clear();
  }, []);

  const stop = useCallback(() => {
    run.current += 1;
    abort.current?.abort();
    abort.current = null;
    const el = audio.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.pause();
      if (el.src.startsWith("blob:")) URL.revokeObjectURL(el.src);
    }
    if (playing.current === "browser") window.speechSynthesis?.cancel();
    pcm.current?.stop();
    pcm.current = null;
    playing.current = null;
    paused.current = false;
    releaseAudio();
    release();
    pieces.current = [];
    setState("idle");
    setBlockId(null);
  }, [release]);

  const clipFor = useCallback((i: number, signal: AbortSignal): Promise<Clip> => {
    const known = clips.current.get(i);
    if (known) return known;
    const piece = pieces.current[i];
    const clip = (async (): Promise<Clip> => {
      if (browserOnly.current) return { browser: true };
      let res: Response;
      try {
        res = await fetchSpeech(piece.text, signal, piece.speaker);
      } catch (err) {
        if (signal.aborted) throw err;
        // No answer in time, or no network: the browser voice reads the rest.
        console.warn("[voice] /api/speech did not answer; the browser voice reads:", err);
        browserOnly.current = true;
        return { browser: true };
      }
      if (res.status === 503) {
        browserOnly.current = true;
        return { browser: true };
      }
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? failedLineRef.current(res.status));
      }
      // The voice model's stream starts to play before it has all come.
      const rate = pcmRate(res);
      if (rate !== null) return { pcm: new PcmVoice(res, rate) };
      return { url: URL.createObjectURL(await res.blob()) };
    })();
    // A prefetched clip that fails says so when its turn comes.
    clip.then(() => ready.current.add(i)).catch(() => {});
    clips.current.set(i, clip);
    return clip;
  }, []);

  const playFrom = useCallback(
    async (i: number, r: number): Promise<void> => {
      if (r !== run.current) return;
      const signal = abort.current?.signal;
      if (!signal) return;
      if (i >= pieces.current.length) {
        stop();
        return;
      }
      setBlockId(pieces.current[i].blockId);
      if (!paused.current && !ready.current.has(i)) setState("loading");
      const current = clipFor(i, signal);
      for (let k = i + 1; k <= i + prefetch() && k < pieces.current.length; k++) clipFor(k, signal);
      let clip: Clip;
      try {
        clip = await current;
      } catch (err) {
        if (r !== run.current) return;
        stop();
        onErrorRef.current(err instanceof Error && err.message ? err.message : failedLineRef.current(0));
        return;
      }
      if (r !== run.current) return;
      clips.current.delete(i);
      const next = () => {
        if (r === run.current) void playRef.current(i + 1, r);
      };
      // The browser voice reads the piece: on a 503, and for audio the
      // browser cannot play, so a piece is never dropped without a sound.
      const speakPiece = async () => {
        playing.current = "browser";
        const spoken = await speakText(pieces.current[i].text, {
          onEnd: (error) => {
            if (!error) {
              next();
              return;
            }
            // The voice made no sound: the reading stops and says so.
            if (r !== run.current) return;
            stop();
            onErrorRef.current(unavailableRef.current);
          },
        });
        if (r !== run.current) return;
        if (!spoken) {
          stop();
          onErrorRef.current(unavailableRef.current);
          return;
        }
        if (paused.current) window.speechSynthesis?.pause();
        else setState("playing");
      };
      if ("browser" in clip) {
        await speakPiece();
        return;
      }
      if ("pcm" in clip) {
        const voice = clip.pcm;
        pcm.current = voice;
        playing.current = "pcm";
        voice.onended = next;
        // No sound came: the browser voice reads the piece.
        voice.onerror = () => {
          if (r === run.current) void speakPiece();
        };
        if (paused.current) return;
        try {
          await voice.play();
          if (r === run.current) setState("playing");
        } catch {
          if (r !== run.current) return;
          // The browser refused sound without a press: wait for Resume.
          paused.current = true;
          audioSounds(false);
          setState("paused");
        }
        return;
      }
      const el = audio.current;
      if (!el) return;
      el.onended = () => {
        URL.revokeObjectURL(clip.url);
        next();
      };
      // The error event and a refused play can both come for one clip: the
      // browser voice reads the piece once.
      let fellBack = false;
      const fallBack = async () => {
        if (fellBack || r !== run.current) return;
        fellBack = true;
        URL.revokeObjectURL(clip.url);
        await speakPiece();
      };
      el.onerror = () => void fallBack();
      el.src = clip.url;
      setAudioSpeed(el);
      playing.current = "audio";
      if (paused.current) return;
      try {
        await el.play();
        if (r === run.current) setState("playing");
      } catch (err) {
        if (r !== run.current) return;
        // The browser refused sound without a press: wait for Resume. Any
        // other refusal (audio it cannot play): the browser voice reads.
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          paused.current = true;
          audioSounds(false);
          setState("paused");
          return;
        }
        await fallBack();
      }
    },
    [clipFor, stop],
  );
  useEffect(() => {
    playRef.current = playFrom;
  }, [playFrom]);

  /** Read `list` from its first piece. Called from the button's press. A
      list that is still coming (the speaker voices are asked for) holds the
      reading at loading until it comes. */
  const start = useCallback(
    (list: ReadPiece[] | Promise<ReadPiece[]>) => {
      stop();
      if (Array.isArray(list) && list.length === 0) return;
      const r = run.current;
      browserOnly.current = false;
      abort.current = new AbortController();
      // The press lets the voice model's stream sound too.
      void voiceContext()?.resume();
      // The reading goes on with the screen locked (lib/voice/background.ts).
      holdAudio(titleRef.current, {
        pause: () => controls.current.pause(),
        resume: () => controls.current.resume(),
        stop: () => controls.current.stop(),
      });
      audio.current ??= new Audio();
      const el = audio.current;
      const quiet = silence();
      el.src = quiet;
      void el.play().catch(() => {}).finally(() => URL.revokeObjectURL(quiet));
      // Warm the browser's voice list: the 503 fallback needs it loaded.
      window.speechSynthesis?.getVoices();
      const begin = (ready: ReadPiece[]) => {
        if (r !== run.current) return;
        if (ready.length === 0) {
          stop();
          return;
        }
        pieces.current = ready;
        void playFrom(0, r);
      };
      if (Array.isArray(list)) {
        begin(list);
        return;
      }
      setState("loading");
      void list.then(begin, () => {
        if (r === run.current) stop();
      });
    },
    [playFrom, stop],
  );

  const pause = useCallback(() => {
    paused.current = true;
    if (playing.current === "audio") audio.current?.pause();
    if (playing.current === "pcm") pcm.current?.pause();
    if (playing.current === "browser") window.speechSynthesis?.pause();
    audioSounds(false);
    setState("paused");
  }, []);

  const resume = useCallback(() => {
    paused.current = false;
    audioSounds(true);
    const r = run.current;
    if (playing.current === "audio") {
      void audio.current
        ?.play()
        .then(() => r === run.current && setState("playing"))
        .catch(() => {});
      return;
    }
    if (playing.current === "pcm") {
      void pcm.current
        ?.play()
        .then(() => r === run.current && setState("playing"))
        .catch(() => {});
      return;
    }
    if (playing.current === "browser") {
      window.speechSynthesis?.resume();
      setState("playing");
      return;
    }
    setState("loading");
  }, []);

  useEffect(() => {
    controls.current = { pause, resume, stop };
  }, [pause, resume, stop]);

  // The document closes, or the pane goes: the reading stops.
  useEffect(() => stop, [stop]);

  // A new speed holds at once for an audio file that plays. The voice
  // model's stream follows within a second (PcmVoice); the browser voice
  // from its next piece.
  useEffect(
    () =>
      subscribeVoiceSpeed(() => {
        if (audio.current && playing.current === "audio") setAudioSpeed(audio.current);
      }),
    [],
  );

  return { state, blockId, start, pause, resume, stop };
}

/** The speed picked on this device (lib/voice/speed.ts); 1x on the server. */
export function useVoiceSpeed() {
  return useSyncExternalStore(subscribeVoiceSpeed, readVoiceSpeed, () => DEFAULT_SPEED);
}

/** The speed menu: the five speeds in a row under the Read aloud button,
    shown while the pointer is on the button or the row, and while a key's
    focus is in them. On a screen with no hover it shows while `open` (the
    pick is on, or the reading runs). The picked speed is filled. */
export function ReadAloudSpeed({ label, open, children }: { label: string; open: boolean; children: ReactNode }) {
  const speed = useVoiceSpeed();
  return (
    <span className="group/speed relative flex" data-read-speed>
      {children}
      <span
        className={`absolute top-full right-0 z-50 hidden pt-1.5 group-hover/speed:flex group-focus-within/speed:flex print:hidden${
          open ? " [@media(hover:none)]:flex" : ""
        }`}
      >
        <span role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-full border border-sand-200 bg-card p-1 shadow-float">
          {VOICE_SPEEDS.map((s) => (
            <button
              key={s}
              role="radio"
              aria-checked={s === speed}
              onClick={() => setVoiceSpeed(s)}
              data-track={`read-speed-${s}`}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
                s === speed ? "bg-ink text-paper" : "text-sand-600 hover:bg-sand-100 hover:text-clay-800"
              }`}
            >
              {speedLabel(s)}
            </button>
          ))}
        </span>
      </span>
    </span>
  );
}

/** The block being read: a soft tint with a bar at its left, over the pane
    (the text itself is never touched, so the page editor's words stay as
    they are). The pane follows the reading: a new block below the pane's
    foot or above its top scrolls to the reading line, unless the reader
    scrolled away from the block before it. */
export function ReadAloudMark({ container, blockId }: { container: RefObject<HTMLElement | null>; blockId: string }) {
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const followed = useRef<string | null>(null);

  useLayoutEffect(() => {
    const pane = container.current;
    if (!pane) return;
    const find = () => pane.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
    const measure = () => {
      const el = find();
      if (!el || el.getClientRects().length === 0) {
        setBox(null);
        return;
      }
      const p = pane.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const next = {
        top: Math.round(r.top - p.top + pane.scrollTop - 4),
        left: Math.round(r.left - p.left + pane.scrollLeft - 10),
        width: Math.round(r.width + 20),
        height: Math.round(r.height + 8),
      };
      setBox((b) => (b && b.top === next.top && b.left === next.left && b.width === next.width && b.height === next.height ? b : next));
    };
    measure();
    const el = find();
    if (el && followed.current !== blockId) {
      const p = pane.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const out = r.top < p.top || r.bottom > p.bottom;
      const wasFollowing = followed.current === null || followedInView(pane, followed.current);
      if (out && wasFollowing) {
        pane.scrollTo({ top: r.top - p.top + pane.scrollTop - READING_LINE_PX, behavior: "smooth" });
      }
      followed.current = blockId;
    }
    const sizes = new ResizeObserver(measure);
    sizes.observe(pane);
    if (el) sizes.observe(el);
    // Text above the block may grow or shrink while it is read.
    const timer = window.setInterval(measure, 1000);
    return () => {
      sizes.disconnect();
      window.clearInterval(timer);
    };
  }, [container, blockId]);

  if (!box) return null;
  return (
    <div
      aria-hidden
      data-read-aloud-mark
      className="pointer-events-none absolute z-[5] rounded-lg bg-clay/10 print:hidden"
      style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
    >
      <span className="absolute top-1 bottom-1 left-0 w-[3px] rounded-full bg-clay" />
    </div>
  );
}

/** Whether the block read before is still in the pane: the reader is
    following the reading. */
function followedInView(pane: HTMLElement, blockId: string): boolean {
  const el = pane.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
  if (!el) return true;
  const p = pane.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return r.bottom > p.top && r.top < p.bottom;
}
