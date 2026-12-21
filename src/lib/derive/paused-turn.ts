import type { ModelMessage } from "ai";

// A turn the model call left open (SPEC.md §7). The answer is not whole, so
// the turn runs on from where it stopped: the messages the call wrote go back
// as they are, and the next call continues them.
//
// paused: Claude's API stopped a turn that uses a server tool (the web search)
// before its end, stop_reason "pause_turn". The AI SDK reads that as a
// finished answer, so the reader got the opening line alone ("I'll check …,
// then write the full explanation."). The same request with the paused
// response after it resumes the turn; no message is added.
//
// steps: the step cap ran out on a tool call, so no step wrote the answer.
// One more call, with no tool to call, writes it from what the tools returned.

export type OpenTurn = "paused" | "steps";

/** At most this many calls continue one paused turn. */
export const MAX_RESUMES = 5;

export function openTurn(finishReason: string | null | undefined, rawFinishReason: string | null | undefined): OpenTurn | null {
  if (rawFinishReason === "pause_turn") return "paused";
  if (finishReason === "tool-calls") return "steps";
  return null;
}

/** What the next call of an open turn needs from the calls before it. */
export type Carry = {
  /** The messages the calls so far wrote, in order: they follow the request's own. */
  messages: ModelMessage[];
  /** The container Claude's code execution ran in (the web search filters its
      results there): the next call names it, or it starts in an empty one. */
  container: string | null;
  /** The step cap ran out: this call answers and calls no tool. */
  answerNow: boolean;
};

/** The container id a step's provider metadata names, if any. */
export function containerOf(providerMetadata: unknown): string | null {
  const id = (providerMetadata as { anthropic?: { container?: { id?: unknown } | null } } | undefined)?.anthropic?.container?.id;
  return typeof id === "string" && id ? id : null;
}

/** The provider options of a call that continues an open turn. */
export function carriedOptions<P>(providerOptions: P, carry: Carry | undefined): P {
  if (!carry?.container) return providerOptions;
  const anthropic = (providerOptions as { anthropic?: Record<string, unknown> } | undefined)?.anthropic;
  return { ...providerOptions, anthropic: { ...anthropic, container: { id: carry.container } } } as P;
}
