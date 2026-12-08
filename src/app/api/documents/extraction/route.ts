import { NextResponse } from "next/server";
import { z } from "zod";
import { writeExtractionDocument } from "@/lib/assistant/extraction-document";
import { notebookAccess } from "@/lib/collab";
import { modelErrorMessage } from "@/lib/derive/json-call";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

// An extraction as a new document of the project (SPEC.md §7): the
// assistant's Extract sends the extraction it just ran here, by id. The
// route reads the stored extraction itself; the client sends no quote.
const schema = z.object({
  notebookId: z.string().min(1),
  // The document the extraction is stored on; absent: the project's.
  documentId: z.string().min(1).optional(),
  distillationId: z.string().min(1),
});

export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, schema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;
  try {
    const made = await writeExtractionDocument({
      notebookId: data.notebookId,
      userId: access.user.id,
      documentId: data.documentId ?? null,
      distillationId: data.distillationId,
    });
    if (!made) return NextResponse.json({ error: t("api.extractionNotFound") }, { status: 404 });
    return NextResponse.json(made);
  } catch (err) {
    return NextResponse.json({ error: modelErrorMessage(err) }, { status: 422 });
  }
}
