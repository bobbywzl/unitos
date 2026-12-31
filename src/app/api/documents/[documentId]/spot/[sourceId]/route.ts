import { NextResponse } from "next/server";
import { z } from "zod";
import { documentAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { fetchFigureImage } from "@/lib/derive/figure";
import { CROP_PAGE_WIDTH, cropBox } from "@/lib/figure-crop";
import { renderStoredPagePng } from "@/lib/handwritten/pages";
import { serverT } from "@/lib/i18n/server";
import { imageUrlOf } from "@/lib/original/image-anchor";
import { parseRegion, type Region } from "@/lib/video/types";

// Rendering a PDF page can outlive the default timeout.
export const maxDuration = 60;

const paramsSchema = z.object({ documentId: z.string().min(1), sourceId: z.string().min(1) });

// The highlighted part of an image or a page, as a picture: what a source
// with a region stands on, cropped to the region with the region drawn on
// it. The annotation's card and the note show it (components/region-spot.tsx).
// The region stands on an image of the document, a PAGE block, or a page of
// a PDF import's Original view (SPEC.md §16, §30).
export async function GET(_req: Request, ctx: { params: Promise<{ documentId: string; sourceId: string }> }) {
  const t = await serverT();
  const parsed = paramsSchema.safeParse(await ctx.params);
  if (!parsed.success) return NextResponse.json({ error: t("api.blockNotFound") }, { status: 404 });
  const { documentId, sourceId } = parsed.data;
  const source = await db.source.findUnique({
    where: { id: sourceId },
    select: {
      documentId: true,
      region: true,
      page: true,
      startTime: true,
      blockId: true,
      note: { select: { color: true } },
      document: { select: { sourceUrl: true } },
    },
  });
  const region = parseRegion(source?.region);
  if (!source || source.documentId !== documentId || !region || source.startTime !== null) {
    return NextResponse.json({ error: t("api.blockNotFound") }, { status: 404 });
  }
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;

  const block = await db.block.findFirst({
    where: { id: source.blockId, documentId },
    select: { type: true, html: true, text: true, page: true },
  });
  const page = source.page ?? (block?.type === "PAGE" ? block.page : null);
  const imageUrl = page === null ? imageUrlOf(block) : null;
  const whole =
    page !== null
      ? await renderStoredPagePng(documentId, page, CROP_PAGE_WIDTH)
      : imageUrl
        ? ((await fetchFigureImage(imageUrl, source.document?.sourceUrl))?.bytes ?? null)
        : null;
  const png = whole ? await drawSpot(whole, region, HUES[source.note.color ?? ""] ?? CLAY) : null;
  if (!png) return NextResponse.json({ error: t("api.blockNotFound") }, { status: 404 });
  const body = new Uint8Array(png.byteLength);
  body.set(png);
  return new Response(body, {
    headers: {
      "Content-Type": "image/png",
      // A source's region is never rewritten.
      "Cache-Control": "private, max-age=86400",
    },
  });
}

const SPOT_MAX = 720;
const CLAY = "246, 160, 107";
// A kept highlight paints in its color (components/reader/hues.ts).
const HUES: Record<string, string> = { clay: CLAY, sage: "143, 160, 115", gold: "217, 165, 74", plum: "167, 139, 250" };

/** The region's part of the picture, with room around it, and the region
    drawn on it as the page draws it. Null when the picture cannot be read. */
async function drawSpot(whole: Uint8Array, region: Region, hue: string): Promise<Uint8Array | null> {
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(Buffer.from(whole));
    const { x, y, width: sw, height: sh } = cropBox(region, img.width, img.height, 6);
    if (sw < 4 || sh < 4) return null;
    const scale = Math.min(2, SPOT_MAX / Math.max(sw, sh));
    const canvas = createCanvas(Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale)));
    const c = canvas.getContext("2d");
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.drawImage(img, x, y, sw, sh, 0, 0, canvas.width, canvas.height);
    const at = ([px, py]: [number, number]): [number, number] => [
      ((px / 100) * img.width - x) * scale,
      ((py / 100) * img.height - y) * scale,
    ];
    const trace = (points: [number, number][]) => {
      c.beginPath();
      points.forEach((p, i) => {
        const [cx, cy] = at(p);
        if (i === 0) c.moveTo(cx, cy);
        else c.lineTo(cx, cy);
      });
    };
    c.lineCap = "round";
    c.lineJoin = "round";
    if (region.kind === "stroke") {
      c.strokeStyle = `rgba(${hue}, 0.34)`;
      c.lineWidth = Math.max(2, (region.width / 100) * img.width * scale);
      for (const points of region.strokes) {
        trace(points.length === 1 ? [points[0], points[0]] : points);
        c.stroke();
      }
    } else if (region.kind === "path") {
      trace(region.points);
      c.closePath();
      c.strokeStyle = `rgb(${hue})`;
      c.lineWidth = Math.max(2, canvas.width / 240);
      c.stroke();
    }
    return new Uint8Array(canvas.toBuffer("image/png"));
  } catch (err) {
    console.warn("[spot] crop failed:", err);
    return null;
  }
}
