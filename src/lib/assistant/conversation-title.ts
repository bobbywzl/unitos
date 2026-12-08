import { z } from "zod";
import { parseTurnContent } from "@/lib/assistant/attachments";
import { parseTranscript } from "@/lib/conversation";
import { db } from "@/lib/db";
import {
  ANNOTATIONS_SECTION_TITLE,
  CONVERSATION_TITLE_EFFORT,
  CONVERSATION_TITLE_MAX_OUTPUT_TOKENS,
} from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { clipWords, markdownPreview } from "@/lib/markdown-preview";
import { CONVERSATION_TITLE_MAX_CHARS, conversationTitlePrompt } from "@/lib/prompts/conversation-title";
import type { UsageMeta } from "@/lib/usage";

// The conversation title (SPEC.md §7): the phrase the conversations list
// shows for a conversation of the sidebar assistant. AI writes it once, from
// the conversation's first message and first answer, and it is stored as the
// conversation note's gist (Note.gist), which the list already reads. A
// conversation with no answer yet takes none; a conversation whose title
// fails keeps none, and the list shows its first message's words, as before.
// Nothing else of the note changes: its content and its time stay.

/** The most conversations one request titles. */
export const CONVERSATION_TITLE_MAX_IDS = 40;
const BATCH = 10;
// A long message or answer is cut for the prompt: the title comes from its start.
const MESSAGE_CHARS = 600;
const ANSWER_CHARS = 600;

/** The notes that hold a sidebar conversation, whoever started it: in the
    hidden Annotations section, with no sources, and no side chat. */
export const SIDEBAR_CONVERSATION = {
  derivationType: "SYNTHESIS" as const,
  sideChatOfId: null,
  sources: { none: {} },
  section: { hidden: true, title: ANNOTATIONS_SECTION_TITLE },
};

const titlesSchema = z.object({
  titles: z
    .array(z.object({ id: z.string().min(1), title: z.string().min(1).max(CONVERSATION_TITLE_MAX_CHARS * 3) }))
    .max(BATCH),
});

/** The first message and the first answer of a transcript; null with either missing. */
function firstExchange(content: string): { message: string; answer: string } | null {
  const turns = parseTranscript(content);
  const at = turns.findIndex((turn) => turn.role === "user");
  if (at < 0) return null;
  const reply = turns.slice(at + 1).find((turn) => turn.role === "assistant");
  if (!reply) return null;
  const message = parseTurnContent(turns[at].content).content.replace(/\s+/g, " ").trim().slice(0, MESSAGE_CHARS);
  const answer = markdownPreview(reply.content).slice(0, ANSWER_CHARS);
  return message && answer ? { message, answer } : null;
}

/** Write the conversation title of each listed sidebar conversation that has
    none. Answers {<noteId>: <title>} for the ones written. */
export async function writeConversationTitles(
  noteIds: string[],
  userId: string | null,
): Promise<Record<string, string>> {
  const titles: Record<string, string> = {};
  if (noteIds.length === 0 || !(await featureConfigured("conversation-title"))) return titles;
  const notes = await db.note.findMany({
    where: { id: { in: noteIds.slice(0, CONVERSATION_TITLE_MAX_IDS) }, gist: null, ...SIDEBAR_CONVERSATION },
    select: { id: true, content: true, updatedAt: true },
  });
  const ready = notes.flatMap((n) => {
    const exchange = firstExchange(n.content);
    return exchange ? [{ id: n.id, updatedAt: n.updatedAt, ...exchange }] : [];
  });
  const batches: (typeof ready)[] = [];
  for (let i = 0; i < ready.length; i += BATCH) batches.push(ready.slice(i, i + BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const call = await featureCall("conversation-title", CONVERSATION_TITLE_EFFORT);
      const result = await callForJson({
        model: call.model,
        messages: [
          {
            role: "user",
            content: conversationTitlePrompt({
              conversations: batch.map((c) => ({ id: c.id, message: c.message, answer: c.answer })),
            }),
          },
        ],
        maxOutputTokens: CONVERSATION_TITLE_MAX_OUTPUT_TOKENS,
        providerOptions: call.providerOptions,
        schema: titlesSchema,
        label: "CONVERSATION_TITLE",
        usage: { userId, feature: "conversation-title", model: call.modelId } satisfies UsageMeta,
      });
      if (!result.ok) {
        console.error(`[conversation-title] ${result.error}`);
        return;
      }
      const byId = new Map(batch.map((c) => [c.id, c]));
      for (const { id, title } of result.data.titles) {
        const note = byId.get(id);
        const text = clipWords(
          title.replace(/^["'“”‘’「『]+|["'“”‘’」』.。]+$/g, ""),
          CONVERSATION_TITLE_MAX_CHARS,
        );
        if (!note || text === "" || titles[id] !== undefined) continue;
        // Only a note unchanged since it was read takes the title, and only
        // one with none: a save in the meantime keeps its turns and its
        // time, and the next ask writes the title. The title is not an
        // edit: the note keeps its time, which a save names as its base.
        const written = await db.note.updateMany({
          where: { id, gist: null, updatedAt: note.updatedAt },
          data: { gist: text, updatedAt: note.updatedAt },
        });
        if (written.count > 0) titles[id] = text;
      }
    }),
  );
  return titles;
}
