import { writeAssistantDocument, type DocumentQuote } from "@/lib/assistant/document";
import { db } from "@/lib/db";
import { corpusDistillationList, distillationList, type DistillQuote } from "@/lib/types";

// An extraction as a new document of the project (SPEC.md §7): the
// extraction the assistant's Extract just stored (DISTILL, SPEC.md §4)
// written as a document: the question as its title, every quote a block
// that links back to its passage, and the quote's caption under it. A
// project's extraction groups its quotes under each document's title. The
// stored extraction stays where Extract keeps it; nothing else is written.

type Quote = DistillQuote & { documentId: string };

/** Markdown lines of a quote and its caption. A quote of several lines is
    one line: a quote block is one passage. */
function quoteLines(quote: Quote): string[] {
  return [`> ${quote.quotedText.replace(/\s*\n\s*/g, " ")}`, "", quote.caption.trim(), ""];
}

export async function writeExtractionDocument(input: {
  notebookId: string;
  userId: string | null;
  /** The document the extraction is stored on; null: the project's. */
  documentId: string | null;
  distillationId: string;
}): Promise<{ id: string; title: string; quotes: number } | null> {
  let question: string;
  let quotes: Quote[];
  if (input.documentId) {
    const documentId = input.documentId;
    const attachment = await db.notebookDocument.findUnique({
      where: { notebookId_documentId: { notebookId: input.notebookId, documentId } },
      select: { distillations: true },
    });
    const found = distillationList(attachment?.distillations).find((d) => d.id === input.distillationId);
    if (!found) return null;
    question = found.question;
    quotes = found.quotes.map((q) => ({ ...q, documentId }));
  } else {
    const notebook = await db.notebook.findUnique({ where: { id: input.notebookId }, select: { distillations: true } });
    const found = corpusDistillationList(notebook?.distillations).find((d) => d.id === input.distillationId);
    if (!found) return null;
    question = found.question;
    quotes = found.quotes;
  }
  if (quotes.length === 0) return null;

  // A quote links back only where the block still holds its words, in a
  // document of this project; else it stands as words alone.
  const [blocks, attached] = await Promise.all([
    db.block.findMany({ where: { id: { in: quotes.map((q) => q.blockId) } }, select: { id: true, text: true, documentId: true } }),
    db.notebookDocument.findMany({
      where: { notebookId: input.notebookId, documentId: { in: [...new Set(quotes.map((q) => q.documentId))] } },
      select: { documentId: true, document: { select: { title: true } } },
    }),
  ]);
  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const titleOf = new Map(attached.map((a) => [a.documentId, a.document.title]));
  const sound = (q: Quote) => {
    const block = blockById.get(q.blockId);
    return Boolean(block && block.documentId === q.documentId && titleOf.has(q.documentId) && block.text.slice(q.start, q.end) === q.quotedText);
  };

  const lines: string[] = [];
  const links: DocumentQuote[] = [];
  const add = (quote: Quote) => {
    if (sound(quote)) {
      links.push({
        documentId: quote.documentId,
        blockId: quote.blockId,
        startOffset: quote.start,
        endOffset: quote.end,
        quotedText: quote.quotedText,
        prefix: quote.prefix,
        suffix: quote.suffix,
        line: lines.length,
      });
    }
    lines.push(...quoteLines(quote));
  };
  if (input.documentId) {
    quotes.forEach(add);
  } else {
    // One part per document, in the order the extraction first quotes them.
    const order = [...new Set(quotes.map((q) => q.documentId))];
    for (const documentId of order) {
      lines.push(`## ${titleOf.get(documentId) ?? ""}`.trimEnd(), "");
      quotes.filter((q) => q.documentId === documentId).forEach(add);
    }
  }

  const made = await writeAssistantDocument({
    notebookId: input.notebookId,
    userId: input.userId,
    fromDocumentId: input.documentId,
    command: question,
    title: question,
    markdown: lines.join("\n"),
    quotes: links,
  });
  return { id: made.id, title: made.title, quotes: quotes.length };
}
