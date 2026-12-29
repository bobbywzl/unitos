import type { DerivationType } from "@prisma/client";
import { db } from "@/lib/db";
import {
  CLASSIFY_MODEL,
  CONNECT_MODEL,
  CONTENTS_MODEL,
  CONVERT_MODEL,
  DERIVATION_MODEL,
  GIST_MODEL,
  GRAMMAR_MODEL,
  GLM_5_3,
  GLM_ROUTING,
  READING_MODEL,
  KIMI_K3,
  MERGE_MODEL,
  PARSE_MODEL,
  SKELETON_MODEL,
  STITCH_MODEL,
  STITCH_SELECT_MODEL,
  STARTER_MODEL,
  INTENT_MODEL,
  STRUCTURE_MODEL,
  SUGGEST_MODEL,
  SVG_CHART_MODEL,
  VISION_MODEL,
  GEMINI_FLASH,
  GEMINI_ROUTING,
  CLAUDE_HAIKU_5_5,
  CLAUDE_SONNET_5_6,
  KIMI_ROUTING,
  PREVIOUS_CLAUDE_DEFAULT,
  VISUALIZE_MODEL,
  VOICE_CLEAN_MODEL,
  CONVERSATION_TITLE_MODEL,
  LINK_TITLE_MODEL,
  FEEDBACK_REPLY_MODEL,
  SPEAKER_VOICES_MODEL,
  VOICE_MODEL,
  ORGANIZE_MODEL,
  NOTE_ASSISTANT_MODEL,
  WEB_SEARCH_MODEL,
} from "@/lib/derive/config";
import { isGlmModel, resolveModelId } from "@/lib/models";
import { isGeminiId, modelCall, modelConfigured, modelKeyName, type Effort, type ModelCall } from "@/lib/model-call";
import { probeChatModel } from "@/lib/model-update";
import { currentLang } from "@/lib/i18n/server";

// The model per feature (SPEC.md §2). Each feature has a default, the
// constant in lib/derive/config.ts, and may have a FeatureModel row: the id
// the admin set in the gateway page's Model per function section. A call site asks
// featureCall for its feature's model and never names a constant, so the
// admin's choice reaches every call. A role's default id in a row still
// follows the role (lib/models.ts): choosing claude-opus-5-6 means the opus
// role, wherever the bimonthly model update moves it. Any other id is
// called as written.

export type Feature =
  | "define"
  | "explain"
  | "simplify"
  | "salience"
  | "extract"
  | "summarize"
  | "find"
  | "distill"
  | "formalize"
  | "ask"
  | "compare"
  | "analyze"
  | "voice"
  | "voice-clean"
  | "speaker-voices"
  | "organize"
  | "note-assistant"
  | "suggest"
  | "starter"
  | "intent"
  | "structure"
  | "conversation-title"
  | "link-title"
  | "feedback"
  | "visualize"
  | "assistant"
  | "act"
  | "web"
  | "vision"
  | "svg-chart"
  | "glossary"
  | "contents"
  | "skeleton"
  | "stitch"
  | "stitch-select"
  | "merge"
  | "gist"
  | "grammar"
  | "log"
  | "connect"
  | "parse"
  | "classify"
  | "convert";

