"use client";

import { useReducer, useRef, type ReactNode } from "react";
import { EyeIcon, MaximizeIcon, MicIcon, PageIcon, PlusIcon, SparkleIcon, StopIcon, UnlinkIcon } from "@/components/icons";
import { LangProvider } from "@/components/lang-provider";
import { advanceIngestSteps, IngestProgress, initialIngestSteps, type IngestStep } from "@/components/reader/ingest-progress";
import { BackPill, OTHER_PAPER, PAPER } from "./app";
import { STAGE_H, STAGE_W, TourCursor, TourStage, useTour, type Director } from "./tour";

// The Graph screen of the tour (components/graph): the project's documents
// as nodes and their links as curves. The cursor presses a node, and the
// links panel opens; it opens the recommended link, reads the passage at
// each end, and accepts it, and the dotted curve turns solid. Then it asks
// the assistant a question across the documents.

const NODE_W = 220;
type NodeId = "norm" | "paper" | "bert" | "nmt" | "page";
const NODES: Record<NodeId, { x: number; y: number; h: number; name: string }> = {
  norm: { x: 0, y: 0, h: 104, name: "Layer Normalization" },
  paper: { x: 340, y: 0, h: 104, name: PAPER },
  bert: { x: 680, y: 0, h: 104, name: "BERT: Pre-training of Deep Bidirectional Transformers" },
  nmt: { x: 340, y: 230, h: 122, name: OTHER_PAPER },
  page: { x: -10, y: 218, h: 145, name: "How attention replaced recurrence" },
};
const CLOUD_PATH = "M 60 122 a 36 36 0 0 1 -10 -70 a 46 46 0 0 1 84 -22 a 38 38 0 0 1 64 24 a 34 34 0 0 1 -12 68 Z";

type Edge = { a: NodeId; b: NodeId; bow: number; kind: "link" | "ai" | "recommended" };
const EDGES: Edge[] = [
  { a: "norm", b: "paper", bow: 6, kind: "recommended" },
  { a: "paper", b: "bert", bow: -8, kind: "ai" },
  { a: "paper", b: "nmt", bow: -14, kind: "link" },
  { a: "nmt", b: "bert", bow: 12, kind: "recommended" },
  { a: "page", b: "nmt", bow: -10, kind: "link" },
];
const center = (id: NodeId) => ({ x: NODES[id].x + (id === "page" ? 122 : NODE_W / 2), y: NODES[id].y + NODES[id].h / 2 });

const PANEL_W = 384;
const QUESTION = "Why did attention replace recurrence?";
const LINKS = ["Attention started as a help for the decoder", "What the Transformer removes"];
const AI_LINK = "BERT is the Transformer's encoder";
const PROPOSED = "Layer normalization inside each sub-layer";

type State = {
  panel: boolean;
  row: boolean;
  accepted: boolean;
  pressed: string | null;
  field: boolean;
  text: string;
  asked: boolean;
  steps: IngestStep[] | null;
  answer: number;
};
const FIRST: State = { panel: false, row: false, accepted: false, pressed: null, field: false, text: "", asked: false, steps: null, answer: 0 };
const LAST: State = { ...FIRST, accepted: true, asked: true, answer: 3 };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

