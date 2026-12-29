"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { kept, savedSpeech, voicesUrl } from "@/lib/offline/audio-clips";
import { READING_LINE_PX } from "@/lib/reading-position";
import { audioSounds, holdAudio, releaseAudio } from "@/lib/voice/background";
import { speakText } from "@/lib/voice/browser-voice";
import { readVoiceChoice } from "@/lib/voice/choice";
import { fetchSpeech, pcmRate, PcmVoice, voiceContext } from "@/lib/voice/pcm";
import { learnPace, Pauses, readWords, wordAt, type Heard, type ReadWord } from "@/lib/voice/word-times";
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
// one plays, so the reading runs on without gaps. The word being read
// carries the read-aloud mark, drawn over the pane, never in the text: it
// glides from word to word with the voice (lib/voice/word-times.ts), and
// the pane follows it while the reader has not scrolled away. The Go to
// button brings the pane back to it.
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
  // No answer: the speaker voices the document's saved audio was read with
  // (lib/offline/audio-save.ts), so the reading cuts the same pieces.
  const saved = await kept(voicesUrl(documentId));
  if (saved) {
    try {
      return (await saved.json()) as SpeakerVoices | null;
    } catch {
      // Not readable: the document's own labels, below.
    }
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
// model's PCM, which plays while it streams, or the browser voice. A file
// comes with its voice's start, end, and pauses, for the word being read.
type Clip = { url: string; heard: Promise<Heard | null> } | { pcm: PcmVoice } | { browser: true };

/** The word being read (lib/voice/word-times.ts), as the page draws it. */
export type ReadingWord = {
  blockId: string;
  /** The pieces of the block that the reading holds, joined by a space, and
      where the piece being read starts in them: the drawn block's words
      are matched to these. */
  blockText: string;
  offset: number;
  words: ReadWord[];
  /** The word spoken now; null when the voice does not say (a browser
      voice with no word events). */
  index: number | null;
  /** 0 on the word, rising to 1 as the voice moves to the next word. */
  glide: number;
};

/** An audio file's start, end, and pauses: the file decoded to samples.
    Null when the browser cannot decode it. */
async function heardIn(file: Blob): Promise<Heard | null> {
  const ctx = voiceContext();
  if (!ctx) return null;
  try {
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    const pauses = new Pauses(audio.sampleRate);
    pauses.push(audio.getChannelData(0));
    pauses.end();
    return pauses.heard;
  } catch {
    return null;
  }
}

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
  // The word being read: the piece, its words, and what says where the
  // voice is in them. `sounding` is false from a piece's turn until its
  // audio is the one that plays.
  const reading = useRef<{ blockId: string; blockText: string; offset: number; words: ReadWord[] } | null>(null);
  const sounding = useRef(false);
  const fileHeard = useRef<Heard | null>(null);
  const browserWord = useRef<number | null>(null);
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
    reading.current = null;
    sounding.current = false;
    setState("idle");
    setBlockId(null);
  }, [release]);

  const clipFor = useCallback((i: number, signal: AbortSignal): Promise<Clip> => {
    const known = clips.current.get(i);
    if (known) return known;
    const piece = pieces.current[i];
    const clip = (async (): Promise<Clip> => {
      // The piece's audio saved with an offline copy
      // (lib/offline/audio-clips.ts) plays first: no network, no cost.
      const saved = await savedSpeech(piece.text, readVoiceChoice(), piece.speaker);
      let res: Response;
      if (saved) {
        res = saved;
      } else {
        if (browserOnly.current) return { browser: true };
        try {
          res = await fetchSpeech(piece.text, signal, piece.speaker);
        } catch (err) {
          if (signal.aborted) throw err;
          // No answer in time, or no network: the browser voice reads the rest.
          console.warn("[voice] /api/speech did not answer; the browser voice reads:", err);
          browserOnly.current = true;
          return { browser: true };
        }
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
      const file = await res.blob();
      return { url: URL.createObjectURL(file), heard: heardIn(file) };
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
      const piece = pieces.current[i];
      // The pieces of the piece's block that the reading holds: a long
      // block is read in pieces, and a reading from a word starts inside one.
      let first = i;
      while (first > 0 && pieces.current[first - 1].blockId === piece.blockId) first--;
      let last = i;
      while (last + 1 < pieces.current.length && pieces.current[last + 1].blockId === piece.blockId) last++;
      const own = pieces.current.slice(first, last + 1).map((p) => p.text);
      const words = readWords(piece.text);
      reading.current = {
        blockId: piece.blockId,
        blockText: own.join(" "),
        offset: own.slice(0, i - first).reduce((n, text) => n + text.length + 1, 0),
        words,
      };
      sounding.current = false;
      fileHeard.current = null;
      browserWord.current = null;
      setBlockId(piece.blockId);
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
        browserWord.current = null;
        sounding.current = true;
        const spoken = await speakText(pieces.current[i].text, {
          onWord: (at) => {
            if (r !== run.current) return;
            const k = words.findIndex((w) => w.end > at);
            if (k >= 0) browserWord.current = k;
          },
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
        sounding.current = true;
        voice.onended = () => {
          learnPace(words, voice.heard);
          next();
        };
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
      sounding.current = true;
      void clip.heard.then((heard) => {
        if (r !== run.current || reading.current?.words !== words || !heard) return;
        fileHeard.current = heard;
        learnPace(words, heard);
      });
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

  /** The word being read now. Read on every frame by the read-aloud mark. */
  const word = useCallback((): ReadingWord | null => {
    const now = reading.current;
    if (!now) return null;
    const none = { ...now, index: now.words.length > 0 ? 0 : null, glide: 0 };
    if (!sounding.current) return none;
    if (playing.current === "browser") return { ...now, index: browserWord.current, glide: 0 };
    if (playing.current === "pcm" && pcm.current) {
      const at = wordAt(now.words, pcm.current.heard, pcm.current.position);
      return at ? { ...now, ...at } : none;
    }
    const el = audio.current;
    if (playing.current === "audio" && el) {
      const heard = fileHeard.current ?? { start: 0, end: Number.isFinite(el.duration) ? el.duration : null, pauses: [] };
      const at = wordAt(now.words, heard, el.currentTime);
      return at ? { ...now, ...at } : none;
    }
    return none;
  }, []);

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

  return { state, blockId, start, pause, resume, stop, word };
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

// ── The read-aloud mark ────────────────────────────────────────────────────

type Spot = { startNode: Text; start: number; endNode: Text; end: number };

/** The letters and digits a block draws, and the text node and offset of
    each: the drawn text and the read text differ in spaces, bullets, and
    stops, and agree in these. */
function drawnLetters(el: HTMLElement): { chars: string; nodes: Text[]; offsets: number[] } {
  let chars = "";
  const nodes: Text[] = [];
  const offsets: number[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node as Text;
    if (text.parentElement?.closest('[aria-hidden="true"]')) continue;
    const data = text.data;
    for (let k = 0; k < data.length; k++) {
      if (!LETTER.test(data[k])) continue;
      chars += data[k];
      nodes.push(text);
      offsets.push(k);
    }
  }
  return { chars, nodes, offsets };
}

const LETTER = /[\p{L}\p{N}]/u;
const lettersOf = (text: string) => [...text].filter((c) => LETTER.test(c)).join("");
/** A word is looked for this many letters past where it is due: the drawn
    block can hold words the reading does not (a footnote's number). */
const LOOK_AHEAD = 60;

/** Where each word of the piece being read is drawn in the block. A word
    not found in the drawn text has no spot. */
function spotsOf(el: HTMLElement, now: ReadingWord): (Spot | null)[] {
  const drawn = drawnLetters(el);
  const read = lettersOf(now.blockText);
  // Where the reading's words start in the drawn block: at its start, or,
  // for a reading from a word, where the rest of the block starts.
  let base = 0;
  if (drawn.chars.endsWith(read)) base = drawn.chars.length - read.length;
  else {
    const head = read.slice(0, 48);
    const want = Math.max(0, drawn.chars.length - read.length);
    let best = -1;
    for (let k = drawn.chars.indexOf(head); k >= 0; k = drawn.chars.indexOf(head, k + 1)) {
      if (best < 0 || Math.abs(k - want) < Math.abs(best - want)) best = k;
    }
    base = Math.max(0, best);
  }
  const piece = now.blockText.slice(now.offset);
  let due = base + lettersOf(now.blockText.slice(0, now.offset)).length;
  return now.words.map((word) => {
    const core = lettersOf(piece.slice(word.start, word.end));
    if (!core) return null;
    const found = drawn.chars.indexOf(core, due);
    if (found < 0 || found - due > LOOK_AHEAD) {
      due += core.length;
      return null;
    }
    due = found + core.length;
    const last = found + core.length - 1;
    return { startNode: drawn.nodes[found], start: drawn.offsets[found], endNode: drawn.nodes[last], end: drawn.offsets[last] + 1 };
  });
}

type Box = { left: number; top: number; right: number; bottom: number };

/** A spot's box on the screen: its first line when the word wraps. */
function boxOf(spot: Spot | null | undefined): Box | null {
  if (!spot || !spot.startNode.isConnected || !spot.endNode.isConnected) return null;
  const range = document.createRange();
  try {
    range.setStart(spot.startNode, Math.min(spot.start, spot.startNode.length));
    range.setEnd(spot.endNode, Math.min(spot.end, spot.endNode.length));
  } catch {
    return null;
  }
  let box: Box | null = null;
  for (const r of range.getClientRects()) {
    if (r.width === 0 || r.height === 0) continue;
    if (!box) box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    else if (Math.abs(r.top - box.top) < r.height / 2) {
      box.left = Math.min(box.left, r.left);
      box.right = Math.max(box.right, r.right);
      box.top = Math.min(box.top, r.top);
      box.bottom = Math.max(box.bottom, r.bottom);
    }
  }
  return box;
}

/** How long the pane's own scroll to the reading may run: a scroll event
    inside it is not the reader's. */
const OWN_SCROLL_MS = 1000;

/** The read-aloud mark: a soft clay tint on the word being read, drawn over
    the pane (the text itself is never touched, so the page editor's words
    stay as they are). It glides from word to word with the voice
    (lib/voice/word-times.ts). When the word is not known (a browser voice
    that does not say, a block whose words are not drawn), the block being
    read carries the tint, with a bar at its left.

    The pane follows the reading: when the word leaves the pane, the pane
    scrolls it to the reading line, unless the reader scrolled away from
    it. `goToRef` is set to the action of the Go to button: scroll to the word
    and follow again. */
export function ReadAloudMark({
  container,
  blockId,
  word,
  goToRef,
}: {
  container: RefObject<HTMLElement | null>;
  blockId: string;
  word: () => ReadingWord | null;
  goToRef: RefObject<(() => void) | null>;
}) {
  const wordBox = useRef<HTMLDivElement | null>(null);
  const blockBox = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const pane = container.current;
    if (!pane) return;
    let frame = 0;
    let following = true;
    let readerScrolled = false;
    let ownScrollUntil = 0;
    let jump = false;
    let spots: { el: HTMLElement; words: ReadWord[]; size: number; list: (Spot | null)[] } | null = null;

    const blockOf = (id: string): HTMLElement | null => {
      const found = pane.querySelectorAll<HTMLElement>(`[data-block-id="${CSS.escape(id)}"], [data-edit-block="${CSS.escape(id)}"]`);
      for (const el of found) if (el.getClientRects().length > 0) return el;
      return null;
    };
    const place = (el: HTMLDivElement | null, box: Box | null, pad: [number, number]) => {
      if (!el) return;
      if (!box) {
        el.style.display = "none";
        return;
      }
      const p = pane.getBoundingClientRect();
      el.style.display = "block";
      el.style.transform = `translate(${(box.left - p.left + pane.scrollLeft - pad[0]).toFixed(1)}px, ${(box.top - p.top + pane.scrollTop - pad[1]).toFixed(1)}px)`;
      el.style.width = `${(box.right - box.left + pad[0] * 2).toFixed(1)}px`;
      el.style.height = `${(box.bottom - box.top + pad[1] * 2).toFixed(1)}px`;
    };
    const scrollTo = (line: Box) => {
      const p = pane.getBoundingClientRect();
      ownScrollUntil = performance.now() + OWN_SCROLL_MS;
      pane.scrollTo({ top: line.top - p.top + pane.scrollTop - READING_LINE_PX, behavior: "smooth" });
    };

    const tick = () => {
      frame = requestAnimationFrame(tick);
      const now = word();
      const el = now ? blockOf(now.blockId) : null;
      if (!now || !el) {
        place(wordBox.current, null, [0, 0]);
        place(blockBox.current, null, [0, 0]);
        return;
      }
      let on: Box | null = null;
      if (now.index !== null) {
        const size = el.textContent?.length ?? 0;
        if (!spots || spots.el !== el || spots.words !== now.words || spots.size !== size) {
          spots = { el, words: now.words, size, list: spotsOf(el, now) };
        }
        on = boxOf(spots.list[now.index]);
        if (on && now.glide > 0) {
          const next = boxOf(spots.list[now.index + 1]);
          // The tint glides to the next word on the same line. A word on the
          // next line is jumped to when the voice is on it.
          if (next && Math.abs(next.top - on.top) < (on.bottom - on.top) / 2) {
            const g = now.glide * now.glide * (3 - 2 * now.glide);
            on = {
              left: on.left + (next.left - on.left) * g,
              right: on.right + (next.right - on.right) * g,
              top: on.top + (next.top - on.top) * g,
              bottom: on.bottom + (next.bottom - on.bottom) * g,
            };
          }
        }
      }
      // The word, or the whole block when the word is not known.
      const r = el.getBoundingClientRect();
      const line = on ?? { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      place(wordBox.current, on, [3, 1]);
      place(blockBox.current, on ? null : line, [10, 4]);

      const p = pane.getBoundingClientRect();
      // A block taller than the pane is in the pane when its top is.
      const foot = on ? line.bottom : Math.min(line.bottom, line.top + 40);
      const inPane = line.top >= p.top && foot <= p.bottom;
      if (jump) {
        jump = false;
        following = true;
        scrollTo(line);
        return;
      }
      if (readerScrolled) {
        readerScrolled = false;
        following = inPane;
      }
      if (inPane) following = true;
      else if (following && performance.now() > ownScrollUntil) scrollTo(line);
    };
    frame = requestAnimationFrame(tick);

    const onScroll = () => {
      if (performance.now() > ownScrollUntil) readerScrolled = true;
    };
    // The reader's own wheel or finger ends the pane's own scroll.
    const onReader = () => {
      ownScrollUntil = 0;
    };
    pane.addEventListener("scroll", onScroll, { passive: true });
    pane.addEventListener("wheel", onReader, { passive: true });
    pane.addEventListener("touchmove", onReader, { passive: true });
    goToRef.current = () => {
      jump = true;
    };
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener("scroll", onScroll);
      pane.removeEventListener("wheel", onReader);
      pane.removeEventListener("touchmove", onReader);
      goToRef.current = null;
    };
  }, [container, word, goToRef]);

  return (
    <>
      <div
        ref={wordBox}
        aria-hidden
        data-read-aloud-word
        data-read-aloud-block={blockId}
        className="pointer-events-none absolute top-0 left-0 z-[5] hidden rounded-[5px] bg-clay/30 ring-1 ring-clay/50 will-change-transform print:hidden"
      />
      <div
        ref={blockBox}
        aria-hidden
        data-read-aloud-mark
        className="pointer-events-none absolute top-0 left-0 z-[5] hidden rounded-lg bg-clay/10 print:hidden"
      >
        <span className="absolute top-1 bottom-1 left-0 w-[3px] rounded-full bg-clay" />
      </div>
    </>
  );
}
