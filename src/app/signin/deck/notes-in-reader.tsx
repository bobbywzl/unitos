"use client";

import { useReducer, useRef } from "react";
import { ChevronDownIcon, MicIcon, PlusIcon, RedoIcon, SparkleIcon, UndoIcon } from "@/components/icons";
import { AppHeader, HEADER_H, NotesTray, Toolbar, Workspace, type TraySection } from "./app";
import { PaperArticle, PASSAGES, wordsOf, type PassageId, type Selection } from "./paper";
import { TourCursor, TourStage, useTour, type Director } from "./tour";

// The Notes screen of the tour: a selection, Add to notes, a section, and
// the new note opens in a floating card over the article with the passage in
// it as a quote. The cursor writes the title and a line, and Back to the
// tray puts the note in its section.

type Phase = "tray" | "float" | "filed";
type State = { phase: Phase; selection: Selection | null; toolbar: number | null; picker: boolean; pressed: string | null; title: string; line: string; field: "title" | "line" | null; saved: boolean };
const FIRST: State = { phase: "tray", selection: null, toolbar: null, picker: false, pressed: null, title: "", line: "", field: null, saved: false };
const TITLE = "It trains faster";
const LINE = "A small fraction of what the older models cost.";
const LAST: State = { ...FIRST, phase: "filed", title: TITLE, line: LINE };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const BASE: PassageId[] = ["highlight", "link", "simplify", "comment", "highlight2", "explain", "assistant"];
const SCROLL = 478;
const ID: PassageId = "quote";

const SECTIONS: TraySection[] = [
  {
    name: "Key claims",
    notes: [
      { id: "replace", title: "Attention replaces recurrence" },
      { id: "bottleneck", title: "The bottleneck attention fixed" },
    ],
  },
  { name: "For the essay", notes: [{ id: "thesis", title: "Thesis" }, { id: "check", title: "To check" }] },
];
const FILED: TraySection[] = [{ name: "Key claims", notes: [...SECTIONS[0].notes, { id: "faster", title: TITLE, fresh: true }] }, SECTIONS[1]];

const pickerHead = "px-2.5 pt-1.5 pb-0.5 text-[10px] font-bold tracking-[0.08em] text-sand-500 uppercase";
const pickerRow = "truncate rounded-full px-2.5 py-[5px] text-[12px] leading-[18px]";

