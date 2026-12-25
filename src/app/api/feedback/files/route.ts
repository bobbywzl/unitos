import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { cleanFileName, cleanMimeType, storeFeedbackFile } from "@/lib/feedback/store";
import { serverT } from "@/lib/i18n/server";

export const maxDuration = 60;

// One file for feedback (SPEC.md §18), up to 4 MB in one request: a file, a
// PDF, a short screen recording. The body is the file; ?name= is its name.
// A larger file goes in chunks (POST /api/uploads, then
// /api/feedback/files/complete).
export async function POST(req: Request) {
  const t = await serverT();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("api.signInRequired") }, { status: 401 });
  const bytes = new Uint8Array(await req.arrayBuffer());
  return storeFeedbackFile(
    bytes,
    {
      name: cleanFileName(new URL(req.url).searchParams.get("name")),
      mimeType: cleanMimeType(req.headers.get("content-type")),
      userId: user.id,
    },
    t,
  );
}
