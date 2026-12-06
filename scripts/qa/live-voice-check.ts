// The voice model (SPEC.md §6, lib/voice/live.ts) against its stand-in:
//
//   node scripts/qa/mock-live.mjs &          # :3397
//   GEMINI_API_KEY=mock GEMINI_LIVE_URL=ws://localhost:3397/live npx tsx scripts/qa/live-voice-check.ts
//
// No call leaves this machine.
import { LIVE_INPUT_RATE, liveSpeech, liveTranscribe, speechParts, wavPcm } from "@/lib/voice/live";
import { wavOf } from "@/lib/voice/pcm";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

function recording(seconds: number, loud: boolean): Uint8Array {
  const pcm = new Int16Array(Math.round(seconds * LIVE_INPUT_RATE));
  if (loud) for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(6000 * Math.sin(i / 8));
  return new Uint8Array(pcm.buffer);
}

async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<number> {
  let n = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return n;
    n += value.length;
  }
}

async function main() {
  const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} of the long text.`).join(" ");
  const parts = speechParts(long);
  check("a long text is read in parts of at most 900 characters", parts.length > 1 && parts.every((p) => p.length <= 900), `${parts.length} parts`);
  check("the parts are the whole text, cut at sentence ends", parts.join(" ") === long && parts.slice(0, -1).every((p) => p.endsWith(".")));
  check("a short text is one part", speechParts("Hello there.").length === 1);

  const wav = new Uint8Array(await wavOf(recording(2, true), LIVE_INPUT_RATE).arrayBuffer());
  check("a 16 kHz mono WAV is PCM the model hears", wavPcm(wav)?.length === 2 * LIVE_INPUT_RATE * 2);
  check("a 24 kHz WAV is not", wavPcm(new Uint8Array(await wavOf(recording(1, true), 24_000).arrayBuffer())) === null);
  check("other bytes are not", wavPcm(new Uint8Array(100)) === null);

  const opts = { userId: null, voice: "female" as const, startBy: Date.now() + 5_000, deadline: Date.now() + 30_000 };
  const short = "Hello there.";
  const one = await bytesOf((await liveSpeech(short, opts)).audio);
  check("a text is read as 24 kHz PCM", one === Math.round(short.length * 0.05 * 24_000) * 2, `${one} bytes`);
  const many = await bytesOf((await liveSpeech(long, opts)).audio);
  const want = parts.reduce((n, p) => n + Math.round(p.length * 0.05 * 24_000) * 2, 0);
  check("a long text's parts come back whole", many === want, `${many} of ${want} bytes`);

  await bytesOf((await liveSpeech(short, { ...opts, voice: "male" })).audio);

  const heard = await liveTranscribe(recording(3, true), { userId: null, language: "en-US", deadline: Date.now() + 30_000 });
  check("a recording is written out", heard === "heard 3.0 seconds", heard);
  const quiet = await liveTranscribe(recording(1, false), { userId: null, deadline: Date.now() + 30_000 });
  check("a recording with no words is no text", quiet === "", quiet);

  const log = (await (await fetch("http://localhost:3397/log")).json()) as { setup: { model?: string; generationConfig?: { speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: string } } } }; inputAudioTranscription?: { languageCodes?: string[] } }; mimeType: string | null }[];
  check("every session names gemini-4-live", log.length > 0 && log.every((e) => e.setup?.model === "models/gemini-4-live"));
  const voiceOf = (e: (typeof log)[number]) => e.setup?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName;
  const read = log.filter((e) => !e.mimeType);
  check("Female reads as Kore, Male reads as Puck", voiceOf(read[0]) === "Kore" && voiceOf(read[read.length - 1]) === "Puck", read.map(voiceOf).join(" "));
  check("a recording's session names no voice", log.filter((e) => e.mimeType).every((e) => voiceOf(e) === undefined));
  const spoken = log.find((e) => e.mimeType);
  check("audio goes in as 16 kHz PCM, with the language", spoken?.mimeType === "audio/pcm;rate=16000" && spoken.setup.inputAudioTranscription?.languageCodes?.[0] === "en-US");

  console.log(failed === 0 ? "\nall passed" : `\n${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
