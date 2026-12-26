import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  MAX_FEEDBACK_CHARS,
  MAX_FEEDBACK_FILE_BYTES,
  MAX_FEEDBACK_FILES,
  MAX_FEEDBACK_IMAGES,
  MAX_FEEDBACK_LINKS,
} from "@/lib/feedback/limits";
import type { TFunc } from "@/lib/i18n/dictionaries";

// Feedback's server rules (SPEC.md §18): what one message may carry, and
// how a file is stored. Server only.

/** What one feedback message carries beside its words. */
export const attachmentFields = {
  // Photos: ids the images route answered with (POST /api/images), uploaded
  // by this account. Files: ids the feedback files route answered with.
  // Links: absolute http(s) URLs.
  images: z.array(z.string().min(1).max(64)).max(MAX_FEEDBACK_IMAGES).optional(),
  files: z.array(z.string().min(1).max(64)).max(MAX_FEEDBACK_FILES).optional(),
  links: z
    .array(z.string().trim().url().max(2000).refine((u) => /^https?:\/\//i.test(u), { message: "http(s) only" }))
    .max(MAX_FEEDBACK_LINKS)
    .optional(),
};

/** The words of one message: a message with a photo or a file may have none. */
export const messageField = z.string().max(MAX_FEEDBACK_CHARS);

/** The attachments of one message, each id once, or the refusal: every photo
    and every file must be one this account uploaded, so nobody's feedback
    points at another account's upload. */
export async function ownedAttachments(
  data: { images?: string[]; files?: string[]; links?: string[] },
  userId: string | null,
  t: TFunc,
): Promise<{ images: string[]; files: string[]; links: string[] } | NextResponse> {
  const images = [...new Set(data.images ?? [])];
  const files = [...new Set(data.files ?? [])];
  if (images.length > 0) {
    const owned = await db.imageAsset.count({ where: { id: { in: images }, userId, documentId: null } });
    if (owned !== images.length) return NextResponse.json({ error: t("api.imageNotFound") }, { status: 400 });
  }
  if (files.length > 0) {
    const owned = await db.feedbackFile.count({ where: { id: { in: files }, userId } });
    if (owned !== files.length) return NextResponse.json({ error: t("api.feedbackFileNotFound") }, { status: 400 });
  }
  return { images, files, links: [...new Set(data.links ?? [])] };
}

/** A file's name as stored: no path, no control characters, at most 200 characters. */
export function cleanFileName(raw: string | null): string {
  const name = (raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .split(/[\\/]/)
    .pop()!
    .trim()
    .slice(0, 200);
  return name || "file";
}

/** A content type as stored: the type alone, lowercase. */
export function cleanMimeType(raw: string | null): string {
  const type = (raw ?? "").split(";")[0].trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type.slice(0, 100) : "application/octet-stream";
}

/** Store one feedback file and answer with its id. */
export async function storeFeedbackFile(
  bytes: Uint8Array<ArrayBuffer>,
  meta: { name: string; mimeType: string; userId: string | null },
  t: TFunc,
): Promise<NextResponse> {
  if (bytes.length === 0) return NextResponse.json({ error: t("api.emptyChunk") }, { status: 400 });
  if (bytes.length > MAX_FEEDBACK_FILE_BYTES) {
    return NextResponse.json({ error: t("api.feedbackFileTooLarge") }, { status: 413 });
  }
  const file = await db.feedbackFile.create({
    data: { name: meta.name, mimeType: meta.mimeType, size: bytes.length, data: bytes, userId: meta.userId },
    select: { id: true, name: true, size: true, mimeType: true },
  });
  return NextResponse.json(file, { status: 201 });
}
