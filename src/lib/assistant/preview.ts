import { db } from "@/lib/db";
import { renderPdfPagesJpeg } from "@/lib/handwritten/pages";

// The preview of a PDF attached to an assistant message (SPEC.md §7): its
// first page as a stored image, which the attachment's tile draws. Server only.

// Wide enough to read when the tile opens the preview.
const PREVIEW_WIDTH = 900;

/** The stored image's id, or null when the page does not render: the
    attachment still sends, its tile shows the name alone. */
export async function storePdfPreview(bytes: Uint8Array, userId: string): Promise<string | null> {
  try {
    let id: string | null = null;
    // pdf.js detaches the buffer it receives: render a copy.
    await renderPdfPagesJpeg(new Uint8Array(bytes), [1], PREVIEW_WIDTH, async (_page, image) => {
      const stored = await db.imageAsset.create({
        data: { mimeType: "image/jpeg", size: image.length, data: image, userId },
        select: { id: true },
      });
      id = stored.id;
      return false;
    });
    return id;
  } catch (err) {
    console.warn("[assistant] attach: no preview:", err instanceof Error ? err.message : String(err));
    return null;
  }
}
