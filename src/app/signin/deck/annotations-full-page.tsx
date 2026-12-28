"use client";

import { useReducer, useRef } from "react";
import { ANNOTATIONS, ANNOTATIONS_2, kindColor, type Annotation } from "./paper";
import { KIND, KindCard, ThreeWays, TourCursor, TourStage, useTour, type Director, type KindKey } from "./tour";

// The Annotations full page screen of the tour: every annotation as a tile
// in boxes. The cursor presses Section, and the tiles glide from their
// boxes by type into their annotation sections; it presses Project, and
// the second document's annotations join; it presses a tile, and the
// annotation opens. A tile's place is computed (layout), so a regroup is
// one move per tile (tour.tsx).

type Group = "type" | "section";
type Scope = "article" | "project";

const TILE_W = 88;
const TILE_H = 96;
const GAP = 6; // between tiles
const PAD = 8; // a box's padding
const HEAD = 20; // a box's title row
const BOX_GAP = 8;
const AREA_W = 696;

const TYPE_ORDER: KindKey[] = ["highlight", "simplify", "explain", "analyze", "visualize", "comment", "assistant"];
const TYPE_NAME: Record<KindKey, string> = {
  highlight: "Highlights",
  simplify: "Simplified",
  explain: "Explanations",
  analyze: "Analyses",
  visualize: "Visualizations",
  comment: "Comments",
  assistant: "Assistant",
};
const SECTIONS = ["Key claims", "To check", "For the essay"];
const SECTION_COLOR: Record<string, string> = { "Key claims": "#c67139", "To check": "#3f6fbf", "For the essay": "#7a8a5e" };

type Placed = { key: string; label: string; color: string; x: number; y: number; w: number; h: number; count: number };

/** Where every box and every tile stands for one grouping: boxes flow in rows and wrap. */
function layout(items: Annotation[], group: Group): { boxes: Placed[]; at: Map<string, { x: number; y: number }> } {
  const keys = group === "type" ? TYPE_ORDER : SECTIONS;
  const boxes: Placed[] = [];
  const at = new Map<string, { x: number; y: number }>();
  let x = 0;
  let y = 0;
  for (const key of keys) {
    const own = items.filter((a) => (group === "type" ? a.kind === key : a.section === key));
    if (own.length === 0) continue;
    const w = own.length * TILE_W + (own.length - 1) * GAP + PAD * 2;
    const h = HEAD + TILE_H + PAD;
    if (x > 0 && x + w > AREA_W) {
      x = 0;
      y += h + BOX_GAP;
    }
    boxes.push({
      key: `${group}-${key}`,
      label: group === "type" ? TYPE_NAME[key as KindKey] : key,
      color: group === "type" ? KIND[key as KindKey].color : SECTION_COLOR[key],
      x,
      y,
      w,
      h,
      count: own.length,
    });
    own.forEach((a, i) => at.set(a.id, { x: x + PAD + i * (TILE_W + GAP), y: y + HEAD }));
    x += w + BOX_GAP;
  }
  return { boxes, at };
}

type State = { group: Group; scope: Scope; pressed: string | null; open: boolean };
const FIRST: State = { group: "type", scope: "article", pressed: null, open: false };
const LAST: State = { group: "section", scope: "project", pressed: null, open: false };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

function Seg({ items, on, pressed }: { items: { t: string; label: string }[]; on: string; pressed: string | null }) {
  return (
    <span style={{ display: "inline-flex", borderRadius: 9999, background: "#f1ebe0", padding: 2 }}>
      {items.map((it) => (
        <span
          key={it.t}
          data-t={it.t}
          style={{
            borderRadius: 9999,
            padding: "2px 10px",
            fontWeight: 700,
            fontSize: 10,
            background: pressed === it.t ? "#c67139" : on === it.t ? "#ffffff" : "transparent",
            color: pressed === it.t ? "#ffffff" : on === it.t ? "#2e2b25" : "#82796a",
            boxShadow: on === it.t && pressed !== it.t ? "0 1px 3px rgba(46,43,37,0.16)" : "none",
            transition: "background-color 160ms, color 160ms",
          }}
        >
          {it.label}
        </span>
      ))}
    </span>
  );
}

