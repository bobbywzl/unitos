"use client";

import { useReducer, useRef, type CSSProperties } from "react";
import { ANNOTATIONS, kindColor, PaperPage } from "./paper";
import { KindCard, TourBar, TourCursor, TourStage, useTour, type Director } from "./tour";

// The Annotations screen of the tour: the reader zooms out. The cursor
// presses the zoom control twice, the document's two pages come into view
// side by side, every annotation's mark lights in its kind color, and the
// Annotations tab at the right lists them in the document's order. A press
// on a card rings its mark in the text; a press on a mark lights its card
// (tour.tsx).

const ZOOMS = [1.24, 0.86, 0.607];
const LABELS = ["100%", "70%", "50%"];
const ALL = ANNOTATIONS.map((a) => a.id);

type State = {
  zoom: number; // index into ZOOMS
  pressed: "out" | null;
  listed: number; // annotations listed, and marked, so far
  lit: string | null; // the annotation whose card is lit
  pulse: string | null; // the annotation whose mark rings
};
const FIRST: State = { zoom: 0, pressed: null, listed: 0, lit: null, pulse: null };
const LAST: State = { zoom: 2, pressed: null, listed: ALL.length, lit: "m9", pulse: null };

const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const PAGE: CSSProperties = {
  flex: "none",
  width: 360,
  height: 640,
  overflow: "hidden",
  borderRadius: 6,
  background: "#ffffff",
  padding: 16,
  boxShadow: "0 2px 10px rgba(46,43,37,0.12), inset 0 0 0 1px #e8dfd0",
};

export function OverviewFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(700);

    // Zoom out, two presses: the second page comes into view.
    for (const zoom of [1, 2]) {
      await d.press("zoom-out", {}, () => set({ pressed: "out", zoom }));
      set({ pressed: null });
      await d.sleep(zoom === 1 ? 520 : 950);
    }

    // Every annotation: its mark lights, its card joins the list.
    for (let n = 1; n <= ALL.length; n++) {
      set({ listed: n });
      await d.sleep(190);
    }
    await d.sleep(700);

    // A card rings its mark; a mark lights its card.
    await d.press("a-m7", { ax: 0.4 }, () => set({ lit: "m7", pulse: "m7" }));
    await d.sleep(1500);
    await d.press("a-m4", { ax: 0.4 }, () => set({ lit: "m4", pulse: "m4" }));
    await d.sleep(1500);
    await d.press("m9", { ax: 0.5 }, () => set({ lit: "m9", pulse: "m9" }));
    await d.sleep(1900);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  // The sentence the reader screen marked keeps its mark from the start.
  const marks = new Set(["m2", ...ALL.slice(0, s.listed)]);

  return (
    <TourStage stageRef={stage} label="Annotations">
      <TourBar>
        <span className="si-t-chip si-t-chip-line" style={{ gap: 7, padding: "2px 4px" }}>
          <span
            data-t="zoom-out"
            style={{
              display: "flex",
              width: 17,
              height: 17,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 9999,
              background: s.pressed === "out" ? "#c67139" : "#f1ebe0",
              color: s.pressed === "out" ? "#ffffff" : "#474238",
              fontSize: 12,
              lineHeight: 1,
              transition: "background-color 140ms, color 140ms",
            }}
          >
            −
          </span>
          <span style={{ minWidth: 26, textAlign: "center" }}>{LABELS[s.zoom]}</span>
          <span
            style={{
              display: "flex",
              width: 17,
              height: 17,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 9999,
              background: "#f1ebe0",
              color: "#474238",
              fontSize: 12,
              lineHeight: 1,
            }}
          >
            +
          </span>
        </span>
      </TourBar>

      {/* the document, on its canvas */}
      <div style={{ position: "absolute", left: 0, top: 32, bottom: 0, width: 475, overflow: "hidden", background: "#ece4d6" }}>
        <div
          style={{
            position: "absolute",
            left: 14,
            top: 12,
            display: "flex",
            gap: 16,
            transformOrigin: "0 0",
            transform: `scale(${ZOOMS[s.zoom]})`,
            transition: "transform 820ms cubic-bezier(0.4, 0, 0.2, 1)",
          }}
        >
          <div style={PAGE}>
            <PaperPage page={1} marks={marks} pulse={s.pulse} />
          </div>
          <div style={PAGE}>
            <PaperPage page={2} marks={marks} pulse={s.pulse} />
          </div>
        </div>
      </div>

      {/* the Annotations tab */}
      <div
        style={{
          position: "absolute",
          left: 475,
          right: 0,
          top: 32,
          bottom: 0,
          padding: "10px 10px 0 12px",
          background: "#f7f2e9",
          borderLeft: "1px solid #e8dfd0",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
          <span style={{ fontWeight: 700, fontSize: 12, color: "#2e2b25" }}>Annotations</span>
          <span style={{ borderRadius: 9999, background: "#e8dfd0", padding: "0 7px", fontSize: 9.5, fontWeight: 700, color: "#645c50" }}>
            {Math.max(1, s.listed)}
          </span>
          <span style={{ marginLeft: "auto", color: "#82796a", fontSize: 10.5 }}>Notes</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {ANNOTATIONS.slice(0, s.listed).map((a) => (
            <KindCard
              key={a.id}
              kind={a.kind}
              t={`a-${a.id}`}
              color={kindColor(a)}
              lit={s.lit === a.id}
              head={
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#474238", fontSize: 10 }}>
                  {a.gist}
                </span>
              }
            />
          ))}
        </div>
      </div>

      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
