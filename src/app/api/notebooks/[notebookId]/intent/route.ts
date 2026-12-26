import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { INTENT_EFFORT, INTENT_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { INTENT_MAX_CHARS, INTENTS } from "@/lib/graph/intent";
import { intentPrompt } from "@/lib/prompts/intent";
import type { UsageMeta } from "@/lib/usage";
import { parseBody } from "@/lib/validate";

// The intent of the words typed in the assistant's box in the graph
// (SPEC.md §22): `POST /api/notebooks/[notebookId]/intent {text, before?}`.
// Editor role: a viewer's box has no Send. The cheapest model (the `intent`
// feature) reads the words, and the assistant's last reply when there is
// one, and answers Ask or Task. The route reads no document and writes
// nothing. With no key for the model, or an answer that does not fit, it
// answers no intent and the box keeps the reading of its own rules
// (lib/graph/intent.ts).
const BEFORE_CHARS = 400;

const requestSchema = z.object({
  text: z.string().min(1).max(INTENT_MAX_CHARS),
  before: z.string().max(20_000).optional(),
});

const answerSchema = z.object({ intent: z.enum(INTENTS) });

export async function POST(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const { data, error } = await parseBody(req, requestSchema);
  if (error) return error;
  const access = await notebookAccess(notebookId, "editor");
  if (access instanceof NextResponse) return access;
  if (!(await featureConfigured("intent"))) return NextResponse.json({ intent: null });
  const call = await featureCall("intent", INTENT_EFFORT);
  const result = await callForJson({
    model: call.model,
    messages: [
      {
        role: "user",
        content: intentPrompt({
          text: data.text.replace(/\s+/g, " ").trim(),
          before: (data.before ?? "").replace(/\s+/g, " ").trim().slice(0, BEFORE_CHARS),
        }),
      },
    ],
    maxOutputTokens: INTENT_MAX_OUTPUT_TOKENS,
    providerOptions: call.providerOptions,
    schema: answerSchema,
    label: "INTENT",
    abortSignal: req.signal,
    usage: { userId: access.user.id || null, feature: "intent", model: call.modelId } satisfies UsageMeta,
  });
  if (!result.ok) {
    console.error(`[intent] ${result.error}`);
    return NextResponse.json({ intent: null });
  }
  return NextResponse.json({ intent: result.data.intent });
}
