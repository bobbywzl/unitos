import { db } from "@/lib/db";

// AI usage telemetry (Scalae admin pattern): one recordUsage per model call.
// costUsd is computed at write time from the list prices below, so the figure
// is locked to the price at call time. Writes are fire-and-forget and fully
// guarded — telemetry never breaks or slows a user-facing response.

// cacheWrite1h: a write the provider keeps for an hour (Anthropic, 2× the
// input price); absent where a provider has one cache price.
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h?: number };

// Moonshot serves a cache hit at 0.1× the input price and charges nothing to
// write the cache, so a cache write counts as plain input; close enough for
// Gemini's cached tier too (estimates either way).
const price = (input: number, output: number): Price => ({
  input,
  output,
  cacheRead: input * 0.1,
  cacheWrite: input,
});

// Anthropic serves a cache hit at 0.1× the input price and charges 1.25× to
// write the cache for five minutes, 2× for an hour (the document layer,
// lib/assistant/context.ts). Claude Fable 5.2 and Claude Opus 5.6 serve a
// cache hit at $0.20 flat; Claude Sonnet 5.6 at 0.05× the input price.
const anthropicPrice = (input: number, output: number, cacheRead = input * 0.1): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
  cacheWrite1h: input * 2,
});

/** Exact-match list prices, USD per 1M tokens. */
const MODEL_PRICING: Record<string, Price> = {
  // Anthropic's list prices (platform.claude.com/docs/en/about-claude/pricing,
  // read 2026-12-28). A model and the one before it are both here: a row
  // written under the older id keeps its own price.
  "claude-fable-5-2": anthropicPrice(8, 40, 0.2),
  "claude-fable-5-1": anthropicPrice(10, 50, 0.25),
  // Claude Opus 5.6 and 5.5: $4 in, $20 out, a cache hit $0.20. Before
  // 2026-12-28 these ids were priced by the family rule below ($5 and $25,
  // Claude Opus 5's price), so the rows of Claude Opus 5.5 written before
  // then count a quarter more than Anthropic billed.
  "claude-opus-5-6": anthropicPrice(4, 20, 0.2),
  "claude-opus-5-5": anthropicPrice(4, 20, 0.2),
  // Claude Sonnet 5.6 and 5.5, the assistant: $2 in, $10 out, a cache hit $0.10.
  "claude-sonnet-5-6": anthropicPrice(2, 10, 0.1),
  "claude-sonnet-5-5": anthropicPrice(2, 10, 0.1),
  // Z.ai serves a cache hit at about 0.2× the input price (GLM 5.3: $0.26 on
  // $1.40; Flash: $0.03 on $0.15) and charges nothing to write the cache.
  "glm-5.3": { input: 1.4, output: 4.4, cacheRead: 0.26, cacheWrite: 1.4 },
  "glm-5.3-flash": { input: 0.15, output: 0.5, cacheRead: 0.03, cacheWrite: 0.15 },
  "kimi-k3": price(3, 15),
  "gemini-3.7-flash": price(0.3, 2.5),
  // Gemini 3.8 Flash, the assistant: Google's price to 31 December 2026. From
  // 1 January 2027 it is $1.50 in and $7.50 out; change this line then.
  "gemini-3.8-flash": price(0.75, 3.75),
  "gemini-flash-latest": price(0.3, 2.5),
  // OpenAI: whisper-1 is per-minute — its callers pass costUsd directly.
  // gpt-4o-mini-tts: text in ($0.60/1M), audio out (≈$12/1M audio tokens).
  "whisper-1": price(0, 0),
  // Groq: per-hour transcription — its caller passes costUsd directly.
  "whisper-large-v3-turbo": price(0, 0),
  // Deepgram: per-second transcription — its caller passes costUsd directly
  // (lib/video/deepgram.ts). inputTokens on these rows is seconds of audio.
  "nova-3": price(0, 0),
  // xAI Grok Voice Transcribe: per-second transcription — its caller passes
  // costUsd directly (lib/video/grok.ts). inputTokens is seconds of audio.
  "grok-voice-transcribe-2.0": price(0, 0),
  "gpt-4o-mini-tts": price(0.6, 12),
  // Gemini 4 Live, the voice model: per minute of audio — its caller passes
  // costUsd directly (lib/voice/live.ts). The token columns are seconds of
  // audio (and, for a text read aloud, its text tokens in).
  "gemini-4-live": price(0, 0),
  // xAI Grok text to speech: $15 per 1M characters — its caller passes
  // costUsd directly (lib/voice/grok-voice.ts). outputTokens is seconds of
  // audio, inputTokens the text's tokens.
  "grok-voice-tts-1.0": price(0, 0),
  // Claude Haiku 5.5: $0.10 in, $0.50 out per 1M tokens up to a 100K-token
  // prompt; beyond it every price is five times that (LONG_PROMPT below).
  // The family rule below is Haiku 4.5's.
  "claude-haiku-5-5": anthropicPrice(0.1, 0.5),
  // Microsoft Edge read-aloud voice: free, no key.
  "edge-tts": price(0, 0),
  "text-embedding-3-small": price(0.02, 0),
  "jev-latest": price(0.042, 0), // TypeSafe Jev: output free
  // DeepL bills per character: $25 per 1M characters on the Pro API, free
  // to 500k a month on the Free API. Callers pass the character count as
  // inputTokens.
  deepl: price(25, 0),
  // Not billed per token, and the price depends on a plan this app cannot
  // read, so these record the call and $0 rather than a made-up figure: the
  // page then says how much of each ran, and never a cost that is not real.
  // A file in Gemini's store is billed on the call that reads it, not on the
  // upload (lib/video/gemini-files.ts).
  "gemini-files": price(0, 0),
  // One page opened in the browser service (lib/browser.ts): the figure
  // render and the YouTube transcript panel.
  "browser-session": price(0, 0),
  // One email sent through Resend (lib/email.ts).
  "resend-email": price(0, 0),
};

