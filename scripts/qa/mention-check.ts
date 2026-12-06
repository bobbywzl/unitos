// The mention matcher (lib/links/mention.ts): run with
//   npx tsx scripts/qa/mention-check.ts
import { mentionedDocuments } from "../../src/lib/links/mention";

const docs = [
  { id: "two", title: "Two internal directions" },
  { id: "q4", title: "Q4 2017" },
  { id: "q1", title: "Q1 2018" },
  { id: "primer", title: "Search Market Primer (QA)" },
  { id: "market", title: "Search Market" },
  { id: "notes", title: "Notes" },
  { id: "tiktok", title: "TikTok's Revenue Dynamics.pdf" },
  { id: "zh", title: "财约你专访黄仁勋" },
];

const cases: [string, string[]][] = [
  ['supports first direction in "Two internal direction" of adding value to the google ad product by vertically', ["two"]],
  ["This should be added to two internal directions.", ["two"]],
  ["see “Two Internal Directions” for the other side", ["two"]],
  ["compare with Q4 2017, where the number was lower", ["q4"]],
  ["two directions, both internal", []],
  ["my notes on this are thin", []],
  ['put this in "Notes"', ["notes"]],
  ["the search market primer covers this", ["primer"]],
  ["the search market is a scale business", ["market"]],
  ['same as "Tiktok revenue dynamics"', ["tiktok"]],
  ['see "Two internal directoins"', ["two"]],
  ["和财约你专访黄仁勋里说的一样", ["zh"]],
  ["a direction that is internal", []],
  ["", []],
];

let failed = 0;
for (const [text, want] of cases) {
  const got = mentionedDocuments(text, docs);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${JSON.stringify(text.slice(0, 60))} -> ${JSON.stringify(got)}${ok ? "" : ` want ${JSON.stringify(want)}`}`);
}
if (failed > 0) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("mention-check: all pass");