/** Each feature's default model: the constant in lib/derive/config.ts. */
export const FEATURE_DEFAULTS: Record<Feature, string> = {
  define: DERIVATION_MODEL.DEFINE,
  explain: DERIVATION_MODEL.EXPLAIN,
  simplify: DERIVATION_MODEL.SIMPLIFY,
  salience: DERIVATION_MODEL.SALIENCE,
  extract: DERIVATION_MODEL.EXTRACT,
  summarize: DERIVATION_MODEL.SUMMARIZE,
  find: DERIVATION_MODEL.FIND,
  distill: DERIVATION_MODEL.DISTILL,
  formalize: DERIVATION_MODEL.FORMALIZE,
  ask: DERIVATION_MODEL.ASK,
  compare: DERIVATION_MODEL.COMPARE,
  analyze: DERIVATION_MODEL.ANALYZE,
  voice: VOICE_MODEL,
  "voice-clean": VOICE_CLEAN_MODEL,
  "speaker-voices": SPEAKER_VOICES_MODEL,
  organize: ORGANIZE_MODEL,
  "note-assistant": NOTE_ASSISTANT_MODEL,
  suggest: SUGGEST_MODEL,
  starter: STARTER_MODEL,
  intent: INTENT_MODEL,
  structure: STRUCTURE_MODEL,
  "conversation-title": CONVERSATION_TITLE_MODEL,
  "link-title": LINK_TITLE_MODEL,
  feedback: FEEDBACK_REPLY_MODEL,
  visualize: VISUALIZE_MODEL,
  assistant: DERIVATION_MODEL.SYNTHESIS,
  act: DERIVATION_MODEL.SYNTHESIS,
  web: WEB_SEARCH_MODEL,
  vision: VISION_MODEL,
  "svg-chart": SVG_CHART_MODEL,
  glossary: READING_MODEL,
  contents: CONTENTS_MODEL,
  skeleton: SKELETON_MODEL,
  stitch: STITCH_MODEL,
  "stitch-select": STITCH_SELECT_MODEL,
  merge: MERGE_MODEL,
  gist: GIST_MODEL,
  grammar: GRAMMAR_MODEL,
  log: GIST_MODEL,
  connect: CONNECT_MODEL,
  parse: PARSE_MODEL,
  classify: CLASSIFY_MODEL,
  convert: CONVERT_MODEL,
};

/** The model a feature falls back to when its default's client has no key:
    the assistant ran on GLM 5.3 before Gemini 3.8 Flash, and keeps running
    there on a deploy with no Gemini key rather than turning off. */
const FEATURE_FALLBACKS: Partial<Record<Feature, string>> = GLM_ROUTING
  ? {
      assistant: GLM_5_3,
      act: GLM_5_3,
      // Save as note and the note's assistant are assistant surfaces too.
      organize: GLM_5_3,
      "note-assistant": GLM_5_3,
    }
  : {};

/** The order the admin page lists the features in: the reader's tools, the
    assistant, the readings, the import. */
export const FEATURE_ORDER: Feature[] = [
  "define",
  "explain",
  "simplify",
  "salience",
  "extract",
  "distill",
  "summarize",
  "compare",
  "analyze",
  "visualize",
  "voice",
  "voice-clean",
  "speaker-voices",
  "organize",
  "note-assistant",
  "suggest",
  "starter",
  "intent",
  "structure",
  "conversation-title",
  "link-title",
  "feedback",
  "find",
  "ask",
  "formalize",
  "assistant",
  "act",
  "web",
  "vision",
  "svg-chart",
  "stitch",
  "stitch-select",
  "merge",
  "gist",
  "grammar",
  "log",
  "glossary",
  "contents",
  "skeleton",
  "connect",
  "parse",
  "classify",
  "convert",
];

export function isFeature(value: string): value is Feature {
  return value in FEATURE_DEFAULTS;
}

// A derivation type's feature: the type's name in lowercase, the same name
// the usage record carries. SYNTHESIS is the assistant.
const DERIVATION_FEATURE: Record<DerivationType, Feature> = {
  EXPLAIN: "explain",
  SIMPLIFY: "simplify",
  SALIENCE: "salience",
  EXTRACT: "extract",
  SUMMARIZE: "summarize",
  SYNTHESIS: "assistant",
  FIND: "find",
  DISTILL: "distill",
  FORMALIZE: "formalize",
  ASK: "ask",
  COMPARE: "compare",
  ANALYZE: "analyze",
  VOICE: "voice",
  VISUALIZE: "visualize",
  DEFINE: "define",
};

export function derivationFeature(type: DerivationType): Feature {
  return DERIVATION_FEATURE[type];
}

