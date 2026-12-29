import { NextResponse } from "next/server";
import { authEnabled } from "@/lib/auth";
import { documentAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { OFFLINE_AUDIO_DOCUMENTS, OFFLINE_AUDIO_MAKES, OFFLINE_AUDIO_MAX_CHARS, audioMonth } from "@/lib/offline/audio-limit";
import { accountTier, premiumActive, tierOf } from "@/lib/tiers";

// Offline audio (SPEC.md §17): the gate and the count for saving a
// document's audio with an offline copy.
//
//   GET  → { used, limit, has }: the month's count, and whether this
//          document is in it.
//   POST → the same, and { title, blocks, maxChars }: what the browser
//          reads aloud into its offline copy (lib/offline/audio-save.ts).
//          The document counts once a month. 403 when the month's limit is
//          used, with { used, limit }.
//
// It writes OfflineAudio rows and nothing else. The local reader (sign-in
// off) has no account and no limit.
/** The blocks Read aloud reads (components/reader/read-aloud.tsx). */
const READ_TYPES = new Set(["PARAGRAPH", "HEADING", "LIST"]);

async function counted(userId: string, documentId: string) {
  const month = audioMonth();
  const rows = await db.offlineAudio.findMany({ where: { userId, month }, select: { documentId: true, makes: true } });
  return { month, used: rows.length, row: rows.find((r) => r.documentId === documentId) ?? null };
}

export async function GET(_req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await ctx.params;
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;
  if (!authEnabled() || !access.user.id) return NextResponse.json({ used: 0, limit: null, has: false });
  const limit = OFFLINE_AUDIO_DOCUMENTS[tierOf(accountTier(access.user, true))];
  const { used, row } = await counted(access.user.id, documentId);
  return NextResponse.json({ used, limit, has: row !== null });
}

export async function POST(_req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: { title: true, blocks: { orderBy: { order: "asc" }, select: { id: true, type: true, text: true } } },
  });
  if (!document) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  // A document with no words to read (a video, pictures) is not counted.
  const readable = document.blocks.some((b) => READ_TYPES.has(b.type) && b.text.trim().length > 0);
  let used = 0;
  let limit: number | null = null;
  if (readable && authEnabled() && access.user.id) {
    if (!premiumActive(access.user)) return NextResponse.json({ error: t("api.offlineNeedsTier") }, { status: 403 });
    limit = OFFLINE_AUDIO_DOCUMENTS[tierOf(accountTier(access.user, true))];
    const now = await counted(access.user.id, documentId);
    used = now.used;
    if (now.row) {
      if (now.row.makes >= OFFLINE_AUDIO_MAKES) {
        return NextResponse.json({ error: t("api.offlineAudioMade"), used, limit }, { status: 403 });
      }
      await db.offlineAudio.update({
        where: { userId_documentId_month: { userId: access.user.id, documentId, month: now.month } },
        data: { makes: { increment: 1 } },
      });
    } else {
      if (used >= limit) {
        return NextResponse.json({ error: t("api.offlineAudioLimit", { n: limit }), used, limit }, { status: 403 });
      }
      await db.offlineAudio.create({ data: { userId: access.user.id, documentId, month: now.month } });
      used += 1;
    }
  }
  return NextResponse.json({ used, limit, has: readable, title: document.title, blocks: readable ? document.blocks : [], maxChars: OFFLINE_AUDIO_MAX_CHARS });
}
