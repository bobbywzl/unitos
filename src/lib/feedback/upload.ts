import { FEEDBACK_ONE_REQUEST_BYTES } from "@/lib/feedback/limits";
import { UPLOAD_CHUNK_BYTES } from "@/lib/video/limits";

// Upload one feedback file (SPEC.md §18): in one request up to 4 MB, in
// chunks above (POST /api/uploads, then /api/feedback/files/complete), as
// an image goes up (lib/images.ts). Throws on any failure; the form shows
// its one line.

export type UploadedFile = { id: string; name: string; size: number; mimeType: string };

async function ok(res: Response): Promise<Response> {
  if (!res.ok) throw new Error(`upload ${res.status}`);
  return res;
}

export async function uploadFeedbackFile(file: Blob, name: string): Promise<UploadedFile> {
  const type = file.type || "application/octet-stream";
  if (file.size <= FEEDBACK_ONE_REQUEST_BYTES) {
    const res = await ok(
      await fetch(`/api/feedback/files?name=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "Content-Type": type },
        body: file,
      }),
    );
    return (await res.json()) as UploadedFile;
  }
  const uploadId = crypto.randomUUID();
  const chunks = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
  for (let index = 0; index < chunks; index++) {
    const start = index * UPLOAD_CHUNK_BYTES;
    await ok(
      await fetch(`/api/uploads?uploadId=${uploadId}&index=${index}`, {
        method: "POST",
        body: file.slice(start, start + UPLOAD_CHUNK_BYTES),
      }),
    );
  }
  const res = await ok(
    await fetch("/api/feedback/files/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId, chunks, name, mimeType: type }),
    }),
  );
  return (await res.json()) as UploadedFile;
}
