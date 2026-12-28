import { stripCiteTags } from "@/lib/cite-tags";
import type { WebSources } from "@/lib/web-search";
import { APICallError, generateText, RetryError, type ModelMessage, type ToolSet } from "ai";
import type { LanguageModel } from "ai";
import type { z } from "zod";
import {
  asksFastMode,
  atStandardSpeed,
  claude,
  CLAUDE_REFUSAL_FALLBACK,
  FAST_MODE_PRICE_FACTOR,
  isClaudeModel,
  steadyRequest,
  turnEffortFailed,
} from "@/lib/claude";
import { EXTERNAL_PENDING, externalCall, externalDir } from "@/lib/derive/external-call";
import { CLAUDE_OPUS_5_5 } from "@/lib/derive/config";
import { extractJson, parseJson } from "@/lib/derive/json";
import { carriedOptions, containerOf, MAX_RESUMES, openTurn, type Carry } from "@/lib/derive/paused-turn";
import { gatewayConfigured, gatewayHeaders } from "@/lib/gateway";
import { serverT } from "@/lib/i18n/server";
import { computeCostUsd, recordUsage, sdkTokens, type UsageMeta } from "@/lib/usage";

// truncated: the answer was cut at the output budget, and what it wrote
// before the cut is the data.
type JsonCallResult<T> = { ok: true; data: T; truncated?: boolean } | { ok: false; error: string };

// One model call's answer: its text and why it stopped.
type Attempt = { text: string; finishReason: string };

// The request's language, or English outside a request (background jobs).
async function outputBudgetSpent(): Promise<string> {
  return (await serverT())("api.outputBudgetSpent");
}

// An answer that did not parse, in the reader's words; the parser's detail
// goes to the server log.
async function answerUnreadable(): Promise<string> {
  return (await serverT())("api.answerUnreadable");
}

// The model declined: said plainly, so the reader knows why nothing landed.
async function modelRefused(): Promise<string> {
  return (await serverT())("api.modelRefused");
}

// The AI SDK's provider options, as generateText takes them.
type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

/** A model-call failure as a readable message. The route returns it to the
    client, so the toast shows the real reason, never a bare 500. */
// The reason shown on the reader's card. A message from the HTTP layer can
// quote the request's Authorization header, key included (an invalid header
// value, a failed fetch); the key never reaches the screen or the log line
// that quotes this text.
const BEARER_RX = /Bearer\s+[^\s"']+/g;
const KEY_RX = /\bsk-[A-Za-z0-9_-]{8,}/g;

export function modelErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  // An HTTP failure names the model and the status: a bare "Not Found"
  // does not say what was not found.
  const http = httpFailure(err);
  if (http && !raw.includes(String(http.status))) {
    return redacted(`${raw} (HTTP ${[http.status, http.model, http.path].filter(Boolean).join(", ")})`);
  }
  return redacted(raw);
}

function redacted(raw: string): string {
  const message = raw.replace(BEARER_RX, "Bearer [redacted]").replace(KEY_RX, "[redacted]");
  return message.length > 400 ? `${message.slice(0, 400)}…` : message;
}

/** The status, the model, and the path of a failed HTTP call, through the
    SDK's retries; null for any other error. */
export function httpFailure(err: unknown): { status: number; model: string | null; path: string | null } | null {
  const last = RetryError.isInstance(err) ? err.lastError : err;
  if (!APICallError.isInstance(last) || last.statusCode == null) return null;
  const body = last.requestBodyValues;
  const model = body && typeof body === "object" && "model" in body && typeof body.model === "string" ? body.model : null;
  // The path alone, never the host: a 404 from the gateway names its route.
  let path: string | null = null;
  try {
    path = new URL(last.url).pathname;
  } catch {
    path = null;
  }
  return { status: last.statusCode, model, path };
}

/** The id a model is called by. */
function modelIdOf(model: LanguageModel): string {
  return typeof model === "string" ? model : model.modelId;
}

