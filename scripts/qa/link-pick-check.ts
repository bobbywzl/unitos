// Which proposed links are stored (lib/graph/link-pick.ts): run with
//   npx tsx scripts/qa/link-pick-check.ts
import { contextSpan, copyOf, linkPicker, type Passage } from "../../src/lib/graph/link-pick";
import { STITCH_LINKS_AI_ENDS, STITCH_LINKS_MAX, STITCH_LINKS_PER_PAIR } from "../../src/lib/graph/stitch-limits";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

const said = "We will not raise list prices. We have not raised them since we opened, and we do not plan to.";
check("the same text is a copy", copyOf(said, said.toUpperCase()), true);
check("a quotation inside a longer passage is a copy", copyOf(said, `The chief executive said on the call: "${said}" He repeated the point this year.`), true);
check("a standard sentence both documents carry is a copy", copyOf("We build for the customer who stays ten years, and this year showed it.", "We build for the customer who stays ten years."), true);
check("the same point in other words is not a copy", copyOf(said, "Revenue per unit of compute rose 9 percent as early contracts reached the end of their terms."), false);
check("two short passages that share a word are not a copy", copyOf("Churn was 4 percent.", "Churn was 2 percent, the lowest in our history."), false);
check("a Chinese passage quoted whole is a copy", copyOf("抽成率每降低 1 个百分点，每单利润上升约 1 个百分点。", "文章写道：抽成率每降低 1 个百分点，每单利润上升约 1 个百分点。这是核心。"), true);
check("two Chinese passages on one topic are not a copy", copyOf("抽成率降低，商家一定受益吗？", "订单量在六个月内平均下降 11%。"), false);

let n = 0;
const passage = (documentId: string, text?: string): Passage => {
  const quotedText = text ?? `passage ${++n} of ${documentId} with words of its own`;
  return { blockId: `${documentId}-${++n}`, documentId, startOffset: 0, endOffset: quotedText.length, quotedText };
};
const offer = (a: string, b: string) => ({ from: passage(a), to: passage(b), fromDocumentId: a, toDocumentId: b });

const many = linkPicker({ partOf: new Map(), held: [], documents: 2 });
const taken = Array.from({ length: STITCH_LINKS_MAX + 3 }, () => many.take(offer("a", "b")));
check(`a command keeps ${STITCH_LINKS_MAX} links`, taken.filter((t) => t === null).length, STITCH_LINKS_MAX);
check("the links past it are left out", taken.slice(STITCH_LINKS_MAX), ["max", "max", "max"]);

const three = linkPicker({ partOf: new Map(), held: [], documents: 3 });
const pair = Array.from({ length: STITCH_LINKS_PER_PAIR + 1 }, () => three.take(offer("a", "b")));
check(`with three documents a pair keeps ${STITCH_LINKS_PER_PAIR} links`, pair[STITCH_LINKS_PER_PAIR], "pair");
check("another pair still takes a link", three.take(offer("a", "c")), null);

const from = passage("a");
const to = passage("b");
const held = linkPicker({ partOf: new Map(), held: [{ fromBlockId: to.blockId, toBlockId: from.blockId }], documents: 2 });
check("a link the project holds between the two blocks is not made again", held.take({ from, to, fromDocumentId: "a", toDocumentId: "b" }), "held");

const copy = linkPicker({ partOf: new Map(), held: [], documents: 2 });
check("a copy is left out", copy.take({ from: passage("a", said), to: passage("b", said), fromDocumentId: "a", toDocumentId: "b" }), "copy");

const parts = linkPicker({ partOf: new Map([["a-p1", "h1"], ["a-p2", "h1"]]), held: [], documents: 2 });
const inPart = (blockId: string) => ({ from: { ...passage("a"), blockId }, to: passage("b"), fromDocumentId: "a", toDocumentId: "b" });
check("a part's first link to a document is taken", parts.take(inPart("a-p1")), null);
check("a part's second link to the same document is left out", parts.take(inPart("a-p2")), "part");

const notes = linkPicker({ partOf: new Map(), held: [], documents: 2 });
const onNote = (id: string, written: boolean) => ({ ...offer("a", "b"), fromNote: { id, written } });
check("the reader's note takes a link", notes.take(onNote("mine", true)), null);
check("the same note takes no second link to that document", notes.take(onNote("mine", true)), "note");
const ai = Array.from({ length: STITCH_LINKS_AI_ENDS + 1 }, (_, i) => notes.take(onNote(`tool-${i}`, false)));
check(`${STITCH_LINKS_AI_ENDS} links end on a tool's output`, ai, [...Array.from({ length: STITCH_LINKS_AI_ENDS }, () => null), "ai"]);
check("the reader's notes still take links after that", notes.take(onNote("mine-2", true)), null);

const para = "Marketers get control across devices. A user who mutes an ad stops seeing it everywhere, which improves the experience. Reach gets cheaper.";
const at = para.indexOf("experience.");
const span = contextSpan(para, at, at + "experience.".length);
check("a note on one word shows its sentence", para.slice(span.start, span.end), "A user who mutes an ad stops seeing it everywhere, which improves the experience.");
const long = "A user who mutes an ad stops seeing it everywhere, which improves the experience.";
check("a note on a full sentence keeps its quote", contextSpan(para, para.indexOf(long), para.indexOf(long) + long.length), { start: para.indexOf(long), end: para.indexOf(long) + long.length });
check("a note on a word of a short block shows the block", contextSpan("Sundar Pichai: thanks.", 0, 6), { start: 0, end: 22 });

process.exit(failed > 0 ? 1 : 0);
