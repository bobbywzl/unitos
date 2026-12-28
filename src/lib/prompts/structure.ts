// STRUCTURE: a command that changes how the graph's nodes are arranged
// (SPEC.md §22): a tree, or groups. The model reads the command with the
// documents' titles and gists and the links between the documents, and
// answers with the structure. Not a derivation — nothing lands in a note —
// so it is not in promptTemplates.
export type StructureCtx = {
  command: string;
  /** One per document: its letter, its title, its gist (empty when none). */
  documents: { letter: string; title: string; gist: string }[];
  /** How many links join two documents, by their letters. */
  links: { a: string; b: string; count: number }[];
};

export function structurePrompt(ctx: StructureCtx): string {
  return [
    "A reader looks at a graph of the documents of a project: one node per document, one curve between two documents that have links. The reader types a command. Decide how the command wants the nodes arranged.",
    "",
    "The documents:",
    ...ctx.documents.map((d) => `[document ${d.letter}] ${d.title}${d.gist ? ` — ${d.gist}` : ""}`),
    "",
    ...(ctx.links.length > 0
      ? ["The links between the documents:", ...ctx.links.map((l) => `${l.a}–${l.b}: ${l.count}`), ""]
      : ["The documents have no links.", ""]),
    "The command:",
    ctx.command,
    "",
    "Answer with one structure.",
    '1. "tree": the command asks for a tree or a hierarchy. `root` is the letter of the document the command puts at the top. When the command names no document, `root` is null.',
    '2. "groups": the command asks to group, cluster, sort, or separate the documents. Put every document in exactly one group. Group by what the command says (topic, kind, time, author, side of an argument). When the command says nothing about how, group by topic. Make 2 to 7 groups. `name` is 1 to 3 words, in the language of the command, and says what the documents of the group share.',
    '3. "grid": the command asks for the grid, the default, or to reset the arrangement.',
    '4. "none": the command does not ask to change how the nodes are arranged. A question, a command to link passages, to write a page, to extract, or to remove something is "none".',
    "5. Use only the letters listed above.",
    "",
    'Return ONLY JSON: {"structure": "tree" | "groups" | "grid" | "none", "root": "<letter>" | null, "groups": [{"name": "...", "documents": ["<letter>", ...]}]}',
    '`groups` is [] unless the structure is "groups".',
  ].join("\n");
}