// The rows, read once per process and again after CACHE_MS, like the roles'
// rows (lib/models.ts). A database failure leaves the defaults standing.
const CACHE_MS = 5 * 60 * 1000;
let cache: { ids: Partial<Record<Feature, string>>; loadedAt: number } | null = null;
let loading: Promise<void> | null = null;

async function loadRows(): Promise<void> {
  try {
    const rows = await db.featureModel.findMany({ select: { feature: true, modelId: true } });
    const ids: Partial<Record<Feature, string>> = {};
    for (const row of rows) {
      if (isFeature(row.feature) && row.modelId.trim()) ids[row.feature] = row.modelId.trim();
    }
    cache = { ids, loadedAt: Date.now() };
  } catch (err) {
    console.warn("[models] feature models not read; defaults stand:", err);
    cache = { ids: cache?.ids ?? {}, loadedAt: Date.now() };
  }
}

const CLAUDE_DEFAULT_AFTER: Record<string, string> = Object.fromEntries(
  Object.entries(PREVIOUS_CLAUDE_DEFAULT).map(([now, before]) => [before, now]),
);

async function rows(): Promise<Partial<Record<Feature, string>>> {
  if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache.ids;
  loading ??= loadRows().finally(() => {
    loading = null;
  });
  await loading;
  return cache?.ids ?? {};
}

/** Drop the cached rows: the next call reads the table again. */
export function forgetFeatureModels(): void {
  cache = null;
}

/** The id the feature calls: its row, or its default — or the default's
    fallback when the default's client has no key. A role's default id still
    resolves to the role's current id in the client. */
export async function featureModelId(feature: Feature): Promise<string> {
  // A reader who set Chinese: every feature runs on Kimi K3 — the parse,
  // the assistant, and every tool — when Kimi K3 has its key. KIMI_K3 is
  // the kimi role's default id, so the bimonthly model update still moves
  // it. A call outside a request (cron) reads English and keeps its model.
  if (KIMI_ROUTING && (await currentLang()) === "zh" && modelConfigured(KIMI_K3)) return KIMI_K3;
  const row = (await rows())[feature];
  // A row that names a Gemini id while Gemini is off (GEMINI_ROUTING), or a
  // GLM or Kimi id while that one is off (GLM_ROUTING, KIMI_ROUTING), gives
  // way to the feature's default: the provider would refuse the call.
  // A row that names the id a Claude default had before (Claude Opus 5.5)
  // means the role, as it did when it was written: it is the default now.
  if (row && !routedOff(row)) return CLAUDE_DEFAULT_AFTER[row] ?? row;
  const id = FEATURE_DEFAULTS[feature];
  const fallback = FEATURE_FALLBACKS[feature];
  return fallback && !modelConfigured(id) ? fallback : id;
}

/** The id's provider is switched off in lib/derive/config.ts. A GLM id
    needs Kimi too when Z.ai has no key: it resolves to Kimi K3. */
export function routedOff(id: string): boolean {
  if (isGeminiId(id)) return !GEMINI_ROUTING;
  if (isGlmModel(id)) return !GLM_ROUTING;
  if (id.startsWith("kimi-")) return !KIMI_ROUTING;
  return false;
}

/** The feature a call that carries a picture runs as: the feature itself
    when its model reads pictures (Gemini, Claude, Kimi), else "vision"
    (Kimi K3) — GLM takes text alone. */
export async function pictureFeature(feature: Feature): Promise<Feature> {
  return isGlmModel(await resolveModelId(await featureModelId(feature))) ? "vision" : feature;
}

// The models a failed call runs again on, in order: the first with its key
// that is not the one that failed. A call that carries a picture needs a
// model that reads pictures (Gemini, Claude, Kimi); a text call takes GLM
// first, the cheapest, while GLM_ROUTING is on. With GLM, Kimi, and Gemini
// off, a failed Claude call runs again on the other Claude: Haiku 5.5, then
// Sonnet 5.6.
// Gemini's ids stay in the lists: while GEMINI_ROUTING is off, they have no
// key (modelConfigured) and are passed over. Claude Haiku 5.5 reads pictures
// too, after Sonnet, which reads small print better.
const PICTURE_FALLBACKS = [GEMINI_FLASH, CLAUDE_SONNET_5_6, CLAUDE_HAIKU_5_5, ...(KIMI_ROUTING ? [KIMI_K3] : [])];
const TEXT_FALLBACKS = [...(GLM_ROUTING ? [GLM_5_3] : []), ...(KIMI_ROUTING ? [KIMI_K3] : []), GEMINI_FLASH, CLAUDE_HAIKU_5_5, CLAUDE_SONNET_5_6];

