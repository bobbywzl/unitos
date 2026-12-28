"use client";

import { useReducer, useRef } from "react";
import { PaperPage, SENTENCE } from "./paper";
import { KIND, KindCard, Thinking, ThreeWays, TourBar, TourCursor, TourStage, useTour, type Director, type KindKey } from "./tour";

// The Reader screen of the tour: the cursor drags over a sentence of the
// abstract, the AI toolbar opens under it, and the cursor presses the tools
// one by one. Each tool's card opens at the right, as in the app, and the
// card before it folds to its head: Simplify, Explain, Analyze, Visualize (a press on
// the picture opens it large, a press on its cross closes it), Comment
// (typed), and the assistant (a question typed in the command box, then
// Run). The selection follows the cursor's tip word by word, and every
// press lands on the button it names (tour.tsx).

const WORDS = SENTENCE.split(" ");
const TOOLS: KindKey[] = ["simplify", "explain", "analyze", "visualize", "comment"];
const QUESTION = "What changes without recurrence?";
const COMMENT = "Compare with the RNN baseline in section 2.";

const ANSWERS: Record<"simplify" | "explain" | "analyze" | "assistant", string[]> = {
  simplify: ["We built a new, simpler model and named it the Transformer.", "It relates the words of a sentence using attention only."],
  explain: ["Earlier models read a sentence in order, or through a sliding window.", "Here each word looks at every other word directly."],
  analyze: ["The claim: attention alone is enough to translate.", "The proof comes later: 28.4 BLEU, at less training cost."],
  assistant: ["Training runs in parallel: no step waits for the one before it.", "A link between two far words takes one step, not many."],
};

type Card = { kind: KindKey; thinking: boolean; lines: number; text: string };
type State = {
  selected: number; // words of the sentence under the selection
  toolbar: boolean;
  pressed: KindKey | "run" | "ask" | null;
  used: KindKey[];
  cards: Card[];
  ask: string; // the words typed in the command box
  viewer: boolean; // the visualization, opened large
  saved: boolean; // the comment, saved
  mark: KindKey | null; // the kind whose color the sentence carries
};

const FIRST: State = {
  selected: 0,
  toolbar: false,
  pressed: null,
  used: [],
  cards: [],
  ask: "",
  viewer: false,
  saved: false,
  mark: null,
};

// The screen as it ends: every card made, the last one open.
const LAST: State = {
  ...FIRST,
  used: ["simplify", "explain", "analyze", "visualize", "comment"],
  cards: [
    { kind: "simplify", thinking: false, lines: 2, text: "" },
    { kind: "explain", thinking: false, lines: 2, text: "" },
    { kind: "analyze", thinking: false, lines: 2, text: "" },
    { kind: "visualize", thinking: false, lines: 1, text: "" },
    { kind: "comment", thinking: false, lines: 1, text: COMMENT },
    { kind: "assistant", thinking: false, lines: 2, text: "" },
  ],
  saved: true,
  mark: "assistant",
};

type Patch = Partial<State> | ((s: State) => Partial<State>);
const reduce = (s: State, p: Patch): State => ({ ...s, ...(typeof p === "function" ? p(s) : p) });

const spark = (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="#c67139">
    <path d="M11 4l1.7 4.3L17 10l-4.3 1.7L11 16l-1.7-4.3L5 10l4.3-1.7L11 4Zm7 9 .9 2.1L21 16l-2.1.9L18 19l-.9-2.1L15 16l2.1-.9L18 13Z" />
  </svg>
);
const gem = (
  <svg width="9" height="9" viewBox="0 0 24 24">
    <path d="M7 4h10l4.5 5.5L12 21 2.5 9.5Z" fill="#1a1713" stroke="#d6b26a" strokeWidth="2" />
  </svg>
);

