"use client";

import { useReducer, useRef } from "react";
import { LangProvider } from "@/components/lang-provider";
import { BlankDocumentIcon, DriveIcon, LibraryIcon, PlusIcon } from "@/components/icons";
import { DocumentKindIcon } from "@/components/reader/document-kind-icon";
import { advanceIngestSteps, completeIngestSteps, IngestProgress, initialIngestSteps, type IngestStep } from "@/components/reader/ingest-progress";
import { AppHeader, OTHER_PAPER, PAPER, Workspace } from "./app";
import { PaperArticle } from "./paper";
import { TourCursor, TourStage, useTour, type Director } from "./tour";

// The Import screen of the tour: a press on +, the Add a document dialog,
// the PDF dragged from its folder onto the drop space, Continue, the
// pipeline's own progress card (components/reader/ingest-progress.tsx), and
// the document open in the reader.

type Phase = "reading" | "dialog" | "queued" | "parse" | "open";
type State = { phase: Phase; pressed: string | null; drag: boolean; over: boolean; steps: IngestStep[] };
const FIRST: State = { phase: "reading", pressed: null, drag: false, over: false, steps: initialIngestSteps("pdf") };
const LAST: State = { ...FIRST, phase: "open" };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const FILE = `${PAPER}.pdf`;

export function ImportFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(600);
    await d.press("add", {}, () => set({ pressed: "add" }));
    set({ phase: "dialog", pressed: null });
    await d.drawn();
    await d.sleep(650);

    // Pick the file up, carry it to the drop space, drop it.
    await d.move("file", { ay: 0.35 });
    await d.sleep(180);
    d.hold(true);
    set({ drag: true });
    await d.drawn();
    const zone = d.box("drop");
    let over = false;
    await d.move("drop", { ms: 1150 }, (p) => {
      ghost.current?.style.setProperty("transform", `translate(${p.x - 40}px, ${p.y - 26}px)`);
      const now = !!zone && p.x > zone.left && p.x < zone.right && p.y > zone.top && p.y < zone.bottom;
      if (now !== over) {
        over = now;
        set({ over: now });
      }
    });
    await d.sleep(240);
    d.hold(false);
    set({ phase: "queued", drag: false, over: false });
    await d.drawn();
    await d.sleep(500);
    await d.press("continue", {}, () => set({ pressed: "continue" }));

    // The pipeline: upload, parse with its counts, save.
    let steps = initialIngestSteps("pdf");
    set({ phase: "parse", pressed: null, steps });
    await d.sleep(900);
    for (const blocks of [24, 61, 98, 133]) {
      steps = advanceIngestSteps(steps, "parse", JSON.stringify({ blocks, figures: Math.round(blocks / 25), equations: Math.round(blocks / 22), references: blocks > 100 ? 40 : 0 }));
      set({ steps });
      await d.sleep(520);
    }
    steps = advanceIngestSteps(steps, "save");
    set({ steps });
    await d.sleep(700);
    set({ steps: completeIngestSteps(steps) });
    await d.sleep(600);
    set({ phase: "open" });
    await d.sleep(2200);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const opened = s.phase === "open";
  const dialog = s.phase === "dialog" || s.phase === "queued" || s.phase === "parse";

  return (
    <TourStage stageRef={stage} label="Import">
      <Workspace
        header={<AppHeader doc={opened ? PAPER : OTHER_PAPER} count={opened ? 5 : 4} pressed={s.pressed} />}
        over={
          dialog && (
            <div className="dialog-in absolute inset-0 z-50 flex items-center justify-center bg-ink/30">
              <div className="flex w-[600px] flex-col gap-4 rounded-[24px] bg-card p-6 shadow-float">
                <div className="flex items-center">
                  <span className="font-display text-[20px]">Add a document</span>
                  <span className="ml-auto flex size-8 items-center justify-center text-sand-500">✕</span>
                </div>
                {s.phase === "parse" ? (
                  <div className="flex min-h-[220px] items-center justify-center">
                    {/* The tour's app is in English, as its document is. */}
                    <LangProvider lang="en">
                      <IngestProgress inline fileLabel={FILE} steps={s.steps} />
                    </LangProvider>
                  </div>
                ) : (
                  <>
                    {s.phase === "dialog" ? (
                      <span
                        data-t="drop"
                        className={`flex min-h-[170px] items-center justify-center rounded-[20px] border-2 border-dashed text-sm font-semibold ${s.over ? "border-clay bg-clay-100/40 text-clay-800" : "border-sand-300 text-sand-800"}`}
                      >
                        Drop files
                      </span>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        <span className="si-t-rise relative flex h-[150px] flex-col items-center justify-center gap-2 rounded-[20px] border border-line bg-sand-100 px-3 text-center">
                          <DocumentKindIcon kind="pdf" size={34} />
                          <span className="line-clamp-2 text-[13px] leading-tight font-semibold text-sand-800">{PAPER}</span>
                          <span className="flex items-center gap-1.5 text-[11px] text-sand-600">
                            Pages
                            <span className="h-6 w-16 rounded-full border border-line bg-card leading-[22px] text-sand-500">All</span>
                            of 15
                          </span>
                          <span className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center text-xs text-sand-500">✕</span>
                        </span>
                        <span className="flex h-[150px] flex-col items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-sand-300 text-[13px] font-semibold text-sand-800">
                          <PlusIcon size={20} />
                          Drop another
                        </span>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 rounded-full bg-sand-100 px-4 py-2 text-sm text-sand-500">Paste a link or an article</span>
                      {s.phase === "queued" && (
                        <span data-t="continue" className={`si-t-fade rounded-full bg-clay px-4 py-2 text-sm font-semibold text-clay-fg${s.pressed === "continue" ? " brightness-110" : ""}`}>
                          Continue
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      {[
                        { name: "Blank document", icon: <BlankDocumentIcon size={28} /> },
                        { name: "Google Drive", icon: <DriveIcon size={28} /> },
                        { name: "Library", icon: <LibraryIcon size={28} /> },
                      ].map((o) => (
                        <span key={o.name} className="flex h-28 min-w-0 flex-1 flex-col items-center justify-center gap-2.5 rounded-[20px] border border-line bg-sand-100 text-sm font-semibold text-sand-800">
                          {o.icon}
                          {o.name}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )
        }
      >
        {opened ? <div className="content-in"><PaperArticle left={154} /></div> : <OtherPaper />}
      </Workspace>

      {/* The computer's own folder, where the PDF comes from. */}
      {s.phase === "dialog" && (
        <div className="si-t-rise absolute bottom-5 left-5 z-[60] w-[214px] overflow-hidden rounded-[12px] border border-line bg-card shadow-float">
          <div className="flex items-center gap-1.5 border-b border-line bg-sand-200 px-3 py-2">
            {["#ec6a5e", "#f4bf4f", "#61c554"].map((c) => (
              <span key={c} className="size-2.5 rounded-full" style={{ background: c }} />
            ))}
            <span className="ml-1.5 text-[12px] font-semibold text-sand-700">Downloads</span>
          </div>
          <div data-t="file" className="mx-auto my-4 flex w-[130px] flex-col items-center gap-2 text-center" style={{ opacity: s.drag ? 0.35 : 1 }}>
            <DocumentKindIcon kind="pdf" size={42} />
            <span className="text-[12px] leading-tight font-semibold text-sand-800">{FILE}</span>
          </div>
        </div>
      )}
      {s.drag && (
        <div ref={ghost} className="absolute top-0 left-0 z-[70] flex w-[80px] flex-col items-center gap-1 text-center opacity-90">
          <DocumentKindIcon kind="pdf" size={42} />
          <span className="rounded bg-card px-1 text-[11px] leading-tight font-semibold text-sand-800">{PAPER}</span>
        </div>
      )}
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}

/** The document that was open before the import. */
function OtherPaper() {
  return (
    <div className="reader-prose px-6 pt-[62px]" style={{ width: 640, marginLeft: 154 }}>
      <p className="mb-2.5 text-[11px] font-bold tracking-[0.09em] text-clay-700 uppercase">Document · 96 blocks</p>
      <p className="mb-[26px] font-display text-[33px] leading-[1.2]">{OTHER_PAPER}</p>
      <p className="mt-8 mb-2.5 font-display text-[22px]">Abstract</p>
      <p className="my-4">
        Neural machine translation is a recently proposed approach to machine translation. Unlike the traditional statistical machine translation, the neural machine translation aims at building a single neural
        network that can be jointly tuned to maximize the translation performance.
      </p>
      <p className="my-4">
        We conjecture that the use of a fixed-length vector is a bottleneck in improving the performance of this basic encoder-decoder architecture, and propose to extend this by allowing a model to automatically
        soft-search for parts of a source sentence that are relevant to predicting a target word.
      </p>
    </div>
  );
}
