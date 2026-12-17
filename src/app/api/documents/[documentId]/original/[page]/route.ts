import { NextResponse } from "next/server";
import { z } from "zod";
import { documentAccess } from "@/lib/collab";
import { pageImageWidth, renderStoredPageJpeg } from "@/lib/handwritten/pages";
import { serverT } from "@/lib/i18n/server";

// A render of a large page can outlive the default timeout.
export const maxDuration = 60;

const paramsSchema = z.object({
  documentId: z.string().min(1),
  page: z.coerce.number().int().min(1).max(100_000),
});

// The Original view of a PDF import (SPEC.md §30): one page of the stored
// PDF as the PDF draws it, rendered on request and read by range
// (lib/handwritten/pages.ts). Nothing is stored and no row is written: the
// browser keeps the image (the stored file never changes, and a new renderer
// changes the URL's r). A document without a stored PDF answers 404.
export async function GET(_req: Request, ctx: { params: Promise<{ documentId: string; page: string }> }) {
  const t = await serverT();
  const parsed = paramsSchema.safeParse(await ctx.params);
  if (!parsed.success) {
    return NextResponse.json({ error: t("api.blockNotFound") }, { status: 404 });
  }
  const { documentId, page } = parsed.data;
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;

  let rendered: Awaited<ReturnType<typeof renderStoredPageJpeg>> = null;
  try {
    rendered = await renderStoredPageJpeg(documentId, page, pageImageWidth);
  } catch (err) {
    // A stored file that is not a PDF, or a page that does not draw.
    console.warn(`[original] page render failed (page ${page}):`, err);
  }
  if (!rendered) {
    return NextResponse.json({ error: t("api.blockNotFound") }, { status: 404 });
  }
  return new Response(rendered.image, {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" },
  });
}
