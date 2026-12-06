// Speaker voices (SPEC.md §6): two conversations for a local check of Read
// aloud, one with speaker labels and one with none, in one project. Prints
// the project's id and the documents' ids.
//
//   node scripts/qa/seed-speakers.mjs
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const DOCS = [
  {
    title: "Lex Fridman Podcast: Jane Goodall on patience (QA)",
    blocks: [
      ["HEADING", "<h1>", "Jane Goodall on patience"],
      ["PARAGRAPH", null, "The following is a conversation with Jane Goodall, who has studied chimpanzees for more than sixty years."],
      ["PARAGRAPH", null, "Lex Fridman: What did the chimpanzees teach you first?"],
      ["PARAGRAPH", null, "Jane Goodall: Patience. It took months before they let me come near. Every morning I climbed to the same peak and waited."],
      ["PARAGRAPH", null, "And then one day David Greybeard took a nut from my hand. That was the day the door opened."],
      ["PARAGRAPH", null, "Lex Fridman: How did that feel?"],
      ["PARAGRAPH", null, "Jane Goodall: Like being trusted by another world."],
      ["PARAGRAPH", null, "Lex Fridman: What would you tell a young scientist today?"],
      ["PARAGRAPH", null, "Jane Goodall: Watch for longer than you think you need to. The animal will show you what the question should be."],
      ["HEADING", "<h2>", "About the guest"],
      ["PARAGRAPH", null, "Jane Goodall is a primatologist and the founder of the Jane Goodall Institute."],
    ],
  },
  {
    title: "An interview with Ada Park on battery costs (QA)",
    blocks: [
      ["HEADING", "<h1>", "An interview with Ada Park on battery costs"],
      ["PARAGRAPH", null, "Ada Park runs the storage team at a grid operator. We spoke in October."],
      ["PARAGRAPH", null, "Why did battery prices fall so fast?"],
      ["PARAGRAPH", null, "Scale, mostly. Every time the factories doubled their output, the cost of a cell fell by about a fifth."],
      ["PARAGRAPH", null, "Is that rate going to hold?"],
      ["PARAGRAPH", null, "For a few more years. The chemistry has room, and the factories are still young."],
      ["PARAGRAPH", null, "After that the gains come from how the packs are built, not from the cells."],
      ["PARAGRAPH", null, "What should a city planner take from this?"],
      ["PARAGRAPH", null, "Plan for storage that costs half of what it costs today. The projects you approve now will be built at those prices."],
    ],
  },
];

const ids = [];
for (const doc of DOCS) {
  const created = await db.document.create({
    data: { title: doc.title, blocks: { create: doc.blocks.map(([type, html, text], order) => ({ order, type, text, html })) } },
  });
  ids.push(created.id);
}
const notebook = await db.notebook.create({
  data: { title: "QA Speaker voices", documents: { create: ids.map((documentId) => ({ documentId })) } },
});
console.log(JSON.stringify({ notebookId: notebook.id, labeled: ids[0], unlabeled: ids[1] }));
await db.$disconnect();
