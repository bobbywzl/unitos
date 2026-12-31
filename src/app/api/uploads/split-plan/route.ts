import "@/lib/pdf-runtime";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { notebookAccess } from "@/lib/collab";
import { serverT } from "@/lib/i18n/server";
import { readSplitFacts } from "@/lib/parse/pdf-split-facts";
import { splitPlan, type SplitPlan } from "@/lib/pdf-split";
import { parseBody } from "@/lib/validate";

export const maxDuration = 60;

const MAX_PDF_BYTES = 50 * 1024 * 1024;

const bodySchema = z.object({
  uploadId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
  notebookId: z.string().min(1),
});

// The split plan of a staged PDF (SPEC.md §15): the slices the upload box
// proposes before the add completes. It reads the staged chunks and writes
// nothing: the chunks stay for /api/uploads/complete. A file that is no
// PDF, or one pdf.js cannot open, answers one slice: nothing to split.
export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, bodySchema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const chunks = await db.uploadChunk.findMany({ where: { uploadId: data.uploadId }, orderBy: { index: "asc" } });
  if (chunks.length === 0) return NextResponse.json({ error: t("api.uploadNotFound") }, { status: 404 });
  const total = chunks.reduce((n, chunk) => n + chunk.data.length, 0);
  if (total > MAX_PDF_BYTES) return NextResponse.json({ error: t("api.pdfTooLarge") }, { status: 413 });
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk.data, offset);
    offset += chunk.data.length;
  }
  const whole: SplitPlan = { pageCount: 0, slices: [] };
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") return NextResponse.json(whole);
  try {
    const { pages, outline } = await readSplitFacts(bytes);
    return NextResponse.json(splitPlan(pages, outline));
  } catch (err) {
    console.warn("[split] plan failed:", err);
    return NextResponse.json(whole);
  }
}