export function AnnotationsFullPageFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(1300);
    await d.press("by-section", {}, () => set({ pressed: "by-section" }));
    set({ pressed: null, group: "section" });
    await d.sleep(1900);
    await d.press("scope-project", {}, () => set({ pressed: "scope-project" }));
    set({ pressed: null, scope: "project" });
    await d.sleep(1700);
    await d.press("tile-m7", { ay: 0.6 }, () => set({ pressed: "tile-m7" }));
    set({ pressed: null, open: true });
    await d.sleep(2300);
    await d.press("open-close", {}, () => set({ open: false }));
    await d.sleep(900);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const items = s.scope === "project" ? [...ANNOTATIONS, ...ANNOTATIONS_2] : ANNOTATIONS;
  const { boxes, at } = layout(items, s.group);

  return (
    <TourStage stageRef={stage} label="Annotations full page">
      {/* the page's head: the title, the scope, the grouping */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, height: 40, padding: "0 12px", background: "#ffffff", borderBottom: "1px solid #e8dfd0" }}>
        <span style={{ fontFamily: "var(--font-caprasimo), var(--font-figtree), system-ui, sans-serif", fontSize: 15, color: "#2e2b25" }}>Annotations</span>
        <span style={{ borderRadius: 9999, background: "#e8dfd0", padding: "0 7px", fontSize: 9.5, fontWeight: 700, color: "#645c50" }}>{items.length}</span>
        <span style={{ marginLeft: "auto" }} />
        <Seg
          on={`scope-${s.scope}`}
          pressed={s.pressed}
          items={[
            { t: "scope-article", label: "Article" },
            { t: "scope-project", label: "Project" },
            { t: "scope-all", label: "All projects" },
          ]}
        />
        <span style={{ color: "#82796a", fontSize: 10 }}>Group by</span>
        <Seg
          on={`by-${s.group}`}
          pressed={s.pressed}
          items={[
            { t: "by-type", label: "Type" },
            { t: "by-section", label: "Section" },
            { t: "by-document", label: "Document" },
          ]}
        />
      </div>

      {/* the boxes, and the tiles over them */}
      <div style={{ position: "absolute", left: 12, top: 54, width: AREA_W, bottom: 0 }}>
        {boxes.map((b) => (
          <div
            key={b.key}
            className="si-t-fade"
            style={{
              position: "absolute",
              left: b.x,
              top: b.y,
              width: b.w,
              height: b.h,
              borderRadius: 12,
              background: `color-mix(in srgb, ${b.color} 7%, #ffffff)`,
              boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${b.color} 30%, transparent)`,
              transition: "width 520ms cubic-bezier(0.4, 0, 0.2, 1)",
            }}
          >
            <p
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                height: HEAD,
                padding: "2px 9px 0",
                fontSize: 9,
                fontWeight: 700,
                letterSpacing: "0.07em",
                textTransform: "uppercase",
                color: b.color,
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              {b.label}
              <span style={{ fontWeight: 600, opacity: 0.7 }}>{b.count}</span>
            </p>
          </div>
        ))}
        {items.map((a) => {
          const p = at.get(a.id);
          if (!p) return null;
          const color = kindColor(a);
          const down = s.pressed === `tile-${a.id}`;
          return (
            <div
              key={a.id}
              data-t={`tile-${a.id}`}
              className="si-t-fade"
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                width: TILE_W,
                height: TILE_H,
                transform: `translate(${p.x}px, ${p.y}px)${down ? " scale(0.96)" : ""}`,
                transition: "transform 620ms cubic-bezier(0.4, 0, 0.2, 1)",
                borderRadius: 9,
                background: a.kind === "highlight" ? `color-mix(in srgb, ${color} 22%, #ffffff)` : "#ffffff",
                boxShadow: `0 2px 8px rgba(46,43,37,0.1), inset 0 0 0 1px color-mix(in srgb, ${color} 45%, transparent)`,
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <span
                style={{
                  padding: "3px 7px",
                  fontSize: 8,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color,
                  background: `color-mix(in srgb, ${color} 12%, transparent)`,
                }}
              >
                {KIND[a.kind].name}
              </span>
              <span style={{ flex: 1, padding: "5px 7px 0", fontSize: 10, lineHeight: 1.35, color: "#2e2b25" }}>{a.gist}</span>
              <span style={{ padding: "0 7px 5px", fontSize: 8, color: "#82796a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {a.doc}
              </span>
            </div>
          );
        })}
      </div>

      {/* a tile, opened */}
      {s.open && (
        <div className="si-t-fade" style={{ position: "absolute", inset: 0, zIndex: 20, background: "rgba(32,30,29,0.36)" }}>
          <div className="si-t-pop" style={{ position: "absolute", left: 170, right: 170, top: 70 }}>
            <KindCard
              kind="visualize"
              head={
                <span
                  data-t="open-close"
                  style={{
                    marginLeft: "auto",
                    marginRight: 2,
                    display: "flex",
                    width: 17,
                    height: 17,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 9999,
                    background: "#ffffff",
                    color: "#474238",
                    fontSize: 9,
                    fontWeight: 700,
                  }}
                >
                  ✕
                </span>
              }
            >
              <p style={{ marginBottom: 6, borderLeft: `2px solid ${KIND.visualize.color}`, paddingLeft: 7, color: "#645c50", fontSize: 10 }}>
                Self-attention, sometimes called intra-attention, is an attention mechanism relating different positions of a single sequence
              </p>
              <ThreeWays big />
              <p style={{ marginTop: 6, fontSize: 9.5, color: "#82796a" }}>Attention Is All You Need · For the essay</p>
            </KindCard>
          </div>
        </div>
      )}

      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
