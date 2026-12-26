// The intent of the words typed in the assistant's box in the graph
// (SPEC.md §22): the rules' reading, and which reading the box shows.
// No database and no model.
//
//   npx tsx scripts/qa/intent-check.ts
import { intentOf, ruleIntent } from "@/lib/graph/intent";
import { intentPrompt } from "@/lib/prompts/intent";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const tasks = [
  "Link the passages that answer this",
  "connect the sections on pricing",
  "Write one page that combines what they say about ads",
  "draft a memo on cloud margins",
  "Remove the weak links",
  "Can you link these passages",
  "链接回答这个问题的片段",
  "写一页关于广告收入的总结",
  "删除弱的链接",
];
const asks = [
  "What did the CEO say about search?",
  "why did margins fall",
  "How does revenue compare across the two reports",
  "Summarize what they say about machine learning",
  "Explain the capex guidance",
  "广告收入是多少？",
  "为什么利润下降",
];
const open = ["mobile search", "Q1 2016", "revenue by segment", "What links these two reports?"];

const wrong = (list: string[], want: (r: ReturnType<typeof ruleIntent>) => boolean) => list.filter((c) => !want(ruleIntent(c))).join(" | ");
check("a command that makes or changes is a sure Task", !wrong(tasks, (r) => r.intent === "task" && r.sure), wrong(tasks, (r) => r.intent === "task" && r.sure));
check("a question is a sure Ask", !wrong(asks, (r) => r.intent === "ask" && r.sure), wrong(asks, (r) => r.intent === "ask" && r.sure));
check("words that do not say are Ask, not sure", !wrong(open, (r) => r.intent === "ask" && !r.sure), wrong(open, (r) => r.intent === "ask" && !r.sure));
check("an empty box is Ask", ruleIntent("  ").intent === "ask");

check("the model's answer for the same words wins over a sure rule", intentOf("What links these two reports?", "ask", null) === "ask" && intentOf("why not tidy the graph", "task", null) === "task");
check("a sure rule wins over the intent shown before", intentOf("put the reports side by side and link them", undefined, { text: "put the reports side by side", intent: "ask" }) === "task");
check("more words of the same command keep the intent shown", intentOf("tidy the graph for me", undefined, { text: "tidy the graph", intent: "task" }) === "task");
check("new words start from the rules", intentOf("revenue by segment", undefined, { text: "tidy the graph", intent: "task" }) === "ask");

const prompt = intentPrompt({ text: "yes", before: "I can link these passages." });
check("the prompt carries the words and the last reply", prompt.includes("\nyes\n") && prompt.includes("I can link these passages."));
check("the prompt leaves the last reply out when there is none", !intentPrompt({ text: "yes", before: "" }).includes("last reply"));

process.exit(failed ? 1 : 0);
