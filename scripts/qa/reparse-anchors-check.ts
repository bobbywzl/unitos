// Anchors through a real re-parse of a PDF import (SPEC.md §5, Through a
// re-parse), against a local database. Step "before" rewrites the import
// into what an older, worse parse would have stored — its figure as two
// images, a paragraph cut in two, changed words, a running head as a row of
// its own, two rows in another order — and puts notes, a link, a jotting,
// and a reading position on it. Then the document is re-parsed through the
// app (POST /api/documents/<id>/reparse), and step "after" checks where
// each one stands.
// Run: npx tsx scripts/qa/reparse-anchors-check.ts before <documentId> <notebookId>
//      curl -X POST localhost:3111/api/documents/<documentId>/reparse
//      npx tsx scripts/qa/reparse-anchors-check.ts after <documentId>
// The document is the PDF scripts/qa/reparse-anchors-pdf.py writes (python3,
// reportlab), added as an import (the AppSetting row imports = on): two
// pages, one figure ("Figure 1. …") after the second paragraph.
import { db } from "@/lib/db";
import { deriveBlocks } from "@/lib/docs/blocks";
import type { RichNode } from "@/lib/docs/schema";
import { syncRichText } from "@/lib/docs/sync";

const [step, documentId, notebookId] = process.argv.slice(2);
const MARK = "reparse-check";

const id = (name: string) => `qa${name}${Math.random().toString(36).slice(2, 12)}`;
const textOf = (node: RichNode) => (node.content ?? []).map((c) => c.text ?? "").join("");

async function before() {
  const document = await db.document.findUniqueOrThrow({ where: { id: documentId }, select: { richText: true, richTextRev: true } });
  const doc = document.richText as unknown as RichNode;
  const nodes = doc.content ?? [];
  const at = (words: string) => nodes.findIndex((n) => textOf(n).includes(words));
  const paragraph = (text: string): RichNode => ({ type: "paragraph", attrs: { blockId: id("p") }, content: [{ type: "text", text }] });

  // Changed words in a paragraph.
  const product = nodes[at("Cartesian Product")];
  product.content = [{ type: "text", text: textOf(product).replace("a new function h so that both triangles commute", "a new functoin h so taht both triangels comute") }];

  // The figure as two images: the top half with no caption, the bottom half
  // with the caption.
  const figureAt = nodes.findIndex((n) => n.type === "figure");
  const figure = nodes[figureAt];
  const region = JSON.parse(String(figure.attrs?.region)) as { kind: "path"; points: [number, number][] };
  const xs = region.points.map((p) => p[0]);
  const ys = region.points.map((p) => p[1]);
  const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const mid = (y1 + y2) / 2;
  const half = (top: number, bottom: number) => ({ kind: "path", points: [[x1, top], [x2, top], [x2, bottom], [x1, bottom]] });
  const halves = [
    { mediaId: id("m"), caption: "Z", region: half(y1, mid) },
    { mediaId: id("m"), caption: "Figure 1. The product of X and Y.", region: half(mid, y2) },
  ];
  for (const h of halves) {
    await db.figureMedia.create({ data: { id: h.mediaId, documentId, html: null, caption: h.caption, page: 1, region: h.region } });
  }
  nodes.splice(
    figureAt,
    1,
    ...halves.map((h) => ({
      type: "figure",
      attrs: { ...figure.attrs, blockId: id("f"), mediaId: h.mediaId, caption: h.caption, region: JSON.stringify(h.region) },
    })),
  );

  // A paragraph cut in two.
  const yonedaAt = at("The Yoneda lemma says");
  const [first, second] = textOf(nodes[yonedaAt]).split(". Each ");
  nodes[yonedaAt].content = [{ type: "text", text: `${first}.` }];
  nodes.splice(yonedaAt + 1, 0, paragraph(`Each ${second}`));

  // A running head read as a row of its own.
  nodes.splice(at("While the result") + 1, 0, paragraph("INTRODUCTION TO CATEGORY THEORY AND THE YONEDA LEMMA 3"));

  // The last two rows in the other order.
  const cayleyAt = at("theorem of Cayley");
  const [cayley] = nodes.splice(cayleyAt, 1);
  const groupsAt = at("On the second page");
  const start = (nodes[groupsAt].content ?? []).filter((c) => c.type === "pageStart");
  nodes[groupsAt].content = (nodes[groupsAt].content ?? []).filter((c) => c.type !== "pageStart");
  cayley.content = [...start, ...(cayley.content ?? [])];
  nodes.splice(groupsAt, 0, cayley);

  const saved = await syncRichText({ documentId, userId: null, baseRev: document.richTextRev, richText: { ...doc, content: nodes }, bulk: true });
  if (!saved.ok) throw new Error(`save failed: ${saved.reason}`);

  const rows = await db.block.findMany({ where: { documentId }, orderBy: { order: "asc" } });
  const section = await db.section.findFirstOrThrow({ where: { notebookId }, orderBy: { order: "asc" } });
  const row = (words: string, type?: string) => {
    const found = rows.find((r) => r.text.includes(words) && (!type || r.type === type));
    if (!found) throw new Error(`no row with "${words}"`);
    return found;
  };
  const anchor = (rowWords: string, quote: string | null, type?: string) => {
    const r = row(rowWords, type);
    const from = quote === null ? 0 : r.text.indexOf(quote);
    const to = quote === null ? r.text.length : from + quote.length;
    return {
      blockId: r.id,
      startOffset: from,
      endOffset: to,
      quotedText: r.text.slice(from, to),
      prefix: quote === null ? "" : r.text.slice(Math.max(0, from - 32), from),
      suffix: quote === null ? "" : r.text.slice(to, to + 32),
    };
  };
  const notes: [string, ReturnType<typeof anchor>][] = [
    ["unchanged words", anchor("Category theory studies", "without looking inside")],
    ["changed words", anchor("Cartesian Product", "functoin h so taht")],
    ["beside changed words", anchor("Cartesian Product", "Cartesian Product")],
    ["top image", anchor("Z", null, "FIGURE")],
    ["bottom image", anchor("Figure 1.", null, "FIGURE")],
    ["first part of a cut row", anchor("The Yoneda lemma says", "known by the arrows")],
    ["second part of a cut row", anchor("Each natural transformation", "fixed by where it sends")],
    ["running head", anchor("INTRODUCTION TO CATEGORY", "CATEGORY THEORY")],
    ["moved row", anchor("theorem of Cayley", "theorem of Cayley")],
  ];
  for (const [name, a] of notes) {
    await db.note.create({
      data: { sectionId: section.id, content: `${MARK}: ${name}`, order: 900, sources: { create: [{ documentId, ...a }] } },
    });
  }
  const from = anchor("Cartesian Product", "taht both triangels");
  const to = anchor("Each natural transformation", "identity arrow");
  await db.docLink.create({
    data: {
      fromDocumentId: documentId,
      fromBlockId: from.blockId,
      startOffset: from.startOffset,
      endOffset: from.endOffset,
      quotedText: from.quotedText,
      prefix: from.prefix,
      suffix: from.suffix,
      toDocumentId: documentId,
      toBlockId: to.blockId,
      toStartOffset: to.startOffset,
      toEndOffset: to.endOffset,
      toQuotedText: to.quotedText,
      toPrefix: to.prefix,
      toSuffix: to.suffix,
      reason: MARK,
    },
  });
  const cut = row("Each natural transformation");
  await db.jotting.create({
    data: { id: id("j"), userId: "qa", notebookId, documentId, blockId: cut.id, blockOrder: cut.order, color: "ink", width: 1, aspect: 10, points: [[1, 1, 0.5]] },
  });
  await db.readingPosition.upsert({
    where: { userId_documentId: { userId: "qa", documentId } },
    create: { userId: "qa", documentId, blockId: row("Figure 1.", "FIGURE").id, offset: 0, height: 100, at: new Date() },
    update: { blockId: row("Figure 1.", "FIGURE").id },
  });
  console.log(`The older parse is stored: ${rows.length} rows, ${notes.length} notes, 1 link, 1 jotting, 1 reading position.`);
}

