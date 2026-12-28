"use client";

import { useReducer, useRef } from "react";
import { PAGE_1_BLOCKS, PaperPage } from "./paper";
import { TourBar, TourCursor, TourStage, useTour, type Director } from "./tour";

// The Import screen of the tour, the first: the cursor picks up the paper's
// PDF from a folder, drags it over the project's Add a document panel, and
// drops it. The file uploads, Unitos parses its pages into blocks one by
// one, the document joins the project's list, and a press on its row opens
// it in the reader. The file follows the cursor's tip, and the panel lights
// while the tip is over it (tour.tsx).

const PAGES = 15;

type Phase = "idle" | "drag" | "upload" | "parse" | "added" | "open";
type State = {
  phase: Phase;
  over: boolean; // the dragged file is over the panel
  sent: boolean; // the upload bar has run
  blocks: number; // blocks parsed so far
  page: number; // the PDF page being parsed
  pressed: boolean; // the document's row, pressed
};
const FIRST: State = { phase: "idle", over: false, sent: false, blocks: 0, page: 1, pressed: false };
const LAST: State = { ...FIRST, phase: "open", blocks: PAGE_1_BLOCKS, page: PAGES };

const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const pdfIcon = (size: number) => (
  <svg width={size} height={size * 1.25} viewBox="0 0 24 30">
    <path d="M3 1h12l6 6v20a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Z" fill="#fff" stroke="#c8473a" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M15 1v6h6" fill="none" stroke="#c8473a" strokeWidth="1.6" strokeLinejoin="round" />
    <text x="11" y="22" textAnchor="middle" fontSize="7" fontWeight="700" fill="#c8473a" fontFamily="var(--font-figtree), system-ui, sans-serif">
      PDF
    </text>
  </svg>
);

const FILE = "Attention Is All You Need.pdf";

