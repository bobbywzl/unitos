// The YouTube ladder's rungs that YouTube's bot check cannot reach
// (SPEC.md §11), against their stand-ins:
//
//   node scripts/qa/mock-services.mjs &      # :3398
//   SUPADATA_API_KEY=mock SUPADATA_API_URL=http://localhost:3398/v1/transcript \
//   GEMINI_API_KEY=mock GEMINI_API_URL=http://localhost:3398 \
//   npx tsx scripts/qa/youtube-ladder-check.ts
//
// The rungs that ask YouTube itself are skipped. No call leaves this machine.
import { LadderExhausted, transcribe } from "@/lib/video/transcribe";
import { serviceSegments } from "@/lib/video/transcript-service";
import { transcriptErrorKey } from "@/lib/video/types";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const MOCK = "http://localhost:3398";
async function mode(value: Record<string, string>) {
  await fetch(`${MOCK}/mock/mode`, { method: "POST", body: JSON.stringify(value) });
}

// The rungs on this server's IP: what YouTube refuses.
const BLOCKED = ["YouTube captions", "YouTube captions (browser)", "YouTube audio"];
const source = { kind: "youtube" as const, youtubeId: "dQw4w9WgXcQ" };

// The reason the pane showed whole before (the report's own text, shortened).
const DUMP =
  "YouTube captions: ANDROID: Sign in to confirm you’re not a bot; IOS: Sign in to confirm you’re not a bot · YouTube captions (browser): page track: the page names no caption tracks · YouTube audio: ANDROID: Sign in to confirm you’re not a bot · Gemini: no speech found";

async function main() {
  const cues = serviceSegments({ content: [{ text: " one ", offset: 1500, duration: 2000 }, { text: "two", offset: 4000, duration: 0 }, { text: "" , offset: 9000, duration: 100 }] });
  check("the service's cues are seconds", cues.length === 2 && cues[0].start === 1.5 && cues[0].end === 3.5 && cues[0].text === "one");
  check("a cue with no length gets a range", cues[1].end > cues[1].start);
  let threw = "";
  try {
    serviceSegments({ content: [] });
  } catch (err) {
    threw = err instanceof Error ? err.message : "";
  }
  check("no cues is no speech found", threw === "no speech found");

  await mode({ supadata: "ok", gemini: "ok" });
  let result = await transcribe(source, { skip: BLOCKED });
  check("the transcript service answers", result.provider === "Transcript service" && result.segments.length === 5, `${result.provider}, ${result.segments.length} segments`);

  await mode({ supadata: "job" });
  result = await transcribe(source, { skip: BLOCKED, deadline: Date.now() + 60_000 });
  check("a job is polled to its end", result.provider === "Transcript service" && result.segments.length === 5);

  await mode({ supadata: "refuse", gemini: "ok" });
  result = await transcribe(source, { skip: BLOCKED });
  check("Gemini reads the video while GEMINI_ROUTING is off", result.provider === "Gemini" && result.segments.length === 10, `${result.provider}, ${result.segments.length} segments`);
  check("each window lands on the video's clock", result.segments[2]?.start === 905, `${result.segments[2]?.start}`);

  await mode({ supadata: "refuse", gemini: "refuse" });
  let reasons = "";
  try {
    await transcribe(source, { skip: BLOCKED });
  } catch (err) {
    reasons = err instanceof LadderExhausted ? err.failures.map((f) => `${f.rung}: ${f.reason}`).join(" · ") : String(err);
  }
  check("a refused Gemini says why, not no speech found", /credits are depleted/.test(reasons) && !/no speech/.test(reasons), reasons.slice(0, 160));
  check("the service's refusal is its own words", /Video is restricted \(403\)/.test(reasons));

  check("a bot check reads YouTube blocked this video", transcriptErrorKey(DUMP) === "video.errBlocked");
  check("a ladder's list reads Transcription failed", transcriptErrorKey(reasons) === "video.errFailed");
  check("a long reason reads Transcription failed", transcriptErrorKey("x".repeat(200)) === "video.errFailed");
  check("a short reason shows as stored", transcriptErrorKey("This video has no YouTube id") === null);
  check("no speech keeps its line", transcriptErrorKey("Gemini: no speech found") === "video.errNoSpeech");

  await mode({ supadata: "ok", gemini: "ok" });
  if (failed) process.exit(1);
}

void main();
