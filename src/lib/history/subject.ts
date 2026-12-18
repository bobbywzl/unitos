import { annotationKind } from "@/lib/annotations/kind";
import { ANNOTATIONS_SECTION_TITLE } from "@/lib/derive/config";
import type { HistoryPart, HistorySubject } from "@/lib/types";

// What a History entry is about (SPEC.md §12). A note and an annotation are
// both Note rows, so a NOTE_REMOVE entry reads which one went from the kept
// note; a BlockEdit entry reads the type of its block. Read-only.

/** The fields of a removed note the subject is read from. */
export type RemovedNoteFacts = {
  /** The title of the section the note stood in (the event's meta). */
  sectionTitle: string | null;
  /** The note stood in a hidden section; null when the section is gone. */
  sectionHidden: boolean | null;
  /** The note was kept whole (meta.kept). */
  kept: boolean;
  derivationType: string | null;
  color: string | null;
  sourceCount: number;
};

/** A note, or an annotation by its kind. An annotation stands in the hidden
    Annotations section; the sidebar assistant's conversation stands there
    too, anchored to nothing. A removal from before removals kept the note
    says "annotation" alone. */
export function removedSubject(facts: RemovedNoteFacts): HistorySubject {
  const annotation = facts.sectionHidden ?? facts.sectionTitle === ANNOTATIONS_SECTION_TITLE;
  if (!annotation) return "note";
  if (!facts.kept) return "annotation";
  const kind = annotationKind({ derivationType: facts.derivationType, color: facts.color });
  if (kind === "assistant" && facts.sourceCount === 0) return "conversation";
  return kind;
}

/** A block's type in the reader's words. `cell`: the block is a paragraph
    of a table cell (lib/docs/blocks.ts). */
export function partOf(type: string | null | undefined, cell = false): HistoryPart {
  if (cell) return "tableCell";
  switch (type) {
    case "HEADING":
      return "heading";
    case "LIST":
      return "listItem";
    case "TABLE":
      return "table";
    case "FIGURE":
      return "figure";
    case "EQUATION":
      return "equation";
    case "CODE":
      return "code";
    case "SEPARATOR":
      return "divider";
    case "TRANSCRIPT":
      return "line";
    case "SLIDE":
      return "slide";
    case "SHEET":
      return "sheet";
    case "PAGE":
      return "page";
    default:
      return "paragraph";
  }
}
