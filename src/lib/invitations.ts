import { randomBytes } from "node:crypto";
import type { Invitation, User } from "@prisma/client";
import { emailEnabled } from "@/lib/auth";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import type { Lang } from "@/lib/i18n/config";
import { translatorFor } from "@/lib/i18n/dictionaries";

// Invitations (SPEC.md §2): a share with a new collaborator sends one email
// with a link, /invite/<token>. Signed in, the link opens the project. Signed
// out, it opens the sign-in page with the card lit (the invite cookie), and
// the first page after the sign-in is the project. The link grants nothing:
// access is the NotebookCollaborator row, keyed by the invited email. Each
// row records what came of the link, for the admin's Invitations page.

export const INVITE_COOKIE_SECONDS = 24 * 60 * 60;

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Who invited and to which project, as the email and the sign-in card say it. */
export type InvitationFacts = { inviter: string; project: string; email: string };

export async function invitationFacts(invitation: Invitation): Promise<InvitationFacts> {
  const [inviter, notebook] = await Promise.all([
    invitation.invitedById
      ? db.user.findUnique({ where: { id: invitation.invitedById }, select: { name: true, email: true } })
      : null,
    db.notebook.findUnique({ where: { id: invitation.notebookId }, select: { title: true } }),
  ]);
  return {
    inviter: inviter?.name || inviter?.email || "",
    project: notebook?.title ?? "",
    email: invitation.email,
  };
}

/** The invitation a token names, else null. */
export function invitationByToken(token: string | null | undefined): Promise<Invitation | null> {
  if (!token || token.length > 100) return Promise.resolve(null);
  return db.invitation.findUnique({ where: { token } });
}

/** Record a share with a new collaborator and email the link. A failed send
    keeps the share and the row: emailedAt stays null. */
export async function invite(input: {
  notebookId: string;
  email: string;
  role: "EDITOR" | "VIEWER";
  inviter: User;
  origin: string;
  lang: Lang;
}): Promise<Invitation> {
  const invitation = await db.invitation.create({
    data: {
      token: randomBytes(24).toString("base64url"),
      notebookId: input.notebookId,
      email: input.email,
      role: input.role,
      invitedById: input.inviter.id,
    },
  });
  if (!emailEnabled()) return invitation;
  const facts = await invitationFacts(invitation);
  const t = translatorFor(input.lang);
  const url = `${input.origin}/invite/${invitation.token}`;
  const title = t("signin.inviteLine", { name: facts.inviter, project: facts.project });
  const text = [title, "", url].join("\n");
  const html = `<div style="margin:0 auto;max-width:480px;padding:32px 24px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#2b2520">
  <p style="margin:0 0 20px;font-size:20px;font-weight:700;color:#2b2520">${esc(title)}</p>
  <p style="margin:0 0 20px"><a href="${url}" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#c46a35;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">${esc(t("signin.inviteCta"))}</a></p>
  <p style="margin:0;font-size:12px;line-height:1.6;color:#8a7f70;word-break:break-all"><a href="${url}" style="color:#c46a35">${url}</a></p>
</div>`;
  const sent = await sendEmail({
    to: input.email,
    subject: title,
    html,
    text,
    ...(input.inviter.email.includes("@") ? { replyTo: input.inviter.email } : {}),
  }).catch((err) => {
    console.error("[invitations] send failed:", err);
    return false;
  });
  if (!sent) return invitation;
  return db.invitation.update({ where: { id: invitation.id }, data: { emailedAt: new Date() } });
}

/** One open of the link. */
export async function recordOpen(invitation: Invitation): Promise<void> {
  await db.invitation.update({
    where: { id: invitation.id },
    data: { opens: { increment: 1 }, ...(invitation.openedAt ? {} : { openedAt: new Date() }) },
  });
}

/** The invited account came in through the link: stamped once. */
export async function recordJoin(invitation: Invitation, user: User): Promise<void> {
  if (invitation.joinedAt) return;
  await db.invitation.update({
    where: { id: invitation.id },
    data: {
      joinedAt: new Date(),
      joinedUserId: user.id,
      newAccount: user.createdAt.getTime() > invitation.createdAt.getTime(),
    },
  });
}
