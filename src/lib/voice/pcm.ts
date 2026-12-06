import { readVoiceChoice } from "@/lib/voice/choice";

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
  const header = new DataView(new ArrayBuffer(44));
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) header.setUint8(at + i, s.charCodeAt(i));
  };
  tag(0, "RIFF");
  header.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, "data");
  header.setUint32(40, pcm.length, true);
  return new Blob([header, pcm as BlobPart], { type: "audio/wav" });
}

/** A recording as the voice model hears it: a WAV file of 16-bit mono PCM
    at 16 kHz. The recording itself when the browser cannot decode it or it
    is too long for one request: the server then writes it out as before. */
export async function recordingForModel(recording: Blob): Promise<Blob> {
  if (recording.size === 0 || typeof OfflineAudioContext === "undefined") return recording;
  try {
    // decodeAudioData resamples to the context's rate.
    const context = new OfflineAudioContext(1, 1, INPUT_RATE);
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    if (audio.sampleRate !== INPUT_RATE || audio.length === 0) return recording;
    if (audio.duration > MAX_WAV_SECONDS) return recording;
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
    return wavOf(new Uint8Array(pcm.buffer), INPUT_RATE);
  } catch {
    return recording;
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

/** The voice model's PCM, played while it streams: the reader hears the
    first words while the rest is still being read. One at a time. */
export class PcmVoice {
  /** The whole voice has played. */
  onended: (() => void) | null = null;
  /** No sound could be played: nothing came, or the browser refused. */
  onerror: (() => void) | null = null;
  private readonly chunks: Float32Array<ArrayBuffer>[] = [];
  private held = 0;
  private carry: number | null = null;
  private streamed = false;
  private sources = new Set<AudioBufferSourceNode>();
  private nextAt = 0;
  private playedAny = false;
  private wanted = false;
  private over = false;

  constructor(
    res: Response,
    private readonly rate: number,
  ) {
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
    this.pump();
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
    if (out.length === 0) return;
    this.chunks.push(out);
    this.held += out.length;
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
    if (dry && !this.streamed && this.held < LEAD_SECONDS * this.rate) return;
    if (this.held > 0) {
      const all = new Float32Array(this.held);
      let n = 0;
      for (const chunk of this.chunks) {
        all.set(chunk, n);
        n += chunk.length;
      }
      this.chunks.length = 0;
      this.held = 0;
      const buffer = ctx.createBuffer(1, all.length, this.rate);
      buffer.copyToChannel(all, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const at = Math.max(this.nextAt, ctx.currentTime + 0.05);
      source.start(at);
      this.nextAt = at + buffer.duration;
      this.playedAny = true;
      this.sources.add(source);
      source.onended = () => {
        this.sources.delete(source);
        this.pump();
      };
      return;
    }
    if (this.streamed && this.sources.size === 0) {
      if (!this.playedAny) {
        this.fail();
        return;
      }
      this.over = true;
      this.onended?.();
    }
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
    this.chunks.length = 0;
    // The next voice starts on a running context.
    void voiceContext()?.resume();
  }
}
