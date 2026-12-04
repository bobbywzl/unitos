import { segmentsText } from "@/lib/video/grok";
import { transcribe, transcriptionConfigured } from "@/lib/video/transcribe";
import { liveConfigured, liveReady, liveTranscribe, wavPcm } from "@/lib/voice/live";

// What the reader said, written out (SPEC.md §6): voice typing, a spoken
// note, and a voice command. The voice model writes it (Gemini 4 Live,
// lib/voice/live.ts) when the recording is the PCM it hears (the page sends
// that: lib/voice/pcm.ts). When the voice model is not set, fails, or hears
// no words, the recording takes the transcription ladder
// (lib/video/transcribe.ts), as it did before the voice model was Gemini 4
// Live, so a recording is never dropped for the model's failure.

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
  opts: { userId: string; language?: string; deadline: number; noSpeechEnds?: boolean },
): Promise<string> {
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
