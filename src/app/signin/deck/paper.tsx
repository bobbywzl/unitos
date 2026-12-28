import type { CSSProperties, ReactNode } from "react";
import { KIND, type KindKey } from "./tour";

// The document every screen of the tour reads: the opening of "Attention Is
// All You Need", in two pages, and the annotations the tour leaves on it.
// One copy, so the import step, the reader, and the zoomed-out reader show
// the same words and the same marks.

/** The sentence the reader screen selects. */
export const SENTENCE =
  "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.";

/** One annotation of the tour: its kind, its mark's hue when it is a highlight, and the line a collapsed card shows. */
export type Annotation = {
  id: string;
  kind: KindKey;
  hue?: string;
  gist: string;
  section: string;
  doc: string;
};

const DOC = "Attention Is All You Need";
const DOC_2 = "Neural Machine Translation…";

export const ANNOTATIONS: Annotation[] = [
  { id: "m1", kind: "highlight", hue: "#d9a83a", gist: "Recurrent or convolutional networks", section: "Key claims", doc: DOC },
  { id: "m2", kind: "simplify", gist: "A simpler model: attention only", section: "Key claims", doc: DOC },
  { id: "m3", kind: "comment", gist: "Compare with the RNN baseline", section: "To check", doc: DOC },
  { id: "m4", kind: "highlight", hue: "#d9a83a", gist: "41.8 BLEU, single model", section: "Key claims", doc: DOC },
  { id: "m5", kind: "explain", gist: "Why recurrence was the standard", section: "For the essay", doc: DOC },
  { id: "m6", kind: "assistant", gist: "What distance means for attention", section: "For the essay", doc: DOC },
  { id: "m7", kind: "visualize", gist: "Self-attention, drawn", section: "For the essay", doc: DOC },
  { id: "m8", kind: "highlight", hue: "#7a8a5e", gist: "N = 6 identical layers", section: "To check", doc: DOC },
  { id: "m9", kind: "analyze", gist: "Query, keys, values: the claim", section: "Key claims", doc: DOC },
];

/** The second document's annotations, shown when the annotations full page widens to the project. */
export const ANNOTATIONS_2: Annotation[] = [
  { id: "n1", kind: "highlight", hue: "#8a6a9a", gist: "Soft alignment over the source", section: "Key claims", doc: DOC_2 },
  { id: "n2", kind: "explain", gist: "The fixed-length bottleneck", section: "For the essay", doc: DOC_2 },
  { id: "n3", kind: "comment", gist: "Same idea, three years earlier", section: "To check", doc: DOC_2 },
];

export function kindColor(a: Annotation): string {
  return a.hue ?? KIND[a.kind].color;
}

type Seg = string | { m: string; text: string };
type Block = { h?: string; label?: string; segs?: Seg[]; key: string };

const PAGE_1: Block[] = [
  { key: "label", label: "Abstract" },
  {
    key: "p1",
    segs: [
      "The dominant sequence transduction models are ",
      { m: "m1", text: "based on complex recurrent or convolutional neural networks" },
      " that include an encoder and a decoder. ",
      { m: "m2", text: SENTENCE },
    ],
  },
  {
    key: "p2",
    segs: [
      "Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train. ",
      { m: "m3", text: "Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task" },
      ", improving over the existing best results, including ensembles, by over 2 BLEU.",
    ],
  },
  {
    key: "p3",
    segs: [
      "On the WMT 2014 English-to-French translation task, our model establishes ",
      { m: "m4", text: "a new single-model state-of-the-art BLEU score of 41.8" },
      " after training for 3.5 days on eight GPUs, a small fraction of the training costs of the best models from the literature.",
    ],
  },
  { key: "h1", h: "1 Introduction" },
  {
    key: "p4",
    segs: [
      "Recurrent neural networks, long short-term memory and gated recurrent neural networks in particular, have been ",
      { m: "m5", text: "firmly established as state of the art approaches in sequence modeling" },
      " and transduction problems such as language modeling and machine translation.",
    ],
  },
  {
    key: "p5",
    segs: [
      "Attention mechanisms have become an integral part of compelling sequence modeling and transduction models in various tasks, ",
      { m: "m6", text: "allowing modeling of dependencies without regard to their distance" },
      " in the input or output sequences.",
    ],
  },
];

