import type { ModelRole } from "@/lib/models";

// Model ids read as a family and a version (SPEC.md §2): what the bimonthly
// model update (lib/model-update.ts) compares, and what lib/models.ts reads
// to tell a ModelChoice row that is older than the role's default. No
// database and no client here: lib/models.ts imports this file.

// A parsed id: the family it belongs to and its version, newest last.
export type Parsed = { family: string; version: number[]; date: string };

function parseClaude(id: string): Parsed | null {
  if (!id.startsWith("claude-")) return null;
  const alpha: string[] = [];
  const version: number[] = [];
  let date = "";
  for (const token of id.slice("claude-".length).split("-")) {
    if (/^\d{8}$/.test(token)) date = token;
    else if (/^\d+$/.test(token)) version.push(Number(token));
    else if (/^[a-z]+$/.test(token)) alpha.push(token);
    else return null;
  }
  if (alpha.length === 0 || version.length === 0) return null;
  return { family: alpha.join("-"), version, date };
}

function parseKimi(id: string): Parsed | null {
  const m = /^kimi-k(\d+)(?:\.(\d+))?$/.exec(id);
  if (!m) return null;
  return { family: "kimi-k", version: [Number(m[1]), Number(m[2] ?? 0)], date: "" };
}

function parseGlm(id: string): Parsed | null {
  const m = /^glm-(\d+)(?:\.(\d+))?$/.exec(id);
  if (!m) return null;
  return { family: "glm", version: [Number(m[1]), Number(m[2] ?? 0)], date: "" };
}

function parseGlmFlash(id: string): Parsed | null {
  const m = /^glm-(\d+)(?:\.(\d+))?-flash$/.exec(id);
  if (!m) return null;
  return { family: "glm-flash", version: [Number(m[1]), Number(m[2] ?? 0)], date: "" };
}

function parseGemini(id: string): Parsed | null {
  const m = /^gemini-(\d+)(?:\.(\d+))?-flash$/.exec(id);
  if (!m) return null;
  return { family: "gemini-flash", version: [Number(m[1]), Number(m[2] ?? 0)], date: "" };
}

export const PARSERS: Record<ModelRole, (id: string) => Parsed | null> = {
  glm: parseGlm,
  glmFlash: parseGlmFlash,
  claude: parseClaude,
  opus: parseClaude,
  sonnet: parseClaude,
  kimi: parseKimi,
  gemini: parseGemini,
};

/** Positive when a is newer than b: version numbers first, then the date. */
export function compare(a: Parsed, b: Parsed): number {
  const n = Math.max(a.version.length, b.version.length);
  for (let i = 0; i < n; i++) {
    const d = (a.version[i] ?? 0) - (b.version[i] ?? 0);
    if (d !== 0) return d;
  }
  return a.date.localeCompare(b.date);
}

/** True when `id` is an older version of the family of `than`. False for
    another family, an id that does not parse, and the same version. */
export function olderInFamily(role: ModelRole, id: string, than: string): boolean {
  const parse = PARSERS[role];
  const a = parse(id);
  const b = parse(than);
  return Boolean(a && b && a.family === b.family && compare(a, b) < 0);
}