/** The model a streamed call runs again on when its model failed before
    any text came (a provider's outage, its balance spent: Moonshot refused
    every Kimi K3 call at a negative balance, and Highlight & ask answered
    nothing), or null when none is left. The gateway's own fallbacks
    (litellm/config.yaml) run first under the gateway; this one runs
    without it. */
export async function fallbackCall(failedId: string, effort: Effort, picture: boolean): Promise<ModelCall | null> {
  const failed = await resolveModelId(failedId);
  for (const id of picture ? PICTURE_FALLBACKS : TEXT_FALLBACKS) {
    if ((await resolveModelId(id)) === failed || !modelConfigured(id)) continue;
    return modelCall(id, effort);
  }
  return null;
}

/** Every model a call can run again on after `failedId` failed, in
    fallbackCall's order, each resolved model once: the failed one and any
    without a key left out. */
export async function fallbackCalls(failedId: string, effort: Effort, picture: boolean): Promise<ModelCall[]> {
  const seen = new Set([await resolveModelId(failedId)]);
  const calls: ModelCall[] = [];
  for (const id of picture ? PICTURE_FALLBACKS : TEXT_FALLBACKS) {
    const resolved = await resolveModelId(id);
    if (seen.has(resolved) || !modelConfigured(id)) continue;
    seen.add(resolved);
    calls.push(await modelCall(id, effort));
  }
  return calls;
}

/** The feature's model at this effort, and the id called. */
export async function featureCall(feature: Feature, effort: Effort): Promise<ModelCall> {
  return modelCall(await featureModelId(feature), effort);
}

/** The feature's model has its key, so the feature is on. */
export async function featureConfigured(feature: Feature): Promise<boolean> {
  return modelConfigured(await featureModelId(feature));
}

// ── The admin's choice ─────────────────────────────────────────────────────

export type SetFeatureModelResult = { ok: true; modelId: string } | { ok: false; error: string };

const MODEL_ID_RX = /^[a-z0-9][a-z0-9._:-]{1,79}$/;

/** Set the feature's model. The default, or an empty id, drops the row. Any
    other id is refused when its client has no key, when the web feature
    would leave GLM and Kimi (the search is the model's provider's), or
    when one probe call on it does not answer; the feature then keeps its
    model. */
export async function setFeatureModel(feature: Feature, modelId: string): Promise<SetFeatureModelResult> {
  const id = modelId.trim();
  if (!id || id === FEATURE_DEFAULTS[feature]) {
    await db.featureModel.deleteMany({ where: { feature } });
    forgetFeatureModels();
    return { ok: true, modelId: FEATURE_DEFAULTS[feature] };
  }
  if (!MODEL_ID_RX.test(id)) return { ok: false, error: `${id} is not a model id.` };
  if (!modelConfigured(id)) {
    return { ok: false, error: `${modelKeyName(id)} is not set.` };
  }
  if (feature === "web" && !(isGlmModel(id) || id.startsWith("kimi-"))) {
    return { ok: false, error: "The assistant with Web on searches with its model's provider: a GLM or Kimi id." };
  }
  try {
    await probeChatModel(id);
  } catch (err) {
    return { ok: false, error: `${id} did not answer the probe: ${err instanceof Error ? err.message : String(err)}` };
  }
  await db.featureModel.upsert({
    where: { feature },
    create: { feature, modelId: id },
    update: { modelId: id },
  });
  forgetFeatureModels();
  return { ok: true, modelId: id };
}
