import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

// Pin a conversation of the conversations list (SPEC.md §7): a pinned
// conversation lists under Pinned, above the dates.
//
//   POST /api/assistant/conversation/pin  { notebookId, conversationNoteId, pinned }
//     → { pinned }
//
// Only the caller's own sidebar conversation of the project is pinned. The
// pin is `Note.pinned` of the conversation note. A pin is not an edit: the
// note keeps its words, its place, and its time, which a save names as its
// base and the list sorts by.

const schema = z.object({
  notebookId: z.string().min(1),
  conversationNoteId: z.string().min(1),
  pinned: z.boolean(),
});

export async function POST(req: Request) {
  const { data, error } = await parseBody(req, schema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const t = await serverT();
  const note = await db.note.findFirst({
    where: {
      id: data.conversationNoteId,
      createdById: access.user.id,
      derivationType: "SYNTHESIS",
      sideChatOfId: null,
      sources: { none: {} },
      section: { notebookId: data.notebookId, hidden: true },
    },
    select: { id: true, updatedAt: true },
  });
  if (!note) return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
  await db.note.updateMany({
    where: { id: note.id },
    data: { pinned: data.pinned, updatedAt: note.updatedAt },
  });
  return NextResponse.json({ pinned: data.pinned });
}
