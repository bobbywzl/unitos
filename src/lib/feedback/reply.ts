import { z } from "zod";
import { FEEDBACK_REPLY_EFFORT, FEEDBACK_REPLY_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import type { FeedbackTurn } from "@/lib/feedback/limits";
import type { Lang } from "@/lib/i18n/config";
import { translatorFor, type TKey } from "@/lib/i18n/dictionaries";
import { FEEDBACK_REPLY_MAX_CHARS, feedbackReplyPrompt } from "@/lib/prompts/feedback-reply";
import type { UsageMeta } from "@/lib/usage";

// The assistant's reply in the Feedback box (SPEC.md §18): one call of the
// feedback model over the conversation and the guide. Null when the model
// has no key or the call fails; the form then shows its sent line alone.

// The guide the assistant answers how-to questions from: the guide dialog's
// own lines (components/guide-dialog.tsx), in English.
const GUIDE: [TKey, TKey][] = [
  ["works.guideDistillHeader", "works.guideDistillBody"],
  ["works.guideCircleHeader", "works.guideCircleBody"],
  ["works.guideDefine", "works.guideDefineBody"],
  ["works.guideAssistant", "works.guideAssistantBody"],
  ["works.guideExplain", "works.guideExplainBody"],
  ["works.guideSimplify", "works.guideSimplifyBody"],
  ["works.guideColors", "works.guideColorsBody"],
  ["works.guideComment", "works.guideCommentBody"],
  ["works.guideAddTo", "works.guideAddToBody"],
  ["works.guideLink", "works.guideLinkBody"],
  ["works.guideVoice", "works.guideVoiceBody"],
  ["works.guideAssistant", "works.guidePanelAssistantBody"],
  ["panes.graph", "works.guidePanelGraphBody"],
  ["works.notes", "works.guidePanelNotesBody"],
  ["works.guidePanelAnnotations", "works.guidePanelAnnotationsBody"],
  ["works.guideDistill", "works.guidePanelDistillBody"],
  ["panes.readerView", "works.guidePanelReaderViewBody"],
  ["works.guidePanelEdits", "works.guidePanelEditsBody"],
  ["works.guideLeftOffHeader", "works.guideLeftOffBody"],
];

const replySchema = z.object({ reply: z.string().min(1).max(FEEDBACK_REPLY_MAX_CHARS * 3) });

export async function writeFeedbackReply(input: {
  lang: Lang;
  category: string;
  page: string | null;
  turns: Pick<FeedbackTurn, "role" | "text" | "images" | "files" | "links">[];
  userId: string | null;
}): Promise<string | null> {
  if (!(await featureConfigured("feedback"))) return null;
  const en = translatorFor("en");
  const call = await featureCall("feedback", FEEDBACK_REPLY_EFFORT);
  const result = await callForJson({
    model: call.model,
    messages: [
      {
        role: "user",
        content: feedbackReplyPrompt({
          lang: input.lang,
          category: input.category,
          page: input.page,
          guide: GUIDE.map(([name, body]) => `${en(name)}: ${en(body)}`),
          turns: input.turns.map((turn) => ({
            role: turn.role,
            text: turn.text.slice(0, 2000),
            photos: turn.images.length,
            files: turn.files.length,
            links: turn.links.length,
          })),
        }),
      },
    ],
    maxOutputTokens: FEEDBACK_REPLY_MAX_OUTPUT_TOKENS,
    providerOptions: call.providerOptions,
    schema: replySchema,
    label: "FEEDBACK_REPLY",
    usage: { userId: input.userId, feature: "feedback", model: call.modelId } satisfies UsageMeta,
  });
  if (!result.ok) {
    console.error(`[feedback] reply failed: ${result.error}`);
    return null;
  }
  const reply = result.data.reply.trim().slice(0, FEEDBACK_REPLY_MAX_CHARS);
  return reply || null;
}
