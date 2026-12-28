import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { STRUCTURE_EFFORT, STRUCTURE_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import type { GraphStructure } from "@/lib/graph/structure";
import { structurePrompt } from "@/lib/prompts/structure";
import type { UsageMeta } from "@/lib/usage";
import { parseBody } from "@/lib/validate";

// A command that changes the graph's structure (SPEC.md §22):
// `POST /api/notebooks/[notebookId]/structure {command}`. Editor role, as
// the assistant's box. The cheapest model (the `structure` feature) reads
// the command with each document's title and gist and the count of links
// between two documents, and answers a tree, groups, the grid, or none: the
// command is not about the structure, and the box sends it to the assistant.
// The route writes nothing: a structure is where the nodes stand in this
// browser (lib/graph/places.ts). With no key for the model, or an answer
// that does not fit, it answers no structure and the box keeps the reading
// of its own rules (lib/graph/structure-command.ts).
const DOCUMENTS_MAX = 200;
const GIST_CHARS = 220;
const TITLE_CHARS = 140;

const requestSchema = z.object({ command: z.string().trim().min(1).max(400) });

const answerSchema = z.object({
  structure: z.enum(["tree", "groups", "grid", "none"]),
  root: z.string().nullable().optional(),
  groups: z
    .array(z.object({ name: z.string().max(60), documents: z.array(z.string().max(8)).max(DOCUMENTS_MAX) }))
    .max(12)
    .optional(),
});

/** A, B, … Z, AA, AB: a document's letter by its place in the list. */
function letterOf(index: number): string {
  let out = "";
  for (let n = index; n >= 0; n = Math.floor(n / 26) - 1) out = String.fromCharCode(65 + (n % 26)) + out;
  return out;
}
const clean = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);
const letterIn = (text: string) => text.replace(/^\[?\s*(?:document\s+)?/i, "").replace(/\]$/, "").trim().toUpperCase();

export async function POST(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const { data, error } = await parseBody(req, requestSchema);
  if (error) return error;
  const access = await notebookAccess(notebookId, "editor");
  if (access instanceof NextResponse) return access;
  if (!(await featureConfigured("structure"))) return NextResponse.json({ structure: null });

  // The title and the gist alone: a skeleton holds a line per block.
  const rows = await db.$queryRaw<{ id: string; title: string; gist: string | null }[]>`
    SELECT d."id", d."title", d."skeleton"->>'gist' AS "gist"
    FROM "NotebookDocument" nd JOIN "Document" d ON d."id" = nd."documentId"
    WHERE nd."notebookId" = ${notebookId}
    ORDER BY d."createdAt" ASC, d."id" ASC
    LIMIT ${DOCUMENTS_MAX}`;
  if (rows.length < 2) return NextResponse.json({ structure: null });
  const letters = new Map(rows.map((r, i) => [r.id, letterOf(i)]));
  const idOf = new Map(rows.map((r, i) => [letterOf(i), r.id]));
  const ids = rows.map((r) => r.id);
  const pairs = await db.docLink.groupBy({
    by: ["fromDocumentId", "toDocumentId"],
    where: { fromDocumentId: { in: ids }, toDocumentId: { in: ids } },
    _count: { _all: true },
  });
  const counts = new Map<string, number>();
  for (const p of pairs) {
    if (p.fromDocumentId === p.toDocumentId) continue;
    const key = [letters.get(p.fromDocumentId)!, letters.get(p.toDocumentId)!].sort().join("|");
    counts.set(key, (counts.get(key) ?? 0) + p._count._all);
  }

  const call = await featureCall("structure", STRUCTURE_EFFORT);
  const result = await callForJson({
    model: call.model,
    messages: [
      {
        role: "user",
        content: structurePrompt({
          command: clean(data.command, 400),
          documents: rows.map((r) => ({
            letter: letters.get(r.id)!,
            title: clean(r.title, TITLE_CHARS),
            gist: clean(r.gist ?? "", GIST_CHARS),
          })),
          links: [...counts].map(([key, count]) => {
            const [a, b] = key.split("|");
            return { a, b, count };
          }),
        }),
      },
    ],
    maxOutputTokens: STRUCTURE_MAX_OUTPUT_TOKENS,
    providerOptions: call.providerOptions,
    schema: answerSchema,
    label: "STRUCTURE",
    abortSignal: req.signal,
    usage: { userId: access.user.id || null, feature: "structure", model: call.modelId } satisfies UsageMeta,
  });
  if (!result.ok) {
    console.error(`[structure] ${result.error}`);
    return NextResponse.json({ structure: null });
  }
  const answer = result.data;
  // Every letter resolves against the documents listed; a letter that names
  // none drops.
  let structure: GraphStructure | "none";
  if (answer.structure === "tree") structure = { kind: "tree", rootId: idOf.get(letterIn(answer.root ?? "")) ?? null };
  else if (answer.structure === "grid") structure = { kind: "grid" };
  else if (answer.structure === "groups") {
    const groups = (answer.groups ?? [])
      .map((g) => ({
        name: clean(g.name, 40),
        ids: g.documents.flatMap((letter) => {
          const id = idOf.get(letterIn(letter));
          return id ? [id] : [];
        }),
      }))
      .filter((g) => g.name && g.ids.length > 0);
    // Groups that name no document: no structure, the rules' reading stands.
    if (groups.length === 0) return NextResponse.json({ structure: null });
    structure = { kind: "groups", groups };
  } else structure = "none";
  return NextResponse.json({ structure });
}
