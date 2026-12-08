import { NextResponse } from "next/server";
import { z } from "zod";
import { CONVERSATION_TITLE_MAX_IDS, writeConversationTitles } from "@/lib/assistant/conversation-title";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { parseBody } from "@/lib/validate";

// The conversation titles of the conversations list (SPEC.md §7). The panel
// sends the conversations of the list that have no conversation title yet —
// the ones from before the title existed, and one whose title failed — and
// the answer is the titles written now, which the list shows in place of
// the first message's words.
//
//   POST /api/assistant/conversation/title  { notebookId, conversationNoteIds }
//     → { titles: { <noteId>: <title> } }
//
// Only the caller's own conversations of the project are titled. A
// conversation left out of the answer keeps its first message's words.

export const maxDuration = 60;

const schema = z.object({
  notebookId: z.string().min(1),
  conversationNoteIds: z.array(z.string().min(1)).min(1).max(CONVERSATION_TITLE_MAX_IDS),
});

export async function POST(req: Request) {
  const { data, error } = await parseBody(req, schema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const mine = await db.note.findMany({
    where: {
      id: { in: data.conversationNoteIds },
      createdById: access.user.id,
      section: { notebookId: data.notebookId },
    },
    select: { id: true },
  });
  const titles = await writeConversationTitles(
    mine.map((n) => n.id),
    access.user.id || null,
  );
  return NextResponse.json({ titles });
}
