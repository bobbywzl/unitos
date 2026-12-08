import { z } from "zod";
import type { ExtractAsk } from "@/lib/types";

// Extract from the sidebar assistant (SPEC.md §7): a message that asks for
// the passages of the open document, or of the project's documents, on a
// question gets one extract action in the answer's actions block. The
// action changes no document, so the plan carries it by itself
// (ProjectPlan.extract): the panel asks the reader under the answer, and on
// yes Extract runs (DISTILL, SPEC.md §4) and the extraction becomes a new
// document of the project (lib/assistant/extraction-document.ts).

const extractSchema = z.object({
  type: z.literal("extract"),
  question: z.string().trim().min(1).max(500),
  scope: z.enum(["document", "project"]).optional(),
});

/** The line of the action types that names the extract action. */
export const EXTRACT_ACTION_LINE =
  '- extract {question, scope: "document"|"project", description} — run Extract: the reader is asked first, then Extract reads the documents whole, copies every passage that answers the question word for word, and writes them as a new document of the project. question: what the passages must answer, as one question or topic in the message\'s language, written so that it reads without the message. scope: "document" for the open document, "project" for every document of the project.';

/** The rule of the extract action, numbered n. */
export const EXTRACT_RULE = (n: string): string =>
  `${n}. A message that asks for an extraction is one extract action and no other action: it asks to extract, pull out, collect, gather, or list the passages, quotes, lines, or places of the document or of the project that say something about a question or a topic ("extract everything about pricing", "pull out every quote on risk", "collect what the documents say about churn", "find all the passages that mention the deadline"). The answer is one sentence that asks whether to run Extract and names the question and where it reads; it lists no passage itself. scope is "project" when the message names the project, all documents, or more than one document, or when no document is open; else "document". A message that asks what the document says (a question to answer, a summary) is no extraction: answer it.`;

type Actions = unknown;

/** The actions block's JSON with its extract action taken out: the ask, and
    the other actions as they were. The first extract action counts. */
export function takeExtract(
  json: Actions,
  where: { openDocumentId: string | null; attachedIds: Set<string> },
): { extract: ExtractAsk | null; rest: Actions } {
  const holder = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  const list: unknown[] | null = Array.isArray(json) ? json : Array.isArray(holder?.actions) ? holder.actions : holder ? [holder] : null;
  if (!list) return { extract: null, rest: json };
  let extract: ExtractAsk | null = null;
  const rest: unknown[] = [];
  for (const item of list) {
    const parsed = extractSchema.safeParse(item);
    if (!parsed.success) {
      rest.push(item);
      continue;
    }
    if (extract) continue;
    const named = (item as Record<string, unknown>).documentId;
    const documentId = typeof named === "string" && where.attachedIds.has(named) ? named : where.openDocumentId;
    // The open document's extraction needs an open document.
    extract =
      parsed.data.scope !== "project" && documentId
        ? { question: parsed.data.question, scope: "document", documentId }
        : { question: parsed.data.question, scope: "project" };
  }
  return extract ? { extract, rest } : { extract: null, rest: json };
}
