import { z } from "zod";
import { outboundFetch } from "@/lib/outbound-fetch";
import { recordUsage } from "@/lib/usage";
import { normalizeSegments, type TranscriptSegment } from "@/lib/video/segments";
import { youtubeWatchUrl } from "@/lib/video/youtube";

// The transcript service rung (SPEC.md §11): Supadata reads the video from
// its own network, which YouTube does not bot-check the way it checks a
// datacenter IP. It answers with the video's caption track, or, when the
// video has none, with a transcript it writes from the audio. One request;
// a video past 20 minutes without captions answers 202 with a job to poll.
// SUPADATA_API_URL points a local run at a stand-in server (scripts/qa).

const DEFAULT_URL = "https://api.supadata.ai/v1/transcript";
const POLL_MS = 2_000;
// With no deadline from the caller, a job is given this long.
const JOB_BUDGET_MS = 150_000;

/** SUPADATA_API_KEY is set, so the transcript service rung runs. */
export function transcriptServiceConfigured(): boolean {
  return Boolean(process.env.SUPADATA_API_KEY);
}

const cueSchema = z.object({ text: z.string(), offset: z.number().min(0), duration: z.number().min(0) });
const transcriptSchema = z.object({ content: z.array(z.unknown()) });
const jobSchema = z.object({ jobId: z.string().min(1) });
const statusSchema = z.object({
  status: z.enum(["queued", "active", "completed", "failed"]),
  content: z.unknown().optional(),
  error: z.unknown().optional(),
});

/** The segments of a transcript answer: cues with their start and length in
    milliseconds. Throws when the answer holds no cues. */
export function serviceSegments(body: unknown): TranscriptSegment[] {
  const parsed = transcriptSchema.safeParse(body);
  if (!parsed.success) throw new Error("answer was not a transcript");
  const segments = parsed.data.content.flatMap((item) => {
    const cue = cueSchema.safeParse(item);
    if (!cue.success || cue.data.text.trim() === "") return [];
    return [
      {
        start: cue.data.offset / 1000,
        // A cue with no length still needs a range to anchor to.
        end: (cue.data.offset + (cue.data.duration || 2000)) / 1000,
        text: cue.data.text.replace(/\s+/g, " ").trim(),
      },
    ];
  });
  if (segments.length === 0) throw new Error("no speech found");
  return normalizeSegments(segments);
}

function errorText(body: unknown, status: number): string {
  const detail = z
    .object({ message: z.string().optional(), error: z.string().optional(), details: z.string().optional() })
    .safeParse(body);
  const text = detail.success ? (detail.data.message ?? detail.data.details ?? detail.data.error) : undefined;
  return text ? `${text} (${status})` : `request failed (${status})`;
}

/** The transcript of a YouTube video from the transcript service. Throws
    with the reason when the key is not set, the service refuses, or the job
    does not finish before the deadline. */
export async function serviceTranscript(
  youtubeId: string,
  opts: { deadline?: number; userId?: string | null } = {},
): Promise<TranscriptSegment[]> {
  const key = process.env.SUPADATA_API_KEY;
  if (!key) throw new Error("SUPADATA_API_KEY is not set");
  const base = (process.env.SUPADATA_API_URL || DEFAULT_URL).replace(/\/+$/, "");
  const headers = { "x-api-key": key };
  const deadline = opts.deadline ?? Date.now() + JOB_BUDGET_MS;
  const signal = () => AbortSignal.timeout(Math.max(1_000, deadline - Date.now()));

  const res = await outboundFetch(
    `${base}?url=${encodeURIComponent(youtubeWatchUrl(youtubeId))}&mode=auto`,
    { headers, signal: signal() },
  );
  const body: unknown = await res.json().catch(() => null);
  let segments: TranscriptSegment[];
  if (res.status === 202) {
    const job = jobSchema.safeParse(body);
    if (!job.success) throw new Error("job answer was not readable");
    segments = await pollJob(`${base}/${encodeURIComponent(job.data.jobId)}`, headers, deadline, signal);
  } else if (res.status === 206) {
    throw new Error("the service found no transcript");
  } else if (!res.ok) {
    throw new Error(errorText(body, res.status));
  } else {
    segments = serviceSegments(body);
  }
  // The service bills per request, not per token: about a tenth of a cent
  // for a caption track.
  recordUsage({ userId: opts.userId ?? null, feature: "transcribe", model: "supadata-transcript" }, {}, 0.001);
  return segments;
}

async function pollJob(
  url: string,
  headers: Record<string, string>,
  deadline: number,
  signal: () => AbortSignal,
): Promise<TranscriptSegment[]> {
  while (Date.now() < deadline - POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const res = await outboundFetch(url, { headers, signal: signal() });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new Error(errorText(body, res.status));
    const status = statusSchema.safeParse(body);
    if (!status.success) throw new Error("job status was not readable");
    if (status.data.status === "completed") return serviceSegments(status.data);
    if (status.data.status === "failed") {
      const error = status.data.error;
      const detail = z.object({ message: z.string() }).safeParse(error);
      throw new Error(
        `the service's job failed${typeof error === "string" ? `: ${error}` : detail.success ? `: ${detail.data.message}` : ""}`,
      );
    }
  }
  throw new Error("the service's job ran out of time");
}
