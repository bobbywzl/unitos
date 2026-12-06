// The annotation or the note at a link's end, as the reader opens it
// (SPEC.md §13): arriving through the link opens the annotation at its mark
// (sourceId), an annotation with no mark in the Annotations tab, and a note
// in the notes tray.

export type LinkEndNote = {
  noteId: string;
  /** True for an annotation; false for a note. */
  annotation: boolean;
  /** The annotation's or the note's anchor in the end's document; null = none there. */
  sourceId: string | null;
};

/** The query parameter that names an end with no mark: "a" or "n" (an
    annotation or a note), then the note's id. */
export const LINK_NOTE_PARAM = "linknote";
