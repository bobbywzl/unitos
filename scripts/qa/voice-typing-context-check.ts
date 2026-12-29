// Voice typing through Grok Voice Transcribe 2.0 with key terms and context
// (SPEC.md §6; lib/voice/spoken.ts, lib/voice/keyterms.ts, lib/video/grok.ts).
//
//   node scripts/qa/mock-services.mjs &          # :3398
//   npx tsx scripts/qa/voice-typing-context-check.ts
//
// The second half calls the stand-in for xAI; no call leaves this machine.
import { grokSegments, segmentsText } from "@/lib/video/grok";
import { NoSpeech } from "@/lib/video/transcribe";
import { keytermsOf } from "@/lib/voice/keyterms";
import { wavPcm } from "@/lib/voice/live";
import { spokenText, wavAfter } from "@/lib/voice/spoken";
import { wavOf } from "@/lib/voice/wav";

const MOCK = process.env.MOCK_SERVICES ?? "http://localhost:3398";
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const word = (text: string, start: number) => ({ text, start, end: start + 0.3 });
/** `seconds` of PCM as the page sends it: a WAV file, 16-bit mono, 16 kHz. */
const wav = (seconds: number, fill = 7) => wavOf(new Uint8Array(new ArrayBuffer(Math.round(seconds * 16_000) * 2)).fill(fill), 16_000);

async function main() {
  // ── The context's words are left out ─────────────────────────────────────
  const answer = { words: [word("I", 0.2), word("have", 0.6), word("a", 1.0), word("note.", 1.3), word("Q2", 2.6), word("2018.", 3.0)] };
  check("with no context every word is answered", segmentsText(grokSegments(answer)) === "I have a note.\n\nQ2 2018." || segmentsText(grokSegments(answer)) === "I have a note. Q2 2018.", segmentsText(grokSegments(answer)));
  check("the words said before `from` are left out", segmentsText(grokSegments(answer, 2.3)) === "Q2 2018.", segmentsText(grokSegments(answer, 2.3)));
  check("a word across `from` goes where its middle falls", segmentsText(grokSegments({ words: [word("before", 1.9), word("after", 2.2)] }, 2.3)) === "after");
  check("only context heard: no segment", grokSegments(answer, 5).length === 0);
  let threw = false;
  try {
    grokSegments({ text: "I have a note. Q2 2018.", duration: 4 }, 2.3);
  } catch {
    threw = true;
  }
  check("context and no word times: refused, never typed twice", threw);

  // ── The recording without its context ────────────────────────────────────
  const cut = wavAfter(wav(3), 2);
  check("the context is cut off a WAV recording", cut !== null && wavPcm(cut)?.length === 32_000, String(cut && wavPcm(cut)?.length));
  check("a recording that is no WAV is not cut", wavAfter(new Uint8Array(new ArrayBuffer(4000)).fill(7), 1) === null);

  // ── Key terms ────────────────────────────────────────────────────────────
  const terms = keytermsOf([
    "Q2 2018",
    "q2 2018",
    "DD Notes",
    "Promises against actions: Alphabet earnings calls, 2016–2026",
    "ab",
    "  Google’s   private network ",
  ]);
  check(
    "a title is a key term; a long title gives its parts; no term twice, none too short or too long",
    JSON.stringify(terms) === JSON.stringify(["Q2 2018", "DD Notes", "Promises against actions", "Alphabet earnings calls", "2016", "2026", "Google’s private network"]),
    JSON.stringify(terms),
  );
  check("100 key terms at the most", keytermsOf(Array.from({ length: 300 }, (_, i) => `Document ${i}`)).length === 100);

  // ── Voice typing asks Grok first ─────────────────────────────────────────
  const log = async () => (await (await fetch(`${MOCK}/v1/stt/log`)).json()) as { fields: Record<string, string>; keyterms: string[] }[];
  const reset = () => fetch(`${MOCK}/v1/stt/log`, { method: "DELETE" });
  for (const key of ["XAI_API_KEY", "DEEPGRAM_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY"]) delete process.env[key];
  // The voice model's key is set and nothing answers at its address: a call
  // to it would fail, so an answer shows Grok was asked first.
  process.env.GEMINI_API_KEY = "mock";
  process.env.GEMINI_LIVE_URL = "ws://localhost:1/live";
  process.env.XAI_API_KEY = "mock";
  process.env.XAI_API_URL = `${MOCK}/v1/stt`;
  const opts = { userId: "check", language: "en-US", deadline: Date.now() + 60_000, noSpeechEnds: true };

  await reset();
  let text = await spokenText(wav(2), "audio/wav", { ...opts, typing: { keyterms: ["Q2 2018", "DD Notes"], from: 0 } });
  const sent = (await log()).at(-1);
  check("voice typing is written out by Grok, the voice model's key set or not", text === "Mock phrase 1.", text);
  check("the call carries the key terms, the language, no voices", JSON.stringify(sent?.keyterms) === JSON.stringify(["Q2 2018", "DD Notes"]) && sent?.fields.language === "en" && sent?.fields.diarize === undefined, JSON.stringify(sent));
  check("the file is still the last field", Object.keys(sent?.fields ?? {}).at(-1) === "file");

  // The second phrase comes with the first as context (2 s of it).
  text = await spokenText(wav(4), "audio/wav", { ...opts, typing: { keyterms: [], from: 2 } });
  check("a phrase sent with its context is typed once, without the context's words", text === "Mock phrase 2.", text);

  let ended: unknown = null;
  try {
    await spokenText(new Uint8Array(new ArrayBuffer(200)), "audio/webm", { ...opts, typing: {} });
  } catch (err) {
    ended = err;
  }
  check("no speech is no words, and no other model is asked", ended instanceof NoSpeech, String(ended));

  // Grok down: the phrase goes on without its context.
  process.env.XAI_API_KEY = "wrong";
  delete process.env.GEMINI_API_KEY;
  process.env.GROQ_API_KEY = "mock";
  process.env.GROQ_API_URL = `${MOCK}/openai/v1/audio/transcriptions`;
  text = await spokenText(wav(4), "audio/wav", { ...opts, typing: { from: 2 } });
  check("when Grok refuses, another rung still writes the phrase out", text.length > 0, text);

  console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
