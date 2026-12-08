import { DEFAULT_LANG, isLang, LANG_COOKIE } from "@/lib/i18n/config";
import { translate } from "@/lib/i18n/dictionaries";

// Stages on the heartbeat stream (SPEC.md §6): a run that answers over the
// heartbeat stream (Stitch, Extract) says which step it is on, in-band, so
// the page shows the step list, the bar, and the time of the ingest
// progress card (components/reader/ingest-progress.tsx) from real steps,
// never a simulated timer. A stage is the token STAGE_OPEN + key + "\u0000"
// between the heartbeat spaces. The route sends stages only to a request
// that asks for them (`progress: true`): a page loaded before this shipped
// reads the stream whole and would not parse a token.
const STAGE_OPEN = "\u0000stage:";
const STAGE_RX = /\u0000stage:([a-z-]+)\u0000/g;

/** One stage, as the route writes it into the stream. */
export function stageToken(key: string): string {
  return `${STAGE_OPEN}${key}\u0000`;
}

// The stream's heartbeat is a byte every 5 seconds (a space, or an empty
// line on an NDJSON stream), so a stream with no byte for this long is a
// connection that dropped without saying so: the run ends with a line that
// says so, in place of a status that never changes.
export const STALL_MS = 45_000;

/** The stream gave no byte for STALL_MS. Its message is the reader's line. */
export class StallError extends Error {
  constructor() {
    super(stallLine());
    this.name = "StallError";
  }
}

function stallLine(): string {
  const value =
    typeof document === "undefined"
      ? undefined
      : document.cookie.match(new RegExp(`(?:^|; )${LANG_COOKIE}=([^;]+)`))?.[1];
  return translate(isLang(value) ? value : DEFAULT_LANG, "common.runStalled");
}

/** The same response, its body failing with StallError once no byte has
    arrived for `ms`. A hidden tab's timers run late and its stream may be
    held, so the clock starts again when the tab shows. */
export function guardStall(res: Response, ms = STALL_MS): Response {
  if (!res.body) return res;
  const reader = res.body.getReader();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let ended = false;
  let onShow: (() => void) | null = null;
  const stop = () => {
    ended = true;
    if (timer) clearTimeout(timer);
    if (onShow) document.removeEventListener("visibilitychange", onShow);
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const arm = () => {
        if (ended) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          if (ended) return;
          if (typeof document !== "undefined" && document.visibilityState === "hidden") return arm();
          stop();
          controller.error(new StallError());
          void reader.cancel().catch(() => {});
        }, ms);
      };
      if (typeof document !== "undefined") {
        onShow = () => {
          if (document.visibilityState === "visible") arm();
        };
        document.addEventListener("visibilitychange", onShow);
      }
      arm();
      void (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (ended) return;
            if (done) break;
            arm();
            controller.enqueue(value);
          }
          stop();
          controller.close();
        } catch (err) {
          if (ended) return;
          stop();
          controller.error(err);
        }
      })();
    },
    cancel(reason) {
      stop();
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** Read a heartbeat stream to its end: `onStage` hears each stage as it
    arrives, and the text comes back without the stage tokens (the payload
    JSON or the error token, lib/derive/config.ts splitStreamError). Throws
    StallError when the stream goes silent. */
export async function readStaged(res: Response, onStage?: (key: string) => void): Promise<string> {
  const body = guardStall(res).body;
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let heard = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    if (!onStage) continue;
    const stages = [...raw.matchAll(STAGE_RX)];
    for (const stage of stages.slice(heard)) onStage(stage[1]);
    heard = stages.length;
  }
  return raw.replace(STAGE_RX, "");
}
