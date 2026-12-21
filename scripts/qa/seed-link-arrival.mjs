// A project for arriving at a recommended link's quote (SPEC.md §13): two
// long documents and one recommended link whose quotes are words inside a
// paragraph far down each document.
// A third document is a blank document (the page editor) with a second
// recommended link from words that cross a bold run; the app makes it, so
// the app runs first (QA_BASE, default :3111, sign-in off).
//   node scripts/qa/seed-link-arrival.mjs      prints the ids and the quotes as JSON
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const FROM_QUOTE = "It is super important to us that this ecosystem works well.";
const TO_QUOTE = "we are working towards a long-term experience that's right for users";

function blocks(title, quote, at) {
  const rows = [["HEADING", "<h1>", title]];
  for (let i = 1; i <= 40; i++) {
    const filler = `${title}, paragraph ${i}: revenue grew on mobile search and YouTube. Paid clicks rose and cost per click fell. We keep investing in machine learning and in the cloud, with discipline on costs.`;
    rows.push(["PARAGRAPH", null, i === at ? `${filler} ${quote} It matters for advertisers.` : filler]);
  }
  return rows;
}

async function document(title, quote, at) {
  return db.document.create({
    data: { title, blocks: { create: blocks(title, quote, at).map(([type, html, text], order) => ({ order, type, html, text })) } },
    include: { blocks: { orderBy: { order: "asc" } } },
  });
}

function end(doc, quote) {
  const block = doc.blocks.find((b) => b.text.includes(quote));
  const start = block.text.indexOf(quote);
  return { block, start, end: start + quote.length };
}

const from = await document("Q1 2017", FROM_QUOTE, 28);
const to = await document("Q4 2016", TO_QUOTE, 33);
const a = end(from, FROM_QUOTE);
const b = end(to, TO_QUOTE);
const link = await db.docLink.create({
  data: {
    fromDocumentId: from.id, fromBlockId: a.block.id, startOffset: a.start, endOffset: a.end, quotedText: FROM_QUOTE, prefix: "", suffix: "",
    toDocumentId: to.id, toBlockId: b.block.id, toStartOffset: b.start, toEndOffset: b.end, toQuotedText: TO_QUOTE, toPrefix: "", toSuffix: "",
    recommended: true, reason: "Both passages balance users with advertisers.",
  },
});
const notebook = await db.notebook.create({
  data: { title: "QA Link arrival", documents: { create: [from, to].map((d) => ({ documentId: d.id })) }, sections: { create: [{ title: "Thesis", order: 0 }] } },
});

// The page editor's document: its paragraph index is derived at the save.
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
const api = async (path, method = "GET", body) => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};
const PAGE_QUOTE = "So I think we are evolving it jointly and thoughtfully, giving users control.";
const blank = await api("/api/documents/blank", "POST", { notebookId: notebook.id, title: "Q2 2017" });
const pageDocumentId = blank.id ?? blank.documentId ?? blank.document?.id;
const rt = await api(`/api/documents/${pageDocumentId}/rich-text`);
const id = () => `qa${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const text = (t, bold) => ({ type: "text", text: t, ...(bold ? { marks: [{ type: "bold" }] } : {}) });
await api(`/api/documents/${pageDocumentId}/rich-text`, "PUT", {
  rev: rt.rev,
  richText: {
    type: "doc",
    content: Array.from({ length: 40 }, (_, i) => ({
      type: "paragraph",
      attrs: { blockId: id() },
      content:
        i === 30
          ? [text("Q2 2017, paragraph 31: we take that responsibility very seriously. So I think we are evolving it "), text("jointly and thoughtfully", true), text(", giving users control. And I think that's the right way to approach it over time.")]
          : [text(`Q2 2017, paragraph ${i + 1}: revenue grew on mobile search and YouTube. Paid clicks rose and cost per click fell. We keep investing in machine learning and in the cloud, with discipline on costs.`)],
    })),
  },
});
const pageBlock = await db.block.findFirst({ where: { documentId: pageDocumentId, text: { contains: PAGE_QUOTE } } });
if (!pageBlock) throw new Error("the page's paragraph index does not hold the quote");
const pageStart = pageBlock.text.indexOf(PAGE_QUOTE);
const pageLink = await db.docLink.create({
  data: {
    fromDocumentId: pageDocumentId, fromBlockId: pageBlock.id, startOffset: pageStart, endOffset: pageStart + PAGE_QUOTE.length, quotedText: PAGE_QUOTE, prefix: "", suffix: "",
    toDocumentId: to.id, toBlockId: b.block.id, toStartOffset: b.start, toEndOffset: b.end, toQuotedText: TO_QUOTE, toPrefix: "", toSuffix: "",
    recommended: true, reason: "Both passages give users control.",
  },
});
console.log(JSON.stringify({ notebookId: notebook.id, linkId: link.id, fromDocumentId: from.id, toDocumentId: to.id, fromQuote: FROM_QUOTE, toQuote: TO_QUOTE, pageLinkId: pageLink.id, pageDocumentId, pageQuote: PAGE_QUOTE }));
await db.$disconnect();
