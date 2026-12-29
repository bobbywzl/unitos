import { NextResponse } from "next/server";
import { appOrigin, authEnabled, currentUser } from "@/lib/auth";
import { INVITE_COOKIE } from "@/lib/constants";
import { db } from "@/lib/db";
import { INVITE_COOKIE_SECONDS, invitationByToken, recordJoin, recordOpen } from "@/lib/invitations";

// An invitation's link (lib/invitations.ts). Signed in with the invited
// email: the project. Signed in with another email: the page that says whose
// invitation it is (app/invite/page.tsx). Signed out: the sign-in page, with
// the invite cookie, which lights the card and brings the reader back here
// after the sign-in; a virtual account the same. The link grants nothing: the share's own row does.
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const origin = appOrigin(req);
  const to = (path: string) => NextResponse.redirect(new URL(path, origin));
  const clear = (res: NextResponse) => {
    res.cookies.set(INVITE_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  };

  const invitation = await invitationByToken(token);
  if (!invitation) return clear(to("/"));
  await recordOpen(invitation).catch(() => {});
  const project = `/n/${invitation.notebookId}`;
  // One reader, no sign-in: every project is theirs.
  if (!authEnabled()) return to(project);

  const user = await currentUser();
  // A virtual account (lib/virtual.ts) has no email yet: it goes to the
  // sign-in page as a signed-out reader does, and keeps what it made.
  if (!user || user.virtual) {
    const res = to("/signin");
    res.cookies.set(INVITE_COOKIE, invitation.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: INVITE_COOKIE_SECONDS,
    });
    return res;
  }

  const notebook = await db.notebook.findUnique({
    where: { id: invitation.notebookId },
    select: { userId: true, collaborators: { where: { email: user.email }, select: { id: true } } },
  });
  // The project is gone.
  if (!notebook) return clear(to("/"));
  const member = notebook.userId === user.id || notebook.collaborators.length > 0;
  if (member) {
    if (user.email === invitation.email) await recordJoin(invitation, user).catch(() => {});
    return clear(to(project));
  }
  // Another account's invitation, or a share the owner has since removed.
  return clear(to(user.email === invitation.email ? "/" : `/invite?t=${invitation.token}`));
}
