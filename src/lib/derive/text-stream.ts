import type { ModelMessage, TextStreamPart, ToolSet } from "ai";
import { CiteTagStream } from "@/lib/cite-tags";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { containerOf, MAX_RESUMES, openTurn, type Carry } from "@/lib/derive/paused-turn";

// A streamed text derivation, read for the client (SPEC.md §4): EXPLAIN,
// SIMPLIFY, ANALYZE, SUMMARIZE, ASK, and the assistant's answer.
//
// Kimi K3 reasons before it writes, and its reasoning sends no text: the
// connection carries no byte until the first text delta, and an idle
// connection dies at proxies (the DISTILL heartbeat's reason). So a heartbeat
// space goes out every HEARTBEAT_MS until the first text delta;
// splitStreamError drops the spaces on the client.
//
// The AI SDK's textStream drops error parts, so a failed call — a bad key, no
// balance, a rate limit, a rejected request — would end as an empty stream.
// This reads fullStream and throws with the reason. A stream that ends with no
// text throws too when the output budget ran out (the reasoning spent it) or
// the model declined. Resolves to the text the model wrote.
//
// A turn the call left open — paused by the API, or out of steps on a tool
// call (lib/derive/paused-turn.ts) — runs on when the caller gives `resume`:
// the next call's text follows in the same stream. A turn still open after
// that throws, so the reader never takes half an answer for the answer.
//
// The cite tags of a web answer never go out (lib/cite-tags.ts): the words
// between them do, and the text this resolves to is without them too.

export const HEARTBEAT_MS = 5_000;

type Streamed<TOOLS extends ToolSet> = {
  fullStream: AsyncIterable<TextStreamPart<TOOLS>>;
  response?: PromiseLike<{ messages: ModelMessage[] }>;
};

export async function streamTextTo<TOOLS extends ToolSet>(
  result: Streamed<TOOLS>,
  send: (chunk: string) => void,
  options: {
    t: TFunc;
    onPart?: (part: TextStreamPart<TOOLS>) => void;
    /** The call that continues an open turn. */
    resume?: (carry: Carry) => Streamed<TOOLS>;
  },
): Promise<string> {
  let text = "";
  let started = false;
  let stepEnded = false;
  let finishReason: string | null = null;
  let rawFinishReason: string | null = null;
  const carry: Carry = { messages: [], container: null, answerNow: false };
  let resumes = 0;
  let current = result;
  let open: ReturnType<typeof openTurn> = null;
  const cites = new CiteTagStream();
  const write = (words: string) => {
    if (!words) return;
    text += words;
    send(words);
  };
  const heartbeat = setInterval(() => send(" "), HEARTBEAT_MS);
  try {
    for (;;) {
      finishReason = null;
      rawFinishReason = null;
      for await (const part of current.fullStream) {
        options.onPart?.(part);
        if (part.type === "text-delta") {
          if (!started) {
            started = true;
            clearInterval(heartbeat);
          }
          // The words after a tool step start a paragraph of their own: the
          // line before a search never runs into the answer.
          if (stepEnded && part.text) {
            stepEnded = false;
            if (text && !/\n\s*$/.test(text)) write("\n\n");
          }
          write(cites.push(part.text));
        } else if (part.type === "error") {
          throw part.error instanceof Error ? part.error : new Error(String(part.error));
        } else if (part.type === "abort") {
          // Stop (SPEC.md §6): the reader left, and the route persists nothing.
          throw new Error("The reader stopped the derivation.");
        } else if (part.type === "finish-step") {
          stepEnded = true;
          carry.container = containerOf(part.providerMetadata) ?? carry.container;
        } else if (part.type === "finish") {
          finishReason = part.finishReason;
          rawFinishReason = part.rawFinishReason ?? null;
        }
      }
      open = openTurn(finishReason, rawFinishReason);
      if (!open || !options.resume || !current.response) break;
      // One call answers after the step cap; a turn it leaves open stays open.
      if (resumes >= MAX_RESUMES || carry.answerNow) break;
      resumes++;
      carry.messages.push(...(await current.response).messages);
      carry.answerNow = open === "steps";
      console.log(`[text-stream] turn left open (${open}), call ${resumes + 1} continues it`);
      current = options.resume({ ...carry, messages: [...carry.messages] });
    }
    write(cites.end());
  } finally {
    clearInterval(heartbeat);
  }
  if (open && options.resume) throw new Error(options.t("api.answerNotFinished"));
  if (!text.trim()) {
    if (finishReason === "length") throw new Error(options.t("api.outputBudgetSpent"));
    if (finishReason === "content-filter") throw new Error(options.t("api.modelDeclined"));
  }
  return text;
}
