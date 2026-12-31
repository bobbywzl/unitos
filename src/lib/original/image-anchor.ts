import { db } from "@/lib/db";
import { fetchFigureImage, figureContent, type FigureImage } from "@/lib/derive/figure";

// A region drawn on an image of a document (SPEC.md §30) anchors by the
// image's row (a FIGURE block that holds an <img>) and the region, in
// percent of the whole image. Offsets 0/0, the text ladder skipped, as for a
// region on a PAGE block; orphaned only when the image leaves the document.

/** The quoted text of a region on an image with no words of its own. Stored
    data stays English (SPEC.md §2). */
export const IMAGE_QUOTE = "Image";

export type ImageAnchor = { blockId: string; quotedText: string; imageUrl: string };

/** Whether a row is an image a region can stand on. */
export function imageUrlOf(block: { type: string; html: string | null; text: string } | null): string | null {
  const figure = figureContent(block);
  return figure?.kind === "image" && figure.imageUrl ? figure.imageUrl : null;
}

/** The anchor for a region on the image in `blockId`, or null when the row
    is not an image of the document. */
export async function imageAnchor(documentId: string, blockId: string | undefined): Promise<ImageAnchor | null> {
  if (!blockId) return null;
  const block = await db.block.findFirst({
    where: { id: blockId, documentId },
    select: { id: true, type: true, html: true, text: true },
  });
  const imageUrl = imageUrlOf(block);
  if (!block || !imageUrl) return null;
  return { blockId: block.id, quotedText: block.text.trim().slice(0, 500) || IMAGE_QUOTE, imageUrl };
}

/** The image's bytes for the model. */
export async function imageAnchorBytes(anchor: ImageAnchor, pageUrl?: string | null): Promise<FigureImage | null> {
  return fetchFigureImage(anchor.imageUrl, pageUrl);
}
