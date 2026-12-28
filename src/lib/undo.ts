import type { DocLink, Prisma, Reply } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";

// Undo for an action on links (SPEC.md §13): the route that removes,
// dismisses, or accepts a link, and the assistant's command that makes
// recommended links, keep what the Undo needs in one UndoEntry row and
// answer with its id. `POST /api/undo/[undoId]` puts it back. The row holds
// the link as the server read it, so an Undo never writes a link the
// browser described.

export const UNDO_KINDS = ["LINK_REMOVE", "LINK_ACCEPT", "LINKS_MADE"] as const;
export type UndoKind = (typeof UNDO_KINDS)[number];

/** How long an Undo stays possible. */
export const UNDO_RETENTION_DAYS = 30;

const date = z.string().min(1);

// A removed link, whole. Every column of DocLink: a column added to the
// table later joins this list, or a restored link comes back without it.
export const keptLinkSchema = z.object({
  id: z.string().min(1),
  recommended: z.boolean(),
  reason: z.string().nullable(),
  createdById: z.string().nullable(),
  fromDocumentId: z.string().min(1),
  fromBlockId: z.string(),
  startOffset: z.number().int(),
  endOffset: z.number().int(),
  quotedText: z.string(),
  prefix: z.string(),
  suffix: z.string(),
  toDocumentId: z.string().min(1),
  toBlockId: z.string().nullable(),
  toStartOffset: z.number().int().nullable(),
  toEndOffset: z.number().int().nullable(),
  toQuotedText: z.string().nullable(),
  toPrefix: z.string().nullable(),
  toSuffix: z.string().nullable(),
  fromOrphaned: z.boolean(),
  toOrphaned: z.boolean(),
  fromNoteId: z.string().nullable(),
  toNoteId: z.string().nullable(),
  fromNoteQuote: z.string().nullable(),
  fromWhole: z.boolean(),
  acceptedAt: date.nullable(),
  title: z.string().nullable(),
  similarToId: z.string().nullable(),
  similarAt: date.nullable(),
  createdAt: date,
});

const keptReplySchema = z.object({
  id: z.string().min(1),
  userId: z.string(),
  content: z.string(),
  resolvedById: z.string().nullable(),
  createdAt: date,
});

export const linkRemovePayload = z.object({
  link: keptLinkSchema,
  replies: z.array(keptReplySchema),
  /** The delete wrote the mention's dismissal (lib/links/recommend.ts): the
      Undo takes it off, so the mention may propose the link again. */
  dismissal: z.boolean(),
});

export const linkAcceptPayload = z.object({
  linkId: z.string().min(1),
  recommended: z.boolean(),
  acceptedAt: date.nullable(),
  reason: z.string().nullable(),
});

export const linksMadePayload = z.object({ linkIds: z.array(z.string().min(1)) });

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** The entry for a link about to be removed. Run inside the delete's own
    transaction, so a link never goes without its entry. */
export function keepRemovedLink(link: DocLink, replies: Reply[], dismissal: boolean, userId: string | null) {
  return db.undoEntry.create({
    data: {
      userId,
      kind: "LINK_REMOVE" satisfies UndoKind,
      payload: json({
        link,
        replies: replies.map((r) => ({ id: r.id, userId: r.userId, content: r.content, resolvedById: r.resolvedById, createdAt: r.createdAt })),
        dismissal,
      }),
    },
    select: { id: true },
  });
}

/** The entry for a link about to be accepted: what Accept changes. */
export function keepAcceptedLink(link: Pick<DocLink, "id" | "recommended" | "acceptedAt" | "reason">, userId: string | null) {
  return db.undoEntry.create({
    data: {
      userId,
      kind: "LINK_ACCEPT" satisfies UndoKind,
      payload: json({ linkId: link.id, recommended: link.recommended, acceptedAt: link.acceptedAt, reason: link.reason }),
    },
    select: { id: true },
  });
}

/** The entry for the recommended links one command made. */
export async function keepMadeLinks(linkIds: string[], userId: string | null): Promise<string> {
  const entry = await db.undoEntry.create({
    data: { userId, kind: "LINKS_MADE" satisfies UndoKind, payload: json({ linkIds }) },
    select: { id: true },
  });
  return entry.id;
}
