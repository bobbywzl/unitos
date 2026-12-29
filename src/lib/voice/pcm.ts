import { readVoiceChoice } from "@/lib/voice/choice";
import { readVoiceSpeed } from "@/lib/voice/speed";
import { Stretch } from "@/lib/voice/stretch";
import { wavOf as wavBytes } from "@/lib/voice/wav";
import { Pauses, type Heard } from "@/lib/voice/word-times";

// PCM for the voice model (Gemini 4 Live, lib/voice/live.ts), in the
// browser. The model hears raw 16-bit PCM at 16 kHz and speaks raw 16-bit
// PCM at 24 kHz; a browser records compressed audio (webm, mp4) and plays
// files. So a recording is decoded here and sent as a WAV file of that PCM,
// and the voice's PCM plays here while it streams. Client only.

const INPUT_RATE = 16_000;
/** The route's body limit is 4 MB: a recording longer than this is sent as
    it was recorded, and the transcription ladder writes it out. */
const MAX_WAV_SECONDS = 125;

/** A WAV file of 16-bit mono PCM at `rate`. */
export function wavOf(pcm: Uint8Array, rate: number): Blob {
  return new Blob([wavBytes(pcm, rate)], { type: "audio/wav" });
}

/** A recording as the voice model hears it: a WAV file of 16-bit mono PCM
    at 16 kHz. The recording itself when the browser cannot decode it or it
    is too long for one request: the server then writes it out as before. */
export async function recordingForModel(recording: Blob): Promise<Blob> {
  const pcm = await recordingPcm(recording);
  return pcm ? wavOf(pcm, INPUT_RATE) : recording;
}

/** The rate of the PCM `recordingPcm` answers. */
export const RECORDING_RATE = INPUT_RATE;

/** A recording as 16-bit mono PCM at 16 kHz. Null when the browser cannot
    decode it or it is too long for one request. */
export async function recordingPcm(recording: Blob): Promise<Uint8Array<ArrayBuffer> | null> {
  if (recording.size === 0 || typeof OfflineAudioContext === "undefined") return null;
  try {
    // decodeAudioData resamples to the context's rate.
    const context = new OfflineAudioContext(1, 1, INPUT_RATE);
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    if (audio.sampleRate !== INPUT_RATE || audio.length === 0) return null;
    if (audio.duration > MAX_WAV_SECONDS) return null;
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const channel = audio.getChannelData(c);
      for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
    }
    const pcm = new Int16Array(mono.length);
    for (let i = 0; i < mono.length; i++) {
      const s = Math.max(-1, Math.min(1, mono[i]));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return new Uint8Array(pcm.buffer);
  } catch {
    return null;
  }
}

// ── The voice, played as it comes ──────────────────────────────────────────

/** How long a reading waits for /api/speech to answer (SPEECH_WAIT_MS,
    lib/voice/browser-voice.ts, is this number). */
const ANSWER_WAIT_MS = 15_000;

/** POST /api/speech for `text`. The wait is for the answer's start alone:
    the voice model's audio then streams for as long as it reads, and only
    `signal` (Stop) ends it. Throws when no answer starts in time. */
export async function fetchSpeech(
  text: string,
  signal?: AbortSignal,
  /** A speaker of a conversation reads it (lib/voice/speakers.ts). */
  speaker?: { gender: "female" | "male"; n: number },
): Promise<Response> {
  const control = new AbortController();
  const late = setTimeout(() => control.abort(new DOMException("signal timed out", "TimeoutError")), ANSWER_WAIT_MS);
  const stop = () => control.abort(signal?.reason);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    return await fetch("/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: readVoiceChoice(), speaker }),
      signal: control.signal,
    });
  } finally {
    clearTimeout(late);
  }
}

/** The answer is the voice model's PCM stream, and at which rate; null for
    any other audio (the MP3 of the other voices: a file, played whole). */
export function pcmRate(res: Response): number | null {
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("audio/pcm") || !res.body) return null;
  return Number(/rate=(\d+)/.exec(type)?.[1] ?? 24_000);
}

let context: AudioContext | null = null;

/** The one audio context the voice plays through. Call it from the press
    that starts a reading: a browser lets sound start only from a press. */
export function voiceContext(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  if (!context || context.state === "closed") context = new AudioContext();
  return context;
}

// Audio held before the voice starts, and again after it ran dry, so a
// stream that comes about as fast as it plays does not stutter.
const LEAD_SECONDS = 0.5;
// The voice is scheduled this far ahead, in pieces of this length, so a new
// speed is heard within about a second.
const AHEAD_SECONDS = 1;
const SLICE_SECONDS = 0.5;
// A stream still coming plays at 1x with this much audio waiting or less,
// and at the picked speed with this much or more.
const FULL_SPEED_FROM = 0.5;
const FULL_SPEED_AT = 2;

/** The voice model's PCM, played while it streams: the reader hears the
    first words while the rest is still being read. One at a time. It plays
    at the picked speed (lib/voice/speed.ts), at the voice's own pitch. */
