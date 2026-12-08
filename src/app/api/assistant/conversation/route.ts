import { after, NextResponse } from "next/server";
import { z } from "zod";
import {
  conversationTurnSchema,
  embedAttachments,
  parseTurnContent,
} from "@/lib/assistant/attachments";
import { writeConversationTitles } from "@/lib/assistant/conversation-title";
import { bumpNotebook, noteAccess, notebookAccess } from "@/lib/collab";
import { parseTranscript, renderTranscript } from "@/lib/conversation";
import { db } from "@/lib/db";
import { ANNOTATIONS_SECTION_TITLE } from "@/lib/derive/config";
import { annotationsSection } from "@/lib/derive/context";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

export const maxDuration = 30;

// The sidebar assistant's own conversations persist like every other one
// (SPEC.md §21): one note per conversation, as many as the reader started
// in the project (the panel's Conversations lists them), in the hidden
// Annotations section, no sources — a conversation is not anchored to a
// passage, so it renders in
// the digest under "Annotations not anchored in an attached document"
// (lib/digest/render.ts) and in the Assistant group of every document's
// Annotations tab, with the comments on its answers under it (a hidden
// section stays out of the outline, the notes tray, and the notes full
// page). The
// note's content is the same "**Reader:** … **Assistant:** …" transcript a
// tool or selection-popover conversation writes (lib/conversation.ts); a
// reader's turn carries its attachments as trailing lines
// (embedAttachments/parseTurnContent) so a reload renders the same bubbles,
// images included.

/** This reader's sidebar conversations of the project (SPEC.md §7): the
    notes of the hidden Annotations section that hold their transcripts. A
    side chat is a conversation note of its own with no sources, so it is
    excluded: a sidebar conversation belongs to no other. */
function sidebarConversations(sectionId: string, userId: string) {
  return {
    sectionId,
    derivationType: "SYNTHESIS" as const,
    createdById: userId,
    sideChatOfId: null,
    sources: { none: {} },
  };
}

async function annotationsSectionId(notebookId: string) {
  const section = await db.section.findFirst({
    where: { notebookId, hidden: true, title: ANNOTATIONS_SECTION_TITLE },
    select: { id: true },
  });
  return section?.id ?? null;
}

/** The place a panel asks from (SPEC.md §7): a document's id while one is
    open, null with none open, undefined when the caller names no place (the
    phone page). */
type Place = string | null | undefined;
function placeOf(params: URLSearchParams): Place {
  const documentId = params.get("documentId");
  return documentId === null ? undefined : documentId || null;
}

/** The note a sidebar conversation lives on: the one asked for by id, else
    the reader's newest one of the place — the conversations started in the
    open document, or with no document open those of no document; with no
    place named, the newest of the project. Null with none started. */
async function findConversationNote(notebookId: string, userId: string, id?: string, place?: Place) {
  const sectionId = await annotationsSectionId(notebookId);
  if (!sectionId) return null;
  return db.note.findFirst({
    where: {
      ...sidebarConversations(sectionId, userId),
      ...(id ? { id } : place !== undefined ? { documentId: place } : {}),
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true, content: true, updatedAt: true },
  });
}

const TITLE_MAX = 80;

/** The conversations list (SPEC.md §7): every sidebar conversation of this
    reader in the project, newest first — its title (the conversation
    title, stored as the note's gist, else the first message's words), when
    it last changed, its message count, and whether the reader pinned it
    (`Note.pinned`). titled: the conversation title
    is written; the panel asks for the ones that are not
    (/api/assistant/conversation/title). */
async function conversationList(notebookId: string, userId: string) {
  const sectionId = await annotationsSectionId(notebookId);
  if (!sectionId) return [];
  const notes = await db.note.findMany({
    where: sidebarConversations(sectionId, userId),
    orderBy: { updatedAt: "desc" },
    select: { id: true, content: true, gist: true, updatedAt: true, pinned: true },
  });
  return notes.map((n) => {
    const turns = parseTranscript(n.content);
    const first = turns.find((turn) => turn.role === "user");
    const words = first ? parseTurnContent(first.content).content.replace(/\s+/g, " ").trim() : "";
    const title = n.gist?.trim() || (words.length > TITLE_MAX ? `${words.slice(0, TITLE_MAX - 1)}…` : words);
    return {
      id: n.id,
      title,
      titled: Boolean(n.gist?.trim()),
      updatedAt: n.updatedAt.toISOString(),
      turns: turns.length,
      pinned: n.pinned,
    };
  });
}

