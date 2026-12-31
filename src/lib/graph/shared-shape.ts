import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { parseStructure, type GraphStructure } from "@/lib/graph/structure";

// The shared shape of a project's graph (SPEC.md §13, NotebookGraphShape):
// where the nodes stand and the structure they were given, as the last
// editor left them. The page reads it for every person of the project, so a
// collaborator's move, Arrange, or structure shows in every open graph. No
// row = nobody shared a shape yet, and each browser keeps its own places
// (lib/graph/places.ts).

export type SharedPlaces = Record<string, { x: number; y: number }>;

/** The shape as the browser gets it. `at` orders two shapes: the newer wins. */
export type SharedShape = {
  places: SharedPlaces | null;
  structure: GraphStructure | null;
  userId: string | null;
  at: string; // ISO
};

/** One person's moves inside this time are one row of the history. */
export const ARRANGE_SITTING_MS = 10 * 60_000;
export const GRAPH_ARRANGE_KIND = "GRAPH_ARRANGE";

function placesOf(value: unknown): SharedPlaces | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const places: SharedPlaces = {};
  for (const [id, p] of Object.entries(value as Record<string, unknown>)) {
    if (!p || typeof p !== "object") continue;
    const { x, y } = p as { x?: unknown; y?: unknown };
    if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) places[id] = { x, y };
  }
  return Object.keys(places).length > 0 ? places : null;
}

/** The project's shared shape, or null. A preview build reads the production
    database before its migration runs: with no table, no shape is shared. */
export async function readSharedShape(notebookId: string): Promise<SharedShape | null> {
  try {
    const row = await db.notebookGraphShape.findUnique({ where: { notebookId } });
    if (!row) return null;
    const structure = parseStructure(row.structure);
    return {
      places: placesOf(row.places),
      structure: structure && structure.kind !== "grid" ? structure : null,
      userId: row.userId,
      at: row.updatedAt.toISOString(),
    };
  } catch {
    return null;
  }
}

/** Keep the shape an editor gave the graph. Only this project's row is
    written. `record`: the project has collaborators, so the history keeps
    one row per person per sitting. Answers the row's time. */
export async function writeSharedShape(
  notebookId: string,
  userId: string | null,
  shape: { places: SharedPlaces | null; structure: GraphStructure | null },
  record: boolean,
): Promise<string> {
  const now = new Date();
  const structure = shape.structure && shape.structure.kind !== "grid" ? shape.structure : null;
  const data = {
    places: shape.places ?? Prisma.DbNull,
    structure: structure ?? Prisma.DbNull,
    userId,
    updatedAt: now,
  };
  await db.notebookGraphShape.upsert({ where: { notebookId }, update: data, create: { notebookId, ...data } });
  if (record) {
    const last = await db.notebookEvent.findFirst({
      where: { notebookId, kind: GRAPH_ARRANGE_KIND, userId, createdAt: { gt: new Date(now.getTime() - ARRANGE_SITTING_MS) } },
      select: { id: true },
    });
    if (!last) {
      await db.notebookEvent.create({ data: { notebookId, userId, kind: GRAPH_ARRANGE_KIND, content: "" } });
    }
  }
  return now.toISOString();
}
