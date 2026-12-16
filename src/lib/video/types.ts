import { z } from "zod";

// ── Video (SPEC.md §11) ─────────────────────────────────────────────────────
// Shared shapes for video documents: the drawn region, the time anchor, the
// annotation as the player and Visual render it, and the Find result.

// Videos cap at 200 MB. Upload staging slices are the stored chunk size too, so
// completing a video upload copies staged rows to VideoChunk rows without ever
// assembling the file in memory.
export { MAX_VIDEO_BYTES, UPLOAD_CHUNK_BYTES, MEDIA_EXTENSIONS, isMediaUrl } from "@/lib/video/limits";

// A drawn region on the video frame or a page, in percent coordinates
// (0–100) of the frame — never pixels — so it stays glued to the same spot at
// any size. The video's draw tool makes a freehand closed loop (kind "path");
// kind "ellipse" stays valid for annotations drawn before the loop tool. On a
// page (SPEC.md §16) the highlighter paints strokes (kind "stroke"): each
// stroke is the points the pointer passed, `width` is the band's width in
// percent of the page's width, and the region is the band around every
// stroke. Loops drawn on pages before the highlighter stay as they are.
const percentPoint = z.tuple([z.number().min(0).max(100), z.number().min(0).max(100)]);
export const STROKE_WIDTH_MAX = 15;
export const regionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ellipse"),
    cx: z.number().min(0).max(100),
    cy: z.number().min(0).max(100),
    rx: z.number().min(0.5).max(60),
    ry: z.number().min(0.5).max(60),
  }),
  z.object({
    kind: z.literal("path"),
    points: z.array(percentPoint).min(3).max(400),
  }),
  z.object({
    kind: z.literal("stroke"),
    width: z.number().min(0.5).max(STROKE_WIDTH_MAX),
    strokes: z.array(z.array(percentPoint).min(1).max(400)).min(1).max(40),
  }),
]);
export type Region = z.infer<typeof regionSchema>;

export function parseRegion(value: unknown): Region | null {
  const parsed = regionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The region's bounding box in percent coordinates, for frame cropping and
    card placement. A stroke's box takes the band in: half its width on each
    side, in percent of the width across and, with `aspect` (the page's width
    over its height; 1 when not known), the same length down. */
export function regionBounds(
  region: Region,
  aspect = 1,
): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
} {
  if (region.kind === "ellipse") {
    return {
      x1: region.cx - region.rx,
      y1: region.cy - region.ry,
      x2: region.cx + region.rx,
      y2: region.cy + region.ry,
    };
  }
  const points = region.kind === "path" ? region.points : region.strokes.flat();
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const padX = region.kind === "stroke" ? region.width / 2 : 0;
  const padY = padX * aspect;
  return {
    x1: Math.max(0, Math.min(...xs) - padX),
    y1: Math.max(0, Math.min(...ys) - padY),
    x2: Math.min(100, Math.max(...xs) + padX),
    y2: Math.min(100, Math.max(...ys) + padY),
  };
}

/** A closed SVG path for a loop's points, in the overlay's percent space. */
export function regionPathD(points: [number, number][]): string {
  return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ") + " Z";
}

/** An open SVG path for one stroke's points: the line the band is drawn
    along. A stroke of one point is a dot: the path doubles the point so a
    round cap draws it. */
export function strokePathD(points: [number, number][]): string {
  const line = points.length === 1 ? [points[0], points[0]] : points;
  return line.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ");
}

// The time range of a video anchor. endTime is always after startTime.
export const timeRangeSchema = z
  .object({
    startTime: z.number().min(0),
    endTime: z.number().min(0),
  })
  .refine((r) => r.endTime > r.startTime, { message: "endTime must be after startTime" });

/** One annotation on the video: a note in the hidden Annotations section whose
    source carries a time range and an optional region. The overlay shows it
    while playback is inside its range; Visual lists it as a card. */