/** Family fallbacks for ids not priced exactly; first match wins. */
const FAMILY_PRICING: [RegExp, Price][] = [
  [/^glm.*flash/, price(0.15, 0.5)],
  [/^glm/, price(1.4, 4.4)],
  [/^claude.*(fable|mythos)/, anthropicPrice(10, 50)],
  [/^claude.*opus/, anthropicPrice(5, 25)],
  [/^claude.*haiku/, anthropicPrice(1, 5)],
  [/^claude.*sonnet-5/, anthropicPrice(2, 10)],
  [/^claude/, anthropicPrice(3, 15)],
  [/^kimi/, price(3, 15)],
  [/^gemini.*flash/, price(0.3, 2.5)],
  [/^gemini/, price(1.25, 10)],
  [/(^|\/)jev/, price(0.042, 0)], // jev-latest, typesafe/jev-1.13
];

export function priceFor(model: string): Price {
  const exact = MODEL_PRICING[model];
  if (exact) return exact;
  for (const [rx, p] of FAMILY_PRICING) if (rx.test(model)) return p;
  return price(3, 15); // unknown model — count it at a mid tier, never $0
}

export type TokenCounts = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  // The part of cacheWriteTokens written for an hour, at its own price.
  cacheWrite1hTokens?: number;
};

// A model whose whole call costs more once its prompt (plain input, cache
// reads, and cache writes together) passes a size: Claude Haiku 5.5 is five
// times its price on a prompt over 100,000 tokens.
const LONG_PROMPT: Record<string, { over: number; times: number }> = {
  "claude-haiku-5-5": { over: 100_000, times: 5 },
};

export function computeCostUsd(model: string, t: TokenCounts): number {
  const p = priceFor(model);
  const hour = Math.min(t.cacheWrite1hTokens ?? 0, t.cacheWriteTokens ?? 0);
  const prompt = (t.inputTokens ?? 0) + (t.cacheReadTokens ?? 0) + (t.cacheWriteTokens ?? 0);
  const long = LONG_PROMPT[model];
  const times = long && prompt > long.over ? long.times : 1;
  return (
    times *
    (((t.inputTokens ?? 0) / 1_000_000) * p.input +
      ((t.outputTokens ?? 0) / 1_000_000) * p.output +
      ((t.cacheReadTokens ?? 0) / 1_000_000) * p.cacheRead +
      ((t.cacheWriteTokens ?? 0) / 1_000_000) * p.cacheWrite +
      (hour / 1_000_000) * ((p.cacheWrite1h ?? p.cacheWrite) - p.cacheWrite))
  );
}

/** The tokens a call wrote to the cache for an hour, from the provider's
    own usage (Anthropic: usage.cache_creation.ephemeral_1h_input_tokens);
    0 where the provider reports none. */