/** The conversations a document's list shows (SPEC.md §7), by id: this
    reader's sidebar conversations started in the document, and those of no
    document (one from before the document was recorded, or whose document
    was deleted), so none is hidden. */
async function conversationsAt(notebookId: string, userId: string, documentId: string) {
  const sectionId = await annotationsSectionId(notebookId);
  if (!sectionId) return new Set<string>();
  const notes = await db.note.findMany({
    where: { ...sidebarConversations(sectionId, userId), OR: [{ documentId }, { documentId: null }] },
    select: { id: true },
  });
  return new Set(notes.map((n) => n.id));
}

/** The side chats of one conversation (SPEC.md §7), oldest first: each one's
    quote and its turns. They open from their own chat box alone. */
async function sideChatsOf(noteId: string) {
  const notes = await db.note.findMany({
    where: { sideChatOfId: noteId },
    orderBy: { createdAt: "asc" },
    select: { id: true, content: true, sideChatQuote: true, updatedAt: true },
  });
  return notes.map((n) => ({
    id: n.id,
    quote: n.sideChatQuote ?? "",
    turns: turnsToClient(n.content),
    updatedAt: n.updatedAt.toISOString(),
  }));
}

const turnsToClient = (content: string) =>
  parseTranscript(content).map((turn) =>
    turn.role === "user"
      ? { role: turn.role, ...parseTurnContent(turn.content) }
      : { role: turn.role, content: turn.content },
  );

export async function GET(req: Request) {
  const t = await serverT();
  const params = new URL(req.url).searchParams;
  // noteId: the side chats of one conversation, for a chat box that already
  // knows its note — the reader's card, reopened from its mark.
  const noteId = params.get("noteId");
  if (noteId) {
    const access = await noteAccess(noteId, "viewer");
    if (access instanceof NextResponse) return access;
    return NextResponse.json({ sideChats: await sideChatsOf(noteId) });
  }
  const notebookId = params.get("notebookId");
  if (!notebookId) return NextResponse.json({ error: t("api.missingNotebookId") }, { status: 400 });
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;

  // list: the conversations list, for the panel's Conversations.
  if (params.get("list")) {
    // With a document open, the list is that document's; with none open, or
    // no place named, every conversation of the project.
    const all = await conversationList(notebookId, access.user.id);
    const place = placeOf(params);
    if (!place) return NextResponse.json({ conversations: all });
    const here = await conversationsAt(notebookId, access.user.id, place);
    return NextResponse.json({ conversations: all.filter((c) => here.has(c.id)) });
  }
  // conversationNoteId: one conversation, opened from the list; absent, the
  // newest of the place, which the panel opens on.
  const wanted = params.get("conversationNoteId") ?? undefined;
  const note = await findConversationNote(notebookId, access.user.id, wanted, placeOf(params));
  if (wanted && !note) return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
  return NextResponse.json({
    conversationNoteId: note?.id ?? null,
    turns: note ? turnsToClient(note.content) : [],
    // The copy the panel builds on: its save names it (`base`).
    updatedAt: note?.updatedAt.toISOString() ?? null,
    sideChats: note ? await sideChatsOf(note.id) : [],
  });
}

const saveSchema = z.object({
  notebookId: z.string().min(1),
  conversationNoteId: z.string().nullish(),
  turns: z.array(conversationTurnSchema).max(200),
  // The note's updatedAt the turns were built on (as GET or the last save
  // answered). A save of a note that changed since — another tab, another
  // device — is refused (409) with the note's turns, so the panel puts its
  // new turns after them and saves again: no save writes over turns it
  // never saw.
  base: z.iso.datetime().nullish(),
  // A side chat (SPEC.md §7): the conversation it was started from, and the
  // words it was started on. Set on the first save; the note carries them.
  sideChatOf: z.string().min(1).optional(),
  quote: z.string().min(1).max(2000).optional(),
  // The document open when the conversation was started (SPEC.md §7): the
  // Annotations tab lists the conversation on that document alone. Set on
  // the first save, and on the first save of a conversation from before
  // the field existed; a document not in the project counts as none.
  documentId: z.string().min(1).nullish(),
});

