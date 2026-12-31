import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";

export const maxDuration = 60;

// One chunk of a large upload. Vercel caps a request body at about 4.5 MB,
// so the client splits big files and sends each piece here; /api/uploads/complete
// assembles them and runs normal ingest. Chunks are staging rows only.
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_CHUNKS = 64; // 200 MB total at 3.5 MB per chunk (videos; PDFs cap at 50 MB)

const paramsSchema = z.object({
  uploadId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
  index: z.coerce.number().int().min(0).max(MAX_CHUNKS - 1),
});

export async function POST(req: Request) {
  const t = await serverT();
  const { searchParams } = new URL(req.url);
  const params = paramsSchema.safeParse({
    uploadId: searchParams.get("uploadId"),
    index: searchParams.get("index"),
  });
  if (!params.success) {
    return NextResponse.json(
      { error: t("api.validationFailed"), issues: params.error.issues },
      { status: 400 },
    );
  }

  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) {
    return NextResponse.json({ error: t("api.emptyChunk") }, { status: 400 });
  }
  if (bytes.length > MAX_CHUNK_BYTES) {
    return NextResponse.json({ error: t("api.chunkTooLarge") }, { status: 413 });
  }

  const { uploadId, index } = params.data;
  if (index === 0) {
    // Abandoned uploads (complete never ran) sweep out after a day.
    await db.uploadChunk.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    });
  }
  await db.uploadChunk.upsert({
    where: { uploadId_index: { uploadId, index } },
    update: { data: bytes },
    create: { uploadId, index, data: bytes },
  });
  return NextResponse.json({ ok: true });
}

// A split's staged chunks, cleared once its slices are added (SPEC.md §15):
// each slice's add left them staged for the others. Chunks nobody clears
// sweep out after a day, as an abandoned upload's do.
export async function DELETE(req: Request) {
  const t = await serverT();
  const uploadId = z.string().regex(/^[a-zA-Z0-9-]{8,64}$/).safeParse(new URL(req.url).searchParams.get("uploadId"));
  if (!uploadId.success) return NextResponse.json({ error: t("api.validationFailed") }, { status: 400 });
  await db.uploadChunk.deleteMany({ where: { uploadId: uploadId.data } });
  return NextResponse.json({ ok: true });
}
