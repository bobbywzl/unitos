import { NextResponse } from "next/server";
import { documentAccess } from "@/lib/collab";
import { serverT } from "@/lib/i18n/server";
import { documentSpeakerVoices } from "@/lib/voice/speaker-voices";

export const maxDuration = 60;

// A document's speaker voices (SPEC.md §6, Voice): who speaks each block of
// a document that is a conversation, so Read aloud reads each speaker in a
// voice of their own. Read aloud asks when the document may have speakers
// (speakersLikely, lib/voice/speakers.ts).
//
//   POST /api/documents/[documentId]/speaker-voices
//     → { speakers: [{name, gender}], blocks: {blockId: [speaker, label]} }
//
// Stored: answered as stored, no model call. Else found now, at most one
// call of the cheapest model, and stored (lib/voice/speaker-voices.ts). It
// writes Document.speakerVoices and nothing else. The call runs to its end
// when the page stops waiting, so the next reading has the answer.
export async function POST(_req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;
  const voices = await documentSpeakerVoices(documentId, access.user.id || null);
  if (!voices) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  return NextResponse.json(voices);
}
