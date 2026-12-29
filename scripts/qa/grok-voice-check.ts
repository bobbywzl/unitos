// Grok text to speech, the first voice of Read aloud (SPEC.md §6,
// lib/voice/grok-voice.ts), against its stand-in:
//
//   node scripts/qa/mock-services.mjs &          # :3398
//   XAI_API_KEY=mock XAI_TTS_URL=http://localhost:3398/v1/tts npx tsx scripts/qa/grok-voice-check.ts
//
// No call leaves this machine.
import { GROK_VOICES, grokSpeech, grokVoiceLanguage, grokVoiceReady } from "@/lib/voice/grok-voice";
import { speechParts } from "@/lib/voice/live";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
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

type Call = { text: string; voice_id: string; language: string; authorization: string | null };
const LOG = "http://localhost:3398/v1/tts/log";

async function main() {
  check("English text is named English", grokVoiceLanguage("The Fed held rates in June, and the market did not move.") === "en");
  check("a short English title is named English", grokVoiceLanguage("Bretton Woods") === "en");
  check("Chinese text is named Chinese", grokVoiceLanguage("美联储在六月维持利率不变。") === "zh");
  check("Spanish text is left to the model", grokVoiceLanguage("El banco central mantuvo los tipos en junio y el mercado no se movió.") === "auto");
  check("French text is left to the model", grokVoiceLanguage("La banque centrale a maintenu ses taux en juin sans surprise pour le marché.") === "auto");
  check("Female is Ara, Male is Rex", GROK_VOICES.female === "ara" && GROK_VOICES.male === "rex");
  check("the voice is ready with a key", grokVoiceReady());

  await fetch(LOG, { method: "DELETE" });
  const opts = { userId: null, startBy: Date.now() + 4_000 };
  const short = "Hello there.";
  const one = await bytesOf((await grokSpeech(short, { ...opts, voice: "female" })).audio);
  check("a text is read as 24 kHz PCM", one === Math.round(short.length * 0.05 * 24_000) * 2, `${one} bytes`);

  const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} of the long text.`).join(" ");
  const parts = speechParts(long);
  const many = await bytesOf((await grokSpeech(long, { ...opts, voice: "male", startBy: Date.now() + 4_000 })).audio);
  const want = parts.reduce((n, p) => n + Math.round(p.length * 0.05 * 24_000) * 2, 0);
  check("a long text's parts come back whole, in order", many === want, `${many} of ${want} bytes, ${parts.length} parts`);

  const log = (await (await fetch(LOG)).json()) as Call[];
  check("Female reads as Ara", log[0]?.voice_id === "ara" && log[0]?.text === short);
  check("Male reads as Rex, every part", log.length === 1 + parts.length && log.slice(1).every((c) => c.voice_id === "rex"));
  check("every call names English", log.every((c) => c.language === "en"));
  check("every call carries the key", log.every((c) => c.authorization === "Bearer mock"));

  process.env.READ_ALOUD_VOICE = "gemini";
  check("READ_ALOUD_VOICE=gemini turns the voice off", !grokVoiceReady());
  delete process.env.READ_ALOUD_VOICE;

  console.log(failed === 0 ? "\nall passed" : `\n${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
