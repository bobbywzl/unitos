// The link loop's rubric (SPEC.md §22, §25): what a valuable set of
// recommended links is, as questions a reader would ask. The judge scores
// each 1 to 5; the mechanical checks (run.ts) count what counts.

export type Criterion = { key: string; ask: string };

/** Asked of every link. */
export const LINK_RUBRIC: Criterion[] = [
  { key: "relevant", ask: "Does the link bear on what the command asks for? For a command with no topic: is it about an idea the documents turn on, not a side remark?" },
  { key: "tight", ask: "Do the two quoted passages themselves share one specific idea (the same claim, mechanism, trade-off, or question, or one contradicts, explains, tests, or is an instance of the other), and does the reason state that idea truly? A shared topic or a shared word is 2 at most." },
  { key: "informative", ask: "Does a reader who opens the two passages side by side learn something neither passage says alone, and does the reason say what: how one passage bears on the other, the specific thing named, and a point above both passages (why it happens, what it means for the business model, the moat, the culture, or the argument)? A reason that only sets two facts side by side is 3 at most." },
  { key: "overlooked", ask: "Would a reader who read every document likely have missed this connection: the passages use different words, sit in different contexts (another kind of document, another year, another field, a heading about something else), or the point is buried in a side remark? A link any reader would make at once (the same thing said in the same terms under headings that name the same thing) is 2 at most. A copy (the same or nearly the same text, a quotation of the other passage, a standard paragraph both documents carry) is 1." },
];

/** Asked of the set. */
export const SET_RUBRIC: Criterion[] = [
  { key: "distinct", ask: "Does every link make a different point? Two links on the same fact, event, or claim cap this at 2." },
  { key: "spread", ask: "Do the links come from different parts of each document and, with three or more documents, from different pairs of documents, wherever the documents allow it?" },
  { key: "count", ask: "Is the number right: every link worth an Accept and none there to fill the list, and no strong connection on the command left out while a weaker link is in? No link when the documents hold none is 5." },
  { key: "reply", ask: "Does the reply say in one to three plain sentences what the links connect (or that none could be made, and why), with nothing false, no count that differs from the links listed, and nothing else?" },
];

/** The faults a judge may name for a link. */
export const FAULTS = ["none", "copy", "obvious", "loose", "off-command", "duplicate", "wrong"] as const;
