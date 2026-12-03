import { z } from "zod";

// Annotation sections (SPEC.md §6): the shapes the routes and the client
// store share.

/** The kinds of annotation a section can be made for. */
export const SECTION_KINDS = ["highlight", "comment", "explain", "simplify", "analyze", "visualize", "assistant"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export const SECTION_COLORS = ["clay", "sage", "gold", "plum"] as const;

export const sectionTitleSchema = z.string().trim().min(1).max(80);

export type AnnotationSectionView = {
  id: string;
  title: string;
  /** The kind the section was made for; null = any kind. */
  kind: string | null;
  /** A highlight color: the section is that color's label. */
  color: string | null;
};

/** What GET /api/annotation-sections answers: the account's sections, oldest
    first, and the section of every annotation the account placed. */
export type AnnotationSectionsState = {
  sections: AnnotationSectionView[];
  /** note id → section id */
  items: Record<string, string>;
};

/** An annotation's section for this account: the one it was placed in, else
    its color's label when it is a highlight, else null. */
export function sectionOf(
  state: AnnotationSectionsState,
  annotation: { id: string; kind: string; color: string | null },
): AnnotationSectionView | null {
  const placed = state.items[annotation.id];
  if (placed) {
    const section = state.sections.find((s) => s.id === placed);
    if (section) return section;
  }
  if (annotation.kind === "highlight") {
    const color = annotation.color ?? "clay";
    return state.sections.find((s) => s.color === color) ?? null;
  }
  return null;
}

/** The sections a card's plus lists for an annotation of this kind: the ones
    made for the kind, then the ones made for any kind. A color's label is
    not a place to put an annotation. */
export function sectionsForKind(sections: AnnotationSectionView[], kind: string): AnnotationSectionView[] {
  const open = sections.filter((s) => s.color === null);
  return [...open.filter((s) => s.kind === kind), ...open.filter((s) => s.kind === null)];
}
