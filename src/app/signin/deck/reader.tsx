"use client";

import { useReducer, useRef } from "react";
import { AssistantCard, AttentionPicture, HEADER_H, PictureViewer, Toolbar, ToolbarBox, ToolCard, Workspace } from "./app";
import { PaperArticle, wordsOf, type PassageId, type Selection } from "./paper";
import { STAGE_H, TourCursor, TourStage, useTour, type Director } from "./tour";

// The Reader screen of the tour: one tool at a time, the way it goes in the
// app. The cursor drags over a passage, the toolbar opens beside it, a press
// on a tool opens the tool's card at the right in its kind color, and the
// mark stays in the text. A highlight, Simplify, Comment, Explain, the
// assistant, and Visualize, whose picture opens large.

type Card = { kind: "simplify" | "explain" | "visualize" | "assistant"; top: number; done: boolean };
type State = {
  marks: PassageId[];
  selection: Selection | null;
  toolbar: { top: number } | null;
  pressed: string | null;
  box: "comment" | "assistant" | null;
  text: string;
  card: Card | null;
  viewer: boolean;
  scroll: number;
};
const FIRST: State = { marks: [], selection: null, toolbar: null, pressed: null, box: null, text: "", card: null, viewer: false, scroll: 0 };
const SCROLL_INTRO = 560;
const SCROLL_BACK = 890;
const LAST: State = {
  ...FIRST,
  marks: ["highlight", "simplify", "comment", "explain", "assistant", "visualize"],
  card: { kind: "visualize", top: 190, done: true },
  scroll: SCROLL_BACK,
};

type Patch = Partial<State> | ((s: State) => Partial<State>);
const reduce = (s: State, p: Patch): State => ({ ...s, ...(typeof p === "function" ? p(s) : p) });

const COMMENT = "Check this against Table 2.";
const QUESTION = "What does distance mean here?";
const ANSWER = "Distance is how many words apart two related words are. Attention links them in one step, however far apart they are.";
const CAPTION = "“It” looks hardest at “animal”: that is the word it stands for.";
const BUSY = { simplify: "Simplifying…", explain: "Explaining…", visualize: "Visualizing…" };

// The pane's height, and the room the toolbar and each card need in it.
const PANE_H = STAGE_H - HEADER_H;
const TOOLBAR_H = 262;
const BOX_H = 100;
const CARD_H = { simplify: 230, explain: 285, visualize: 330, assistant: 330 };

