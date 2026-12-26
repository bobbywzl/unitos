import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_FEEDBACK_REPLIES, readThread, type FeedbackTurn } from "@/lib/feedback/limits";
import { writeFeedbackReply } from "@/lib/feedback/reply";
import { currentLang, serverT } from "@/lib/i18n/server";

export const maxDuration = 60;

// The assistant's reply to the sender's last message on a feedback (SPEC.md
// §18): written by the feedback model, added to the end of Feedback.thread,
// and answered as {reply}. {reply: null} when there is nothing to reply to
// (the last entry is the assistant's), the feedback has its replies, or the
// model gave none; the form shows its sent line alone then. Only the account
// that sent the feedback asks.
export async function POST(_req: Request, ctx: { params: Promise<{ feedbackId: string }> }) {
  const t = await serverT();
  const { feedbackId } = await ctx.params;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("api.signInRequired") }, { status: 401 });
  const feedback = await db.feedback.findUnique({
    where: { id: feedbackId },
    select: { userId: true, category: true, message: true, images: true, files: true, links: true, page: true, thread: true },
  });
  if (!feedback || feedback.userId !== user.id) {
    return NextResponse.json({ error: t("api.feedbackNotFound") }, { status: 404 });
  }
  const thread = readThread(feedback.thread);
  const replies = thread.filter((turn) => turn.role === "assistant").length;
  if (thread.at(-1)?.role === "assistant" || replies >= MAX_FEEDBACK_REPLIES) {
    return NextResponse.json({ reply: null });
  }
  const turns = [
    { role: "user" as const, text: feedback.message, images: feedback.images, files: feedback.files, links: feedback.links },
    ...thread,
  ];
  const reply = await writeFeedbackReply({
    lang: await currentLang(),
    category: feedback.category,
    page: feedback.page,
    turns,
    userId: user.id,
  });
  if (!reply) return NextResponse.json({ reply: null });

  const turn: FeedbackTurn = { role: "assistant", text: reply, images: [], files: [], links: [], at: new Date().toISOString() };
  // The reply lands after the entries that stand now: a message the sender
  // added while the model wrote stays before it in no case.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Feedback" WHERE id = ${feedbackId} FOR UPDATE`;
    const now = await tx.feedback.findUnique({ where: { id: feedbackId }, select: { thread: true } });
    await tx.feedback.update({ where: { id: feedbackId }, data: { thread: [...readThread(now?.thread), turn] } });
  });
  return NextResponse.json({ reply });
}
