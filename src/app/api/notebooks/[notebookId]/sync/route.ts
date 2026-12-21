import { NextResponse } from "next/server";
import { authEnabled, currentUser } from "@/lib/auth";
import { BUILD } from "@/lib/build";
import { roleOf } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { personOf, type Person } from "@/lib/person";
import { stampVisit } from "@/lib/visit";

// The live sync poll. Open workspaces call this every few seconds: the call
// stamps the caller's presence and answers the corpus's rev plus who else has
// it open. The client refreshes when the rev moves — that is how one reader
// sees another's changes land.

const PRESENT_WINDOW_MS = 25_000;

export type SyncPresence = Person & { documentId: string | null };

export async function GET(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const user = await currentUser();
  if (!user) {
    const t = await serverT();
    return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  }
  // One read answers the role and the rev: every open tab calls this every
  // few seconds, so each round trip here is the project's baseline load.
  const notebook = await db.notebook.findUnique({
    where: { id: notebookId },
    select: { rev: true, userId: true, collaborators: { select: { email: true, role: true } } },
  });
  // A non-member answers 404, as notebookAccess does: the project's
  // existence is not disclosed.
  if (!notebook || (authEnabled() && roleOf(notebook, user) === null)) {
    const t = await serverT();
    return NextResponse.json({ error: t("common.corpusNotFound") }, { status: 404 });
  }

  // Single-reader mode has no accounts to be present as. A project shared
  // with nobody has nobody else to be present to: no stamp, no read.
  if (!authEnabled() || notebook.collaborators.length === 0) {
    return NextResponse.json({ rev: notebook.rev, people: [], build: BUILD });
  }

  // The presence stamp and the others present are independent: one round of
  // queries. The others-present query excludes the caller, so it need not
  // wait for the stamp.
  const documentId = new URL(req.url).searchParams.get("doc") || null;
  const [, , rows] = await Promise.all([
    // The visit (lib/visit.ts): kept, so the next visit knows the time away.
    stampVisit(notebookId, user.id),
    db.notebookPresence.upsert({
      where: { notebookId_userId: { notebookId, userId: user.id } },
      update: { documentId, lastSeenAt: new Date() },
      create: { notebookId, userId: user.id, documentId },
    }),
    db.notebookPresence.findMany({
      where: {
        notebookId,
        lastSeenAt: { gt: new Date(Date.now() - PRESENT_WINDOW_MS) },
        NOT: { userId: user.id },
      },
    }),
  ]);
  let people: SyncPresence[] = [];
  if (rows.length > 0) {
    const users = await db.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } } });
    const byId = new Map(users.map((u) => [u.id, u]));
    people = rows
      .map((r) => {
        const person = byId.get(r.userId);
        return person ? { ...personOf(person), documentId: r.documentId } : null;
      })
      .filter((p): p is SyncPresence => p !== null);
  }
  return NextResponse.json({ rev: notebook.rev, people, build: BUILD });
}
