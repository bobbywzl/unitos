// Stages come off a heartbeat stream whole or cut anywhere, and a stream
// that goes silent fails with the reader's line (lib/derive/stages.ts).
// Run: npx tsx --tsconfig tsconfig.json scripts/qa/run-stages-check.ts
import { splitStreamError, STREAM_ERROR_TOKEN } from "@/lib/derive/config";
import { guardStall, readStaged, StallError, stageToken } from "@/lib/derive/stages";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `\n     ${detail}`}`);
}

/** A response whose body sends the chunks, `gapMs` apart, then ends, or
    hangs open when `hang`. */
function stream(chunks: string[], gapMs = 0, hang = false): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of chunks) {
          if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
          controller.enqueue(encoder.encode(chunk));
        }
        if (!hang) controller.close();
      },
    }),
  );
}

async function main() {
  const payload = JSON.stringify({ ok: true, reply: "done" });
  // Whole tokens between heartbeat spaces.
  {
    const heard: string[] = [];
    const raw = await readStaged(
      stream([" ", stageToken("select"), "  ", stageToken("answer"), " ", stageToken("save"), payload]),
      (stage) => heard.push(stage),
    );
    check("stages in order", heard.join(",") === "select,answer,save", heard.join(","));
    check("payload without tokens", raw.trim() === payload, JSON.stringify(raw));
  }
  // Tokens cut at every byte.
  {
    const heard: string[] = [];
    const all = ` ${stageToken("check")} ${stageToken("save")}${payload}`;
    const raw = await readStaged(stream([...all]), (stage) => heard.push(stage));
    check("stages cut anywhere", heard.join(",") === "check,save", heard.join(","));
    check("payload cut anywhere", raw.trim() === payload);
  }
  // The error token still reads after a stage.
  {
    const raw = await readStaged(stream([" ", stageToken("answer"), `${STREAM_ERROR_TOKEN}Ran out of time.`]));
    const { error } = splitStreamError(raw);
    check("error after a stage", error === "Ran out of time.", String(error));
  }
  // A stream that keeps its heartbeat is read to the end.
  {
    const res = guardStall(stream([" ", " ", " ", payload], 40), 100);
    const text = await res.text();
    check("heartbeat keeps the stream", text.trim() === payload);
  }
  // A silent stream fails with StallError and the reader's line.
  {
    let caught: unknown = null;
    const started = Date.now();
    try {
      await guardStall(stream([" "], 0, true), 120).text();
    } catch (err) {
      caught = err;
    }
    const took = Date.now() - started;
    check("silent stream stalls", caught instanceof StallError, String(caught));
    check("stall line", caught instanceof Error && caught.message === "The connection dropped. Try again.");
    check("stall at the clock", took >= 100 && took < 1000, `${took} ms`);
  }
  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
}
void main();