// JSON-output derivations: validate strictly; on failure retry once with the error
// appended; then surface failure (SPEC.md §4). A thrown model call (API error,
// overload, oversized request) also surfaces as ok: false — never as an
// unhandled 500.
export async function callForJson<S extends z.ZodType>(params: {
  model: LanguageModel;
  messages: ModelMessage[];
  maxOutputTokens: number;
  schema: S;
  label: string;
  // Usage telemetry for the admin usage page; every call site passes it.
  usage?: UsageMeta;
  // Aborts the model call when the client disconnects (DISTILL passes the
  // request signal, so Cancel stops the generation, not just the response).
  abortSignal?: AbortSignal;
  // The options of the model's client: kimiOptions(effort) for Kimi K3,
  // claudeOptions() for Claude Fable 5.1 (lib/derive/config.ts).
  providerOptions: ProviderOptions;
  // Tools the model may call before it answers (the web search, SPEC.md §7),
  // with the step cap; the JSON is the last step's text. toolCallUsd is what
  // each call costs on top of the tokens, for the usage record.
  tools?: ToolSet;
  stopWhen?: Parameters<typeof generateText>[0]["stopWhen"];
  toolCallUsd?: number;
  // The pages a web turn read (lib/web-search.ts), for the list under the answer.
  pages?: WebSources;
}): Promise<JsonCallResult<z.infer<S>>> {
  const run = async (model: LanguageModel, messages: ModelMessage[], usage: UsageMeta | undefined) => {
    // A call that marks a cache layer keeps the top of its request the same
    // at every effort (steadyRequest, lib/claude.ts): the turn's effort
    // rides in a message of its own. An API that refuses that message (HTTP
    // 400) gets the call again as it was built.
    type Request = { providerOptions: ProviderOptions; messages: ModelMessage[]; headers: Record<string, string> };
    const generate = (request: Request, providerOptions: ProviderOptions, maxRetries?: number) =>
      generateText({
        model,
        maxOutputTokens: params.maxOutputTokens,
        providerOptions,
        // The gateway's spend logs carry the same account and function as the
        // usage record (lib/gateway.ts); nothing without the gateway.
        headers: { ...(usage ? gatewayHeaders(usage) : {}), ...request.headers },
        allowSystemInMessages: true,
        messages: request.messages,
        abortSignal: params.abortSignal,
        ...(maxRetries === undefined ? {} : { maxRetries }),
        ...(params.tools ? { tools: params.tools, stopWhen: params.stopWhen } : {}),
      });
    // A call that asks for fast mode (lib/derive/config.ts PARSE_SPEED) and
    // is refused — fast mode's own rate limit (HTTP 429), or an API that
    // does not take the field (HTTP 400) — runs at standard speed, and so
    // does the rest of this call. The fast attempt is not retried: a rate
    // limit goes to standard speed at once.
    let standardSpeed = false;
    const send = (request: Request) => {
      if (!asksFastMode(request.providerOptions)) return generate(request, request.providerOptions);
      if (standardSpeed) return generate(request, atStandardSpeed(request.providerOptions));
      return generate(request, request.providerOptions, 0).catch((err: unknown) => {
        const status = httpFailure(err)?.status;
        if (status !== 400 && status !== 429) throw err;
        console.warn(`[derive] ${params.label} fast mode refused (HTTP ${status}); running at standard speed`);
        standardSpeed = true;
        return generate(request, atStandardSpeed(request.providerOptions));
      });
    };
    // What the call cost: fast mode bills twice the standard price per token.
    const costOf = (tokens: ReturnType<typeof sdkTokens>, providerOptions: ProviderOptions, modelName: string) =>
      computeCostUsd(modelName, tokens) * (asksFastMode(providerOptions) && !standardSpeed ? FAST_MODE_PRICE_FACTOR : 1);
    const plain = { providerOptions: params.providerOptions, messages, headers: {} };
    const steady = isClaudeModel(model) ? steadyRequest(modelIdOf(model), params.providerOptions, messages) : null;
    let sent = steady ?? plain;
    let result = await send(sent).catch((err: unknown) => {
      if (!steady?.steady || !turnEffortFailed(httpFailure(err)?.status, params.label)) throw err;
      sent = plain;
      return send(plain);
    });
    // A turn Claude's API paused on its server tool (the web search) runs on:
    // the same request with what the call wrote after it
    // (lib/derive/paused-turn.ts). The JSON is the last call's text.
    const carry: Carry = { messages: [], container: null, answerNow: false };
    for (let resumes = 0; resumes < MAX_RESUMES && openTurn(result.finishReason, result.rawFinishReason) === "paused"; resumes++) {
      // The paused call was billed: its tokens and its searches are recorded.
      params.pages?.readResult(result);
      if (usage) {
        const tokens = sdkTokens(result.usage, result.providerMetadata);
        const calls = result.steps.reduce((n, step) => n + step.toolCalls.length, 0);
        recordUsage(usage, tokens, costOf(tokens, sent.providerOptions, usage.model) + (params.toolCallUsd ?? 0) * calls);
      }
      carry.messages.push(...result.response.messages);
      carry.container = containerOf(result.providerMetadata) ?? carry.container;
      console.log(`[derive] ${params.label} turn paused, call ${resumes + 2} continues it`);
      result = await send({
        providerOptions: carriedOptions(sent.providerOptions, carry),
        messages: [...sent.messages, ...carry.messages],
        headers: sent.headers,
      });
    }
    const toolCalls = params.tools ? result.steps.reduce((n, step) => n + step.toolCalls.length, 0) : 0;
    params.pages?.readResult(result);
    console.log(
      `[derive] ${params.label} cacheRead=${result.usage.inputTokenDetails.cacheReadTokens ?? 0} ` +
        `cacheWrite=${result.usage.inputTokenDetails.cacheWriteTokens ?? 0} ` +
        `output=${result.usage.outputTokens ?? 0}${params.tools ? ` toolCalls=${toolCalls}` : ""}` +
        (asksFastMode(sent.providerOptions) && !standardSpeed ? " speed=fast" : ""),
    );
    if (usage) {
      const tokens = sdkTokens(result.usage, result.providerMetadata);
      recordUsage(usage, tokens, costOf(tokens, sent.providerOptions, usage.model) + (params.toolCallUsd ?? 0) * toolCalls);
    }
    // A web turn's text carries cite tags (lib/cite-tags.ts): they come off
    // before the JSON is read.
    return { text: params.tools ? stripCiteTags(result.text) : result.text, finishReason: result.finishReason };
  };
  // A Claude call the safety classifiers declined runs once more on the
  // fallback model. Direct to Anthropic, the request's own `fallbacks`
  // field has the API do this in the same call; the gateway strips that
  // field (lib/claude.ts), so under the gateway the app does it here, and
  // the usage record names the model that answered.
  // A Claude call the API answers with 404 (the model id not served there)
  // runs once more on Claude Opus 5.5, the model the parse runs on, so the
  // feature keeps working while the admin fixes the id; the log line names
  // the id that failed.
  const firstRun = async (messages: ModelMessage[]) => {
    try {
      return await run(params.model, messages, params.usage);
    } catch (err) {
      const failedId = modelIdOf(params.model);
      if (httpFailure(err)?.status !== 404 || !isClaudeModel(params.model) || failedId === CLAUDE_OPUS_5_5) throw err;
      console.error(`[derive] ${params.label} ${failedId} answered 404; rerunning on ${CLAUDE_OPUS_5_5}:`, err);
      return run(
        await claude(CLAUDE_OPUS_5_5),
        messages,
        params.usage ? { ...params.usage, model: CLAUDE_OPUS_5_5 } : undefined,
      );
    }
  };
  const attempt = async (messages: ModelMessage[]) => {
    const first = await firstRun(messages);
    if (first.finishReason !== "content-filter" || !gatewayConfigured() || !isClaudeModel(params.model)) {
      return first;
    }
    console.warn(`[derive] ${params.label} refused; rerunning on ${CLAUDE_REFUSAL_FALLBACK}`);
    return run(
      await claude(CLAUDE_REFUSAL_FALLBACK),
      messages,
      params.usage ? { ...params.usage, model: CLAUDE_REFUSAL_FALLBACK } : undefined,
    );
  };

  // The eval's external model (lib/derive/external-call.ts): the messages go
  // to a file an agent answers; no provider is called, and no retry runs.
  const external = externalDir();
  if (external) {
    const call = externalCall(external, params.label, params.messages);
    if (call.text === null) return { ok: false, error: `${EXTERNAL_PENDING} (${call.name})` };
    const parsed = parseJson(params.schema, call.text);
    return parsed === null ? { ok: false, error: `Output was not valid JSON (${call.name}).` } : { ok: true, data: parsed };
  }

  let first: Attempt;
  try {
    first = await attempt(params.messages);
  } catch (err) {
    console.error(`[derive] ${params.label} model call failed:`, err);
    return { ok: false, error: modelErrorMessage(err) };
  }
  // Kimi K3 counts its reasoning against maxOutputTokens: a budget spent
  // before the JSON ends reports as the budget, not as cut-off JSON. What the
  // model did write before the cut is still worth keeping — extractJson
  // closes a truncated object back into valid JSON — so the budget is a
  // failure only when nothing usable came back. Retrying is pointless here:
  // the same budget cuts the second answer in the same place.
  // A refusal the fallback did not answer: the JSON retry cannot help.
  if (first.finishReason === "content-filter") return { ok: false, error: await modelRefused() };
  if (first.finishReason === "length") {
    const salvaged = parseJson(params.schema, first.text);
    if (salvaged !== null) return { ok: true, data: salvaged, truncated: true };
    return { ok: false, error: await outputBudgetSpent() };
  }
  const firstJson = extractJson(first.text);
  const firstParsed = params.schema.safeParse(firstJson);
  if (firstParsed.success) return { ok: true, data: firstParsed.data };

  const error =
    firstJson === null
      ? "Output was not valid JSON."
      : `Validation failed: ${JSON.stringify(firstParsed.error.issues.slice(0, 5))}`;
  const retryMessages: ModelMessage[] = [
    ...params.messages,
    { role: "assistant", content: first.text },
    {
      role: "user",
      content: `${error}\nReturn ONLY the corrected JSON. No other text.`,
    },
  ];
  let second: Attempt;
  try {
    second = await attempt(retryMessages);
  } catch (err) {
    console.error(`[derive] ${params.label} model call failed on retry:`, err);
    return { ok: false, error: modelErrorMessage(err) };
  }
  if (second.finishReason === "content-filter") return { ok: false, error: await modelRefused() };
  if (second.finishReason === "length") {
    const salvaged = parseJson(params.schema, second.text);
    if (salvaged !== null) return { ok: true, data: salvaged, truncated: true };
    return { ok: false, error: await outputBudgetSpent() };
  }
  const secondJson = extractJson(second.text);
  const secondParsed = params.schema.safeParse(secondJson);
  if (secondParsed.success) return { ok: true, data: secondParsed.data };
  // Neither answer parsed whole. What the second one did write still counts.
  const salvaged = parseJson(params.schema, second.text);
  if (salvaged !== null) return { ok: true, data: salvaged };
  console.warn(`[derive] ${params.label} unreadable answer: ${error}`);
  return { ok: false, error: await answerUnreadable() };
}