export function ImportFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(600);

    // Pick the file up, carry it to the panel, drop it.
    await d.move("file", { ax: 0.3 });
    await d.sleep(180);
    d.hold(true);
    set({ phase: "drag" });
    const zone = d.box("drop");
    let over = false;
    await d.move("drop", { ms: 1150 }, (p) => {
      ghost.current?.style.setProperty("transform", `translate(${p.x + 6}px, ${p.y + 8}px)`);
      const now = !!zone && p.x > zone.left && p.x < zone.right && p.y > zone.top && p.y < zone.bottom;
      if (now !== over) {
        over = now;
        set({ over: now });
      }
    });
    await d.sleep(220);
    d.hold(false);
    set({ phase: "upload", over: false });
    await d.drawn();
    set({ sent: true });
    await d.sleep(1000);

    // Parse: the pages count up and the blocks arrive one by one.
    set({ phase: "parse" });
    for (let n = 1; n <= PAGE_1_BLOCKS; n++) {
      set({ blocks: n, page: Math.min(PAGES, Math.round((n / PAGE_1_BLOCKS) * PAGES)) });
      await d.sleep(430);
    }
    await d.sleep(350);

    // The document is in the list: a press on its row opens it.
    set({ phase: "added" });
    await d.drawn();
    await d.sleep(450);
    await d.press("doc-row", { ax: 0.35 }, () => set({ pressed: true }));
    set({ phase: "open" });
    await d.sleep(1700);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const working = s.phase === "upload" || s.phase === "parse";
  const listed = s.phase === "added" || s.phase === "open";

  return (
    <TourStage stageRef={stage} label="Import">
      {/* the project's top bar */}
      <div className="si-t-bar">
        <span style={{ fontWeight: 700, color: "#645c50" }}>Projects</span>
        <span style={{ color: "#b5a892" }}>›</span>
        <span className="si-t-chip si-t-chip-ink">Transformers</span>
        <span style={{ marginLeft: "auto" }} />
        <span className="si-t-chip si-t-chip-on">Add</span>
        <span className="si-t-chip si-t-chip-line">Share</span>
      </div>

      {/* the project's documents */}
      <div style={{ position: "absolute", left: 14, top: 46, width: 226 }}>
        <p style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "#82796a" }}>Documents</p>
        <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ borderRadius: 11, background: "#fff", padding: "7px 10px", boxShadow: "inset 0 0 0 1px #e8dfd0" }}>
            <p style={{ fontWeight: 700, color: "#2e2b25" }}>Neural Machine Translation…</p>
            <p style={{ fontSize: 9.5, color: "#82796a" }}>Web page · arxiv.org</p>
          </div>
          {listed && (
            <div
              data-t="doc-row"
              className="si-t-rise"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                borderRadius: 11,
                background: s.pressed ? "#fbe3d3" : "#fff",
                padding: "7px 10px",
                boxShadow: "inset 0 0 0 1.5px #c67139",
                transition: "background-color 140ms",
              }}
            >
              {pdfIcon(13)}
              <div>
                <p style={{ fontWeight: 700, color: "#2e2b25" }}>Attention Is All You Need</p>
                <p style={{ fontSize: 9.5, color: "#82796a" }}>PDF · {PAGES} pages</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* the folder the file comes from */}
      <div
        style={{
          position: "absolute",
          left: 14,
          bottom: 14,
          width: 226,
          borderRadius: 12,
          background: "#2b2723",
          color: "#f2e9dc",
          boxShadow: "0 12px 28px rgba(32,30,29,0.28)",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 10px", background: "#3a342e", fontSize: 10, fontWeight: 700 }}>
          <i style={{ width: 7, height: 7, borderRadius: 9999, background: "#e0685c" }} />
          <i style={{ width: 7, height: 7, borderRadius: 9999, background: "#e0b14a" }} />
          <i style={{ width: 7, height: 7, borderRadius: 9999, background: "#6bb565" }} />
          <span style={{ marginLeft: 6 }}>Downloads</span>
        </div>
        <div style={{ padding: 10 }}>
          <div
            data-t="file"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              borderRadius: 8,
              padding: "6px 8px",
              background: s.phase === "idle" ? "rgba(242,233,220,0.1)" : "transparent",
              opacity: s.phase === "idle" ? 1 : 0.35,
              transition: "opacity 160ms",
            }}
          >
            {pdfIcon(16)}
            <div>
              <p style={{ fontWeight: 600 }}>{FILE}</p>
              <p style={{ fontSize: 9.5, color: "#a2988a" }}>2.2 MB</p>
            </div>
          </div>
        </div>
      </div>

      {/* Add a document: the panel the file drops on, then the parse */}
      <div
        data-t="drop"
        style={{
          position: "absolute",
          left: 256,
          right: 14,
          top: 46,
          bottom: 14,
          borderRadius: 16,
          background: s.over ? "#fff4ec" : "#ffffff",
          boxShadow: s.over ? "inset 0 0 0 2px #c67139, 0 10px 28px rgba(198,113,57,0.22)" : "inset 0 0 0 1px #e8dfd0",
          transition: "background-color 160ms, box-shadow 160ms",
          padding: 14,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <p style={{ fontWeight: 700, fontSize: 13, color: "#2e2b25" }}>Add a document</p>

        {!working && !listed && (
          <>
            <div
              style={{
                marginTop: 10,
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                borderRadius: 12,
                border: `1.5px dashed ${s.over ? "#c67139" : "#cdbfa9"}`,
                color: "#645c50",
                textAlign: "center",
                padding: "0 28px",
                transition: "border-color 160ms",
              }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={s.over ? "#c67139" : "#82796a"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V5m0 0-4 4m4-4 4 4M5 19h14" />
              </svg>
              <p style={{ fontWeight: 700, fontSize: 13, color: s.over ? "#8c491a" : "#2e2b25" }}>{s.over ? "Drop to add" : "Drop files"}</p>
              <p style={{ fontSize: 10, color: "#82796a" }}>PDF, Word, Markdown, text, slides, sheets, image, video, or audio</p>
            </div>
            <div style={{ marginTop: 10, display: "flex", gap: 6 }}>
              <span style={{ flex: 1, borderRadius: 9999, background: "#f1ebe0", padding: "6px 12px", color: "#a29682" }}>Paste a link or an article</span>
              <span style={{ borderRadius: 9999, background: "#e8dfd0", padding: "6px 14px", fontWeight: 700, color: "#82796a" }}>Add</span>
            </div>
          </>
        )}

        {(working || listed) && (
          <div className="si-t-fade" style={{ marginTop: 10, flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            {/* the file's row: the upload, then the parse, then done */}
            <div style={{ display: "flex", alignItems: "center", gap: 9, borderRadius: 11, background: "#f7f2e9", padding: "7px 10px" }}>
              {pdfIcon(14)}
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontWeight: 700, color: "#2e2b25" }}>{FILE}</p>
                <div style={{ marginTop: 4, height: 4, borderRadius: 9999, background: "#e8dfd0", overflow: "hidden" }}>
                  <div
                    style={{
                      height: "100%",
                      borderRadius: 9999,
                      background: listed ? "#2f8f5b" : "#c67139",
                      width: s.phase === "upload" ? (s.sent ? "100%" : "4%") : listed ? "100%" : `${(s.blocks / PAGE_1_BLOCKS) * 100}%`,
                      transition: s.phase === "upload" ? "width 900ms ease-out" : "width 380ms ease-out, background-color 200ms",
                    }}
                  />
                </div>
              </div>
              <span style={{ fontSize: 10, fontWeight: 700, color: listed ? "#2f8f5b" : "#8c491a", whiteSpace: "nowrap" }}>
                {s.phase === "upload" ? "Uploading…" : listed ? `Added · ${PAGES} pages` : `Parsing · page ${s.page} of ${PAGES}`}
              </span>
            </div>

            {/* the PDF's page at the left, the blocks it becomes at the right */}
            <div style={{ marginTop: 10, flex: 1, display: "flex", gap: 12, minHeight: 0 }}>
              <div style={{ position: "relative", width: 132, borderRadius: 6, background: "#fff", boxShadow: "inset 0 0 0 1px #d9d0c0", padding: "12px 11px", overflow: "hidden" }}>
                <div style={{ height: 7, width: "78%", margin: "0 auto 8px", borderRadius: 2, background: "#474238" }} />
                <div style={{ display: "flex", gap: 7 }}>
                  {[0, 1].map((col) => (
                    <div key={col} style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3.5 }}>
                      {Array.from({ length: 26 }, (_, i) => (
                        <i key={i} style={{ height: 2.5, borderRadius: 2, background: "#cfc5b4", width: i % 7 === 6 ? "55%" : "100%" }} />
                      ))}
                    </div>
                  ))}
                </div>
                {s.phase === "parse" && (
                  <div className="si-t-scan" style={{ position: "absolute", left: 0, right: 0, top: 0, height: "18%", background: "linear-gradient(rgba(198,113,57,0), rgba(198,113,57,0.28), rgba(198,113,57,0))" }} />
                )}
              </div>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#c67139" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ alignSelf: "center", flex: "none" }}>
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
              <div style={{ flex: 1, minWidth: 0, borderRadius: 10, background: "#f7f2e9", padding: "10px 12px", overflow: "hidden", fontSize: 9.5, lineHeight: 1.5 }}>
                {s.phase !== "upload" && <PaperPage page={1} shown={listed ? PAGE_1_BLOCKS : s.blocks} />}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* the file, while the cursor carries it */}
      {s.phase === "drag" && (
        <div
          ref={ghost}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            zIndex: 30,
            display: "flex",
            alignItems: "center",
            gap: 7,
            borderRadius: 9,
            background: "#ffffff",
            padding: "5px 10px 5px 7px",
            boxShadow: "0 10px 24px rgba(32,30,29,0.3)",
            fontWeight: 600,
            whiteSpace: "nowrap",
            transform: "translate(-200px, -200px)",
          }}
        >
          {pdfIcon(13)}
          {FILE}
        </div>
      )}

      {/* the document, open in the reader */}
      {s.phase === "open" && (
        <div className="si-t-fade" style={{ position: "absolute", inset: 0, zIndex: 10, background: "#f7f2e9" }}>
          <TourBar>
            <span className="si-t-chip si-t-chip-line">Extract</span>
            <span className="si-t-chip si-t-chip-line">Notes</span>
          </TourBar>
          <div style={{ position: "absolute", left: 0, top: 32, bottom: 0, width: "60%", padding: "16px 22px", overflow: "hidden" }}>
            <PaperPage page={1} />
          </div>
        </div>
      )}

      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