export type VideoAnnotationItem = {
  noteId: string;
  sourceId: string;
  kind: "comment" | "explain";
  content: string;
  startTime: number;
  endTime: number;
  region: Region | null;
};

export type TranscriptStatusName = "NONE" | "PENDING" | "READY" | "FAILED";

/** Audio document: a VideoAsset whose sniffed mimeType is audio/*. The pane
    renders the audio player — no frame, no circling — and everything else
    (transcript, Find, assistant, time anchors) works unchanged. */
export function isAudioMime(mimeType: string | null): boolean {
  return mimeType?.startsWith("audio/") ?? false;
}

/** What the video pane needs to know about the video. kind UPLOAD streams
    from /api/video/[documentId]; kind YOUTUBE plays through the IFrame player. */
export type VideoInfo = {
  kind: "UPLOAD" | "YOUTUBE";
  youtubeId: string | null;
  mimeType: string | null;
  size: number | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  transcriptStatus: TranscriptStatusName;
  transcriptError: string | null;
  transcriptStale: boolean; // PENDING but the run is dead; Transcribe may start again
  /** PENDING: the rungs the running attempt has tried so far and why each
      failed (SPEC.md §11); the pane shows them under Transcribing…. */
  transcriptTried: RungTried[];
  /** The voices heard (SPEC.md §11); empty = one voice, or never detected. */
  speakers: Speaker[];
  /** The transcript's lines carry times. False for a transcript pasted
      without times: its lines are matched to no moment, so nothing seeks
      from them and nothing follows playback (their times read 0). */
  transcriptTimed: boolean;
};

// A PENDING older than this is a dead run: the transcribe function timed out
// or crashed before writing FAILED. The route lets it start again; the pane
// shows Transcribe again instead of a spinner.
export const TRANSCRIBE_STALE_MS = 10 * 60 * 1000;

// Stored transcription errors are language-neutral English diagnostics
// (lib/video/transcribe.ts): one reason, or every rung's reason joined by
// " · ". The reader never sees them as stored when they are long: a known
// class has a UI string under video.err*, a ladder's whole list reads
// Transcription failed, and only a short single reason shows as stored. The
// transcript pane and the Stitch box describe a failed transcript through
// this one map.
export type TranscriptErrorKey =
  | "video.errBlocked"
  | "video.errFailed"
  | "video.errNoSpeech"
  | "video.errTooLarge"
  | "video.errCaptions"
  | "video.errNotConfigured";

// A stored reason longer than this never shows as stored.
const TRANSCRIPT_ERROR_MAX = 80;

export function transcriptErrorKey(message: string): TranscriptErrorKey | null {
  // YouTube's bot check: the reason most YouTube ladders fail with.
  if (/not a bot|captcha/i.test(message)) return "video.errBlocked";
  // Several rungs, several reasons: no one class names them.
  if (message.includes(" · ")) return "video.errFailed";
  if (/no speech found/i.test(message)) return "video.errNoSpeech";
  if (/transcription cap/i.test(message)) return "video.errTooLarge";
  if (/caption/i.test(message)) return "video.errCaptions";
  if (/is not set/i.test(message)) return "video.errNotConfigured";
  return message.length > TRANSCRIPT_ERROR_MAX ? "video.errFailed" : null;
}

export function transcriptIsStale(
  status: TranscriptStatusName,
  startedAt: Date | null,
): boolean {
  return (
    status === "PENDING" &&
    (startedAt === null || Date.now() - startedAt.getTime() > TRANSCRIBE_STALE_MS)
  );
}

/** One voice in a recording (SPEC.md §11): the id its lines carry, and the
    name the recording gave it — or "Speaker 2" when nobody named it. */
export type Speaker = { id: string; name: string };

export const speakerSchema = z.object({ id: z.string(), name: z.string() });

