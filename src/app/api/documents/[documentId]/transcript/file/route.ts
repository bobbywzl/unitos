import { NextResponse } from "next/server";
import { documentAccess } from "@/lib/collab";
import { serverT } from "@/lib/i18n/server";
import { TRANSCRIPT_FILE_MAX_BYTES, transcriptFileText } from "@/lib/video/transcript-file";

export const maxDuration = 60;

// A file dropped on the transcript box (SPEC.md §11) becomes text here: a
// PDF's text layer, a Word file's paragraphs, or a text file as it is. The
// bytes are the whole body. The text goes back to the box, where the reader
// sees it before Save; nothing is stored.
export async function POST(req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const access = await documentAccess(documentId, "editor");
  if (access instanceof NextResponse) return access;
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) return NextResponse.json({ error: t("api.attachmentEmpty") }, { status: 400 });
  if (bytes.length > TRANSCRIPT_FILE_MAX_BYTES) {
    return NextResponse.json({ error: t("api.transcriptFileTooLarge") }, { status: 413 });
  }
  const read = await transcriptFileText(bytes);
  if (!read.ok) {
    const key =
      read.reason === "unreadable" ? "api.attachmentUnreadable" : read.reason === "notText" ? "api.transcriptFileNotText" : "api.attachmentEmpty";
    return NextResponse.json({ error: t(key) }, { status: 422 });
  }
  return NextResponse.json({ text: read.text.slice(0, 2_000_000) });
}
