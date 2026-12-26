// INTENT: Ask or Task, for the words typed in the assistant's box in the
// graph (SPEC.md §22). The box shows the intent while the reader types. Not
// a derivation — nothing lands in a note — so it is not in promptTemplates.
// A new intent is one more line in the list below and one more entry in
// INTENTS (lib/graph/intent.ts).
export type IntentCtx = {
  /** The words in the box. The reader may still be typing them. */
  text: string;
  /** The assistant's last reply in the conversation, cut short; empty when none. */
  before: string;
};

export function intentPrompt(ctx: IntentCtx): string {
  return [
    "A reader types a command to an assistant that works across the documents of a project. The assistant can answer from the documents. It can also change the project: make links between passages, write a new page, remove links, change how the graph of the documents is arranged (a tree, groups, the grid).",
    "",
    ...(ctx.before ? ["The assistant's last reply:", ctx.before, ""] : []),
    "The words typed so far (the reader may not be done):",
    ctx.text,
    "",
    "Say the intent of the words typed so far.",
    '1. "ask": the reader wants an answer. A question, a request to explain, find, list, extract, compare, or summarize in the reply.',
    '2. "task": the reader wants the assistant to make or change something in the project: make links, write a page or a document, remove links, arrange the graph as a tree, in groups, or on the grid.',
    '3. A question about links or pages is "ask": "What links these two reports?" is "ask".',
    '4. A polite request is read by what it asks for: "Can you link these passages?" is "task".',
    '5. A short yes to a reply that offers to make or change something is "task".',
    '6. When the words do not say yet, answer "ask".',
    "",
    'Return ONLY JSON: {"intent": "ask" | "task"}',
  ].join("\n");
}
