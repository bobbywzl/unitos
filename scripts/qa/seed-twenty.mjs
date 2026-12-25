// Seeds one project of 20 documents, each about 45,000 characters (a paper
// of 15 pages), for the assistant at Project scope (SPEC.md §7): every
// document whole in one prompt. Each document holds one finding of its own,
// under the mark MARK-D<nn>, and writes the mock's answers
// (MOCK_ANSWERS, scripts/qa/mock-kimi.mjs) for scripts/qa/ui-twenty-documents.mjs.
//   OUT=<answers file> node scripts/qa/seed-twenty.mjs
// Prints NB=<project> DOC=<first document> and the documents the answer cites.
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const TOPICS = ["sleep", "caffeine", "exercise", "noise", "light", "heat", "diet", "stress", "screens", "music", "naps", "altitude", "age", "shift work", "hydration", "alcohol", "meditation", "commuting", "cold", "fasting"];
const filler = (topic, k) =>
  `Section ${k} of the ${topic} study describes the sample, the measures, and the checks that were run before the main analysis. `.repeat(5).trim();

const docs = [];
for (let n = 1; n <= 20; n++) {
  const topic = TOPICS[n - 1];
  const nn = String(n).padStart(2, "0");
  // Three documents report a fall in recall, the rest a rise: the question
  // "which studies report a fall" has its answer in documents 3, 11, and 20.
  const falls = n === 3 || n === 11 || n === 20;
  const finding = `MARK-D${nn} In the ${topic} study, recall ${falls ? "fell" : "rose"} by ${n + 4} percent against the control group.`;
  const blocks = [["HEADING", "<h1>", `The ${topic} study`]];
  for (let k = 1; k <= 74; k++) blocks.push(["PARAGRAPH", null, k === 40 ? finding : filler(topic, k)]);
  const created = await db.document.create({
    data: { title: `The ${topic} study`, blocks: { create: blocks.map(([type, html, text], order) => ({ order, type, html, text })) } },
    include: { blocks: { orderBy: { order: "asc" } } },
  });
  docs.push({ id: created.id, title: created.title, finding: created.blocks[40], falls });
}
const notebook = await db.notebook.create({
  data: {
    title: "QA twenty documents",
    documents: { create: docs.map((d) => ({ documentId: d.id })) },
    sections: { create: [{ title: "Main", order: 0 }] },
  },
});

const cited = docs.filter((d) => d.falls);
const answer = [
  "Three studies report a fall in recall.",
  "",
  ...cited.map((d) => `- **${d.title}**: recall fell by ${/by (\d+) percent/.exec(d.finding.text)[1]} percent [block ${d.finding.id}]`),
].join("\n");
// The first entry answers only a prompt that holds every document's mark,
// the first to the last, before the question: every document is in it whole.
// Each match opens with the prompt's own "Question:", so a conversation kept
// in the project, which the next prompt holds as material, matches nothing.
const marks = docs.map((_, i) => `MARK-D${String(i + 1).padStart(2, "0")}`).join("[\\s\\S]*");
writeFileSync(
  process.env.OUT ?? ".qa/mock-answers.json",
  JSON.stringify([
    { match: `${marks}[\\s\\S]*Question: Which studies report a fall in recall`, text: answer },
    { match: "Question: Which studies report a fall in recall", text: "MOCK: the prompt does not hold every document." },
    { match: "Question: Does the fasting study agree", text: `Yes: both report a fall. The fasting study reports a fall of 24 percent [block ${cited[2].finding.id}].` },
  ]),
);
console.log(`NB=${notebook.id} DOC=${docs[0].id} CITED=${cited.map((d) => d.id).join(",")} LAST=${docs[19].id}`);
await db.$disconnect();
