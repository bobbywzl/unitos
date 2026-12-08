import { generateText } from "ai";
import { claude, claudeConfigured, claudeOptions } from "@/lib/claude";
import { CLAUDE_HAIKU_5_5, GEMINI_FLASH, GEMINI_ROUTING } from "@/lib/derive/config";
import { gatewayConfigured, gatewayHeaders, gatewayUrl, keyFor, providerConfigured } from "@/lib/gateway";
import { currentModelId } from "@/lib/models";
import { outboundFetch } from "@/lib/outbound-fetch";
import { recordUsage } from "@/lib/usage";
import { regionBounds, type Region } from "@/lib/video/types";
import { youtubeWatchUrl } from "@/lib/video/youtube";

// Usage telemetry for the admin usage page: whose call, for which function.
export type GeminiUsageMeta = { userId: string | null; feature: string };

// The Gemini API root. Under the gateway (lib/gateway.ts) it is the gateway's
// Gemini pass-through — every path reaches Google as written, and the key is
// the app key. The one call that does not take it is the file store's
// second leg: the bytes go to the upload URL Google answers with
// (lib/video/gemini-files.ts). GEMINI_API_URL points a local run at a
// stand-in server.
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";

export function geminiBaseUrl(): string {
  if (gatewayConfigured()) return gatewayUrl("/gemini");
  return (process.env.GEMINI_API_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/** The key a Gemini call sends: the app key under the gateway, else GEMINI_API_KEY. */
export function geminiApiKey(): string | undefined {
  return keyFor("gemini");
}

/** The gateway or a key is set, so the video features are on — and Gemini
    is routed at all (GEMINI_ROUTING in lib/derive/config.ts): off, every
    Gemini path steps aside as when no key is set. */
export function geminiConfigured(): boolean {
  return GEMINI_ROUTING && providerConfigured("gemini");
}

/** A text pass for the video (naming the speakers from the lines, tidying
    a transcript) can run: on Gemini, or on Claude Haiku 5.5 while Gemini is
    off (geminiCall). A pass that reads the media itself needs Gemini. */
export function videoTextConfigured(): boolean {
  return geminiConfigured() || claudeConfigured();
}

/** A call whose parts are text alone. */
function textOnly(parts: unknown[]): string | null {
  const texts: string[] = [];
  for (const p of parts) {
    if (!p || typeof p !== "object" || Object.keys(p).length !== 1 || typeof (p as { text?: unknown }).text !== "string") return null;
    texts.push((p as { text: string }).text);
  }
  return texts.join("\n");
}

/** A text pass on Claude Haiku 5.5, as geminiCall would run it on Gemini:
    the same prompt, the same parse. */
async function claudeTextCall<T>(
  prompt: string,
  opts: { json?: boolean; maxOutputTokens: number; usage?: GeminiUsageMeta },
  parse: (text: string) => T,
): Promise<T> {
  const result = await generateText({
    model: await claude(CLAUDE_HAIKU_5_5),
    providerOptions: claudeOptions("low", CLAUDE_HAIKU_5_5),
    maxOutputTokens: Math.min(opts.maxOutputTokens, 64000),
    prompt: opts.json ? `${prompt}\n\nAnswer with the JSON alone: no fence, no words before or after it.` : prompt,
  });
  if (opts.usage) {
    recordUsage(
      { userId: opts.usage.userId, feature: opts.usage.feature, model: CLAUDE_HAIKU_5_5 },
      { inputTokens: result.usage.inputTokens ?? 0, outputTokens: result.usage.outputTokens ?? 0 },
    );
  }
  return parse(result.text);
}

// Gemini calls for video (SPEC.md §11): transcription segments and clip
// descriptions. The first model that answers wins; the alias rung means a
// retired model can never take the feature down — it always resolves to the
// current flash. A caller's parse throwing counts as a failure, so a bad
// answer from one model retries on the next. The first rung is the gemini
// role's current id (lib/models.ts): GEMINI_FLASH, or the newer version the
// bimonthly model update found.
const GEMINI_ALIAS = "gemini-flash-latest";

async function geminiModels(): Promise<string[]> {
  const current = await currentModelId("gemini");
  return Array.from(new Set([current, GEMINI_FLASH, GEMINI_ALIAS]));
}

export async function geminiCall<T>(
  parts: unknown[],
  opts: {
    json?: boolean;
    maxOutputTokens: number;
    lowResolution?: boolean;
    usage?: GeminiUsageMeta;
    /** Call Gemini whenever its key is set, GEMINI_ROUTING off too: the
        transcription of a YouTube video by URL (lib/video/transcribe.ts). */
    always?: boolean;
  },
  parse: (text: string) => T,
): Promise<T> {
  // Gemini off: a text pass runs on Claude Haiku 5.5; a pass that reads the
  // media itself cannot run (its callers check geminiConfigured first).
  if (!geminiConfigured() && !(opts.always && providerConfigured("gemini"))) {
    const prompt = textOnly(parts);
    if (prompt !== null && claudeConfigured()) return claudeTextCall(prompt, opts, parse);
    throw new Error("Gemini is off (GEMINI_ROUTING)");
  }
  const key = geminiApiKey();
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const failures: string[] = [];
  for (const model of await geminiModels()) {
    try {
      const res = await outboundFetch(
        `${geminiBaseUrl()}/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": key,
            ...(opts.usage ? gatewayHeaders(opts.usage) : {}),
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              ...(opts.json ? { responseMimeType: "application/json" } : {}),
              // Transcription needs the audio, not the pixels: low media
              // resolution cuts the video tokens a long video spends.
              ...(opts.lowResolution ? { mediaResolution: "MEDIA_RESOLUTION_LOW" } : {}),
              maxOutputTokens: opts.maxOutputTokens,
            },
          }),
        },
      );
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(detail?.error?.message ?? `request failed (${res.status})`);
      }
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          cachedContentTokenCount?: number;
        };
      };
      if (opts.usage && body.usageMetadata) {
        recordUsage(
          { userId: opts.usage.userId, feature: opts.usage.feature, model },
          {
            inputTokens: body.usageMetadata.promptTokenCount ?? 0,
            outputTokens: body.usageMetadata.candidatesTokenCount ?? 0,
            cacheReadTokens: body.usageMetadata.cachedContentTokenCount ?? 0,
          },
        );
      }
      const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      return parse(text);
    } catch (err) {
      failures.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(failures.join("; "));
}

// Token count for a request, so a long video can be split before it runs into
// the context window. Null when the count is unavailable — the caller then
// takes its normal path and lets the real call report any limit.
export async function geminiCountTokens(parts: unknown[]): Promise<number | null> {
  const key = geminiApiKey();
  if (!key) return null;
  const model = await currentModelId("gemini");
  try {
    const res = await outboundFetch(
      `${geminiBaseUrl()}/v1beta/models/${model}:countTokens`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          generateContentRequest: { model: `models/${model}`, contents: [{ role: "user", parts }] },
        }),
      },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { totalTokens?: number };
    return typeof body.totalTokens === "number" ? body.totalTokens : null;
  } catch {
    return null;
  }
}

// What is on screen in a clip of a YouTube video. EXPLAIN uses this when the
// frame cannot be captured cross-origin: Gemini watches the clip and the
// description grounds the explanation (SPEC.md §11).
export async function describeYouTubeClip(
  youtubeId: string,
  startTime: number,
  endTime: number,
  region: Region | null,
  usage?: GeminiUsageMeta,
): Promise<string> {
  const from = Math.max(0, Math.floor(startTime) - 1);
  const to = Math.max(from + 2, Math.ceil(endTime) + 1);
  const bounds = region ? regionBounds(region) : null;
  const prompt = [
    "Describe exactly what is on screen in this clip.",
    "1. Read out all visible text, numbers, labels, and chart or diagram contents verbatim.",
    "2. Describe the imagery in one or two sentences.",
    ...(bounds
      ? [
          `3. The viewer circled the area roughly ${Math.round(bounds.x1)}–${Math.round(bounds.x2)}% across and ${Math.round(bounds.y1)}–${Math.round(bounds.y2)}% down the frame. Describe that area in the most detail.`,
        ]
      : []),
    "Under 150 words. Only what is actually visible.",
  ].join("\n");
  return geminiCall(
    [
      {
        fileData: { fileUri: youtubeWatchUrl(youtubeId) },
        videoMetadata: { startOffset: `${from}s`, endOffset: `${to}s` },
      },
      { text: prompt },
    ],
    { maxOutputTokens: 1024, usage },
    (text) => {
      const trimmed = text.trim();
      if (!trimmed) throw new Error("no description returned");
      return trimmed.length > 1500 ? `${trimmed.slice(0, 1499)}…` : trimmed;
    },
  );
}
