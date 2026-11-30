import type { ChatTurn } from "@/lib/conversation";
import type { AssistantAction, NoteEditAction, PlanGroup } from "@/lib/types";

// The edit notice's store (SPEC.md §7): the changes the assistant proposes
// outside the open document, kept per project in this tab until the reader
// approves or rejects each. A change to a document waits here until the
// reader opens that document, whose reader then takes it (the plan card, or
// the assistant's suggestions); a change to a note or an annotation is
// approved in the notice itself. Nothing here is written anywhere before
// the reader approves. Client-only.

/** What a suggest action runs with: the reader's message, the answer, and
    the conversation, as the open document's suggestions take them. */
export type EditCommand = { command: string; material: string; history: ChatTurn[] };

export type EditNoticeItem =
  | ({ id: string; kind: "document" } & PlanGroup & EditCommand)
  // accepted: the edit is written; the row stays for Undo until dismissed.
  | { id: string; kind: "note"; action: NoteEditAction; accepted?: boolean };

const KEY = (notebookId: string) => `unitos:edit-notice:${notebookId}`;
const EMPTY: EditNoticeItem[] = [];
const cache = new Map<string, EditNoticeItem[]>();
const listeners = new Set<() => void>();

function load(notebookId: string): EditNoticeItem[] {
  const held = cache.get(notebookId);
  if (held) return held;
  let items = EMPTY;
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY(notebookId)) ?? "[]") as unknown;
    if (Array.isArray(stored) && stored.length > 0) items = stored as EditNoticeItem[];
  } catch {
    // Nothing kept, or storage closed: no items.
  }
  cache.set(notebookId, items);
  return items;
}

function save(notebookId: string, items: EditNoticeItem[]): void {
  cache.set(notebookId, items.length > 0 ? items : EMPTY);
  try {
    if (items.length > 0) sessionStorage.setItem(KEY(notebookId), JSON.stringify(items));
    else sessionStorage.removeItem(KEY(notebookId));
  } catch {
    // Storage full or closed: the items stay for this page.
  }
  for (const listener of listeners) listener();
}

export const subscribeEdits = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const pendingEdits = (notebookId: string | null): EditNoticeItem[] => (notebookId ? load(notebookId) : EMPTY);

let serial = 0;
const newId = () => `${Date.now().toString(36)}-${(serial++).toString(36)}`;

/** The changes of one answer join the notice. A document that already waits
    there keeps its earlier changes and takes these after them; a note takes
    the newest text proposed for it. */
export function proposeEdits(notebookId: string, groups: PlanGroup[], notes: NoteEditAction[], command: EditCommand): void {
  if (groups.length === 0 && notes.length === 0) return;
  let items = [...load(notebookId)];
  for (const group of groups) {
    items = items.filter((item) => !(item.kind === "document" && item.documentId === group.documentId && sameActions(item.actions, group.actions)));
    items.push({ id: newId(), kind: "document", ...group, ...command });
  }
  for (const action of notes) {
    items = items.filter((item) => !(item.kind === "note" && item.action.noteId === action.noteId));
    items.push({ id: newId(), kind: "note", action });
  }
  save(notebookId, items);
}

const sameActions = (a: AssistantAction[], b: AssistantAction[]) => JSON.stringify(a) === JSON.stringify(b);

export function dropEdit(notebookId: string, id: string): void {
  const items = load(notebookId);
  if (items.some((item) => item.id === id)) save(notebookId, items.filter((item) => item.id !== id));
}

/** A note's edit was written, or undone: its row offers Undo, or Accept again. */
export function markNoteEdit(notebookId: string, id: string, accepted: boolean): void {
  save(notebookId, load(notebookId).map((item) => (item.id === id && item.kind === "note" ? { ...item, accepted } : item)));
}

/** The first block an action names: where the reader lands. */
export function actionBlockId(action: AssistantAction): string | null {
  const fields = action as { blockId?: string; afterBlockId?: string | null; anchor?: { blockId: string }; source?: { blockId: string }; blockIds?: string[]; sections?: string[] };
  return fields.blockId ?? fields.anchor?.blockId ?? fields.afterBlockId ?? fields.source?.blockId ?? fields.blockIds?.[0] ?? fields.sections?.[0] ?? null;
}

/** How many changes the items hold. */
export const editCount = (items: EditNoticeItem[]): number =>
  items.reduce((n, item) => n + (item.kind === "document" ? item.actions.length : 1), 0);

