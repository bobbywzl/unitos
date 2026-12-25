import { CONTACT_EMAIL } from "@/lib/contact";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { feedbackFileUrl, fileSizeLabel, type FeedbackCategory } from "@/lib/feedback/limits";

// The email the operator gets for every feedback message (SPEC.md §18): the
// first message of a feedback and each later message of its sender, at once.
// It goes to FEEDBACK_EMAIL, else to the operator's contact address. The
// photos ride as attachments up to a cap; files and screen recordings are
// links to the stored file, which the admin's sign-in opens. Reply-To is
// the sender, so a reply from the mailbox reaches them. English: one reader,
// the operator. Server only.

/** The photos one email carries, in bytes: Resend takes 40 MB a message. */
const MAX_ATTACHED_BYTES = 12 * 1024 * 1024;

const CATEGORY_NAME: Record<string, string> = { bug: "Bug", idea: "Idea", other: "Other" };

export function feedbackEmailConfigured(): boolean {
  return process.env.EMAIL_ECHO === "1" || Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export function feedbackEmailTo(): string {
  return process.env.FEEDBACK_EMAIL?.trim() || CONTACT_EMAIL;
}

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export type FeedbackEmail = {
  origin: string;
  feedbackId: string;
  category: FeedbackCategory | string;
  /** The feedback's first message: the subject of every email about it. */
  firstMessage: string;
  /** This message: the first, or a later one (followUp). */
  message: string;
  followUp: boolean;
  images: string[];
  files: string[];
  links: string[];
  page: string | null;
  sender: { name: string; email: string } | null;
};

/** Send the email. Never throws: a feedback is saved whether or not the email goes. */
export async function sendFeedbackEmail(mail: FeedbackEmail): Promise<boolean> {
  if (!feedbackEmailConfigured()) {
    console.warn("[feedback] email not sent: RESEND_API_KEY and EMAIL_FROM are not set");
    return false;
  }
  try {
    const category = CATEGORY_NAME[mail.category] ?? mail.category;
    const oneLine = mail.firstMessage.replace(/\s+/g, " ").trim();
    const subject = `${mail.followUp ? "Re: " : ""}[Unitos] ${category}: ${oneLine.length > 70 ? `${oneLine.slice(0, 69)}…` : oneLine}`;

    const [images, files] = await Promise.all([
      mail.images.length > 0
        ? db.imageAsset.findMany({ where: { id: { in: mail.images } }, select: { id: true, mimeType: true, size: true, data: true } })
        : [],
      mail.files.length > 0
        ? db.feedbackFile.findMany({ where: { id: { in: mail.files } }, select: { id: true, name: true, size: true } })
        : [],
    ]);
    const attachments: { filename: string; content: string }[] = [];
    let attached = 0;
    images.forEach((image, i) => {
      if (attached + image.size > MAX_ATTACHED_BYTES) return;
      attached += image.size;
      attachments.push({
        filename: `photo-${i + 1}.${EXTENSION[image.mimeType] ?? "png"}`,
        content: Buffer.from(image.data).toString("base64"),
      });
    });

    const inbox = `${mail.origin}/admin`;
    const from = mail.sender ? `${mail.sender.name || "No name"} <${mail.sender.email}>` : "Signed out";
    const fileLines = files.map((f) => ({ label: `${f.name} (${fileSizeLabel(f.size)})`, url: `${mail.origin}${feedbackFileUrl(f.id)}` }));
    const imageLines = images.map((image, i) => ({ label: `Photo ${i + 1}`, url: `${mail.origin}/api/images/${image.id}` }));

    const text = [
      `${category}${mail.followUp ? " (a later message)" : ""}`,
      `From: ${from}`,
      ...(mail.page ? [`Page: ${mail.page}`] : []),
      "",
      mail.message,
      "",
      ...imageLines.map((l) => `${l.label}: ${l.url}`),
      ...fileLines.map((l) => `${l.label}: ${l.url}`),
      ...mail.links.map((l) => `Link: ${l}`),
      "",
      `Inbox: ${inbox}`,
    ].join("\n");

    const row = (label: string, value: string) =>
      `<tr><td style="padding:2px 12px 2px 0;font-size:12px;color:#8a7f70;vertical-align:top">${label}</td><td style="padding:2px 0;font-size:13px;color:#2b2520">${value}</td></tr>`;
    const link = (label: string, url: string) => `<a href="${escape(url)}" style="color:#c46a35">${escape(label)}</a>`;
    const html = `<div style="margin:0 auto;max-width:560px;padding:28px 24px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#2b2520">
  <p style="margin:0 0 14px;font-size:18px;font-weight:700">${escape(category)}${mail.followUp ? " · a later message" : ""}</p>
  <table style="margin:0 0 16px;border-collapse:collapse">
    ${row("From", escape(from))}
    ${mail.page ? row("Page", escape(mail.page)) : ""}
  </table>
  <p style="margin:0 0 18px;padding:14px 16px;border-radius:14px;background:#f5f0e8;font-size:14px;line-height:1.6;white-space:pre-wrap">${escape(mail.message)}</p>
  ${[...imageLines, ...fileLines].map((l) => `<p style="margin:0 0 6px;font-size:13px">${link(l.label, l.url)}</p>`).join("\n  ")}
  ${mail.links.map((l) => `<p style="margin:0 0 6px;font-size:13px;word-break:break-all">${link(l, l)}</p>`).join("\n  ")}
  <p style="margin:18px 0 0"><a href="${escape(inbox)}" style="display:inline-block;padding:10px 24px;border-radius:999px;background:#c46a35;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Open the inbox</a></p>
</div>`;

    return await sendEmail({
      to: feedbackEmailTo(),
      subject,
      html,
      text,
      ...(mail.sender ? { replyTo: mail.sender.email } : {}),
      attachments,
    });
  } catch (err) {
    console.error("[feedback] email failed:", err);
    return false;
  }
}
