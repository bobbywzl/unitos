import { NextResponse } from "next/server";
import { z } from "zod";
import { documentAccess, peopleByIds } from "@/lib/collab";
import { db } from "@/lib/db";
import { keepCurrentVersion, VERSION_FIELDS } from "@/lib/docs/versions";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

const keepSchema = z.object({ name: z.string().trim().min(1).max(100).optional() });

/** The most history rows one answer carries, newest first. */
const EDITS = 5000;

// A blank document's version history (SPEC.md §29). GET lists the versions,
// newest first, with the current version (the live document), who changed
// which paragraph and when (the history's rows, so Show changes colors each
// change by the person who made it), and those people. POST keeps the live text as a version at once: Name current
// version names it (or the version that already holds it), and Restore this
// version keeps the text it replaces.
export async function GET(_req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: {
      richTextRev: true,
      richTextSavedAt: true,
      richTextSavedBy: true,
      createdAt: true,
      versions: { orderBy: { rev: "desc" }, select: VERSION_FIELDS },
    },
  });
  if (!document) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  const current = {
    rev: document.richTextRev,
    savedAt: document.richTextSavedAt ?? document.createdAt,
    userId: document.richTextSavedBy,
  };
  const rows = await db.blockEdit.findMany({
    where: { documentId, userId: { not: null }, blockId: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: EDITS,
    select: { blockId: true, userId: true, createdAt: true },
  });
  const edits = rows.flatMap((r) => (r.blockId && r.userId ? [{ blockId: r.blockId, userId: r.userId, at: r.createdAt }] : []));
  const ids = [current.userId, ...document.versions.map((v) => v.userId), ...edits.map((e) => e.userId)].filter(
    (id): id is string => Boolean(id),
  );
  return NextResponse.json({ current, versions: document.versions, edits, people: await peopleByIds([...new Set(ids)]) });
}

export async function POST(req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const access = await documentAccess(documentId, "editor");
  if (access instanceof NextResponse) return access;
  const { data, error } = await parseBody(req, keepSchema);
  if (error) return error;
  const version = await keepCurrentVersion(documentId, data.name ?? null);
  if (!version) return NextResponse.json({ error: t("api.notBlankDocument") }, { status: 400 });
  if (version === "empty") return NextResponse.json({ error: t("api.versionEmpty"), reason: "empty" }, { status: 400 });
  return NextResponse.json(version);
}