async function after() {
  const document = await db.document.findUniqueOrThrow({ where: { id: documentId }, select: { richText: true } });
  const rows = deriveBlocks(document.richText as unknown as RichNode);
  const byId = new Map(rows.map((r) => [r.id, r]));
  let failed = 0;
  const check = (name: string, got: string, want: string) => {
    const ok = got === want;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${got}\n     want ${want}`}`);
  };
  const stands = (s: { blockId: string; startOffset: number; endOffset: number; orphaned?: boolean }) => {
    if (s.orphaned) return "ORPHANED";
    const r = byId.get(s.blockId);
    return r ? `${r.type}: ${r.text.slice(s.startOffset, s.endOffset)}` : "NO ROW";
  };
  const want: Record<string, string> = {
    "unchanged words": "PARAGRAPH: without looking inside",
    "changed words": "PARAGRAPH: function h so that",
    "beside changed words": "PARAGRAPH: Cartesian Product",
    "top image": "FIGURE: Figure 1. The product of X and Y with its two projections.",
    "bottom image": "FIGURE: Figure 1. The product of X and Y with its two projections.",
    "first part of a cut row": "PARAGRAPH: known by the arrows",
    "second part of a cut row": "PARAGRAPH: fixed by where it sends",
    "running head": "ORPHANED",
    "moved row": "PARAGRAPH: theorem of Cayley",
  };
  const notes = await db.note.findMany({ where: { content: { startsWith: `${MARK}: ` }, sources: { some: { documentId } } }, include: { sources: true } });
  for (const [name, wanted] of Object.entries(want)) {
    const note = notes.find((n) => n.content === `${MARK}: ${name}`);
    check(`a note on ${name}`, note ? stands(note.sources[0]) : "NO NOTE", wanted);
    if (note) check(`a note on ${name}: the quote is the reader's`, String(note.sources[0].quotedText !== ""), "true");
  }
  check("every note is still there", String(notes.length), String(Object.keys(want).length));
  const link = await db.docLink.findFirstOrThrow({ where: { fromDocumentId: documentId, reason: MARK } });
  check("the link's first end", link.fromOrphaned ? "ORPHANED" : stands({ blockId: link.fromBlockId, startOffset: link.startOffset, endOffset: link.endOffset }), "PARAGRAPH: that both triangles");
  check(
    "the link's other end",
    link.toOrphaned ? "ORPHANED" : stands({ blockId: link.toBlockId ?? "", startOffset: link.toStartOffset ?? 0, endOffset: link.toEndOffset ?? 0 }),
    "PARAGRAPH: identity arrow",
  );
  const jotting = await db.jotting.findFirstOrThrow({ where: { documentId, userId: "qa" } });
  check("the jotting's row", (byId.get(jotting.blockId)?.text ?? "NO ROW").slice(0, 21), "The Yoneda lemma says");
  const position = await db.readingPosition.findUniqueOrThrow({ where: { userId_documentId: { userId: "qa", documentId } } });
  check("the reading position's row", byId.get(position.blockId)?.type ?? "NO ROW", "FIGURE");
  console.log(failed === 0 ? "\nAll passed." : `\n${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

(step === "before" ? before() : after()).then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