function hourWriteTokens(providerMetadata: unknown): number {
  const anthropic = (providerMetadata as { anthropic?: { usage?: unknown } } | undefined)?.anthropic;
  const creation = (anthropic?.usage as { cache_creation?: { ephemeral_1h_input_tokens?: unknown } } | undefined)?.cache_creation;
  const n = creation?.ephemeral_1h_input_tokens;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

/** The AI SDK's usage shape → plain token counts. The SDK's inputTokens is
    every input token, the cache's reads and writes included: the plain
    input is what is left after them (noCacheTokens where the provider
    reports it). Counting inputTokens whole and the cache reads beside it
    priced every cached token twice, at the input price and at the cache
    price: a call on a cached document cost more here than the provider
    billed. */
export function sdkTokens(
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    inputTokenDetails?: { noCacheTokens?: number | null; cacheReadTokens?: number | null; cacheWriteTokens?: number | null };
  },
  // The call's provider metadata, where the caller has it: it says how much
  // of the cache write was for an hour.
  providerMetadata?: unknown,
): TokenCounts {
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  const input = usage.inputTokenDetails?.noCacheTokens ?? Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
  const hour = Math.min(hourWriteTokens(providerMetadata), cacheWrite);
  return {
    inputTokens: input,
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    ...(hour > 0 ? { cacheWrite1hTokens: hour } : {}),
  };
}

/** Two token counts summed: the steps of one stopped generation. */
export function addTokens(a: TokenCounts, b: TokenCounts): TokenCounts {
  return {
    inputTokens: (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
    outputTokens: (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
    cacheWrite1hTokens: (a.cacheWrite1hTokens ?? 0) + (b.cacheWrite1hTokens ?? 0),
  };
}

export type UsageMeta = {
  userId: string | null;
  feature: string; // explain | simplify | … | assistant | act | glossary | contents | skeleton | transcribe | describe | voice | gist | merge | stitch
  model: string;
};

// Who serves each model. Ordered; first match wins. A model no rule names
// is filed under "other", never guessed into a provider: a row under the
// wrong provider reads as that provider's spend and is worse than an
// unnamed one. Add the rule when a provider is added.
const PROVIDERS: [RegExp, string][] = [
  [/^glm/, "zai"],
  [/^claude/, "anthropic"],
  [/^(kimi|moonshot)/, "moonshot"],
  [/^(gemini|gemini-files)/, "google"],
  [/^(whisper-large|distil-whisper)/, "groq"],
  [/^nova-/, "deepgram"],
  [/^grok-/, "xai"],
  [/^(whisper-1|gpt-|text-embedding-|o[0-9])/, "openai"],
  [/^edge-tts$/, "microsoft"],
  [/^deepl$/, "deepl"],
  [/^browser-session$/, "browser"],
  [/^resend-email$/, "resend"],
  [/(^|\/)jev/, "typesafe"],
];

export function providerOf(model: string): string {
  for (const [rx, provider] of PROVIDERS) if (rx.test(model)) return provider;
  return "other";
}

/** Record one call. costUsd defaults to list price × tokens; a caller billed
    on something other than tokens (whisper per minute, Deepgram per second,
    DeepL per character) passes its own. A caller that passes costUsd — `0`
    included — always gets a row, so a free or flat-rate service still shows
    its calls; a call that says nothing at all (no tokens, no cost) writes
    nothing. */
export function recordUsage(meta: UsageMeta, tokens: TokenCounts, costUsd?: number): void {
  const total =
    (tokens.inputTokens ?? 0) +
    (tokens.outputTokens ?? 0) +
    (tokens.cacheReadTokens ?? 0) +
    (tokens.cacheWriteTokens ?? 0);
  if (total === 0 && costUsd === undefined) return;
  void db.usageEvent
    .create({
      data: {
        userId: meta.userId,
        provider: providerOf(meta.model),
        model: meta.model,
        feature: meta.feature,
        inputTokens: tokens.inputTokens ?? 0,
        outputTokens: tokens.outputTokens ?? 0,
        cacheReadTokens: tokens.cacheReadTokens ?? 0,
        cacheWriteTokens: tokens.cacheWriteTokens ?? 0,
        costUsd: costUsd ?? computeCostUsd(meta.model, tokens),
      },
    })
    .catch(() => {
      /* telemetry is best-effort — never surface to the caller */
    });
}
