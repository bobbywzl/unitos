import { createHash } from "node:crypto";
import { Prisma, type User } from "@prisma/client";
import { db } from "@/lib/db";
import { trialEnd } from "@/lib/tiers";

// The virtual account (SPEC.md §2): Start on the sign-in page makes an
// account with no email and opens the dashboard. It is a User row like any
// other (`virtual` true, a placeholder email), so every function works on it
// as on an account. Sign-up writes the real email on the same row
// (lib/auth.ts, upsertUser); a sign-in to an account that exists moves what
// the virtual account made to that account (mergeVirtual). No row is deleted
// either way.
//
// No email stands behind a virtual account, so its cost is limited here:
// - VIRTUAL_SPEND_USD (1): the AI spend one virtual account may reach
//   (UsageEvent.costUsd summed); past it, a call that needs a model is
//   refused and the sign-up ask opens.
// - VIRTUAL_ADDS (5): the documents one virtual account may ask to add. A
//   parse records its cost with no account, so adds are counted, not priced.
// - VIRTUAL_PER_IP_DAY (5): new virtual accounts per address per day.
// - VIRTUAL_PER_DAY (100): new virtual accounts per day, all addresses.
// Past either of the last two, Start opens the sign-in card instead.

export const VIRTUAL_NAME = "Guest";
const VIRTUAL_DOMAIN = "virtual.unitos";

/** True for the placeholder email of a virtual account: no mail goes there. */
export function virtualEmail(email: string): boolean {
  return email.endsWith(`@${VIRTUAL_DOMAIN}`);
}

function limit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function virtualLimits() {
  return {
    spendUsd: limit("VIRTUAL_SPEND_USD", 1),
    adds: limit("VIRTUAL_ADDS", 5),
    perIpDay: limit("VIRTUAL_PER_IP_DAY", 5),
    perDay: limit("VIRTUAL_PER_DAY", 100),
  };
}

/** The caller's address, hashed: the row keeps no address. */
export function ipHashOf(req: Request): string {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256")
    .update(`${process.env.SESSION_SECRET ?? "dev"}:${ip}`)
    .digest("hex")
    .slice(0, 32);
}

/** A new virtual account for this address, or null at a limit. */
export async function createVirtualUser(ipHash: string): Promise<User | null> {
  const { perIpDay, perDay } = virtualLimits();
  const since = new Date(Date.now() - 86_400_000);
  const [fromIp, all] = await Promise.all([
    db.user.count({ where: { virtualIp: ipHash, createdAt: { gt: since } } }),
    db.user.count({ where: { virtualIp: { not: "" }, createdAt: { gt: since } } }),
  ]);
  if (fromIp >= perIpDay || all >= perDay) return null;
  const now = new Date();
  // The id is made here so the placeholder email can carry it: the email
  // column is unique.
  const id = `v${createHash("sha256").update(`${ipHash}:${now.getTime()}:${Math.random()}`).digest("hex").slice(0, 24)}`;
  return db.user.create({
    data: {
      id,
      email: `${id}@${VIRTUAL_DOMAIN}`,
      name: VIRTUAL_NAME,
      virtual: true,
      virtualIp: ipHash,
      // The trial runs from Start (TIERS.md); sign-up keeps its date.
      trialEndsAt: trialEnd(now),
    },
  });
}

/** Whether a virtual account may make this call. An add is counted as it is
    allowed. An account that is not virtual may always. */
export async function virtualAllowance(user: User, kind: "ai" | "add"): Promise<boolean> {
  if (!user.virtual) return true;
  const { spendUsd, adds } = virtualLimits();
  if (kind === "add") {
    // One statement: two adds at once cannot both take the last place.
    const taken = await db.user.updateMany({
      where: { id: user.id, virtualAdds: { lt: adds } },
      data: { virtualAdds: { increment: 1 } },
    });
    return taken.count === 1;
  }
  const spent = await db.usageEvent.aggregate({ where: { userId: user.id }, _sum: { costUsd: true } });
  return (spent._sum.costUsd ?? 0) < spendUsd;
}

// The tables whose rows name an account in one column and are unique per
// account and one more key: a row moves unless the account it moves to has
// a row for the same key already (a reading position on a document both
// accounts hold); then both rows stay where they are.
const UNIQUE_PER_ACCOUNT: [table: string, keys: string[]][] = [
  ["ReadingPosition", ["documentId"]],
  ["LastDocument", ["notebookId"]],
  ["KeptDocument", ["documentId"]],
  ["KeptChat", ["notebookId", "place"]],
  ["AnnotationSectionItem", ["noteId"]],
  ["NotebookVisit", ["notebookId"]],
  ["NotebookPresence", ["notebookId"]],
  ["NotificationRecipient", ["notificationId"]],
  ["ReaderProfile", []],
];

/** A person with a virtual account in this browser signed in to an account
    that exists: what the virtual account made moves to that account — its
    projects with everything in them, and its name on every note, edit,
    reply, and link. Nothing is deleted: the virtual account's row stays,
    with no session. */
export async function mergeVirtual(virtualId: string, accountId: string): Promise<void> {
  if (virtualId === accountId) return;
  const from = { userId: virtualId };
  const to = { userId: accountId };
  await db.$transaction([
    db.notebook.updateMany({ where: from, data: to }),
    db.notebookDigest.updateMany({ where: from, data: to }),
    db.note.updateMany({ where: { createdById: virtualId }, data: { createdById: accountId } }),
    db.note.updateMany({ where: { resolvedById: virtualId }, data: { resolvedById: accountId } }),
    db.noteEdit.updateMany({ where: from, data: to }),
    db.reply.updateMany({ where: from, data: to }),
    db.reply.updateMany({ where: { resolvedById: virtualId }, data: { resolvedById: accountId } }),
    db.blockEdit.updateMany({ where: from, data: to }),
    db.docLink.updateMany({ where: { createdById: virtualId }, data: { createdById: accountId } }),
    db.documentVersion.updateMany({ where: from, data: to }),
    db.document.updateMany({ where: { richTextSavedBy: virtualId }, data: { richTextSavedBy: accountId } }),
    db.notebookEvent.updateMany({ where: from, data: to }),
    db.undoEntry.updateMany({ where: from, data: to }),
    db.imageAsset.updateMany({ where: from, data: to }),
    db.jotting.updateMany({ where: from, data: to }),
    db.annotationSection.updateMany({ where: from, data: to }),
    db.feedback.updateMany({ where: from, data: to }),
    db.feedbackFile.updateMany({ where: from, data: to }),
    ...UNIQUE_PER_ACCOUNT.map(([table, keys]) => {
      const t = Prisma.raw(`"${table}"`);
      const same = Prisma.raw(keys.map((k) => ` AND o."${k}" = t."${k}"`).join(""));
      return db.$executeRaw`UPDATE ${t} t SET "userId" = ${accountId} WHERE t."userId" = ${virtualId} AND NOT EXISTS (SELECT 1 FROM ${t} o WHERE o."userId" = ${accountId}${same})`;
    }),
    db.session.deleteMany({ where: from }),
  ]);
}