const PAGE_2: Block[] = [
  { key: "h2", h: "2 Background" },
  {
    key: "p6",
    segs: [
      "The goal of reducing sequential computation also forms the foundation of the Extended Neural GPU, ByteNet and ConvS2S, all of which use convolutional neural networks as basic building block.",
    ],
  },
  {
    key: "p7",
    segs: [
      { m: "m7", text: "Self-attention, sometimes called intra-attention, is an attention mechanism relating different positions of a single sequence" },
      " in order to compute a representation of the sequence.",
    ],
  },
  { key: "h3", h: "3 Model Architecture" },
  {
    key: "p8",
    segs: [
      "Most competitive neural sequence transduction models have an encoder-decoder structure. Here, the encoder maps an input sequence of symbol representations to a sequence of continuous representations.",
    ],
  },
  { key: "h31", h: "3.1 Encoder and Decoder Stacks" },
  {
    key: "p9",
    segs: [
      "The encoder is composed of ",
      { m: "m8", text: "a stack of N = 6 identical layers" },
      ". Each layer has two sub-layers. The first is a multi-head self-attention mechanism, and the second is a simple, position-wise fully connected feed-forward network.",
    ],
  },
  { key: "h32", h: "3.2 Attention" },
  {
    key: "p10",
    segs: [
      "An attention function can be described as ",
      { m: "m9", text: "mapping a query and a set of key-value pairs to an output" },
      ", where the query, keys, values, and output are all vectors.",
    ],
  },
];

const TITLE: CSSProperties = {
  fontFamily: "var(--font-caprasimo), var(--font-figtree), system-ui, sans-serif",
  fontSize: 18,
  lineHeight: 1.3,
  color: "#2e2b25",
};
const LABEL: CSSProperties = {
  marginTop: 6,
  fontSize: 9,
  fontWeight: 700,
  letterSpacing: "0.1em",
  textTransform: "uppercase",
  color: "#82796a",
};
const HEADING: CSSProperties = { marginTop: 12, fontSize: 13, fontWeight: 700, color: "#2e2b25" };
const BODY: CSSProperties = { position: "relative", marginTop: 7, color: "#474238" };

/** One page of the document. marks: the ids whose marks are painted. pulse:
    the id whose mark rings. sentence: what stands in place of the sentence
    the reader selects (the reader draws it word by word). under: what
    hangs under the first paragraph (the reader's toolbar). shown: how many
    blocks are on the page yet (the import step adds them one by one). */
export function PaperPage({
  page,
  marks,
  pulse,
  sentence,
  under,
  shown,
}: {
  page: 1 | 2;
  marks?: ReadonlySet<string>;
  pulse?: string | null;
  sentence?: ReactNode;
  under?: ReactNode;
  shown?: number;
}) {
  const blocks = page === 1 ? PAGE_1 : PAGE_2;
  const byId = new Map(ANNOTATIONS.map((a) => [a.id, a]));
  const visible = shown === undefined ? blocks.length + 1 : shown;
  return (
    <>
      {page === 1 && visible > 0 && (
        <p className="si-t-rise" style={TITLE}>
          Attention Is All You Need
        </p>
      )}
      {blocks.map((b, i) => {
        // On page 1 the title is the first block the import step shows.
        if (i + (page === 1 ? 1 : 0) >= visible) return null;
        if (b.label)
          return (
            <p key={b.key} className="si-t-rise" style={LABEL}>
              {b.label}
            </p>
          );
        if (b.h)
          return (
            <p key={b.key} className="si-t-rise" style={page === 2 && i === 0 ? { ...HEADING, marginTop: 0 } : HEADING}>
              {b.h}
            </p>
          );
        return (
          // The paragraph that carries the toolbar stands over the ones after it.
          <p key={b.key} className="si-t-rise" style={b.key === "p1" && under ? { ...BODY, zIndex: 3 } : BODY}>
            {(b.segs ?? []).map((seg, j) => {
              if (typeof seg === "string") return <span key={j}>{seg}</span>;
              if (seg.m === "m2" && sentence !== undefined) return <span key={j}>{sentence}</span>;
              const a = byId.get(seg.m);
              const on = !!a && !!marks?.has(seg.m);
              const color = a ? kindColor(a) : "#c67139";
              return (
                <span
                  key={j}
                  data-t={seg.m}
                  className={`si-t-mark${pulse === seg.m ? " si-t-pulse" : ""}`}
                  style={{
                    ["--k" as string]: color,
                    backgroundColor: on ? `color-mix(in srgb, ${color} 30%, transparent)` : "transparent",
                  }}
                >
                  {seg.text}
                </span>
              );
            })}
            {b.key === "p1" ? under : null}
          </p>
        );
      })}
    </>
  );
}

/** How many blocks page 1 holds, the title counted: the import step shows them one by one. */
export const PAGE_1_BLOCKS = PAGE_1.length + 1;
