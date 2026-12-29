import { CLAUDE_FABLE_5_2, CLAUDE_OPUS_5_6, CLAUDE_SONNET_5_6, GEMINI_FLASH, GLM_5_3, GLM_5_3_FLASH, KIMI_K3 } from "@/lib/derive/config";
import { db } from "@/lib/db";
import { providerConfigured } from "@/lib/gateway";
import { olderInFamily } from "@/lib/model-version";

// The model per role (SPEC.md §2). Each role has a default id, the constant
// in lib/derive/config.ts, and may have a ModelChoice row: the newest version
// of that family as the provider's model list publishes it, written by the
// bimonthly model update (lib/models/update.ts, /api/cron/models). The
// clients call resolveModelId on every call, so a default id follows the
// row; an id that is not a role's default is called as written.

export type ModelRole = "glm" | "glmFlash" | "kimi" | "claude" | "opus" | "sonnet" | "gemini";

// name: the model's name as the docs and the admin page say it.
export const MODEL_ROLES: Record<ModelRole, { provider: string; defaultId: string; name: string }> = {
  glm: { provider: "Z.ai", defaultId: GLM_5_3, name: "GLM 5.3" },
  glmFlash: { provider: "Z.ai", defaultId: GLM_5_3_FLASH, name: "GLM 5.3 Flash" },
  kimi: { provider: "Moonshot AI", defaultId: KIMI_K3, name: "Kimi K3" },
  claude: { provider: "Anthropic", defaultId: CLAUDE_FABLE_5_2, name: "Claude Fable 5.2" },
  opus: { provider: "Anthropic", defaultId: CLAUDE_OPUS_5_6, name: "Claude Opus 5.6" },
  sonnet: { provider: "Anthropic", defaultId: CLAUDE_SONNET_5_6, name: "Claude Sonnet 5.6" },
  gemini: { provider: "Google", defaultId: GEMINI_FLASH, name: "Gemini Flash" },
};

export const ROLE_ORDER: ModelRole[] = ["glm", "glmFlash", "kimi", "claude", "opus", "sonnet", "gemini"];

/** A GLM id: Z.ai's model, reached through the gateway or with ZAI_API_KEY. */
export function isGlmModel(modelId: string): boolean {
  return modelId.startsWith("glm-");
}

/** The role whose default this id is, or null. */
export function roleOfDefault(modelId: string): ModelRole | null {
  for (const role of ROLE_ORDER) if (MODEL_ROLES[role].defaultId === modelId) return role;
  return null;
}

/** The id a ModelChoice row gives its role, or null when the default
    stands: an empty row, and a row older than the default. The update
    writes the id it found at its last run, so a default raised in
    lib/derive/config.ts since then is newer than the row, and the row
    would hold the role on the older model until the next run. */
export function choiceStands(role: ModelRole, rowId: string): string | null {
  const id = rowId.trim();
  if (!id || olderInFamily(role, id, MODEL_ROLES[role].defaultId)) return null;
  return id;
}

// The rows, read once per process and again after CACHE_MS. A database
// failure leaves the defaults standing: a model call must never fail on the
// registry.
const CACHE_MS = 5 * 60 * 1000;
let cache: { ids: Partial<Record<ModelRole, string>>; loadedAt: number } | null = null;
let loading: Promise<void> | null = null;

async function loadChoices(): Promise<void> {
  try {
    const rows = await db.modelChoice.findMany({ select: { role: true, modelId: true } });
    const ids: Partial<Record<ModelRole, string>> = {};
    for (const row of rows) {
      if (!(row.role in MODEL_ROLES)) continue;
      const id = choiceStands(row.role as ModelRole, row.modelId);
      if (id) ids[row.role as ModelRole] = id;
    }
    cache = { ids, loadedAt: Date.now() };
  } catch (err) {
    console.warn("[models] model choices not read; defaults stand:", err);
    cache = { ids: cache?.ids ?? {}, loadedAt: Date.now() };
  }
}

async function choices(): Promise<Partial<Record<ModelRole, string>>> {
  if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache.ids;
  loading ??= loadChoices().finally(() => {
    loading = null;
  });
  await loading;
  return cache?.ids ?? {};
}

/** The id the role calls now: its row, or its default. */
export async function currentModelId(role: ModelRole): Promise<string> {
  return (await choices())[role] ?? MODEL_ROLES[role].defaultId;
}

/** A default id becomes the role's current id; any other id stays. A GLM
    id resolves to Kimi's current id when neither the gateway nor
    ZAI_API_KEY is set: Kimi K3 does every job GLM does. */
export async function resolveModelId(modelId: string): Promise<string> {
  const role = roleOfDefault(modelId);
  const id = role ? await currentModelId(role) : modelId;
  if (isGlmModel(id) && !providerConfigured("zai")) return currentModelId("kimi");
  return id;
}

/** Drop the cached rows: the next call reads the table again. The update
    job calls this after a write, so the same process calls the new id. */
export function forgetModelChoices(): void {
  cache = null;
}
