// The assistant at Project scope over a project of 20 documents (SPEC.md
// §7): the documents fit one prompt, every block of every document is in
// it under its tag, nothing is cut, and a message that names another
// document reads across documents.
// Run: npx tsx --tsconfig tsconfig.json scripts/qa/project-whole-check.ts
import { estimatedTokens, projectReadsWhole } from "@/lib/assistant/project-reading";
import { chooseScope } from "@/lib/assistant/scope";
import { ASSISTANT_WHOLE_TOKENS } from "@/lib/derive/config";
import { corpusBudget, corpusLayers, LAYERS_BUDGET } from "@/lib/digest/render";
import type { DigestDocument, DigestParts } from "@/lib/digest/types";
import { ACROSS_DOCUMENTS_RULE, synthesisAskPrompt } from "@/lib/prompts/synthesis";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${detail}`}`);
}

// One paragraph of about 600 characters, the size of a paper's paragraph.
const paragraph = (id: string) =>
  `[block ${id}] (PARAGRAPH)\n${`The study ${id} measures how the rate changes with the load, and reports the result with its interval. `.repeat(6).trim()}`;
const doc = (n: number, blocks: number, text?: string): DigestDocument => {
  const body = text ?? Array.from({ length: blocks }, (_, i) => paragraph(`d${n}b${i + 1}`)).join("\n\n");
  return {
    id: `d${n}`, title: `Paper ${n}: rates under load`, sourceUrl: null, video: null, chars: body.length, text: body,
    glossary: [], annotations: [], distillations: [], extractions: [], summaries: [], salience: [], links: [], edits: [],
  };
};
// 20 documents of 75 paragraphs: about 45,000 characters each, a paper of 15 pages.
const twenty = Array.from({ length: 20 }, (_, i) => doc(i + 1, 75));
const parts: DigestParts = {
  corpusId: "p1", corpusTitle: "Rates", sections: ["Main"],
  notes: [{ id: "n1", section: "Main", hidden: false, status: "ACCEPTED", kind: "note", color: null, content: "My note", sources: [] }],
  looseAnnotations: [], documents: twenty,
};
const chars = twenty.reduce((n, d) => n + d.text.length, 0);
const tokens = twenty.reduce((n, d) => n + estimatedTokens(d.text), 0);
console.log(`20 documents: ${chars} characters, about ${tokens} tokens (limit ${ASSISTANT_WHOLE_TOKENS})`);

check("20 documents of 15 pages fit one prompt", projectReadsWhole(twenty), `${tokens} tokens`);
check("they are past the old text budget, which cut them", chars > corpusBudget().text);
const whole = corpusLayers(parts, { text: Infinity, layers: LAYERS_BUDGET });
const tagged = whole.documents.match(/\[block d\d+b\d+\]/g) ?? [];
check("every block of every document is in the prompt", tagged.length === 20 * 75 && new Set(tagged).size === 20 * 75, String(tagged.length));
check("nothing is cut", !whole.documents.includes("cut for length"));
check("the documents are listed before their text", whole.documents.indexOf("The project's 20 documents") > 0 && whole.documents.indexOf("20. Paper 20: rates under load [document d20]") < whole.documents.indexOf("[block d1b1]"));
check("the same parts render the same text", whole.documents === corpusLayers(parts, { text: Infinity, layers: LAYERS_BUDGET }).documents);
check("a new note leaves the documents' text as it is", whole.documents === corpusLayers({ ...parts, notes: [] }, { text: Infinity, layers: LAYERS_BUDGET }).documents);
check("one document shows no list", !corpusLayers({ ...parts, documents: [twenty[0]] }).documents.includes("The project's"));

check("60 such documents do not fit", !projectReadsWhole(Array.from({ length: 60 }, (_, i) => doc(i + 1, 75))));
check("an empty project fits", projectReadsWhole([]));
const english = "The rate rises with the load. ".repeat(1000);
const chinese = "负载上升时速率随之上升".repeat(1000);
check("English: a token per 3.2 characters", estimatedTokens(english) === Math.ceil(english.length / 3.2));
check("Chinese: 1.5 tokens per character", estimatedTokens(chinese) === Math.ceil(chinese.length * 1.5));
check("the count stops at the limit", estimatedTokens(chinese, 100) < 110);
check("a Chinese project is counted by its characters", !projectReadsWhole([doc(1, 0, "负".repeat(220_000))]) && projectReadsWhole([doc(1, 0, "负".repeat(200_000))]));

const otherTitles = ["Paper 2: rates under load", "Notes", "Kahneman 2011.pdf"];
const scope = (message: string, previous?: string) => chooseScope({ message, open: true, previous, otherTitles });
check("a message on the open document stays on it", scope("What does this paragraph claim?") === "document");
check("a message that names another document reads the project", scope("Does paper 2: rates under load agree with this?") === "notebook");
check("a title is named without its extension", scope("How does kahneman 2011 define it?") === "notebook");
check("a short title is no signal", scope("Add this to my notes") === "document");
check("a follow-up keeps the scope of a message that named a document", scope("why", "Does Kahneman 2011 agree?") === "notebook");
check("no title given: the words decide, as before", chooseScope({ message: "Does Kahneman 2011 agree?", open: true }) === "document");
check("compare across the documents", scope("Compare all the papers on the rate") === "notebook");

const ask = (acrossDocuments: boolean) => synthesisAskPrompt({ profile: null, lang: "en", scopeLabel: "this project", question: "Which papers disagree?", acrossDocuments });
check("Project scope carries the rule on documents", ask(true).includes(ACROSS_DOCUMENTS_RULE));
check("one document carries no rule on documents", !ask(false).includes("Documents: the material holds several documents"));

if (failed > 0) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
