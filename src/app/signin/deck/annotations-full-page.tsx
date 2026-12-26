"use client";

import { useReducer, useRef } from "react";
import { ChevronDownIcon, LocateIcon, MoreIcon, PinIcon, ReplyIcon, SearchIcon } from "@/components/icons";
import { BackPill, KIND_NAME, KindIcon, kindVar, OTHER_PAPER, PAPER, PROJECT, type TrayAnnotation } from "./app";
import { PAPER_ANNOTATIONS } from "./overview";
import { TourCursor, TourStage, useTour, type Director } from "./tour";

// The Annotations full page screen of the tour: every annotation of the
// project as a tile, in a box per document. A press on a tile opens the
// annotation, and the search box keeps the tiles that hold the words typed.

const OTHER: TrayAnnotation[] = [
  { id: "o1", kind: "explain", text: "The fixed-length bottleneck" },
  { id: "o2", kind: "highlight", hue: "#a78bfa", text: "automatically soft-search for parts of a source sentence" },
  { id: "o3", kind: "comment", text: "Same idea as attention, three years earlier." },
];
const BOXES = [
  { name: PAPER, items: PAPER_ANNOTATIONS as TrayAnnotation[] },
  { name: OTHER_PAPER, items: OTHER },
];
const QUERY = "attention";
const OPEN = "explain";

type State = { open: boolean; field: boolean; query: string };
const FIRST: State = { open: false, field: false, query: "" };
const LAST: State = { ...FIRST, query: QUERY };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const styleOf = (a: TrayAnnotation) => ({ ["--kind" as string]: kindVar(a.kind, a.hue) });

export function AnnotationsFullPageFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(1300);
    await d.press(`tile-${OPEN}`);
    set({ open: true });
    await d.sleep(2300);
    // A press beside the card closes it.
    await d.press("beside");
    set({ open: false });
    await d.sleep(500);
    await d.press("search", { ax: 0.12 }, () => set({ field: true }));
    await d.type(QUERY, (query) => set({ query }), 90);
    await d.sleep(2400);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const boxes = BOXES.map((b) => ({ ...b, items: b.items.filter((a) => a.text.toLowerCase().includes(s.query)) })).filter((b) => b.items.length > 0);
  const count = boxes.reduce((n, b) => n + b.items.length, 0);
  const opened = PAPER_ANNOTATIONS.find((a) => a.id === OPEN);

  return (
    <TourStage stageRef={stage} label="Annotations full page">
      <div className="absolute inset-0 px-6 pt-[26px]">
        <div className="flex items-center gap-4">
          <BackPill />
          <span className="text-[13px] text-sand-600">{PROJECT}</span>
        </div>
        <div className="mt-5 flex items-center gap-4">
          <span className="font-display text-[38px] leading-[1.2]">Annotations</span>
          <span className="text-[13px] text-sand-600">{count}</span>
        </div>
        <div data-t="search" className={`mt-4 flex items-center gap-3 rounded-full bg-card px-5 py-3 text-[15px] shadow-soft${s.field ? " outline-2 outline-clay" : ""}`}>
          <SearchIcon size={17} className="text-sand-600" />
          {s.field || s.query ? <span className={s.field ? "si-t-caret" : ""}>{s.query}</span> : <span className="text-sand-500">Search annotations</span>}
        </div>
        <div className="flex items-start gap-5 pt-[22px]">
          {boxes.map((b) => (
            <div key={b.name} className="flex min-w-0 flex-1 flex-col gap-3 rounded-[28px] bg-sand-100 p-4">
              <div className="flex items-center gap-2 px-1">
                <span className="min-w-0 font-display text-[19px] leading-[1.4]">{b.name}</span>
                <span className="text-[12.5px] text-sand-600">{b.items.length}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {b.items.map((a) => (
                  <div key={a.id} data-t={`tile-${a.id}`} className="kind-box flex min-h-[104px] flex-col gap-1.5 !rounded-[18px] p-3 shadow-soft" style={styleOf(a)}>
                    <span className="kind-box-name">
                      <KindIcon kind={a.kind} hue={a.hue} />
                      {KIND_NAME[a.kind]}
                      <span className="ml-auto text-sand-500">
                        <PinIcon size={13} />
                      </span>
                    </span>
                    <span className="line-clamp-3 text-[12.5px] leading-normal text-sand-900">{a.text}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {s.open && opened && (
        <div className="si-t-fade absolute inset-0 z-50 flex justify-center bg-black/25 pt-[120px]">
          <span data-t="beside" className="absolute bottom-24 left-1/2 size-8" />
          <div className="pop-in h-fit w-[560px]">
            <div className="kind-box shadow-float" style={styleOf(opened)}>
              <div className="kind-box-head">
                <span className="flex size-[18px] items-center justify-center text-sand-500">
                  <ChevronDownIcon size={11} />
                </span>
                <span className="kind-box-name">
                  <KindIcon kind="explain" />
                  {KIND_NAME.explain}
                </span>
                <span className="ml-auto flex items-center gap-2 text-sand-500">
                  <span className="kind-box-quote">
                    <LocateIcon size={13} />
                  </span>
                  <PinIcon size={13} />
                  <MoreIcon size={14} />
                </span>
              </div>
              <div className="kind-box-body text-[13px]">
                <div className="prose prose-sm ai-prose max-w-none prose-p:my-1.5 prose-ul:my-1.5">
                  <p>
                    <strong>Recurrent networks</strong> read a sequence one step at a time and carry a memory forward.
                  </p>
                  <ul>
                    <li>Every step waits for the one before it.</li>
                    <li>Long sentences train slowly.</li>
                  </ul>
                </div>
                <span className="mt-1.5 flex w-fit items-center gap-1.5 rounded-full border border-sand-300 bg-card px-3 py-1 text-[12.5px] font-semibold text-sand-800">
                  <ReplyIcon size={13} />
                  Reply
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}
