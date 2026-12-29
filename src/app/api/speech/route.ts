import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { gatewayConfigured, gatewayHeaders, gatewayModelId, gatewayUrl, keyFor, providerConfigured } from "@/lib/gateway";
import { serverT } from "@/lib/i18n/server";
import { recordUsage } from "@/lib/usage";
import { parseBody } from "@/lib/validate";
import { DEFAULT_VOICE } from "@/lib/voice/choice";
import { EDGE_TTS_MODEL, edgeSpeech } from "@/lib/voice/edge";
import { GROK_VOICE_RATE, grokSpeech, grokVoiceReady } from "@/lib/voice/grok-voice";
import { LIVE_VOICE_RATE, liveReady, liveSpeech } from "@/lib/voice/live";

export const maxDuration = 120;

// Voice (SPEC.md §6): the text read aloud, by the first voice that reads it.
// 1. Grok text to speech (lib/voice/grok-voice.ts), when XAI_API_KEY is set,
//    for the voice picked in Settings: the cheaper voice per minute, and
//    English read as standard American English. A speaker of a conversation
//    is not read by it (xAI publishes no gender for most of its voices).
// 2. The voice model, Gemini 4 Live (lib/voice/live.ts), when GEMINI_API_KEY
//    is set. Both voices stream as raw PCM ("audio/pcm;rate=24000"), which
//    the page plays while it streams (PcmVoice, lib/voice/pcm.ts). The answer
//    starts once the voice has started, so a failure still reaches the next
//    voice.
// 3. The Edge voice: free neural voices, no key, Chinese and English alike.
// Each reads in the voice picked in Settings, Female or Male, or, for a
// speaker of a conversation, in the speaker's voice (`speaker`).
// 4. OpenAI TTS (model gpt-4o-mini-tts, voice alloy), when OPENAI_API_KEY is
//    set (under the gateway, its speech route with the app key).
// When none reads it — out of service, out of quota (429), no key — the
// route answers 503 with the reason, and the client reads with the browser
// voice. So a provider's failure never leaves the reader with no voice.
const TTS_MODEL = "gpt-4o-mini-tts";
const speechSchema = z.object({
  text: z.string().min(1).max(4096),
  // The voice picked in Settings (lib/voice/choice.ts).
  voice: z.enum(["female", "male"]).default(DEFAULT_VOICE),
  // A speaker of a conversation reads the text (lib/voice/speakers.ts): the
  // n-th voice of a gender, in place of the voice picked in Settings.
  speaker: z.object({ gender: z.enum(["female", "male"]), n: z.number().int().min(0).max(11) }).optional(),
});

export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, speechSchema);
  if (error) return error;
  const user = await currentUser();
  const userId = user?.id ?? null;
  // Estimate: ~4 chars per text token in, roughly the same in audio tokens out.
  const tokens = Math.ceil(data.text.length / 4);

  // The page waits 15 s for an answer (SPEECH_WAIT_MS): 4 s for Grok to
  // start, 5 s for the voice model, and the Edge voice has the rest.
  const answerBy = Date.now() + 14_000;

  if (grokVoiceReady() && !data.speaker) {
    try {
      const { audio } = await grokSpeech(data.text, {
        userId,
        voice: data.voice,
        startBy: Date.now() + 4_000,
        signal: req.signal,
      });
      return new Response(audio, { headers: { "Content-Type": `audio/pcm;rate=${GROK_VOICE_RATE}` } });
    } catch (err) {
      console.error("[speech] Grok voice failed:", err);
    }
  }

  if (liveReady()) {
    try {
      const { audio } = await liveSpeech(data.text, {
        userId,
        voice: data.voice,
        speaker: data.speaker,
        startBy: Date.now() + 5_000,
        deadline: Date.now() + 110_000,
      });
      return new Response(audio, { headers: { "Content-Type": `audio/pcm;rate=${LIVE_VOICE_RATE}` } });
    } catch (err) {
      console.error("[speech] Gemini Live failed:", err);
    }
  }

  try {
    // 9 s at the most: a voice that takes longer holds the reader in
    // silence; the browser voice reads instead.
    const audio = await edgeSpeech(data.text, Math.max(2_000, Math.min(9_000, answerBy - Date.now())), data.voice, data.speaker);
    recordUsage({ userId, feature: "voice", model: EDGE_TTS_MODEL }, { inputTokens: tokens, outputTokens: tokens });
    return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/mpeg" } });
  } catch (err) {
    console.error("[speech] edge-tts failed:", err);
  }

  if (providerConfigured("openai")) {
    try {
      const res = await fetch(
        gatewayConfigured() ? gatewayUrl("/v1/audio/speech") : "https://api.openai.com/v1/audio/speech",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${keyFor("openai") ?? ""}`,
            "Content-Type": "application/json",
            ...gatewayHeaders({ userId, feature: "voice" }),
          },
          body: JSON.stringify({
            model: gatewayModelId("openai", TTS_MODEL),
            voice: "alloy",
            input: data.text,
            response_format: "mp3",
          }),
        },
      );
      if (res.ok && res.body) {
        recordUsage({ userId, feature: "voice", model: TTS_MODEL }, { inputTokens: tokens, outputTokens: tokens });
        return new Response(res.body, { headers: { "Content-Type": "audio/mpeg" } });
      }
      const detail = await res.text().catch(() => "");
      console.error("[speech] OpenAI TTS failed:", res.status, detail.slice(0, 300));
    } catch (err) {
      console.error("[speech] OpenAI TTS request failed:", err);
    }
  }

  // No server voice read it: the browser voice reads instead (the client
  // takes a 503 as that word).
  return NextResponse.json({ error: t("api.speechNeedsKey") }, { status: 503 });
}