export function ReaderFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    // A tool's card: it opens thinking, then its lines arrive one by one.
    const answer = async (kind: KindKey, lines: number) => {
      set((p) => ({ cards: [...p.cards, { kind, thinking: true, lines: 0, text: "" }], mark: kind }));
      await d.sleep(850);
      for (let n = 1; n <= lines; n++) {
        set((p) => ({ cards: p.cards.map((c) => (c.kind === kind ? { ...c, thinking: false, lines: n } : c)) }));
        await d.sleep(380);
      }
    };
    const tool = async (kind: KindKey) => {
      await d.press(`tool-${kind}`, {}, () => set({ pressed: kind }));
      set((p) => ({ pressed: null, used: [...p.used, kind] }));
    };

    await d.sleep(500);

    // Drag over the sentence: the selection is every word before the tip.
    await d.move("w-0", { ax: 0, ay: 0.55 });
    await d.sleep(160);
    d.hold(true);
    const words = WORDS.map((_, i) => d.box(`w-${i}`));
    await d.move("w-last", { ax: 1, ay: 0.55, ms: 1250 }, (p) => {
      let n = 0;
      words.forEach((b, i) => {
        if (b && (b.bottom <= p.y || (b.top <= p.y && b.left < p.x))) n = i + 1;
      });
      set((prev) => (prev.selected === n ? {} : { selected: n }));
    });
    set({ selected: WORDS.length });
    d.hold(false);
    await d.sleep(260);
    set({ toolbar: true });
    await d.drawn();
    await d.sleep(520);

    // Simplify, Explain, Analyze: a press, the card, its lines.
    await tool("simplify");
    await answer("simplify", 2);
    await d.sleep(950);
    await tool("explain");
    await answer("explain", 2);
    await d.sleep(950);
    await tool("analyze");
    await answer("analyze", 2);
    await d.sleep(950);

    // Visualize: the picture, then a press on it opens it large.
    await tool("visualize");
    await answer("visualize", 1);
    await d.sleep(700);
    await d.press("viz", {}, () => set({ viewer: true }));
    await d.sleep(1900);
    await d.press("viz-close", {}, () => set({ viewer: false }));
    await d.sleep(450);

    // Comment: typed in its card, then Save.
    await tool("comment");
    set((p) => ({ cards: [...p.cards, { kind: "comment", thinking: false, lines: 1, text: "" }], mark: "comment" }));
    await d.drawn();
    await d.sleep(250);
    await d.type(COMMENT, (text) => set((p) => ({ cards: p.cards.map((c) => (c.kind === "comment" ? { ...c, text } : c)) })), 30);
    await d.sleep(200);
    await d.press("comment-save", {}, () => set({ saved: true }));
    await d.sleep(700);

    // The assistant: a question in the command box, then Run.
    await d.press("ask-box", { ax: 0.3 }, () => set({ pressed: "ask" }));
    await d.type(QUESTION, (ask) => set({ ask }), 34);
    await d.sleep(220);
    await d.press("run", {}, () => set({ pressed: "run" }));
    set({ pressed: null, ask: "" });
    await answer("assistant", 2);
    await d.sleep(1500);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const open = s.cards.length - 1;
  const markColor = s.mark ? KIND[s.mark].color : null;
  const sentence = (
    <span>
      {WORDS.map((w, i) => (
        <span
          key={i}
          data-t={i === WORDS.length - 1 ? "w-last" : `w-${i}`}
          style={{
            backgroundColor:
              i < s.selected ? "#d5ccff" : markColor ? `color-mix(in srgb, ${markColor} 26%, transparent)` : "transparent",
            transition: "background-color 220ms",
          }}
        >
          {w}
          {i < WORDS.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );

  const toolbar = s.toolbar ? (
    <span
      className="si-t-pop"
      data-t="toolbar"
      style={{
        position: "absolute",
        left: 0,
        right: -6,
        top: "100%",
        marginTop: 7,
        zIndex: 5,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        borderRadius: 16,
        background: "#ffffff",
        padding: 8,
        fontSize: 10.5,
        boxShadow: "0 14px 34px rgba(46,43,37,0.22), inset 0 0 0 1px #e8dfd0",
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: "#2e2b25" }}>{spark} Assistant</span>
        <span
          data-t="ask-box"
          className={s.pressed === "ask" && s.ask.length < QUESTION.length ? "si-t-caret" : ""}
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: 9999,
            background: "#f1ebe0",
            padding: "4px 10px",
            overflow: "hidden",
            whiteSpace: "nowrap",
            color: s.ask ? "#2e2b25" : "#a29682",
            boxShadow: s.pressed === "ask" || s.ask ? "inset 0 0 0 1px #c67139" : "none",
            transition: "box-shadow 140ms",
          }}
        >
          {s.ask || (s.pressed === "ask" ? "" : "Tell the assistant what to do with the selected words…")}
        </span>
        <span
          data-t="run"
          style={{
            borderRadius: 9999,
            background: s.pressed === "run" ? "#8c491a" : "#c67139",
            color: "#fff",
            padding: "4px 10px",
            fontWeight: 700,
            transition: "background-color 140ms",
          }}
        >
          Run
        </span>
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
        {TOOLS.map((kind) => (
          <span
            key={kind}
            data-t={`tool-${kind}`}
            className={`si-t-tool${s.pressed === kind ? " si-t-tool-on" : s.used.includes(kind) ? " si-t-tool-done" : ""}`}
            style={{ ["--k" as string]: KIND[kind].color, display: "inline-flex", alignItems: "center", gap: 4 }}
          >
            {kind === "visualize" ? gem : null}
            {KIND[kind].name}
          </span>
        ))}
        <span style={{ marginLeft: "auto", display: "flex", gap: 5, paddingRight: 2 }}>
          {["#d9a83a", "#7a8a5e", "#8a6a9a"].map((c) => (
            <i key={c} style={{ width: 11, height: 11, borderRadius: 9999, background: c }} />
          ))}
        </span>
      </span>
    </span>
  ) : null;

  return (
    <TourStage stageRef={stage} label="Reader">
      <TourBar>
        <span className="si-t-chip si-t-chip-line">Extract</span>
        <span className="si-t-chip si-t-chip-line">Notes</span>
      </TourBar>

      {/* the article */}
      <div style={{ position: "absolute", left: 0, top: 32, bottom: 0, width: "60%", padding: "16px 22px", overflow: "hidden" }}>
        <PaperPage page={1} sentence={sentence} under={toolbar} />
      </div>

      {/* the cards, at the right: the newest open, the ones before it folded */}
      <div
        style={{
          position: "absolute",
          left: "61%",
          right: 12,
          top: 46,
          bottom: 12,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        {s.cards.map((c, i) => (
          <KindCard
            key={c.kind}
            kind={c.kind}
            t={`card-${c.kind}`}
            open={i === open}
            head={
              c.kind === "comment" && i === open ? (
                <span
                  data-t="comment-save"
                  style={{
                    marginLeft: "auto",
                    marginRight: -2,
                    borderRadius: 9999,
                    padding: "1px 8px",
                    fontSize: 9,
                    fontWeight: 700,
                    background: s.saved ? "transparent" : KIND.comment.color,
                    color: s.saved ? KIND.comment.color : "#fff",
                    transition: "background-color 160ms, color 160ms",
                  }}
                >
                  {s.saved ? "Saved" : "Save"}
                </span>
              ) : undefined
            }
          >
            {c.thinking ? (
              <Thinking color={KIND[c.kind].color} />
            ) : c.kind === "visualize" ? (
              <div data-t="viz" className="si-t-fade">
                <ThreeWays />
              </div>
            ) : c.kind === "comment" ? (
              <p className={s.saved ? "" : "si-t-caret"} style={{ minHeight: 16 }}>
                {c.text}
              </p>
            ) : (
              ANSWERS[c.kind as keyof typeof ANSWERS].slice(0, c.lines).map((line) => (
                <p key={line} className="si-t-rise" style={{ marginTop: 2 }}>
                  {line}
                </p>
              ))
            )}
          </KindCard>
        ))}
      </div>

      {/* the visualization, opened large */}
      {s.viewer && (
        <div className="si-t-fade" style={{ position: "absolute", inset: 0, zIndex: 20, background: "rgba(32,30,29,0.42)" }}>
          <div
            className="si-t-pop"
            style={{
              position: "absolute",
              left: 70,
              right: 70,
              top: 64,
              borderRadius: 16,
              background: "#ffffff",
              padding: "10px 14px 14px",
              boxShadow: "0 24px 60px rgba(32,30,29,0.4)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span className="si-t-kind-name" style={{ ["--k" as string]: KIND.visualize.color, fontSize: 10 }}>
                Visualize
              </span>
              <span style={{ color: "#645c50", fontSize: 10.5 }}>Three ways to read a sentence</span>
              <span
                data-t="viz-close"
                style={{
                  marginLeft: "auto",
                  display: "flex",
                  width: 20,
                  height: 20,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 9999,
                  background: "#f1ebe0",
                  color: "#474238",
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                ✕
              </span>
            </div>
            <ThreeWays big />
          </div>
        </div>
      )}

      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
