// Feedback (SPEC.md §18): the caps the form and the routes both keep, and
// the shape of a conversation. No zod here: the Feedback button is on every
// page.

import { UPLOAD_CHUNK_BYTES } from "@/lib/video/limits";

export const MAX_FEEDBACK_IMAGES = 6;
export const MAX_FEEDBACK_LINKS = 10;
export const MAX_FEEDBACK_FILES = 4;
export const MAX_FEEDBACK_CHARS = 4000;
/** The largest file feedback takes: three minutes of screen recording fit. */
export const MAX_FEEDBACK_FILE_BYTES = 64 * 1024 * 1024;
export const FEEDBACK_FILE_CHUNKS = Math.ceil(MAX_FEEDBACK_FILE_BYTES / UPLOAD_CHUNK_BYTES);
/** A file up to this size goes up in one request (Vercel caps a body at about 4.5 MB). */
export const FEEDBACK_ONE_REQUEST_BYTES = 4 * 1024 * 1024;
/** The sender's messages one feedback holds after its first, and the assistant's replies. */
export const MAX_FEEDBACK_FOLLOW_UPS = 20;
export const MAX_FEEDBACK_REPLIES = 12;
/** A screen recording stops by itself at this length. */
export const MAX_RECORDING_SECONDS = 180;
export const RECORDING_BITS_PER_SECOND = 2_500_000;

export type FeedbackCategory = "bug" | "idea" | "other";

/** One entry of Feedback.thread: a later message of the sender, or a reply
    of the assistant. The first message is the row's own columns. */
export type FeedbackTurn = {
  role: "user" | "assistant";
  text: string;
  images: string[];
  files: string[];
  links: string[];
  at: string;
};

/** Feedback.thread as stored, read leniently: an entry that is not a turn is left out. */
export function readThread(value: unknown): FeedbackTurn[] {
  if (!Array.isArray(value)) return [];
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const e = entry as Record<string, unknown>;
    if ((e.role !== "user" && e.role !== "assistant") || typeof e.text !== "string") return [];
    return [
      {
        role: e.role,
        text: e.text,
        images: strings(e.images),
        files: strings(e.files),
        links: strings(e.links),
        at: typeof e.at === "string" ? e.at : "",
      },
    ];
  });
}

/** Where the admin and the uploader read a stored file from. */
export function feedbackFileUrl(id: string): string {
  return `/api/feedback/files/${id}`;
}

/** "3.2 MB", "640 KB". */
export function fileSizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
