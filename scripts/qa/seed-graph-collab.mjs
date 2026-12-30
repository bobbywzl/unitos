// QA seed for collaboration in the graph (SPEC.md §13): a project shared by
// three accounts (Bobby owns it, Linda edits, Sam views), six documents,
// links Bobby made, and links Linda made, accepted, and edited while Bobby
// was away. Run with sign-in on:
//   DATABASE_URL=... node scripts/qa/seed-graph-collab.mjs
// Prints the project, the documents, and each account's session token.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
const PEOPLE = [
  { id: "qa-gc-bobby", name: "Bobby", email: "bobby@gc.test", color: "#c67139", symbol: "B" },
  { id: "qa-gc-linda", name: "Linda", email: "linda@gc.test", color: "#3b7dd8", symbol: "L" },
  { id: "qa-gc-sam", name: "Sam", email: "sam@gc.test", color: "#3a9a5c", symbol: "S" },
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
const NB = "qa-gc-project";
const TITLES = ["Search primer", "Remedy notes", "Ad auctions", "Default deals", "Browser share", "Trial record"];
const ids = TITLES.map((_, i) => `qa-gc-doc-${i}`);
await db.notebook.deleteMany({ where: { id: NB } });
await db.document.deleteMany({ where: { id: { in: ids } } });
for (const [i, title] of TITLES.entries()) {
  await db.document.create({
    data: {
      id: ids[i],
      title: `${title} (QA)`,
      blocks: {
        create: [
          { id: `${ids[i]}-b0`, order: 0, type: "HEADING", html: "<h1>", text: title },
          { id: `${ids[i]}-b1`, order: 1, type: "PARAGRAPH", text: `${title}: scale decides quality, and defaults decide the first query.` },
          { id: `${ids[i]}-b2`, order: 2, type: "PARAGRAPH", text: `${title}: a remedy that bans the payments changes who sets the default.` },
        ],
      },
    },
  });
}
await db.notebook.create({
  data: {
    id: NB,
    title: "QA Graph collaboration",
    userId: bobby.id,
    documents: { create: ids.map((documentId) => ({ documentId })) },
    collaborators: { create: [{ email: linda.email, role: "EDITOR" }, { email: sam.email, role: "VIEWER" }] },
    sections: { create: [{ title: "Thesis", order: 0 }] },
  },
});
// Bobby left two hours ago.
await db.notebookVisit.create({ data: { notebookId: NB, userId: bobby.id, seenAt: ago(120), visitAt: ago(240) } });
const text = (d, b) => `${TITLES[d]}: ${b === 1 ? "scale decides quality, and defaults decide the first query." : "a remedy that bans the payments changes who sets the default."}`;
async function link(id, from, to, by, minutes, extra = {}) {
  const quotedText = text(from, 1);
  const row = await db.docLink.create({
    data: {
      id,
      createdById: by.id,
      createdAt: ago(minutes),
      fromDocumentId: ids[from],
      fromBlockId: `${ids[from]}-b1`,
      startOffset: 0,
      endOffset: quotedText.length,
      quotedText,
      prefix: "",
      suffix: "",
      toDocumentId: ids[to],
      toBlockId: `${ids[to]}-b2`,
      toStartOffset: 0,
      toEndOffset: text(to, 2).length,
      toQuotedText: text(to, 2),
      toPrefix: "",
      toSuffix: "",
      ...extra,
    },
  });
  if (!extra.recommended) {
    await db.blockEdit.create({
      data: {
        documentId: ids[from],
        blockId: `${ids[from]}-b1`,
        kind: "LINK_ADD",
        userId: by.id,
        createdAt: ago(minutes),
        meta: { linkId: id, toDocumentId: ids[to], toTitle: `${TITLES[to]} (QA)`, quotedText },
      },
    });
  }
  return row;
}
// Before Bobby left: his own links, and one of Linda's.
await link("qa-gc-l0", 0, 1, bobby, 300, { reason: "Defaults and remedies" });
await link("qa-gc-l1", 2, 3, bobby, 290, { reason: "Auctions pay for the deals" });
await link("qa-gc-l2", 3, 4, linda, 280, { reason: "Deals set browser share" });
// While Bobby was away: Linda made a link, proposed one, and made a second
// link on a pair Bobby had linked.
await link("qa-gc-l3", 4, 5, linda, 60, { reason: "Share figures in the record" });
await link("qa-gc-l4", 0, 1, linda, 55, { reason: "Scale, then remedies" });
await link("qa-gc-l5", 1, 5, linda, 50, { recommended: true, reason: "Remedies argued at trial" });
console.log(JSON.stringify({ notebook: NB, documents: ids, sessions: Object.fromEntries(PEOPLE.map((p) => [p.name, `${p.id}-session`])) }));
await db.$disconnect();
