import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-auth";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";

// A stored feedback file (SPEC.md §18). Only the admin and the account that
// uploaded it read it. A picture, a video and a PDF open in the browser;
// every other type downloads, so an uploaded page never runs on this site.
const INLINE = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/webm",
  "video/mp4",
  "video/quicktime",
  "application/pdf",
]);

export async function GET(_req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await ctx.params;
  const t = await serverT();
  const notFound = () => NextResponse.json({ error: t("api.feedbackFileNotFound") }, { status: 404 });
  const meta = await db.feedbackFile.findUnique({ where: { id: fileId }, select: { userId: true } });
  if (!meta) return notFound();
  if (!(await isAdmin())) {
    const user = await currentUser();
    if (!user || meta.userId !== user.id) return notFound();
  }
  const file = await db.feedbackFile.findUnique({
    where: { id: fileId },
    select: { data: true, mimeType: true, name: true },
  });
  if (!file) return notFound();
  const inline = INLINE.has(file.mimeType);
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": inline ? file.mimeType : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
