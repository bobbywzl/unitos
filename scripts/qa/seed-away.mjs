// QA seed for History's hours and the change bars (SPEC.md §12): a project
// shared by three accounts, a document two of them changed while the first
// was away, and rows across several hours. Run with sign-in on:
//   DATABASE_URL=... node scripts/qa/seed-away.mjs
// Prints the project, the document, and each account's session token.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
const PEOPLE = [
  { id: "qa-away-bobby", name: "Bobby", email: "bobby@qa.test" },
  { id: "qa-away-linda", name: "Linda", email: "linda@qa.test" },
  { id: "qa-away-sam", name: "Sam", email: "sam@qa.test" },
];
const [bobby, linda, sam] = PEOPLE;
for (const p of PEOPLE) {
  await db.user.upsert({ where: { id: p.id }, update: {}, create: { ...p, tier: "ULTRA" } });
  await db.session.upsert({
    where: { token: `${p.id}-session` },
    update: { expiresAt: new Date(Date.now() + 86_400_000) },
    create: { token: `${p.id}-session`, userId: p.id, expiresAt: new Date(Date.now() + 86_400_000) },
  });
}
await db.notebook.deleteMany({ where: { id: "qa-away-project" } });
await db.document.deleteMany({ where: { id: { in: ["qa-away-doc", "qa-away-doc-2"] } } });
const picture = `<figure><img alt="Chart" width="420" height="180" src="data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="180"><rect width="420" height="180" fill="#e9e2d3"/><polyline points="20,150 110,110 200,120 290,60 400,30" fill="none" stroke="#c67139" stroke-width="4"/></svg>',
)}"/></figure>`;
const table =
  "<table><tr><th>Market</th><th>Share</th></tr><tr><td>US</td><td>88%</td></tr><tr><td>EU</td><td>91%</td></tr></table>";
const long =
  "General search is a scale business twice over: quality scales with query volume, and monetization scales with advertiser density. A new entrant faces both gaps at once, which is why no general search engine built after 2010 has crossed five percent share in any major market. Distribution is the third moat. Defaults on browsers and phones decide the first query; habit decides the rest.";
const BLOCKS = [
  ["qa-away-b0", "HEADING", "<h1>", "Search Market Primer"],
  ["qa-away-b1", "PARAGRAPH", null, long],
  ["qa-away-b2", "PARAGRAPH", null, "Linda added this one line."],
  ["qa-away-b3", "FIGURE", picture, "Chart"],
  ["qa-away-b4", "HEADING", "<h2>", "Remedies"],
  ["qa-away-b5", "PARAGRAPH", null, long.replace("five percent", "ten percent")],
  ["qa-away-b6", "FIGURE", table, "Market Share US 88% EU 91%"],
  ["qa-away-b7", "PARAGRAPH", null, "Bobby wrote this line. No bar stands beside it."],
  ["qa-away-b8", "PARAGRAPH", null, "Nobody changed this line."],
];
await db.document.create({
  data: {
    id: "qa-away-doc",
    title: "Search Market Primer (QA)",
    blocks: { create: BLOCKS.map(([id, type, html, text], order) => ({ id, order, type, html, text })) },
  },
});
await db.document.create({
  data: {
    id: "qa-away-doc-2",
    title: "Remedy notes (QA)",
    blocks: { create: [{ id: "qa-away-c0", order: 0, type: "PARAGRAPH", text: "Conduct remedies ban the payments." }] },
  },
});
await db.notebook.create({
  data: {
    id: "qa-away-project",
    title: "QA Away",
    userId: bobby.id,
    documents: { create: [{ documentId: "qa-away-doc" }, { documentId: "qa-away-doc-2" }] },
    collaborators: { create: [{ email: linda.email }, { email: sam.email }] },
  },
});
// Bobby left two hours ago.
await db.notebookVisit.create({
  data: { notebookId: "qa-away-project", userId: bobby.id, seenAt: ago(120), visitAt: ago(240) },
});
const edit = (documentId, blockId, kind, userId, minutes, before, after) =>
  db.blockEdit.create({ data: { documentId, blockId, kind, userId, before, after, createdAt: ago(minutes) } });
// While Bobby was away: Linda and Sam.
await edit("qa-away-doc", "qa-away-b1", "TEXT_EDIT", linda.id, 70, long.replace("Distribution is the third moat.", "Distribution matters too."), long);
await edit("qa-away-doc", "qa-away-b2", "BLOCK_ADD", linda.id, 68, null, "Linda added this one line.");
await edit("qa-away-doc", "qa-away-b3", "BLOCK_ADD", linda.id, 66, null, "Chart");
await edit("qa-away-doc", "qa-away-b5", "TEXT_EDIT", sam.id, 50, long.replace("five percent", "5%"), long.replace("five percent", "ten percent"));
await edit("qa-away-doc", "qa-away-b6", "BLOCK_ADD", sam.id, 48, null, "Market Share US 88% EU 91%");
await edit("qa-away-doc-2", "qa-away-c0", "TEXT_EDIT", sam.id, 45, "Conduct remedies ban payments.", "Conduct remedies ban the payments.");
// Before Bobby left: his own edit, and older rows on other hours and days.
await edit("qa-away-doc", "qa-away-b7", "BLOCK_ADD", bobby.id, 200, null, "Bobby wrote this line. No bar stands beside it.");
await edit("qa-away-doc", "qa-away-b8", "TEXT_EDIT", linda.id, 300, "Nobody changed this lin.", "Nobody changed this line.");
await edit("qa-away-doc", "qa-away-b0", "TEXT_EDIT", sam.id, 26 * 60, "Search Primer", "Search Market Primer");
await edit("qa-away-doc-2", "qa-away-c0", "BLOCK_ADD", bobby.id, 50 * 60, null, "Conduct remedies ban payments.");
await db.notebookEvent.create({
  data: { notebookId: "qa-away-project", userId: linda.id, kind: "SECTION_REMOVE", content: "Old ideas", meta: { noteCount: 2 }, createdAt: ago(26 * 60 + 10) },
});
console.log(JSON.stringify({ notebook: "qa-away-project", document: "qa-away-doc", sessions: Object.fromEntries(PEOPLE.map((p) => [p.name, `${p.id}-session`])) }));
await db.$disconnect();
