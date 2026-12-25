import type { ModelMessage } from "ai";
import { ASSISTANT_WHOLE_TOKENS } from "@/lib/derive/config";
import type { loadProfile } from "@/lib/derive/context";
import type { DocumentPick } from "@/lib/digest/render";
import type { DigestDocument } from "@/lib/digest/types";
import { readSkeleton } from "@/lib/graph/skeleton";
import { loadDocuments, pickBlocks, readingOf } from "@/lib/graph/stitch";

// The assistant at Project scope (SPEC.md §7). While the documents' text
// stays under ASSISTANT_WHOLE_TOKENS the digest goes whole: every document
// of the project in one prompt, each block under its tag, and the prefix
// caches from message to message. Past it the project is read the way
// Stitch reads it (SPEC.md §22): the reading passes find the blocks the
// message needs from the documents' skeletons, at a tenth of the text's
// length, and the digest renders those blocks' real text under each
// document's gist, with every note and layer whole. So every quote and
// citation comes from stored block text at either size.

// A character of Chinese, Japanese, or Korean text is one token or more; a
// token of any other text is three characters or more. Both counts err on
// the high side, so a project counted under the limit fits the model.
const CJK_TOKENS = 1.5;
const OTHER_CHARS_PER_TOKEN = 3.2;
const isCjk = (code: number) =>
  (code >= 0x3040 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xfaff);

/** How many tokens the text costs, estimated from its characters. limit:
    the count stops once it passes it. */
export function estimatedTokens(text: string, limit = Infinity): number {
  let tokens = 0;
  for (let i = 0; i < text.length && tokens <= limit; i++) tokens += isCjk(text.charCodeAt(i)) ? CJK_TOKENS : 1 / OTHER_CHARS_PER_TOKEN;
  return Math.ceil(tokens);
}

/** The documents' text fits one prompt: a message at Project scope reads
    every document whole. */
export function projectReadsWhole(documents: DigestDocument[], limit = ASSISTANT_WHOLE_TOKENS): boolean {
  let left = limit;
  for (const d of documents) {
    left -= estimatedTokens(d.text, left);
    if (left < 0) return false;
  }
  return true;
}

/** The blocks this message reads of each document, by document id, or null
    when the project is short enough to read whole. */
export async function projectPicks(input: {
  notebookId: string;
  documents: DigestDocument[];
  question: string;
  history: { role: "user" | "assistant"; content: string }[];
  profile: Awaited<ReturnType<typeof loadProfile>>;
  userId: string;
  signal?: AbortSignal;
}): Promise<Map<string, DocumentPick> | null> {
  if (projectReadsWhole(input.documents) || !input.question.trim()) return null;
  const docs = await loadDocuments(input.notebookId, null);
  const reading = readingOf(docs);
  if (reading.read.length === 0) return null;
  const history: ModelMessage[] = input.history
    .filter((turn) => turn.content.trim())
    .slice(-20)
    .map((turn) => ({ role: turn.role, content: turn.content }));
  const aliases = await pickBlocks({
    reading,
    command: input.question,
    history,
    profile: input.profile,
    userId: input.userId,
    feature: "assistant",
    signal: input.signal,
  });
  const picks = new Map<string, DocumentPick>(
    reading.read.map((r) => [r.doc.id, { blockIds: new Set<string>(), gist: readSkeleton(r.doc.skeleton)?.gist ?? "" }]),
  );
  for (const alias of aliases) {
    const block = reading.blockByRef.get(alias);
    if (block) picks.get(block.documentId)?.blockIds.add(block.id);
  }
  return picks;
}
