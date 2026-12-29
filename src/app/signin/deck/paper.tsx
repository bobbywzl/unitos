import type { CSSProperties, ReactNode } from "react";
import { AnnotationKindIcon } from "@/components/annotation-kind-icon";
import { LinkIcon } from "@/components/icons";

// The document of the tour: "Attention Is All You Need", drawn the way the
// reader draws a document (components/reader/block-view.tsx): the reader's
// column, a mark in its kind color, and the mark's symbol in the margin
// beside the line it ends on. The words are the paper's own abstract and
// opening sections.

export type MarkKind = "highlight" | "simplify" | "explain" | "comment" | "visualize" | "assistant" | "quote" | "link";

/** A passage of the paper that a mark can stand on. */
export type Passage = {
  id: string;
  text: string;
  kind: MarkKind;
  /** A highlight's color. */
  hue?: "gold" | "sage";
};

export const PASSAGES = {
  highlight: { id: "highlight", kind: "highlight", hue: "gold", text: "based on complex recurrent or convolutional neural networks" },
  link: { id: "link", kind: "link", text: "The best performing models also connect the encoder and decoder through an attention mechanism." },
  simplify: {
    id: "simplify",
    kind: "simplify",
    text: "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.",
  },
  comment: { id: "comment", kind: "comment", text: "Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task" },
  highlight2: { id: "highlight2", kind: "highlight", hue: "gold", text: "a new single-model state-of-the-art BLEU score of 41.8" },
  quote: { id: "quote", kind: "quote", text: "after training for 3.5 days on eight GPUs" },
  explain: { id: "explain", kind: "explain", text: "firmly established as state of the art approaches in sequence modeling" },
  assistant: { id: "assistant", kind: "assistant", text: "allowing modeling of dependencies without regard to their distance" },
  visualize: { id: "visualize", kind: "visualize", text: "Self-attention, sometimes called intra-attention, is an attention mechanism relating different positions of a single sequence" },
  highlight3: { id: "highlight3", kind: "highlight", hue: "sage", text: "a stack of N = 6 identical layers" },
} satisfies Record<string, Passage>;
export type PassageId = keyof typeof PASSAGES;

/** Every mark of the finished document. */
export const ALL_MARKS = Object.keys(PASSAGES) as PassageId[];

/** A passage's words, as the cursor drags over them. */
export const wordsOf = (id: PassageId) => PASSAGES[id].text.split(" ");

type Block = { key: string; head?: 2 | 3; segs: (string | PassageId)[] };
const isPassage = (seg: string): seg is PassageId => seg in PASSAGES;

const BLOCKS: Block[] = [
  { key: "abstract", head: 2, segs: ["Abstract"] },
  { key: "a1", segs: ["The dominant sequence transduction models are ", "highlight", " that include an encoder and a decoder. ", "link", " ", "simplify"] },
  {
    key: "a2",
    segs: [
      "Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train. ",
      "comment",
      ", improving over the existing best results, including ensembles, by over 2 BLEU.",
    ],
  },
  {
    key: "a3",
    segs: ["On the WMT 2014 English-to-French translation task, our model establishes ", "highlight2", " ", "quote", ", a small fraction of the training costs of the best models from the literature."],
  },
  { key: "intro", head: 2, segs: ["1 Introduction"] },
  {
    key: "i1",
    segs: [
      "Recurrent neural networks, long short-term memory and gated recurrent neural networks in particular, have been ",
      "explain",
      " and transduction problems such as language modeling and machine translation.",
    ],
  },
  {
    key: "i2",
    segs: [
      "Attention mechanisms have become an integral part of compelling sequence modeling and transduction models in various tasks, ",
      "assistant",
      " in the input or output sequences.",
    ],
  },
  { key: "back", head: 2, segs: ["2 Background"] },
  { key: "b1", segs: ["visualize", " in order to compute a representation of the sequence."] },
  { key: "model", head: 2, segs: ["3 Model Architecture"] },
  {
    key: "m1",
    segs: [
      "Most competitive neural sequence transduction models have an encoder-decoder structure. Here, the encoder maps an input sequence of symbol representations to a sequence of continuous representations.",
    ],
  },
  { key: "stacks", head: 3, segs: ["3.1 Encoder and Decoder Stacks"] },
  {
    key: "s1",
    segs: [
      "The encoder is composed of ",
      "highlight3",
      ". Each layer has two sub-layers. The first is a multi-head self-attention mechanism, and the second is a simple, position-wise fully connected feed-forward network.",
    ],
  },
];

