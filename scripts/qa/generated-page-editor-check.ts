// A generated document opens in the page editor (SPEC.md §29,
// lib/docs/generated.ts): a new one gets its rich text at the write, one
// made before gets it once, and its links keep their passages.
// Run on a seeded database: npx tsx scripts/qa/generated-page-editor-check.ts <notebookId> <documentId>
import { writeAssistantDocument } from "../../src/lib/assistant/document";
import { db } from "../../src/lib/db";
import { giveGeneratedRichText } from "../../src/lib/docs/generated";
import { parseMarkdown } from "../../src/lib/parse/markdown";
import { PARSER_VERSION } from "../../src/lib/parse/types";

const [notebookId, fromDocumentId] = process.argv.slice(2);
const results: string[] = [];
const check = (name: string, ok: boolean) => results.push(`${ok ? "PASS" : "FAIL"} ${name}`);

const MARKDOWN = [
  "## Q1 2016",
  "",
  "A paragraph with **bold** words and a [link](https://example.com).",
  "",
  "- first point of the list",
  "- second point of the list",
  "",
  "| Year | Revenue |",
  "| --- | --- |",
  "| 2016 | 90 |",
  "",
  "## Q2 2016",
  "",
  "The last paragraph.",
].join("\n");

async function linksStand(documentId: string) {
  const [links, blocks] = await Promise.all([
    db.docLink.findMany({ where: { fromDocumentId: documentId } }),
    db.block.findMany({ where: { documentId }, select: { id: true, text: true } }),
  ]);
  const textOf = new Map(blocks.map((b) => [b.id, b.text]));
  return (
    links.length > 0 &&
    links.every((l) => !l.fromOrphaned && textOf.get(l.fromBlockId)?.slice(l.startOffset, l.endOffset) === l.quotedText)
  );
}

async function main() {
  const source = await db.block.findFirst({ where: { documentId: fromDocumentId, type: "PARAGRAPH" }, orderBy: { order: "asc" } });
  if (!source) throw new Error("the document has no paragraph");
  const quotedText = source.text.slice(0, 40);
  const quote = { documentId: fromDocumentId, blockId: source.id, startOffset: 0, endOffset: 40, quotedText, prefix: "", suffix: "" };

  // A new generated document.
  const made = await writeAssistantDocument({
    notebookId,
    userId: null,
    fromDocumentId,
    command: "check",
    title: "Generated, new",
    markdown: `${MARKDOWN}\n\n> ${quotedText}\n`,
    quotes: [{ ...quote, line: MARKDOWN.split("\n").length + 1 }],
  });
  const fresh = await db.document.findUnique({ where: { id: made.id }, select: { richText: true, importRev: true, generatedCommand: true } });
  check("a new generated document has rich text", fresh?.richText !== null);
  check("a new generated document is no import", fresh?.importRev === null);
  check("a new generated document stays generated", fresh?.generatedCommand === "check");
  check("a new generated document's quote keeps its link", await linksStand(made.id));

  // A generated document made before: rows only, a link on a paragraph, a
  // link on the second line of a list.
  const rows = parseMarkdown(MARKDOWN);
  const old = await db.document.create({ data: { title: "Generated, old", parserVersion: PARSER_VERSION, generatedCommand: "check" } });
  const words: string[] = [];
  for (const [order, b] of rows.entries()) {
    const block = await db.block.create({
      data: { documentId: old.id, order, type: b.type, text: b.text, html: b.html ?? null, citations: b.citations as never, styles: b.styles as never, links: b.links as never },
    });
    const at = b.type === "LIST" ? b.text.indexOf("second point") : b.type === "PARAGRAPH" ? 0 : -1;
    if (at < 0) continue;
    const end = b.type === "LIST" ? at + "second point".length : b.text.length;
    words.push(b.text);
    await db.docLink.create({
      data: {
        fromDocumentId: old.id, fromBlockId: block.id, startOffset: at, endOffset: end, quotedText: b.text.slice(at, end), prefix: "", suffix: "",
        toDocumentId: fromDocumentId, toBlockId: source.id, toStartOffset: 0, toEndOffset: 40, toQuotedText: quotedText, toPrefix: "", toSuffix: "",
      },
    });
  }
  await db.notebookDocument.create({ data: { notebookId, documentId: old.id } });
  const before = await db.block.findMany({ where: { documentId: old.id }, orderBy: { order: "asc" }, select: { id: true, type: true, text: true } });
  check("the first open gives the rich text", (await giveGeneratedRichText(old.id, null)) === true);
  check("a second open writes nothing", (await giveGeneratedRichText(old.id, null)) === false);
  const after = await db.block.findMany({ where: { documentId: old.id }, orderBy: { order: "asc" }, select: { id: true, type: true, text: true } });
  const afterById = new Map(after.map((b) => [b.id, b]));
  const plain = before.filter((b) => b.type === "PARAGRAPH" || b.type === "HEADING");
  check("every paragraph and heading keeps its id and its words", plain.every((b) => afterById.get(b.id)?.text === b.text));
  const all = (list: { text: string }[]) => list.map((b) => b.text).join("\n").replace(/[\s|\-*]+/g, " ").trim();
  check("no word is lost", ["first point of the list", "second point of the list", "Revenue", "2016", "90", "The last paragraph."].every((w) => all(after).includes(w)));
  check("the links keep their passages", await linksStand(old.id));
  const row = await db.document.findUnique({ where: { id: old.id }, select: { importRev: true, richText: true } });
  check("the older generated document is no import", row?.richText !== null && row?.importRev === null);
  console.log(`new: ${made.id}\nold: ${old.id}`);
}

main()
  .then(() => {
    console.log(results.join("\n"));
    process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
