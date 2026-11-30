import { db } from "@/lib/db";
import { importShared } from "@/lib/docs/server";
import { takesSuggestions } from "@/lib/docs/suggest-ops";
import type { TFunc } from "@/lib/i18n/dictionaries";
import {
  enrichActions,
  fitActions,
  looseJson,
  parseActionsFence,
  readActions,
  type DocumentEdits,
  type PlanContext,
  type RawAction,
  type ReadActions,
} from "@/lib/assistant/plan";
import { transcriptContext } from "@/lib/assistant/transcript";
import type { AssistantAction, NoteEditAction, PlanGroup, ProjectPlan } from "@/lib/types";

// The sidebar assistant's plan across the project (SPEC.md §7): an action
// may change any document of the project, a note, or an annotation, at both
// scopes. Each action goes to the document its blocks stand in (else the
// document it names, else the open one), and every document's actions are
// validated against that document by the plan's one code path
// (enrichActions). The open document's actions go to its plan card or its
// suggestions as before; the other documents' and the notes' go to the edit
// notice, and nothing is written before the reader approves.

type RevisePart = Extract<AssistantAction, { type: "revise" }>;

export type ProjectPlanInput = {
  /** The actions block's content, and the answer before it. */
  content: string;
  answer: string;
  notebookId: string;
  /** The open document, when a reader shows one. */
  openDocumentId: string | null;
  /** How the open document changes, when the route read it already. */
  openEdits: DocumentEdits | null;
  /** Every document of the project. */
  attached: { id: string; title: string }[];
  sectionIds: Set<string>;
  /** What new words may draw on beside their own document: the message, the
      conversation, and the project's other documents and notes. Absent: no
      grounding check (the web is on). */
  sources?: string[];
  t: TFunc;
  /** A revise action read part by part (lib/assistant/revise.ts): the block
      actions it finds take its place. */
  revise: (run: { ctx: PlanContext; title: string; references: unknown; action: RevisePart }) => Promise<{ actions: AssistantAction[]; warnings: string[] }>;
};

/** Every block an action names. */
function blocksOf(action: RawAction): string[] {
  const fields = action as Record<string, unknown>;
  const ids: string[] = [];
  for (const key of ["blockId", "afterBlockId", "nextBlockId"]) {
    const id = fields[key];
    if (typeof id === "string" && id) ids.push(id);
  }
  for (const key of ["blockIds", "sections"]) {
    const list = fields[key];
    if (Array.isArray(list)) ids.push(...list.filter((id): id is string => typeof id === "string"));
  }
  if (action.type === "add_note") ids.push(...(action.sources ?? []).map((s) => s.blockId));
  return ids;
}

const KIND_WORDS: Record<string, string> = {
  paragraph: "a paragraph",
  h1: "a level-one heading",
  h2: "a level-two heading",
  h3: "a level-three heading",
  list: "a bulleted list",
  numbered: "a numbered list",
};

const opening = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

/** A block action on a document with rich text, as the suggest action that
    makes the same change (edit_block and remove_block: fitActions): the
    document takes its changes as suggestions alone. */
function asSuggest(action: RawAction, blocks: PlanContext["blocks"]): RawAction {
  const words = (id: string) => opening(blocks.find((b) => b.id === id)?.text ?? "");
  const suggest = (instruction: string, blockIds: string[] | undefined, reorder = false): RawAction => ({
    type: "suggest",
    instruction: instruction.slice(0, 4000),
    ...(blockIds?.length ? { blockIds } : {}),
    ...(reorder ? { reorder } : {}),
    description: action.description,
  });
  switch (action.type) {
    case "insert_paragraph": {
      const what = KIND_WORDS[action.kind ?? "paragraph"];
      if (action.afterBlockId) return suggest(`Add ${what} right after this block. It reads exactly: ${action.text}`, [action.afterBlockId]);
      const first = blocks[0]?.id;
      return suggest(`Add ${what} at the document's start, before every block. It reads exactly: ${action.text}`, first ? [first] : undefined);
    }
    case "format_block":
      return suggest(`Make this block ${KIND_WORDS[action.kind]}. Keep its words.`, [action.blockId]);
    case "style":
      return suggest(`Make the words "${action.quote}" ${action.style}. Change no word.`, [action.blockId]);
    case "move_block":
      return suggest(
        action.afterBlockId
          ? `Move the block that starts "${words(action.blockId)}" to right after the block that starts "${words(action.afterBlockId)}". Change no word.`
          : `Move the block that starts "${words(action.blockId)}" to the document's start. Change no word.`,
        undefined,
        true,
      );
    default:
      return action;
  }
}

async function documentContext(documentId: string, edits: DocumentEdits | null): Promise<Pick<PlanContext, "edits" | "format" | "blocks" | "transcript"> & { title: string; references: unknown }> {
  const [[row], blocks, transcript, document] = await Promise.all([
    // Whether the document has rich text, never the rich text itself.
    db.$queryRaw<{ richText: boolean; format: string | null }[]>`
      SELECT ("richText" IS NOT NULL) AS "richText", "format" FROM "Document" WHERE "id" = ${documentId}`,
    db.block.findMany({
      where: { documentId },
      orderBy: { order: "asc" },
      select: { id: true, type: true, text: true, html: true, startTime: true, endTime: true, speaker: true },
    }),
    transcriptContext(documentId),
    db.document.findUnique({ where: { id: documentId }, select: { title: true, references: true } }),
  ]);
  // An import another account's project holds takes no edits.
  const kind: DocumentEdits = edits ?? (!row || !takesSuggestions(row) ? "blocks" : (await importShared(documentId)) ? "none" : "suggestions");
  return { edits: kind, format: row?.format ?? null, blocks, transcript, title: document?.title ?? "", references: document?.references ?? null };
}

