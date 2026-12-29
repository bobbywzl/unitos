"use client";

import { useReducer, useRef } from "react";
import { AnnotationsTray, GOLD, SAGE, Workspace, type TrayAnnotation } from "./app";
import { ALL_MARKS, PaperArticle, type PassageId } from "./paper";
import { STAGE_H, STAGE_W, TourCursor, TourStage, useTour, type Director } from "./tour";

// The Annotations screen of the tour: the same app in a larger window. The
// screen opens close on the text and draws back until the whole window
// stands in view: every mark of the document in its kind color, and the
// Annotations tab with a row for each. The cursor presses the quote symbol
// of two rows, and the marks they stand for light up.

// The larger window, and how far the stage draws back to hold it.
const WIDE_W = 1600;
const WIDE_H = (WIDE_W * STAGE_H) / STAGE_W;
const FAR = STAGE_W / WIDE_W;
const COLUMN = 720;
const LEFT = 250;
const SCROLL = 150;

export const PAPER_ANNOTATIONS: (TrayAnnotation & { id: PassageId })[] = [
  { id: "highlight", kind: "highlight", hue: GOLD, text: "based on complex recurrent or convolutional neural networks" },
  { id: "simplify", kind: "simplify", text: "A simpler model: attention only" },
  { id: "comment", kind: "comment", text: "Check this against Table 2." },
  { id: "highlight2", kind: "highlight", hue: GOLD, text: "a new single-model state-of-the-art BLEU score of 41.8" },
  { id: "explain", kind: "explain", text: "Why recurrence was the standard" },
  { id: "assistant", kind: "assistant", text: "What distance means for attention" },
  { id: "visualize", kind: "visualize", text: "Self-attention, drawn" },
  { id: "highlight3", kind: "highlight", hue: SAGE, text: "a stack of N = 6 identical layers" },
];

type State = { far: boolean; pulse: PassageId | null };
const FIRST: State = { far: false, pulse: null };
const LAST: State = { far: true, pulse: null };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

export function OverviewFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(900);
    set({ far: true });
    await d.sleep(2900);
    for (const id of ["explain", "visualize"] as const) {
      await d.press(`jump-${id}`);
      set({ pulse: id });
      await d.sleep(1300);
      set({ pulse: null });
    }
    await d.sleep(600);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  return (
    <TourStage stageRef={stage} label="Annotations">
      <div
        className={`absolute top-0 left-0${s.far ? " si-t-camera" : ""}`}
        style={{
          width: WIDE_W,
          height: WIDE_H,
          transformOrigin: "0 0",
          transform: s.far ? `scale(${FAR})` : `translate(${-(LEFT - 130)}px, -230px) scale(1)`,
        }}
      >
        <Workspace tab="annotations" tray={<AnnotationsTray items={PAPER_ANNOTATIONS} open={s.pulse} />}>
          <PaperArticle marks={ALL_MARKS} open={s.pulse} pulse={s.pulse} left={LEFT} width={COLUMN} scroll={SCROLL} />
        </Workspace>
      </div>
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
