import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { VOICE_CLEAN_EFFORT, VOICE_CLEAN_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { serverT } from "@/lib/i18n/server";
import { voiceCleanPrompt } from "@/lib/prompts/voice-clean";
import type { UsageMeta } from "@/lib/usage";
import { parseBody } from "@/lib/validate";
import { cleanFits, VOICE_CLEAN_MAX_CHARS } from "@/lib/voice/clean";

// The clean-up of voice typing (SPEC.md §6). The page sends the words the
// reader just typed by voice; the answer is the same words without the
// fillers, the false starts, and the repeats, which the page puts in their
// place. Nothing is stored and nothing is written here.
//
//   POST /api/speech/clean  { text }  → { text }
//
// The answer is the text as it was sent when the model is not set, fails,
// or answers a text that is not a clean-up of what was sent (`cleanFits`):
// the page then leaves the reader's words as they are.

export const maxDuration = 60;

const requestSchema = z.object({ text: z.string().min(1).max(VOICE_CLEAN_MAX_CHARS) });
const answerSchema = z.object({ text: z.string().max(VOICE_CLEAN_MAX_CHARS * 2) });

export async function POST(req: Request) {
  const t = await serverT();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  const { data, error } = await parseBody(req, requestSchema);
  if (error) return error;
  if (!(await featureConfigured("voice-clean"))) return NextResponse.json({ text: data.text });

  const call = await featureCall("voice-clean", VOICE_CLEAN_EFFORT);
  const result = await callForJson({
    model: call.model,
    messages: [{ role: "user", content: voiceCleanPrompt({ text: data.text }) }],
    maxOutputTokens: VOICE_CLEAN_MAX_OUTPUT_TOKENS,
    providerOptions: call.providerOptions,
    schema: answerSchema,
    label: "VOICE_CLEAN",
    abortSignal: req.signal,
    usage: { userId: user.id || null, feature: "voice-clean", model: call.modelId } satisfies UsageMeta,
  });
  if (!result.ok || result.truncated) {
    if (!result.ok) console.error(`[voice-clean] ${result.error}`);
    return NextResponse.json({ text: data.text });
  }
  const cleaned = result.data.text.trim();
  return NextResponse.json({ text: cleanFits(data.text, cleaned) ? cleaned : data.text });
}