export class PcmVoice {
  /** The whole voice has played. */
  onended: (() => void) | null = null;
  /** No sound could be played: nothing came, or the browser refused. */
  onerror: (() => void) | null = null;
  private readonly stretch: Stretch;
  private carry: number | null = null;
  private streamed = false;
  private sources = new Set<AudioBufferSourceNode>();
  private nextAt = 0;
  private playedAny = false;
  private wanted = false;
  private over = false;
  // For the word being read (lib/voice/word-times.ts): the voice's pauses,
  // and which stretch of the voice's own audio each scheduled slice plays.
  private readonly pauses: Pauses;
  private slices: { at: number; seconds: number; from: number; to: number }[] = [];

  constructor(
    res: Response,
    private readonly rate: number,
  ) {
    this.stretch = new Stretch(rate);
    this.pauses = new Pauses(rate);
    void this.read(res);
  }

  private async read(res: Response): Promise<void> {
    try {
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.take(value);
        this.pump();
      }
    } catch {
      // Stopped, or the connection dropped: what came is played.
    }
    this.streamed = true;
    this.pauses.end();
    this.pump();
  }

  /** The voice's start, end, and pauses, as far as the audio has come. */
  get heard(): Heard {
    return this.pauses.heard;
  }

  /** Where the sound is now, in seconds of the voice's own audio (the
      audio before the speed changes its length). */
  get position(): number {
    const ctx = voiceContext();
    if (!ctx || this.slices.length === 0) return 0;
    const now = ctx.currentTime;
    // The slices that have played out, all but the last, are not needed.
    while (this.slices.length > 1 && this.slices[1].at <= now) this.slices.shift();
    const slice = this.slices[0];
    const share = Math.max(0, Math.min(1, (now - slice.at) / slice.seconds));
    return (slice.from + (slice.to - slice.from) * share) / this.rate;
  }

  /** Bytes as samples: a sample cut in two by a chunk's end waits for its
      other half. */
  private take(bytes: Uint8Array): void {
    let at = 0;
    const samples: number[] = [];
    if (this.carry !== null && bytes.length > 0) {
      samples.push(((bytes[0] << 8) | this.carry) << 16 >> 16);
      this.carry = null;
      at = 1;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(samples.length + ((bytes.length - at) >> 1));
    let n = 0;
    for (const s of samples) out[n++] = s / 0x8000;
    for (; at + 1 < bytes.length; at += 2) out[n++] = view.getInt16(at, true) / 0x8000;
    if (at < bytes.length) this.carry = bytes[at];
    this.pauses.push(out);
    this.stretch.push(out);
  }

  private pump(): void {
    if (this.over || !this.wanted) return;
    const ctx = voiceContext();
    if (!ctx) {
      this.fail();
      return;
    }
    const dry = this.nextAt <= ctx.currentTime;
    // Nothing is playing: wait for the lead, or for the stream's end.
    if (dry && !this.streamed && this.stretch.pending < LEAD_SECONDS * this.rate) return;
    this.stretch.speed = this.speedNow();
    let scheduled = false;
    while (this.nextAt - ctx.currentTime < AHEAD_SECONDS) {
      const from = this.stretch.at;
      const samples = this.stretch.pull(SLICE_SECONDS * this.rate, this.streamed);
      if (samples.length === 0) break;
      const buffer = ctx.createBuffer(1, samples.length, this.rate);
      buffer.copyToChannel(samples, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const at = Math.max(this.nextAt, ctx.currentTime + 0.05);
      source.start(at);
      this.slices.push({ at, seconds: buffer.duration, from, to: this.stretch.at });
      this.nextAt = at + buffer.duration;
      this.playedAny = true;
      scheduled = true;
      this.sources.add(source);
      source.onended = () => {
        this.sources.delete(source);
        this.pump();
      };
    }
    if (scheduled || this.sources.size > 0) return;
    if (this.streamed && this.sources.size === 0) {
      if (!this.playedAny) {
        this.fail();
        return;
      }
      this.over = true;
      this.onended?.();
    }
  }

  /** The speed to play at now: the picked speed, held back while the stream
      still comes and little of it waits, so a stream that comes slower than
      the picked speed plays without gaps, as fast as it comes. */
  private speedNow(): number {
    const picked = readVoiceSpeed();
    if (picked <= 1 || this.streamed) return picked;
    const waiting = this.stretch.pending / this.rate;
    const share = Math.max(0, Math.min(1, (waiting - FULL_SPEED_FROM) / (FULL_SPEED_AT - FULL_SPEED_FROM)));
    return 1 + (picked - 1) * share;
  }

  private fail(): void {
    if (this.over) return;
    this.over = true;
    this.onerror?.();
  }

  /** Start, or go on after a pause. Rejects when the browser refuses sound
      without a press (NotAllowedError), as an audio element does. */
  async play(): Promise<void> {
    const ctx = voiceContext();
    if (!ctx) throw new Error("no audio");
    if (ctx.state !== "running") {
      await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 1500))]);
      if ((ctx.state as AudioContextState) !== "running") throw new DOMException("sound needs a press", "NotAllowedError");
    }
    this.wanted = true;
    this.pump();
  }

  /** Hold the voice where it is. */
  pause(): void {
    void voiceContext()?.suspend();
  }

  /** End the voice: no more sound, no more events. */
  stop(): void {
    this.over = true;
    this.onended = null;
    this.onerror = null;
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Not started yet.
      }
    }
    this.sources.clear();
    // The next voice starts on a running context.
    void voiceContext()?.resume();
  }
}