export function ReaderFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    /** Where a passage starts in the pane, clamped so what opens beside it fits. */
    const beside = (id: PassageId, height: number) => {
      const y = (d.box(id)?.top ?? HEADER_H) - HEADER_H - 10;
      return Math.max(56, Math.min(PANE_H - height - 12, y));
    };
    /** Drag over the passage: the selection is every word before the tip. */
    const select = async (id: PassageId, room = 0) => {
      const last = wordsOf(id).length - 1;
      set({ selection: { id, n: 0 } });
      await d.drawn();
      await d.move(`${id}-0`, { ax: 0, ay: 0.55 });
      await d.sleep(140);
      d.hold(true);
      const words = wordsOf(id).map((_, i) => d.box(`${id}-${i}`));
      let shown = 0;
      await d.move(`${id}-${last}`, { ax: 0.94, ay: 0.55, ms: 950 }, (p) => {
        let n = 0;
        words.forEach((b, i) => {
          if (b && (b.bottom <= p.y || (b.top <= p.y && b.left < p.x))) n = i + 1;
        });
        if (n !== shown) {
          shown = n;
          set({ selection: { id, n } });
        }
      });
      d.hold(false);
      set({ selection: { id, n: last + 1 } });
      await d.sleep(220);
      set({ toolbar: { top: beside(id, TOOLBAR_H + room) } });
      await d.drawn();
      await d.sleep(420);
    };
    const mark = (id: PassageId) => set((p) => ({ marks: [...p.marks, id], selection: null, toolbar: null, pressed: null, box: null, text: "" }));
    /** The card's answer lands; the reader reads it and closes the card. */
    const answered = async (ms: number) => {
      await d.sleep(1100);
      set((p) => ({ card: p.card && { ...p.card, done: true } }));
      await d.sleep(ms);
    };
    const close = async () => {
      await d.press("card-close");
      set({ card: null });
      await d.sleep(420);
    };
    const tool = async (kind: "simplify" | "explain" | "visualize", ms: number) => {
      await select(kind);
      await d.press(`tool-${kind}`, { ax: 0.35 }, () => set({ pressed: kind }));
      const top = beside(kind, CARD_H[kind]);
      mark(kind);
      set({ card: { kind, top, done: false } });
      await answered(ms);
    };

    await d.sleep(500);
    await select("highlight");
    await d.press("color-gold", {}, () => set({ pressed: "gold" }));
    mark("highlight");
    await d.sleep(500);

    await tool("simplify", 1900);
    await close();

    // Comment: the box unfolds in the toolbar; Save keeps it.
    await select("comment", BOX_H);
    await d.press("tool-comment", { ax: 0.35 }, () => set({ pressed: "comment" }));
    set({ box: "comment" });
    await d.drawn();
    await d.press("tool-box", { ax: 0.3 });
    await d.type(COMMENT, (text) => set({ text }), 30);
    await d.press("tool-send");
    mark("comment");
    await d.sleep(700);

    set({ scroll: SCROLL_INTRO });
    await d.sleep(850);
    await tool("explain", 2200);
    await close();

    // The assistant: the question goes in the toolbar, the answer in its card.
    await select("assistant", BOX_H + 10);
    await d.press("tool-assistant", { ax: 0.35 }, () => set({ pressed: "assistant" }));
    set({ box: "assistant" });
    await d.drawn();
    await d.press("tool-box", { ax: 0.3 });
    await d.type(QUESTION, (text) => set({ text }), 30);
    await d.press("tool-send");
    const top = beside("assistant", CARD_H.assistant);
    mark("assistant");
    set({ card: { kind: "assistant", top, done: false } });
    await answered(2300);
    await close();

    set({ scroll: SCROLL_BACK });
    await d.sleep(850);
    await tool("visualize", 1100);
    // A press on the picture opens it large.
    await d.press("picture");
    set({ viewer: true });
    await d.sleep(2100);
    await d.press("viewer-close");
    set({ viewer: false });
    await d.sleep(900);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const { card } = s;
  return (
    <TourStage stageRef={stage} label="Reader">
      <Workspace over={s.viewer && <PictureViewer caption={CAPTION} />}>
        <PaperArticle marks={s.marks} open={card?.kind ?? null} selection={s.selection} scroll={s.scroll} left={card ? 12 : 124} />
        {s.toolbar && (
          <Toolbar
            top={s.toolbar.top}
            left={766}
            pressed={s.pressed}
            under={
              s.box
                ? {
                    row: s.box,
                    node:
                      s.box === "comment" ? (
                        <ToolbarBox text={s.text} placeholder="Comment" action="Save" />
                      ) : (
                        <ToolbarBox text={s.text} placeholder="Tell the assistant what to do with the selected words…" action="Send" mic={8} />
                      ),
                  }
                : undefined
            }
          />
        )}
        {card?.kind === "assistant" && <AssistantCard question={QUESTION} answer={card.done ? ANSWER : null} top={card.top} />}
        {card && card.kind !== "assistant" && (
          <ToolCard kind={card.kind} busy={card.done ? null : BUSY[card.kind]} top={card.top}>
            {card.kind === "simplify" && <p>The Transformer is a new, simpler model. It uses only attention. It does not read words one by one, and it does not use sliding filters.</p>}
            {card.kind === "explain" && (
              <>
                <p>
                  <strong>Recurrent networks</strong> read a sequence one step at a time and carry a memory forward.
                </p>
                <ul>
                  <li>Every step waits for the one before it.</li>
                  <li>Long sentences train slowly.</li>
                </ul>
              </>
            )}
            {card.kind === "visualize" && (
              <>
                <div data-t="picture" className="my-1.5">
                  <AttentionPicture />
                </div>
                <p>{CAPTION}</p>
              </>
            )}
          </ToolCard>
        )}
      </Workspace>
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
