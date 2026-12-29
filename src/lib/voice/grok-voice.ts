import { providerKey } from "@/lib/gateway";
import { recordUsage } from "@/lib/usage";
import type { VoiceChoice } from "@/lib/voice/choice";
import { speechParts } from "@/lib/voice/live";

// Grok text to speech (xAI; SPEC.md §6, Voice): the first voice of Read
// aloud for the voice picked in Settings. Chosen over Gemini 4 Live on price
// for what it reads (read 28 Dec 2026): $15 per 1M characters, about $0.0135
// a minute of English read aloud (900 characters a minute), against $0.018 a
// minute. It is a text to speech model, not a conversation model told to
// read: it says the text and nothing else, and `language` fixes how it is
// said, so English is read as standard American English every time.
//
//   POST https://api.x.ai/v1/tts   { text, voice_id, language, output_format }
//
// The answer is the voice as raw 16-bit PCM at 24 kHz, the same audio the
// voice model streams, so the page plays it the same way (PcmVoice). A text
// is read in parts, a request each, at the same time, as the voice model
// reads it. A direct call with XAI_API_KEY; without the key, or when a call
// fails, the voice model reads, as before this voice. XAI_TTS_URL points a
// local run at a stand-in server (scripts/qa/mock-services.mjs).

export const GROK_VOICE_MODEL = "grok-voice-tts-1.0";
/** The voice's audio: raw 16-bit PCM, mono, little-endian, at this rate. */
export const GROK_VOICE_RATE = 24_000;
const USD_PER_CHARACTER = 15 / 1_000_000;

// xAI serves the same API on two hosts: its docs name the second, the
// transcription rung (lib/video/grok.ts) calls the first. The host that
// answers is kept for the process.
const HOSTS = ["https://api.x.ai/v1/tts", "https://api.grok.com/v1/tts"];
let host = 0;
const endpoints = () => (process.env.XAI_TTS_URL ? [process.env.XAI_TTS_URL] : [HOSTS[host], HOSTS[1 - host]]);

// The two voices xAI lists with no accent of another country, which read
// English as standard American English: Ara is female, Rex is male. (Eve and
// Leo are British, Rigel Australian, Naksh Indian; xAI publishes no gender
// for its other voices, so a speaker's voice stays the voice model's.)
export const GROK_VOICES: Record<VoiceChoice, string> = { female: "ara", male: "rex" };

// A refused key or an empty account fails every call the same way: the
// voice rests this long and the next voice answers at once.
const REST_MS = 5 * 60 * 1000;
let restUntil = 0;

/** XAI_API_KEY is set, the voice is not resting, and READ_ALOUD_VOICE does
    not name the voice model ("gemini" puts Read aloud back on it). */
export function grokVoiceReady(): boolean {
  if ((process.env.READ_ALOUD_VOICE ?? "").trim().toLowerCase() === "gemini") return false;
  return Boolean(providerKey("xai")) && Date.now() >= restUntil;
}

const ENGLISH_WORDS = /\b(the|and|of|to|in|is|that|it|for|was|on|with|as|are|this|be|by|not|or|from|at|have|an|you|we|but)\b/gi;

/** The model's `language` for a text: Chinese for Chinese characters,
    English for a text in English words, else the model detects it. English
    is named so the accent is never left to the model. */
export function grokVoiceLanguage(text: string): "zh" | "en" | "auto" {
  if (/[一-鿿]/.test(text)) return "zh";
  const words = text.match(/[\p{L}']+/gu) ?? [];
  if (words.length === 0) return "en";
  const ascii = words.filter((w) => /^[A-Za-z']+$/.test(w)).length;
  if (ascii < words.length * 0.9) return "auto";
  // A few words (a title, a name) carry no common word to tell by.
  if (words.length < 6) return "en";
  return (text.match(ENGLISH_WORDS) ?? []).length >= words.length / 12 ? "en" : "auto";
}

class GrokVoiceRefused extends Error {}

/** One part's answer, once its headers are in. Throws with the reason. */
async function request(text: string, voice: string, language: string, signal: AbortSignal): Promise<Response> {
  let last: unknown = new Error("Grok voice is not set");
  for (const url of endpoints()) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${providerKey("xai") ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          voice_id: voice,
          language,
          output_format: { codec: "pcm", sample_rate: GROK_VOICE_RATE },
        }),
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      last = err;
      continue;
    }
    if (res.ok && res.body) {
      if (!process.env.XAI_TTS_URL) host = HOSTS.indexOf(url);
      return res;
    }
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    const reason = `Grok voice answered ${res.status}${detail ? `: ${detail}` : ""}`;
    if (res.status === 401 || res.status === 402 || res.status === 403) throw new GrokVoiceRefused(reason);
    last = new Error(reason);
    // The other host is asked only when this one does not serve the route.
    if (res.status !== 404) break;
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export type GrokSpeech = {
  /** The voice as raw PCM (GROK_VOICE_RATE, 16-bit, mono), in the text's order. */
  audio: ReadableStream<Uint8Array>;
};

/** Read `text` aloud in the voice picked in Settings. Resolves once every
    part has an answer, so a failure comes before the caller answers with
    this voice; throws then, and the caller's next voice reads. */
export async function grokSpeech(
  text: string,
  opts: { userId: string | null; voice: VoiceChoice; startBy: number; signal?: AbortSignal },
): Promise<GrokSpeech> {
  if (!grokVoiceReady()) throw new Error("Grok voice is not set");
  const parts = speechParts(text);
  const language = grokVoiceLanguage(text);
  const control = new AbortController();
  const stop = () => control.abort(opts.signal?.reason);
  if (opts.signal?.aborted) stop();
  opts.signal?.addEventListener("abort", stop, { once: true });
  const late = setTimeout(
    () => control.abort(new Error("Grok voice did not start reading in time")),
    Math.max(1, opts.startBy - Date.now()),
  );
  let answers: Response[];
  try {
    answers = await Promise.all(parts.map((part) => request(part, GROK_VOICES[opts.voice], language, control.signal)));
  } catch (err) {
    control.abort(err);
    if (err instanceof GrokVoiceRefused) {
      restUntil = Date.now() + REST_MS;
      console.warn(`[grok-voice] ${err.message}; the voice rests for ${REST_MS / 60_000} minutes`);
    }
    throw control.signal.reason instanceof Error ? control.signal.reason : err;
  } finally {
    clearTimeout(late);
  }

  let at = 0;
  let reader = answers[0].body!.getReader();
  let bytes = 0;
  const audio = new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (!done) {
          if (value.length === 0) continue;
          bytes += value.length;
          controller.enqueue(value);
          return;
        }
        at++;
        if (at >= answers.length) {
          const seconds = bytes / 2 / GROK_VOICE_RATE;
          recordUsage(
            { userId: opts.userId, feature: "voice", model: GROK_VOICE_MODEL },
            { inputTokens: Math.ceil(text.length / 4), outputTokens: Math.ceil(seconds) },
            text.length * USD_PER_CHARACTER,
          );
          opts.signal?.removeEventListener("abort", stop);
          controller.close();
          return;
        }
        reader = answers[at].body!.getReader();
      }
    },
    cancel(reason) {
      control.abort(reason);
    },
  });
  return { audio };
}
