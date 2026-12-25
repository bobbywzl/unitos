import { after, NextResponse } from "next/server";
import { z } from "zod";
import { appOrigin, authEnabled, currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { sendFeedbackEmail } from "@/lib/feedback/email";
import { MAX_FEEDBACK_FOLLOW_UPS, readThread, type FeedbackTurn } from "@/lib/feedback/limits";
import { attachmentFields, messageField, ownedAttachments } from "@/lib/feedback/store";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

const bodySchema = z.object({ message: messageField, ...attachmentFields });

// A later message of the sender on a feedback (SPEC.md §18): added to the
// end of Feedback.thread and emailed to the operator at once. Only the
// account that sent the feedback adds to it. Resolved or seen feedback
// turns new again: the inbox shows it has more to read.
export async function POST(req: Request, ctx: { params: Promise<{ feedbackId: string }> }) {
  const t = await serverT();
  const { feedbackId } = await ctx.params;
  const { data, error } = await parseBody(req, bodySchema);
  if (error) return error;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("api.signInRequired") }, { status: 401 });

  const attached = await ownedAttachments(data, user.id, t);
  if (attached instanceof NextResponse) return attached;
  const message = data.message.trim();
  if (!message && attached.images.length === 0 && attached.files.length === 0) {
    return NextResponse.json({ error: t("api.validationFailed") }, { status: 400 });
  }

  const turn: FeedbackTurn = { role: "user", text: message, ...attached, at: new Date().toISOString() };
  // Read and write in one transaction on the locked row: two messages sent
  // at once both land.
  const saved = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Feedback" WHERE id = ${feedbackId} FOR UPDATE`;
    const feedback = await tx.feedback.findUnique({
      where: { id: feedbackId },
      select: { id: true, userId: true, category: true, message: true, page: true, thread: true },
    });
    if (!feedback || feedback.userId !== user.id) return null;
    const thread = readThread(feedback.thread);
    if (thread.filter((x) => x.role === "user").length >= MAX_FEEDBACK_FOLLOW_UPS) return "full" as const;
    await tx.feedback.update({ where: { id: feedbackId }, data: { thread: [...thread, turn], status: "new" } });
    return feedback;
  });
  if (!saved) return NextResponse.json({ error: t("api.feedbackNotFound") }, { status: 404 });
  if (saved === "full") return NextResponse.json({ error: t("api.feedbackLimit") }, { status: 429 });

  const origin = appOrigin(req);
  after(() =>
    sendFeedbackEmail({
      origin,
      feedbackId,
      category: saved.category,
      firstMessage: saved.message || "(no words)",
      message: message || "(no words)",
      followUp: true,
      ...attached,
      page: saved.page,
      sender: authEnabled() ? { name: user.name, email: user.email } : null,
    }),
  );
  return NextResponse.json({ ok: true }, { status: 201 });
}