/** The document id when the document is in the project, else null. */
async function attachedDocumentId(notebookId: string, documentId: string | null | undefined) {
  if (!documentId) return null;
  const attached = await db.notebookDocument.findUnique({
    where: { notebookId_documentId: { notebookId, documentId } },
    select: { documentId: true },
  });
  return attached ? documentId : null;
}

export async function POST(req: Request) {
  const { data, error } = await parseBody(req, saveSchema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;
  // The conversation title (SPEC.md §7) is written once the conversation
  // has its first answer, after the save answered: the save never waits for
  // it. A conversation that has one, and a side chat, take none.
  const answered = !data.sideChatOf && data.turns.some((turn) => turn.role === "assistant");
  const titleLater = (noteId: string) => {
    if (!answered) return;
    after(() =>
      writeConversationTitles([noteId], access.user.id || null).catch((err) =>
        console.error(`[conversation-title] ${err instanceof Error ? err.message : String(err)}`),
      ),
    );
  };

  const transcript = renderTranscript(
    data.turns.map((turn) => ({
      role: turn.role,
      content:
        turn.role === "user"
          ? embedAttachments(
              turn.content,
              (turn.images ?? []).map((img) => ({ id: img.id, name: img.name ?? "image" })),
              turn.files ?? [],
            )
          : turn.content,
    })),
  );

  if (data.conversationNoteId) {
    const mine = {
      id: data.conversationNoteId,
      createdById: access.user.id,
      section: { notebookId: data.notebookId },
    };
    const current = await db.note.findFirst({
      where: mine,
      select: { content: true, updatedAt: true, documentId: true, sideChatOfId: true },
    });
    if (current) {
      const changed = (note: { content: string; updatedAt: Date }) =>
        NextResponse.json(
          { error: "changed", turns: turnsToClient(note.content), updatedAt: note.updatedAt.toISOString() },
          { status: 409 },
        );
      // No base (a page from before bases) or another one: the note moved.
      if (!data.base || current.updatedAt.toISOString() !== new Date(data.base).toISOString()) {
        return changed(current);
      }
      // The stamp is set here, later than the base, so it names this write alone.
      const stamp = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
      // A conversation from before its document was recorded takes the
      // document it is continued in; a side chat records none.
      const documentId =
        current.documentId === null && current.sideChatOfId === null
          ? await attachedDocumentId(data.notebookId, data.documentId)
          : current.documentId;
      const updated = await db.note.updateMany({
        where: { ...mine, updatedAt: current.updatedAt },
        data: { content: transcript, updatedAt: stamp, documentId },
      });
      if (updated.count === 0) {
        const now = await db.note.findFirst({ where: mine, select: { content: true, updatedAt: true } });
        if (now) return changed(now);
      } else {
        await bumpNotebook(data.notebookId);
        if (current.sideChatOfId === null) titleLater(data.conversationNoteId);
        return NextResponse.json({ conversationNoteId: data.conversationNoteId, updatedAt: stamp.toISOString() });
      }
    }
    // The note was deleted from under it (New conversation, elsewhere) —
    // fall through and start a fresh one.
  }

  const section = await annotationsSection(data.notebookId);
  const count = await db.note.count({ where: { sectionId: section.id } });
  const note = await db.note.create({
    data: {
      sectionId: section.id,
      content: transcript,
      status: "ACCEPTED",
      derivationType: "SYNTHESIS",
      createdById: access.user.id,
      order: count,
      sideChatOfId: data.sideChatOf ?? null,
      sideChatQuote: data.sideChatOf ? (data.quote ?? "") : null,
      documentId: data.sideChatOf ? null : await attachedDocumentId(data.notebookId, data.documentId),
    },
    select: { id: true, updatedAt: true },
  });
  await bumpNotebook(data.notebookId);
  titleLater(note.id);
  return NextResponse.json({ conversationNoteId: note.id, updatedAt: note.updatedAt.toISOString() });
}

const clearSchema = z.object({
  notebookId: z.string().min(1),
  conversationNoteId: z.string().min(1),
});

// Delete, from the conversations list (SPEC.md §7): the persisted note is
// gone, its side chats and comments with it. New conversation deletes
// nothing: the conversation on screen stays in the list.
export async function DELETE(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, clearSchema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;

  const deleted = await db.note.deleteMany({
    where: {
      id: data.conversationNoteId,
      createdById: access.user.id,
      section: { notebookId: data.notebookId },
    },
  });
  if (deleted.count === 0) return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
  await bumpNotebook(data.notebookId);
  return NextResponse.json({ ok: true });
}
