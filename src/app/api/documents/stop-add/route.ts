import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { isAddId } from "@/lib/add-cancel";
import { serverT } from "@/lib/i18n/server";

const bodySchema = z.object({ addId: z.string().refine(isAddId) });

// Stop on a running add (SPEC.md §15): the add's id goes into AddCancel, and
// the add's own request ends before it saves (lib/ingest-response.ts). The
// id is one the browser made for its own add; the row names no document and
// changes none.
export async function POST(req: Request) {
  const t = await serverT();
  if (!(await currentUser())) return NextResponse.json({ error: t("api.signInRequired") }, { status: 401 });
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: t("api.validationFailed") }, { status: 400 });
  await db.addCancel.upsert({ where: { id: body.data.addId }, update: {}, create: { id: body.data.addId } });
  // Old rows go: an add runs for minutes, a row is read within them.
  await db.addCancel.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });
  return NextResponse.json({ ok: true });
}