export function GraphFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(1000);
    await d.press("node-paper", { ay: 0.6 });
    set({ panel: true });
    await d.sleep(1100);
    await d.press("proposed", { ax: 0.3 });
    set({ row: true });
    await d.sleep(2100);
    await d.press("accept", {}, () => set({ pressed: "accept" }));
    set({ row: false, accepted: true, pressed: null });
    await d.sleep(1500);
    await d.press("panel-close");
    set({ panel: false });
    await d.sleep(700);

    await d.press("ask-box", { ax: 0.2 }, () => set({ field: true }));
    await d.type(QUESTION, (text) => set({ text }), 34);
    await d.sleep(300);
    await d.press("ask-send", {}, () => set({ pressed: "ask" }));
    let steps = initialIngestSteps("stitch");
    set({ asked: true, field: false, text: "", pressed: null, steps });
    await d.sleep(900);
    for (const step of ["select", "answer"]) {
      steps = advanceIngestSteps(steps, step);
      set({ steps });
      await d.sleep(800);
    }
    set({ steps: null, answer: 1 });
    for (const answer of [2, 3]) {
      await d.sleep(520);
      set({ answer });
    }
    await d.sleep(3200);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const near = (id: NodeId) => !s.panel || EDGES.some((e) => (e.a === "paper" && e.b === id) || (e.b === "paper" && e.a === id)) || id === "paper";
  const links = s.accepted ? 5 : 4;
  const view = s.panel ? { k: 0.655, x: 18, y: 120 } : { k: 1.02, x: 52, y: 48 };

  return (
    <TourStage stageRef={stage} label="Graph">
      <div className="absolute inset-0 flex flex-col bg-paper">
        <div className="flex h-[66px] shrink-0 items-center gap-3 px-5 pt-3">
          <BackPill />
          <span className="ml-2 font-display text-[30px] leading-none">Graph</span>
          <span className="mr-auto text-[13px] text-sand-600">5 documents · {links} links</span>
          <HeadPill icon={<UnlinkIcon size={13} />} count={s.accepted ? 1 : 2}>
            Recommended links
          </HeadPill>
          <span className="flex items-center rounded-full bg-sand-100 px-2.5 py-[9px] text-sand-700 shadow-soft">
            <EyeIcon size={15} />
          </span>
          <HeadPill icon={<PageIcon size={13} />} count={1}>
            Generated content
          </HeadPill>
        </div>

        <div className="relative min-h-0 flex-1">
          <div
            className="absolute top-0 left-0"
            style={{ transformOrigin: "0 0", transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transition: "transform 520ms cubic-bezier(0.22, 1, 0.36, 1)" }}
          >
            <svg aria-hidden width="1" height="1" className="absolute overflow-visible">
              {EDGES.map((e) => {
                const p = center(e.a);
                const q = center(e.b);
                const len = Math.hypot(q.x - p.x, q.y - p.y);
                const cx = (p.x + q.x) / 2 + (-(q.y - p.y) / len) * e.bow * 2;
                const cy = (p.y + q.y) / 2 + ((q.x - p.x) / len) * e.bow * 2;
                const kind = e.a === "norm" && s.accepted ? "ai" : e.kind;
                const on = near(e.a) && near(e.b) && (!s.panel || e.a === "paper" || e.b === "paper");
                return (
                  <path
                    key={`${e.a}-${e.b}-${kind}`}
                    className="si-t-fade"
                    d={`M ${p.x} ${p.y} Q ${cx} ${cy} ${q.x} ${q.y}`}
                    fill="none"
                    stroke={kind === "link" ? "color-mix(in srgb, var(--kind-link) 80%, var(--paper))" : kind === "ai" ? "var(--clay-500)" : "var(--clay-500)"}
                    strokeWidth={kind === "recommended" ? 2.6 : e.a === "paper" && e.b === "nmt" ? 4.5 : 3}
                    strokeLinecap="round"
                    strokeDasharray={kind === "recommended" ? "0.01 7" : undefined}
                    opacity={on ? 1 : 0.15}
                  />
                );
              })}
            </svg>
            {!s.accepted && <CountPill x={280} y={center("norm").y + 6} lit={s.panel} />}
            <CountPill x={632} y={180} dim={s.panel} />
            {(Object.keys(NODES) as NodeId[]).map((id) => (
              <Node key={id} id={id} picked={s.panel && id === "paper"} dim={!near(id)} links={{ norm: s.accepted ? 1 : 0, paper: s.accepted ? 4 : 3, bert: 1, nmt: 3, page: 1 }[id]} />
            ))}
          </div>

          <div className="absolute bottom-[84px] flex items-center gap-4 rounded-full bg-sand-100/90 px-3.5 py-1.5 text-[11.5px] text-sand-700 shadow-soft" style={{ right: s.panel ? PANEL_W + 72 : 64 }}>
            <Key color="var(--kind-link)">Link</Key>
            <Key color="var(--clay-600)">AI link</Key>
            <Key color="var(--clay-500)" dotted>
              Recommended link
            </Key>
          </div>
          <div className="absolute bottom-[84px] flex flex-col divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-card shadow-soft" style={{ right: s.panel ? PANEL_W + 30 : 20 }}>
            {[<PlusIcon key="in" size={13} />, <MinusIcon key="out" />, <MaximizeIcon key="fit" size={12} />].map((icon, i) => (
              <span key={i} className="flex size-[26px] items-center justify-center">
                {icon}
              </span>
            ))}
          </div>

          {/* the assistant's box, and the conversation over it */}
          <div className="absolute bottom-4 z-20 flex flex-col gap-2" style={{ left: s.panel ? 40 : 140, width: s.panel ? STAGE_W - PANEL_W - 96 : 720 }}>
            {s.asked && (
              <div className="menu-in flex max-h-[400px] flex-col rounded-[24px] bg-card pb-4 shadow-float">
                <div className="flex items-center gap-2 px-5 pt-3">
                  <SparkleIcon size={15} className="text-clay" />
                  <span className="mr-auto font-display text-[16px]">Assistant</span>
                  <span className="rounded-full bg-sand-100 px-2.5 py-0.5 text-[12px] text-sand-600">Pick documents</span>
                  <span className="flex size-7 items-center justify-center text-sand-500">✕</span>
                </div>
                <div className="flex flex-col gap-3 px-5 pt-3">
                  <p className="ml-auto max-w-[85%] rounded-2xl bg-sand-100 px-4 py-2 text-[14px] text-sand-800">{QUESTION}</p>
                  {s.steps && (
                    <div className="px-3 pt-1 pb-2">
                      <LangProvider lang="en">
                        <IngestProgress inline fileLabel="" steps={s.steps} />
                      </LangProvider>
                    </div>
                  )}
                  {s.answer > 0 && (
                    <div className="prose prose-sm ai-prose max-w-none prose-p:my-1.5 prose-ul:my-1.5">
                      <p className="si-t-fade">
                        Two reasons, each from a different document:
                      </p>
                      <ul>
                        {s.answer > 1 && (
                          <li className="si-t-fade">
                            <strong>Memory.</strong> A recurrent model squeezed the whole sentence into one fixed-length vector. Attention lets it look back at every word. <Cite />
                          </li>
                        )}
                        {s.answer > 2 && (
                          <li className="si-t-fade">
                            <strong>Speed.</strong> Recurrence reads one word after another. The Transformer reads them all at once, and trains in 3.5 days on eight GPUs. <Cite />
                          </li>
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="flex items-center gap-2 rounded-[30px] bg-card p-2 shadow-float">
              <span className="flex size-[46px] shrink-0 items-center justify-center text-clay">
                <SparkleIcon size={19} />
              </span>
              <span data-t="ask-box" className="min-w-0 flex-1 truncate px-1 py-3 text-[15px]">
                {s.field ? <span className="si-t-caret">{s.text}</span> : <span className="text-sand-500">{s.asked ? "Ask a follow-up" : "Search or ask"}</span>}
              </span>
              <span className="flex size-[46px] shrink-0 items-center justify-center text-sand-600">
                <MicIcon size={17} />
              </span>
              {s.steps ? (
                <span className="flex h-[46px] w-[92px] items-center justify-center gap-1.5 rounded-full bg-sand-100 text-[13px] font-semibold text-sand-700">
                  <StopIcon size={11} />
                  Stop
                </span>
              ) : (
                <span data-t="ask-send" className={`flex h-[46px] w-[92px] items-center justify-center rounded-full bg-clay text-[13px] font-semibold text-clay-fg${s.text ? "" : " opacity-40"}${s.pressed === "ask" ? " brightness-110" : ""}`}>
                  {s.text ? "Ask" : "Send"}
                </span>
              )}
            </div>
          </div>

          {s.panel && <LinksPanel row={s.row} accepted={s.accepted} pressed={s.pressed === "accept"} />}
        </div>
      </div>
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}

/** The passage the answer took a point from. */
function Cite() {
  return <span className="mx-0.5 inline-flex size-[18px] items-center justify-center rounded-full bg-clay-100 align-text-bottom text-[11px] font-semibold text-clay-800">¶</span>;
}

function MinusIcon() {
  return (
    <svg aria-hidden width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round">
      <path d="M5 12h14" />
    </svg>
  );
}

function HeadPill({ icon, count, children }: { icon: ReactNode; count: number; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-sand-100 px-3.5 py-[7px] text-[13px] leading-[19.5px] text-sand-700 shadow-soft">
      {icon}
      {children}
      <span className="rounded-full bg-card px-1.5 text-[11px] font-semibold tabular-nums">{count}</span>
    </span>
  );
}

function Key({ color, dotted = false, children }: { color: string; dotted?: boolean; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <svg aria-hidden width="30" height="8">
        <path d="M 2 4 H 28" stroke={color} strokeWidth={dotted ? 2.4 : 3} strokeLinecap="round" strokeDasharray={dotted ? "0.01 7" : undefined} />
      </svg>
      {children}
    </span>
  );
}

function CountPill({ x, y, lit = false, dim = false }: { x: number; y: number; lit?: boolean; dim?: boolean }) {
  return (
    <span
      className={`absolute z-[2] flex size-[19px] items-center justify-center rounded-full border border-dotted text-[10.5px] leading-none font-semibold ${lit ? "border-clay bg-clay text-clay-fg" : "border-clay-500 bg-paper text-clay-700"}`}
      style={{ left: x, top: y, transform: "translate(-50%, -50%)", opacity: dim ? 0.15 : 1 }}
    >
      1
    </span>
  );
}

function Node({ id, picked, dim, links }: { id: NodeId; picked: boolean; dim: boolean; links: number }) {
  const n = NODES[id];
  const count = links > 0 ? `${links} ${links === 1 ? "link" : "links"}` : "";
  if (id === "page")
    return (
      <div className="absolute flex items-center justify-center transition-opacity" style={{ left: n.x, top: n.y, width: 244, height: 145, opacity: dim ? 0.3 : 1 }}>
        <svg aria-hidden viewBox="0 0 244 134" className="absolute inset-0 overflow-visible drop-shadow-[0_3px_10px_rgba(60,40,20,0.14)]">
          <path d={CLOUD_PATH} fill="var(--card)" stroke="var(--sand-300)" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
        <span className="relative mt-9 flex w-[150px] flex-col items-center gap-0.5 text-center">
          <span className="text-[12.5px] leading-snug font-semibold">{n.name}</span>
          <span className="text-[11px] text-sand-500">{count}</span>
        </span>
      </div>
    );
  return (
    <div
      data-t={`node-${id}`}
      className={`absolute z-[1] flex flex-col gap-1.5 rounded-[18px] border-2 bg-card p-3.5 transition-[opacity,box-shadow,border-color] ${picked ? "border-clay shadow-float" : "border-transparent shadow-soft"}`}
      style={{ left: n.x, top: n.y, width: NODE_W, minHeight: 104, opacity: dim ? 0.3 : 1 }}
    >
      <span className="line-clamp-3 text-[14.5px] leading-snug font-semibold">{n.name}</span>
      <span className="mt-auto pt-1 text-[11.5px] text-sand-500">{count}</span>
    </div>
  );
}

function LinksPanel({ row, accepted, pressed }: { row: boolean; accepted: boolean; pressed: boolean }) {
  const card = "rounded-[18px] bg-card p-3 shadow-soft";
  const title = "text-[13px] leading-snug font-semibold";
  const dot = (color: string) => <span className="mr-1.5 inline-block size-2 rounded-full align-[1px]" style={{ background: color }} />;
  return (
    <div className="menu-in absolute top-1 right-4 bottom-4 z-30 overflow-hidden rounded-[28px] bg-sand-100" style={{ width: PANEL_W, height: STAGE_H - 86 }}>
      <div className="flex flex-col gap-3 p-4" style={{ transform: row ? "translateY(-212px)" : undefined, transition: "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)" }}>
        <div className="flex items-start gap-2 px-1">
          <span className="min-w-0 flex-1 font-display text-[19px] leading-tight">{PAPER}</span>
          <span data-t="panel-close" className="flex size-7 items-center justify-center rounded-full bg-card text-sand-600 shadow-soft">
            ✕
          </span>
        </div>
        <span className="ml-1 flex w-fit items-center gap-1 rounded-full bg-card px-3 py-1 text-[12px] font-semibold text-sand-700 shadow-soft">
          <PlusIcon size={12} />
          Link
        </span>
        <div className="flex flex-col gap-2">
          <PanelHead count={accepted ? 4 : 3}>Links</PanelHead>
          {LINKS.map((l) => (
            <div key={l} className={card}>
              <span className={title}>
                {dot("var(--kind-link)")}
                {l}
              </span>
            </div>
          ))}
          <div className={card}>
            <span className={title}>
              {dot("var(--clay-600)")}
              {AI_LINK}
            </span>
          </div>
          {accepted && (
            <div className={`${card} si-t-rise`}>
              <span className={title}>
                {dot("var(--clay-600)")}
                {PROPOSED}
              </span>
            </div>
          )}
        </div>
        {!accepted && (
          <div className="flex flex-col gap-2">
            <PanelHead count={1} dotted>
              Recommended
            </PanelHead>
            <div className={card}>
              {row ? (
                <div className="flex flex-col gap-2">
                  <span className="rounded-2xl bg-sand-100 px-3 py-1.5 text-[13px] leading-snug">{PROPOSED}</span>
                  <End doc="Layer Normalization" before="One way to reduce the training time is to " quote="normalize the activities of the neurons" after="." />
                  <End doc={PAPER} before="The encoder is composed of a stack of N = 6 identical layers. " quote="Each layer has two sub-layers." after=" The first is a multi-head self-attention mechanism." />
                  <span className="mt-0.5 flex justify-end gap-2 text-[12px] font-semibold">
                    <span data-t="accept" className={`rounded-full bg-sage-600 px-3 py-1 text-sage-fg${pressed ? " brightness-110" : ""}`}>
                      Accept
                    </span>
                    <span className="rounded-full bg-card px-3 py-1 text-sand-700 shadow-soft">Dismiss</span>
                  </span>
                </div>
              ) : (
                <span data-t="proposed" className={`block ${title}`}>
                  {PROPOSED}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function PanelHead({ count, dotted = false, children }: { count: number; dotted?: boolean; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 px-1 pt-1 font-display text-[12.5px] text-sand-800">
      <svg aria-hidden width="26" height="8">
        <path d="M 2 4 H 24" stroke={dotted ? "var(--clay-500)" : "var(--kind-link)"} strokeWidth={dotted ? 2.4 : 3} strokeLinecap="round" strokeDasharray={dotted ? "0.01 7" : undefined} />
      </svg>
      {children}
      <span className="text-[12px] text-sand-500">{count}</span>
    </span>
  );
}

/** One end of an open link: the document and the passage. */
function End({ doc, before, quote, after }: { doc: string; before: string; quote: string; after: string }) {
  return (
    <div className="link-end-card" style={{ ["--end" as string]: "var(--clay-600)" }}>
      <span className="flex items-center">
        <span className="link-end-label">
          <PageIcon size={11} />
          Document
        </span>
        <span className="ml-auto rounded-full bg-card px-2.5 py-0.5 text-[11px] font-semibold text-sand-700 shadow-soft">Open</span>
      </span>
      <span className="text-[12px] leading-snug font-semibold">{doc}</span>
      <p className="text-[12.5px] leading-relaxed text-sand-700">
        {before}
        <mark className="link-detail-quote">{quote}</mark>
        {after}
      </p>
    </div>
  );
}