/** The stored roster, or [] for anything else (never detected, one voice). */
export function parseSpeakers(value: unknown): Speaker[] {
  const parsed = z.array(speakerSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** One rung the running transcription attempt tried, and why it failed. */
export type RungTried = { rung: string; reason: string };
const rungTriedSchema = z.object({ rung: z.string(), reason: z.string() });

/** VideoAsset.transcriptTried as stored: [{rung, reason}], or nothing. */
export function parseTried(value: unknown): RungTried[] {
  const parsed = z.array(rungTriedSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** One transcript line: a TRANSCRIPT block with its time range. */
export type TranscriptLine = {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  /** Which voice says it — a Speaker id. Null = one voice, or not detected. */
  speaker: string | null;
};

// Past the last line, the line stays lit this long before the highlight goes
// out — a video whose speech ends before the video does.
const TAIL_GRACE_SECONDS = 5;

/** The line being spoken at `t`: the last line that has started (SPEC.md §11).

    Not the first line whose range contains `t`. Provider ranges overlap — a
    YouTube auto-caption cue routinely runs seconds past the next cue's start,
    so grouped lines overlap too — and they leave gaps at pauses. Reading the
    first range containing `t` lights the earlier line while the later one is
    being spoken, and lights nothing inside a gap. The last start at or before
    `t` is right in both cases: a line stays lit until the next line starts.

    `lines` must be in start order, which is the order they are stored in. */
export function activeLineAt<T extends { startTime: number; endTime: number }>(
  lines: T[],
  t: number,
): T | null {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].startTime <= t) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (found === -1) return null;
  const line = lines[found];
  // The last line holds to its own end, not forever.
  if (
    found === lines.length - 1 &&
    t > Math.max(line.endTime, line.startTime) + TAIL_GRACE_SECONDS
  ) {
    return null;
  }
  return line;
}

// The transcript pane's paragraphs (SPEC.md §11, reader.tsx TranscriptBody).
// A paragraph closes when the speaker changes, at a clear speech gap, or once
// it is long enough and the line before it finished a sentence. The hard cap
// keeps a gapless monologue from becoming one wall.
const PARAGRAPH_GAP_SECONDS = 2.5;
const PARAGRAPH_BREAK_CHARS = 700;
const PARAGRAPH_MAX_CHARS = 1400;

export function transcriptParagraphs(transcript: TranscriptLine[]): TranscriptLine[][] {
  const paragraphs: TranscriptLine[][] = [];
  let open: TranscriptLine[] = [];
  let chars = 0;
  for (const line of transcript) {
    const last = open[open.length - 1];
    const breaks =
      last !== undefined &&
      (line.speaker !== last.speaker ||
        line.startTime - last.endTime > PARAGRAPH_GAP_SECONDS ||
        chars > PARAGRAPH_MAX_CHARS ||
        (chars > PARAGRAPH_BREAK_CHARS && /[.!?。！？…”"]$/.test(last.text)));
    if (breaks) {
      paragraphs.push(open);
      open = [];
      chars = 0;
    }
    open.push(line);
    chars += line.text.length;
  }
  if (open.length > 0) paragraphs.push(open);
  return paragraphs;
}

/** One FIND match, resolved server-side from the model's block ids. */
export type VideoFindMatch = {
  startTime: number;
  endTime: number;
  explanation: string;
  quotedText: string;
  blockIds: string[];
};

// 0:07 under a minute, 1:32 under an hour, 1:02:05 over. Used everywhere a
// time renders: transcript, chips, Visual cards, the scrubber clock.
export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatTimeRange(startTime: number, endTime: number): string {
  return `${formatTime(startTime)}–${formatTime(endTime)}`;
}

// Inverse of formatTime for the composer's time inputs: "92", "1:32", "1:02:05".
export function parseTimeInput(value: string): number | null {
  const parts = value.trim().split(":");
  if (parts.length === 0 || parts.length > 3) return null;
  if (parts.some((p) => p === "" || !/^\d+(\.\d+)?$/.test(p))) return null;
  return parts.map(Number).reduce((total, n) => total * 60 + n, 0);
}