/** The mark's classes: the reader's own (globals.css). open: its card is open. */
function markClass(p: Passage, open: boolean): string {
  switch (p.kind) {
    case "highlight":
      return `hl-${p.hue ?? "gold"}`;
    case "quote":
      return "anchor-mark";
    case "link":
      return "link-mark";
    case "comment":
      return "comment-mark";
    default:
      return `${open ? "anchor-mark" : "tool-mark"} tool-mark-${p.kind}`;
  }
}

function Chip({ kind }: { kind: MarkKind }) {
  if (kind === "highlight" || kind === "quote") return null;
  if (kind === "link")
    return (
      <span data-margin-chip="" className="link-chain inline-flex size-[16px] items-center justify-center rounded-full bg-clay-100 text-clay-700">
        <LinkIcon size={10} />
      </span>
    );
  return (
    <span data-margin-chip="" data-t={`chip-${kind}`} className={`mark-chip mark-chip-${kind} inline-flex items-center justify-center rounded-full bg-clay-100 text-clay-700`}>
      <AnnotationKindIcon kind={kind} size={10} />
    </span>
  );
}

export type Selection = { id: PassageId; n: number };

/** The document in the reader's column. A selection covers the first n words
    of its passage; a passage in marks carries its mark. */
export function PaperArticle({
  marks = [],
  open = null,
  selection = null,
  pulse = null,
  scroll = 0,
  left = 0,
  width = 640,
}: {
  marks?: readonly PassageId[];
  open?: PassageId | null;
  selection?: Selection | null;
  pulse?: PassageId | null;
  scroll?: number;
  /** The column's left edge in the pane. */
  left?: number;
  width?: number;
}) {
  const style: CSSProperties = {
    width,
    marginLeft: left,
    transform: `translateY(${-scroll}px)`,
    transition: "margin-left 350ms cubic-bezier(0.22, 1, 0.36, 1), transform 700ms cubic-bezier(0.45, 0, 0.2, 1)",
  };
  const passage = (id: PassageId): ReactNode => {
    const p: Passage = PASSAGES[id];
    const on = marks.includes(id);
    const picked = selection?.id === id ? selection.n : 0;
    const cls = on ? `${markClass(p, open === id)} annotation-mark` : "";
    return (
      <span key={id}>
        <span data-t={id} className={`rounded-[4px] ${cls}${pulse === id ? " si-t-pulse" : ""}`} style={{ boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}>
          {selection?.id === id
            ? wordsOf(id).map((w, i, all) => (
                <span key={i} data-t={`${id}-${i}`} className={i < picked ? "selection-mark" : ""}>
                  {w}
                  {i < all.length - 1 ? " " : ""}
                </span>
              ))
            : p.text}
        </span>
        {on && <Chip kind={p.kind} />}
      </span>
    );
  };
  return (
    <div className="reader-prose px-6 pt-[62px] pb-11" style={style}>
      <p className="mb-2.5 text-[11px] font-bold tracking-[0.09em] text-clay-700 uppercase">Document · 13 blocks</p>
      <p className="mb-[26px] font-display text-[33px] leading-[1.2]">Attention Is All You Need</p>
      {BLOCKS.map((b) =>
        b.head ? (
          <p key={b.key} className={`mt-8 mb-2.5 font-display leading-[1.3] ${b.head === 2 ? "text-[22px]" : "text-[19px]"}`}>
            {b.segs}
          </p>
        ) : (
          <div key={b.key} className="relative">
            <p className="my-4 whitespace-pre-wrap">{b.segs.map((seg, i) => (isPassage(seg) ? passage(seg) : <span key={i}>{seg}</span>))}</p>
          </div>
        ),
      )}
    </div>
  );
}
