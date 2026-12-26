// A project for the graph (SPEC.md §13): twelve documents with parts, links,
// recommended links, and two generated documents with their Stitch links.
//   node scripts/qa/seed-graph.mjs      prints the project's id
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const TITLES = [
  "Q1 2016", "Q2 2016", "Q3 2016", "Q4 2016", "Q1 2017", "Q2 2017", "Q3 2017", "Q4 2017",
  "The Digital Ad Market and Google's Ad Business", "DD Notes",
];
const GENERATED = [
  "Promises against actions: Alphabet earnings calls, 2016–2017",
  "Customer-centricity in the earnings calls",
];

function blocks(title) {
  return [
    ["HEADING", "<h1>", title],
    ["PARAGRAPH", null, `${title}: revenue grew on mobile search and YouTube. Paid clicks rose and cost per click fell.`],
    ["HEADING", "<h2>", "Prepared remarks"],
    ["PARAGRAPH", null, `${title}: we keep investing in machine learning and in the cloud, with discipline on costs.`],
    ["PARAGRAPH", null, `${title}: traffic acquisition costs rose as a share of revenue, as mobile grew.`],
    ["HEADING", "<h2>", "Question-and-Answer Session"],
    ["PARAGRAPH", null, `${title}: on capital spending, the largest part goes to data centers and machines.`],
    ["PARAGRAPH", null, `${title}: on Other Bets, we set clear milestones before more funding.`],
  ];
}

async function document(title, generatedCommand) {
  return db.document.create({
    data: {
      title,
      ...(generatedCommand ? { generatedCommand } : {}),
      blocks: { create: blocks(title).map(([type, html, text], order) => ({ order, type, html, text })) },
    },
    include: { blocks: { orderBy: { order: "asc" } } },
  });
}

/** A link from block `i` of `from` to block `j` of `to`, each end its whole block. */
function link(from, i, to, j, over = {}) {
  const a = from.blocks[i];
  const b = to.blocks[j];
  return {
    fromDocumentId: from.id,
    fromBlockId: a.id,
    startOffset: 0,
    endOffset: a.text.length,
    quotedText: a.text,
    prefix: "",
    suffix: "",
    toDocumentId: to.id,
    toBlockId: b.id,
    toStartOffset: 0,
    toEndOffset: b.text.length,
    toQuotedText: b.text,
    toPrefix: "",
    toSuffix: "",
    ...over,
  };
}

async function main() {
  const docs = [];
  for (const title of TITLES) docs.push(await document(title, null));
  const generated = [];
  for (const title of GENERATED) generated.push(await document(title, "Write a page on this."));
  const [q116, q216, q316, q416, q117, q217, q317, q417, market, notes] = docs;
  const rows = [
    // Links: one pair with five, one with three, the rest one.
    ...[1, 3, 4, 6, 7].map((i) => link(q416, i, q216, i, { reason: `Same claim, block ${i}` })),
    ...[1, 4, 6].map((i) => link(q117, i, q216, i, { reason: `Costs, block ${i}` })),
    link(q116, 3, q216, 3, { reason: "Machine learning, a quarter apart" }),
    link(q117, 6, q116, 6, { reason: "Capital spending, a year apart" }),
    link(q316, 4, q416, 4, { reason: "Traffic acquisition costs" }),
    link(market, 1, q117, 1, { reason: "Paid clicks and cost per click" }),
    link(q417, 7, q317, 7, { reason: "Other Bets milestones" }),
    link(notes, 1, q417, 1),
    // AI links: recommended links a reader accepted. One pair with links a
    // reader made, AI links, and a recommended link; one pair with AI links alone.
    ...[3, 7].map((i) => link(q216, i, q416, 4, { acceptedAt: new Date(), reason: `Accepted, block ${i}` })),
    link(q317, 4, q417, 4, { acceptedAt: new Date(), reason: "Accepted, costs" }),
    ...[1, 6].map((i) => link(q217, i, q317, i, { acceptedAt: new Date(), reason: `Accepted, a quarter apart, block ${i}` })),
    // Recommended links, as Stitch proposes them.
    ...[3, 6].map((i) => link(q416, i, q117, i, { recommended: true, reason: `Investment, block ${i}` })),
    ...[1, 4, 7].map((i) => link(q117, i, q217, i, { recommended: true, reason: `A quarter apart, block ${i}` })),
    link(q216, 6, q316, 6, { recommended: true, reason: "Capital spending" }),
    link(q416, 1, q216, 4, { recommended: true, reason: "Clicks against costs" }),
    // Stitch links: from each part of a generated document to its passage.
    ...[q116, q216, q316, q416, q117, q217].flatMap((d, n) => [link(generated[0], 1 + (n % 3) * 3, d, 3), link(generated[0], 4, d, 6)]),
    ...[q317, q417, market].map((d) => link(generated[1], 3, d, 1)),
  ];
  for (const data of rows) await db.docLink.create({ data });
  const notebook = await db.notebook.create({
    data: {
      title: "QA Graph",
      documents: { create: [...docs, ...generated].map((d) => ({ documentId: d.id })) },
      sections: { create: [{ title: "Thesis", order: 0 }] },
    },
  });
  console.log(notebook.id);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