export async function projectPlan(input: ProjectPlanInput): Promise<ProjectPlan> {
  const { t } = input;
  // The actions as written, in no document's kind yet: each document's
  // group is fitted to its own kind below.
  const json = looseJson(input.content);
  let read: ReadActions | null = json === undefined ? null : readActions(json);
  // On an open document with rich text, a suggest action the fence names
  // but that does not read runs with the answer as its instruction.
  if (input.openEdits === "suggestions") {
    const lenient = parseActionsFence(input.content, input.answer, "suggestions");
    if (lenient && lenient.actions.length > (read?.actions.length ?? 0)) {
      read = { actions: [...(read?.actions ?? []), lenient.actions[lenient.actions.length - 1]], unreadable: lenient.unreadable };
    }
  }
  if (!read) return { actions: [], warnings: [t("api.warnActionsUnreadable")] };

  const attachedIds = new Set(input.attached.map((d) => d.id));
  const titleOf = new Map(input.attached.map((d) => [d.id, d.title]));
  const named = [...new Set(read.actions.flatMap(blocksOf))];
  const blockDocument = new Map(
    named.length === 0
      ? []
      : (await db.block.findMany({ where: { id: { in: named } }, select: { id: true, documentId: true } }))
          .filter((b) => attachedIds.has(b.documentId))
          .map((b) => [b.id, b.documentId] as const),
  );
  // An action that names no document goes to the open one, else to the
  // project's first: any document's reader runs a note or a section.
  const home = input.openDocumentId ?? input.attached[0]?.id ?? null;
  const documentOf = (action: RawAction): string | null => {
    for (const id of blocksOf(action)) {
      const found = blockDocument.get(id);
      if (found) return found;
    }
    return action.documentId && attachedIds.has(action.documentId) ? action.documentId : home;
  };

  const warnings = read.unreadable.map((u) => t("api.warnActionUnreadable", { description: u.label }));
  const noteEdits = read.actions.filter((a) => a.type === "edit_note");
  const groups = new Map<string, RawAction[]>();
  for (const action of read.actions) {
    if (action.type === "edit_note") continue;
    const documentId = documentOf(action);
    if (!documentId) {
      warnings.push(t("api.warnActionNotForDocument", { description: action.description }));
      continue;
    }
    groups.set(documentId, [...(groups.get(documentId) ?? []), action]);
  }

  const plan: ProjectPlan = { actions: [], warnings, elsewhere: [], notes: [] };
  for (const [documentId, raw] of groups) {
    const isOpen = documentId === input.openDocumentId;
    const document = await documentContext(documentId, isOpen ? input.openEdits : null);
    const fitted = fitActions({ actions: raw, unreadable: [] }, document.edits);
    if (document.edits === "suggestions") fitted.actions = fitted.actions.map((a) => asSuggest(a, document.blocks));
    const ctx: PlanContext = {
      documentId,
      edits: document.edits,
      format: document.format,
      blocks: document.blocks,
      transcript: document.transcript,
      attachedIds,
      sectionIds: input.sectionIds,
      sources: input.sources,
      t,
    };
    const enriched = enrichActions(fitted, ctx);
    const revise = enriched.actions.find((a): a is RevisePart => a.type === "revise");
    if (revise) {
      const revised = await input.revise({ ctx, title: document.title, references: document.references, action: revise });
      const at = enriched.actions.indexOf(revise);
      enriched.actions = [...enriched.actions.slice(0, at), ...revised.actions, ...enriched.actions.slice(at + 1)];
      enriched.warnings = [...enriched.warnings, ...revised.warnings];
    }
    if (isOpen) {
      plan.actions.push(...enriched.actions);
      plan.warnings.push(...enriched.warnings);
    } else if (enriched.actions.length > 0) {
      const group: PlanGroup = { documentId, title: titleOf.get(documentId) ?? document.title, actions: enriched.actions, warnings: enriched.warnings };
      plan.elsewhere!.push(group);
    } else {
      plan.warnings.push(...enriched.warnings);
    }
  }

  if (noteEdits.length > 0) {
    // The project's own notes and annotations; an assistant conversation
    // keeps its transcript in its content, which no edit rewrites.
    const rows = await db.note.findMany({
      where: {
        id: { in: noteEdits.map((a) => a.noteId) },
        section: { notebookId: input.notebookId },
        sideChatOfId: null,
        OR: [{ derivationType: null }, { derivationType: { not: "SYNTHESIS" } }],
      },
      select: { id: true, content: true, section: { select: { hidden: true } } },
    });
    const enriched = enrichActions(
      { actions: noteEdits, unreadable: [] },
      {
        documentId: "",
        edits: "none",
        format: null,
        blocks: [],
        attachedIds,
        sectionIds: input.sectionIds,
        notes: new Map(rows.map((n) => [n.id, { content: n.content, annotation: n.section.hidden }])),
        t,
      },
    );
    plan.notes = enriched.actions.filter((a): a is NoteEditAction => a.type === "edit_note");
    plan.warnings.push(...enriched.warnings);
  }
  if (plan.elsewhere!.length === 0) delete plan.elsewhere;
  if (plan.notes!.length === 0) delete plan.notes;
  return plan;
}
