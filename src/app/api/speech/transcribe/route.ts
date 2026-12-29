import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { featureConfigured } from "@/lib/feature-models";
import { serverT } from "@/lib/i18n/server";
import { grokConfigured } from "@/lib/video/grok";
import { NoSpeech } from "@/lib/video/transcribe";
import { liveConfigured } from "@/lib/voice/live";
import { notebookAccess } from "@/lib/collab";
import { projectKeyterms } from "@/lib/voice/keyterms";
import { spokenConfigured, spokenText } from "@/lib/voice/spoken";

// Spoken words written out (SPEC.md §6, voice typing; §33, the phone page).
// Voice typing records what the reader says, cuts the recording at each
// pause, and sends each phrase here; the phone page's microphone sends a
// whole spoken note. The answer is the words, which the page types at the
// caret or puts in the note box. Nothing is stored: no note is written here
// and the recording is not kept.
//
//   GET  /api/speech/transcribe            → { model, any, clean }
//   POST /api/speech/transcribe?language=&project=&from=  body: the recording  → { text }
//
// GET says what this deploy can do, so the page picks how it listens: `model`
// when the voice model is set (Gemini 4 Live, lib/voice/live.ts) or the
// ladder's first rung is (lib/video/grok.ts), `any` when anything can write a
// recording out, `clean` when the clean-up of voice typing has its model
// (POST /api/speech/clean). POST asks the voice model, then the ladder
// (lib/voice/spoken.ts), for the signed-in account, which the cost is
// counted under. `language` is the language the reader chose for voice
// typing, a hint for the model. Voice typing also names the project it is
// typed in (`project`: its documents' titles are the model's key terms,
// lib/voice/keyterms.ts) and how many seconds at the recording's start are
// the phrase before, sent as context (`from`: their words are not answered).

export const maxDuration = 120;

// Two minutes at the page's bitrate is under 1 MB; the cap leaves room for a
// browser that records at a higher one.
const MAX_BYTES = 4 * 1024 * 1024;

export async function GET() {
  const t = await serverT();
  if (!(await currentUser())) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  return NextResponse.json({
    model: liveConfigured() || grokConfigured(),
    any: spokenConfigured(),
    clean: await featureConfigured("voice-clean"),
  });
}

export async function POST(req: Request) {
  const t = await serverT();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  if (!spokenConfigured()) {
    return NextResponse.json({ error: t("api.voiceNoteNeedsKey") }, { status: 503 });
  }

  const mimeType = (req.headers.get("content-type") ?? "audio/webm").split(";")[0].trim();
  if (!mimeType.startsWith("audio/") && !mimeType.startsWith("video/")) {
    return NextResponse.json({ error: t("api.voiceNoteNotAudio") }, { status: 400 });
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) return NextResponse.json({ error: t("api.voiceNoteEmpty") }, { status: 400 });
  if (bytes.length > MAX_BYTES) return NextResponse.json({ error: t("api.voiceNoteTooLarge") }, { status: 413 });

  const params = new URL(req.url).searchParams;
  const hint = params.get("language") ?? "";
  const from = Number(params.get("from") ?? 0);
  if (!Number.isFinite(from) || from < 0 || from > 60) {
    return NextResponse.json({ error: t("api.voiceNoteNotAudio") }, { status: 400 });
  }
  // The key terms are a help, never a gate: a project the account cannot
  // read, or a failed read, gives none.
  let keyterms: string[] = [];
  const project = params.get("project");
  if (project && /^[A-Za-z0-9_-]{1,64}$/.test(project)) {
    try {
      const access = await notebookAccess(project, "viewer");
      if (!(access instanceof NextResponse)) keyterms = await projectKeyterms(project);
    } catch (err) {
      console.warn("speech transcribe: no key terms", err);
    }
  }
  try {
    const text = await spokenText(bytes, mimeType, {
      deadline: Date.now() + 100_000,
      userId: user.id,
      language: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(hint) ? hint : undefined,
      noSpeechEnds: true,
      typing: { keyterms, from },
    });
    return NextResponse.json({ text });
  } catch (err) {
    // A recording with no words in it (a cough, a door) is not a failure.
    if (err instanceof NoSpeech) return NextResponse.json({ text: "" });
    console.error("speech transcribe", err);
    return NextResponse.json({ error: t("api.speechNotWritten") }, { status: 502 });
  }
}
