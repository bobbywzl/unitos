import { grokConfigured, grokTranscribe, segmentsText } from "@/lib/video/grok";
import { NoSpeech, transcribe, transcriptionConfigured } from "@/lib/video/transcribe";
import { LIVE_INPUT_RATE, liveConfigured, liveReady, liveTranscribe, wavPcm } from "@/lib/voice/live";
import { wavOf } from "@/lib/voice/wav";

// What the reader said, written out (SPEC.md §6): voice typing, a spoken
// note, and a voice command. The voice model writes it (Gemini 4 Live,
// lib/voice/live.ts) when the recording is the PCM it hears (the page sends
// that: lib/voice/pcm.ts). When the voice model is not set, fails, or hears
// no words, the recording takes the transcription ladder
// (lib/video/transcribe.ts), as it did before the voice model was Gemini 4
// Live, so a recording is never dropped for the model's failure.
//
// Voice typing (`typing`) is the exception: its phrases go to Grok Voice
// Transcribe 2.0 first (lib/video/grok.ts) when XAI_API_KEY is set. It reads
// short phrases better at a third of the price, it leans toward the
// project's key terms (lib/voice/keyterms.ts), and it gives each word its
// time, so a phrase can come with the phrase before it as context (`from`)
// and only the new words are answered. When Grok fails, the context is cut
// off the recording and the new phrase takes the path above.

/** How long voice typing waits for Grok before the path above. */
const TYPING_WAIT_MS = 20_000;

/** A WAV recording without its first `from` seconds; null when the bytes
    are not the PCM the page sends. */
export function wavAfter(bytes: Uint8Array, from: number): Uint8Array<ArrayBuffer> | null {
  const pcm = wavPcm(bytes);
  if (!pcm) return null;
  const at = Math.min(pcm.length, Math.max(0, Math.round(from * LIVE_INPUT_RATE)) * 2);
  return wavOf(pcm.subarray(at), LIVE_INPUT_RATE);
}

/** A recording can be written out: by the voice model, or by a rung of the ladder. */
export function spokenConfigured(): boolean {
  return liveConfigured() || transcriptionConfigured();
}

/** The words of a recording. Throws NoSpeech (lib/video/transcribe.ts) when
    `noSpeechEnds` and a rung found no words, and the ladder's error when
    nothing could write the recording out. */
export async function spokenText(
  bytes: Uint8Array<ArrayBuffer>,
  mimeType: string,
  opts: {
    userId: string;
    language?: string;
    deadline: number;
    noSpeechEnds?: boolean;
    /** Voice typing: Grok first, with the key terms and the context. */
    typing?: { keyterms?: string[]; from?: number };
  },
): Promise<string> {
  const from = opts.typing?.from ?? 0;
  if (opts.typing && grokConfigured()) {
    try {
      const segments = await grokTranscribe(bytes, mimeType, {
        signal: AbortSignal.timeout(Math.max(1, Math.min(TYPING_WAIT_MS, opts.deadline - Date.now()))),
        userId: opts.userId,
        speakers: false,
        language: opts.language,
        keyterms: opts.typing.keyterms,
        from,
      });
      return segmentsText(segments);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/no speech/i.test(message)) {
        if (opts.noSpeechEnds) throw new NoSpeech("Grok Voice Transcribe");
        return "";
      }
      console.warn("[spoken] Grok Voice Transcribe failed for voice typing; the voice model reads the phrase:", message);
    }
  }
  if (from > 0) {
    // The context is for Grok alone: no other rung can leave its words out.
    const phrase = wavAfter(bytes, from);
    if (!phrase) throw new Error("a recording with context must be a WAV file of 16 kHz PCM");
    bytes = phrase;
    mimeType = "audio/wav";
  }
  const pcm = liveReady() ? wavPcm(bytes) : null;
  if (pcm) {
    try {
      // The model gets a third of the time; the ladder keeps the rest.
      const text = await liveTranscribe(pcm, {
        userId: opts.userId,
        language: opts.language,
        deadline: Date.now() + Math.min(40_000, (opts.deadline - Date.now()) / 3),
      });
      if (text) return text;
      console.warn("[spoken] Gemini Live heard no words; the ladder reads the recording");
    } catch (err) {
      console.warn("[spoken] Gemini Live failed; the ladder reads the recording:", err);
    }
    if (!transcriptionConfigured()) return "";
  }
  const { segments } = await transcribe(
    { kind: "upload", bytes, mimeType },
    {
      deadline: opts.deadline,
      userId: opts.userId,
      // One person speaking: no voices to tell apart.
      speakers: false,
      language: opts.language,
      noSpeechEnds: opts.noSpeechEnds,
    },
  );
  return segmentsText(segments);
}
