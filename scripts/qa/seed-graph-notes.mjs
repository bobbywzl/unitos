// Annotations and notes for the graph's project (SPEC.md §13): comments, an
// explanation, a note that quotes a passage, and a note that quotes none, on
// the documents of scripts/qa/seed-graph.mjs's project, with one link that
// ends on an annotation and one that ends on a note.
//   node scripts/qa/seed-graph-notes.mjs <notebookId>
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const [NB] = process.argv.slice(2);
if (!NB) {
  console.error("usage: node scripts/qa/seed-graph-notes.mjs <notebookId>");
  process.exit(2);
}

async function main() {
  const attached = await db.notebookDocument.findMany({
    where: { notebookId: NB, document: { generatedCommand: null } },
    select: { document: { include: { blocks: { orderBy: { order: "asc" } } } } },
  });
  const byTitle = new Map(attached.map((a) => [a.document.title, a.document]));
  const doc = (title) => byTitle.get(title);
  const thesis = await db.section.findFirst({ where: { notebookId: NB, hidden: false } });
  const annotations =
    (await db.section.findFirst({ where: { notebookId: NB, hidden: true } })) ??
    (await db.section.create({ data: { notebookId: NB, title: "Annotations", order: 99, hidden: true } }));
  let order = 0;
  /** A note or an annotation that quotes `words` of block `i` of `document`. */
  async function note(section, document, i, words, content, over = {}) {
    const block = document.blocks[i];
    const start = words ? block.text.indexOf(words) : -1;
    return db.note.create({
      data: {
        sectionId: section.id,
        content,
        order: order++,
        documentId: document.id,
        ...over,
        ...(start >= 0
          ? {
              sources: {
                create: [
                  {
                    documentId: document.id,
                    blockId: block.id,
                    startOffset: start,
                    endOffset: start + words.length,
                    quotedText: words,
                    prefix: block.text.slice(Math.max(0, start - 32), start),
                    suffix: block.text.slice(start + words.length, start + words.length + 32),
                  },
                ],
              },
            }
          : {}),
      },
    });
  }
  const q116 = doc("Q1 2016");
  const q216 = doc("Q2 2016");
  const q316 = doc("Q3 2016");
  const q416 = doc("Q4 2016");
  const comment = await note(annotations, q116, 3, "discipline on costs", "Is the discipline real? Check capital spending a year later.");
  await note(annotations, q116, 6, "data centers and machines", "Data centers take most of the spending.");
  await note(annotations, q216, 4, "traffic acquisition costs rose", "The rise in these costs is the main risk to the margin.");
  await note(annotations, q216, 7, "clear milestones", "Other Bets get funding only after a milestone: a gate on spending.", { derivationType: "EXPLAIN" });
  const quoting = await note(thesis, q316, 4, "as mobile grew", "Mobile growth raises costs before it raises profit.\n\n> as mobile grew");
  await note(thesis, q216, 0, null, "Thesis: the ad business pays for the cloud build-out.");
  await note(thesis, q416, 0, null, "Open question: when does YouTube show its own margin?");
  // A link from a passage to an annotation, and a link from a passage to a note.
  const from = q416.blocks[4];
  const end = async (n) => (await db.source.findFirst({ where: { noteId: n.id } }));
  for (const [target, n, reason] of [
    [q116, comment, "The cost rise tests the discipline the comment doubts"],
    [q316, quoting, "The same cost rise the note explains"],
  ]) {
    const source = await end(n);
    await db.docLink.create({
      data: {
        reason,
        fromDocumentId: q416.id,
        fromBlockId: from.id,
        startOffset: 0,
        endOffset: from.text.length,
        quotedText: from.text,
        prefix: "",
        suffix: "",
        toDocumentId: target.id,
        toNoteId: n.id,
        toBlockId: source.blockId,
        toStartOffset: source.startOffset,
        toEndOffset: source.endOffset,
        toQuotedText: source.quotedText,
        toPrefix: source.prefix,
        toSuffix: source.suffix,
      },
    });
  }
  console.log(JSON.stringify({ q116: q116.id, q216: q216.id, q316: q316.id, q416: q416.id }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