export function NotesInReaderFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(600);
    const words = wordsOf(ID);
    set({ selection: { id: ID, n: 0 } });
    await d.drawn();
    await d.move(`${ID}-0`, { ax: 0, ay: 0.55 });
    await d.sleep(140);
    d.hold(true);
    const boxes = words.map((_, i) => d.box(`${ID}-${i}`));
    let shown = 0;
    await d.move(`${ID}-${words.length - 1}`, { ax: 0.94, ay: 0.55, ms: 900 }, (p) => {
      let n = 0;
      boxes.forEach((b, i) => {
        if (b && (b.bottom <= p.y || (b.top <= p.y && b.left < p.x))) n = i + 1;
      });
      if (n !== shown) {
        shown = n;
        set({ selection: { id: ID, n } });
      }
    });
    d.hold(false);
    const end = d.box(`${ID}-${words.length - 1}`);
    set({ selection: { id: ID, n: words.length }, toolbar: (end?.bottom ?? 260) - HEADER_H + 8 });
    await d.drawn();
    await d.sleep(450);

    await d.press("tool-add", { ax: 0.4 }, () => set({ pressed: "add" }));
    set({ picker: true, pressed: null });
    await d.drawn();
    await d.sleep(450);
    await d.press("pick-section", { ax: 0.3 }, () => set({ pressed: "section" }));
    set({ phase: "float", selection: null, toolbar: null, picker: false, pressed: null });
    await d.drawn();
    await d.sleep(600);

    await d.press("title", { ax: 0.15 }, () => set({ field: "title" }));
    await d.type(TITLE, (title) => set({ title }), 42);
    await d.sleep(150);
    await d.press("line", { ax: 0.2 }, () => set({ field: "line" }));
    await d.type(LINE, (line) => set({ line }), 30);
    set({ field: null, saved: true });
    await d.sleep(500);
    await d.press("to-tray");
    set({ phase: "filed" });
    await d.sleep(500);
    await d.move("note-faster", { ax: 0.4 });
    await d.sleep(1500);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const floating = s.phase === "float";
  const marks: PassageId[] = s.phase === "tray" ? BASE : [...BASE, "quote"];

  return (
    <TourStage stageRef={stage} label="Notes">
      <Workspace header={<AppHeader saved={s.saved && floating} />} tab={floating ? null : "notes"} tray={!floating && <NotesTray sections={s.phase === "filed" ? FILED : SECTIONS} />}>
        <PaperArticle marks={marks} selection={s.selection} scroll={SCROLL} left={floating ? 44 : 0} width={596} />
        {s.toolbar !== null && (
          <Toolbar
            top={s.toolbar}
            left={250}
            pressed={s.pressed}
            only={s.picker}
            under={
              s.picker
                ? {
                    row: "add",
                    node: (
                      <span className="si-t-fade flex flex-col gap-0.5">
                        <span className="rounded-full bg-sand-100 px-2.5 py-1.5 text-[12px] leading-[18px] text-sand-500">Write the note (optional)</span>
                        <span className={pickerHead}>New note in</span>
                        <span data-t="pick-section" className={`${pickerRow} ${s.pressed === "section" ? "bg-clay-100 text-clay-800" : "text-sand-700"}`}>
                          Key claims
                        </span>
                        <span className={`${pickerRow} text-sand-700`}>For the essay</span>
                        <span className={`${pickerRow} flex items-center gap-1.5 text-sand-600`}>
                          <PlusIcon size={11} />
                          New section…
                        </span>
                        <span className={pickerHead}>Which note?</span>
                        <span className="rounded-full bg-sand-100 px-3 py-1.5 text-[12.5px] leading-[18px] text-sand-500">Search notes</span>
                      </span>
                    ),
                  }
                : undefined
            }
          />
        )}
        {floating && (
          <div className="pop-in absolute top-[215px] left-[250px] z-[21] flex w-[460px] flex-col rounded-[20px] border border-line bg-card p-3 shadow-float">
            <div className="flex min-h-5 justify-end text-[11px] text-sand-500">{s.saved ? <span>Saved</span> : null}</div>
            <NoteTools />
            <span data-t="title" className="note-title mt-1.5 min-h-5">
              {s.title ? <span className={s.field === "title" ? "si-t-caret" : ""}>{s.title}</span> : <span className="font-medium text-sand-500">Title</span>}
            </span>
            <div className="prose prose-sm max-w-none prose-p:my-1.5">
              <blockquote>
                <p>{PASSAGES[ID].text}</p>
              </blockquote>
              <p data-t="line" className="min-h-6">
                <span className={s.field === "line" ? "si-t-caret" : ""}>{s.line}</span>
              </p>
            </div>
            <span data-t="to-tray" className="ml-auto rounded-full px-2.5 py-1 text-xs text-sand-600">
              Back to the tray
            </span>
            <div className="mt-1 flex items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--kind-assistant)_28%,transparent)] bg-card px-3 py-2 shadow-soft">
              <SparkleIcon size={16} className="text-clay" />
              <span className="flex-1 text-[13.5px] text-sand-500">Describe any changes you want to make…</span>
              <MicIcon size={14} className="text-sand-600" />
              <span className="rounded-full bg-clay px-3 py-1.5 text-[11px] font-semibold text-clay-fg opacity-40">Send</span>
            </div>
          </div>
        )}
      </Workspace>
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}

/** The note editor's tool row. */
function NoteTools() {
  const cell = "px-2 py-0.5 text-[11.5px] font-semibold text-sand-700";
  const bar = <span className="mx-1 h-4 w-px bg-line" />;
  return (
    <div className="flex items-center gap-0.5">
      <span className="px-2 text-sand-400">
        <UndoIcon size={13} />
      </span>
      <span className="px-2 text-sand-400">
        <RedoIcon size={13} />
      </span>
      {bar}
      <span className={`${cell} flex items-center gap-1`}>
        ¶<ChevronDownIcon size={9} />
      </span>
      {bar}
      <span className={`${cell} font-bold`}>B</span>
      <span className={`${cell} italic`}>I</span>
      <span className={`${cell} underline`}>U</span>
      <span className="mx-2 size-[13px] rounded-full" style={{ background: `conic-gradient(var(--clay-500), var(--sage-600), #d9a54a, #a78bfa)` }} />
      {bar}
      <MicIcon size={13} className="mx-1 text-sand-600" />
    </div>
  );
}
