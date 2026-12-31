import { type ChatTurn, parseStoredConversation, parseTranscript } from "@/lib/conversation";
import { parseRegion, type Region } from "@/lib/video/types";

// A stored region as the page draws it (SPEC.md §30): on a page of a PDF
// import's Original view (original-marks) or on an image of a document
// (image-marks). One reading of the note for both.

export const REGION_NOTE_SELECT = {
  color: true,
  derivationType: true,
  content: true,
  conversation: true,
  section: { select: { hidden: true } },
} as const;

type RegionSource = {
  id: string;
  noteId: string;
  region: unknown;
  note: {
    color: string | null;
    derivationType: string | null;
    content: string;
    conversation: unknown;
    section: { hidden: boolean };
  };
};

export type RegionMark = {
  sourceId: string;
  noteId: string;
  kind: "assistant" | "explain" | "comment" | "highlight" | "note";
  color: string | null;
  turns?: ChatTurn[];
  region: Region;
};

export function regionMark(s: RegionSource): RegionMark | null {
  const region = parseRegion(s.region);
  if (!region) return null;
  const kind: RegionMark["kind"] = !s.note.section.hidden
    ? "note"
    : s.note.derivationType === "SYNTHESIS"
      ? "assistant"
      : s.note.derivationType === "EXPLAIN"
        ? "explain"
        : s.note.color !== null
          ? "highlight"
          : "comment";
  const turns: ChatTurn[] | undefined =
    kind === "assistant"
      ? parseTranscript(s.note.content)
      : kind === "explain"
        ? [{ role: "assistant", content: s.note.content }, ...parseStoredConversation(s.note.conversation)]
        : undefined;
  return { sourceId: s.id, noteId: s.noteId, kind, color: s.note.color, region, turns };
}
