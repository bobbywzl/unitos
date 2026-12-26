import { after, NextResponse } from "next/server";
import { z } from "zod";
import { appOrigin, authEnabled, currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { sendFeedbackEmail } from "@/lib/feedback/email";
import { attachmentFields, messageField, ownedAttachments } from "@/lib/feedback/store";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

const MAX_PER_DAY = 50;

const createSchema = z.object({
  category: z.enum(["bug", "idea", "other"]),
  message: messageField,
  page: z.string().max(300).optional(),
  ...attachmentFields,
});

// User feedback. Context is captured server-side; the admin inbox triages it.
// The account that files it is recorded, so the admin can reply (SPEC.md §18).
// Signed out, the feedback still lands, with no account to reply to. Every
// feedback is emailed to the operator at once (lib/feedback/email.ts), after
// the response: the send waits on no mail server. The answer carries the
// feedback's id: the sender's later messages and the assistant's replies go
// to /api/feedback/<id>/messages and /api/feedback/<id>/reply.
export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, createSchema);
  if (error) return error;
  const user = await currentUser();

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recent = await db.feedback.count({ where: { createdAt: { gte: since } } }).catch(() => 0);
  if (recent >= MAX_PER_DAY) {
    return NextResponse.json({ error: t("api.feedbackLimit") }, { status: 429 });
  }

  const attached = await ownedAttachments(data, user?.id ?? null, t);
  if (attached instanceof NextResponse) return attached;
  const message = data.message.trim();
  // A message says something: words, a photo, or a file.
  if (!message && attached.images.length === 0 && attached.files.length === 0) {
    return NextResponse.json({ error: t("api.validationFailed") }, { status: 400 });
  }

  const feedback = await db.feedback.create({
    data: {
      category: data.category,
      message,
      images: attached.images,
      files: attached.files,
      links: attached.links,
      page: data.page ?? null,
      userAgent: (req.headers.get("user-agent") ?? "").slice(0, 300) || null,
      userId: user?.id ?? null,
    },
    select: { id: true },
  });

  const origin = appOrigin(req);
  after(() =>
    sendFeedbackEmail({
      origin,
      feedbackId: feedback.id,
      category: data.category,
      firstMessage: message || "(no words)",
      message: message || "(no words)",
      followUp: false,
      ...attached,
      page: data.page ?? null,
      // The local reader (sign-in off) has no mailbox.
      sender: user && authEnabled() ? { name: user.name, email: user.email } : null,
    }),
  );
  // conversation: this account can add to the feedback and get replies.
  return NextResponse.json({ ok: true, id: feedback.id, conversation: Boolean(user) }, { status: 201 });
}
