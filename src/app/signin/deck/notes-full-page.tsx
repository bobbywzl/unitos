"use client";

import { useReducer, useRef, type ReactNode } from "react";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, LocateIcon, MicIcon, PinIcon, PlusIcon, ReplyIcon } from "@/components/icons";
import { PersonBadge } from "@/components/collab/person-badge";
import { ThinkingIndicator } from "@/components/thinking";
import { BackPill, ExpandAllIcon, MAYA, OTHER_PAPER, PAPER, PROJECT } from "./app";
import { TourCursor, TourStage, useTour, type Director } from "./tour";

// The Notes full page screen of the tour: the project's notes as sticky
// notes in their sections' boxes. The cursor picks two, presses Compare, and
// they stand side by side; back on the page, Merge with AI makes the two one
// note, and the Undo pill can take it back.

type Note = { id: string; title: string; body: ReactNode; quote?: { text: string; doc: string }; quotes?: number };
const REPLACE: Note = {
  id: "replace",
  title: "Attention replaces recurrence",
  body: <p>The model drops recurrence and convolutions. Attention alone carries the sequence.</p>,
  quote: { text: "dispensing with recurrence and convolutions entirely", doc: PAPER },
};
const FASTER: Note = {
  id: "faster",
  title: "It trains faster",
  body: (
    <ul>
      <li>3.5 days on eight GPUs</li>
      <li>41.8 BLEU on English-to-French</li>
    </ul>
  ),
  quote: { text: "after training for 3.5 days on eight GPUs", doc: PAPER },
};
const BOTTLENECK: Note = {
  id: "bottleneck",
  title: "The bottleneck attention fixed",
  body: <p>One fixed-length vector held the whole sentence.</p>,
  quote: { text: "the use of a fixed-length vector is a bottleneck", doc: OTHER_PAPER },
};
const MERGED: Note = {
  id: "merged",
  title: "No recurrence, faster training",
  body: (
    <ul>
      <li>Attention alone carries the sequence</li>
      <li>So it trains in 3.5 days on eight GPUs</li>
    </ul>
  ),
  quotes: 2,
};
const ESSAY: Note[] = [
  { id: "thesis", title: "Thesis", body: <p>Attention began as a help for recurrent models. The Transformer made it the whole model.</p> },
  { id: "check", title: "To check", body: <p>BLEU against the RNN baseline.</p> },
];

type State = { picked: string[]; compare: boolean; pressed: string | null; merge: "running" | "done" | null };
const FIRST: State = { picked: [], compare: false, pressed: null, merge: null };
const LAST: State = { ...FIRST, merge: "done" };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const prose = "prose prose-sm max-w-none prose-p:my-1.5 prose-ul:my-1.5";

export function NotesFullPageFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(900);
    await d.press("pick-replace", {}, () => set({ picked: ["replace"] }));
    await d.press("pick-faster", {}, () => set({ picked: ["replace", "faster"] }));
    await d.sleep(450);
    await d.press("compare", {}, () => set({ pressed: "compare" }));
    set({ compare: true, pressed: null });
    await d.sleep(2300);
    await d.press("compare-close");
    set({ compare: false });
    await d.drawn();
    await d.sleep(500);
    await d.press("merge", {}, () => set({ pressed: "merge" }));
    set({ pressed: null, picked: [], merge: "running" });
    await d.sleep(1500);
    set({ merge: "done" });
    await d.sleep(2400);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  const claims = s.merge === "done" ? [MERGED, BOTTLENECK] : s.merge === "running" ? [REPLACE, BOTTLENECK] : [REPLACE, FASTER, BOTTLENECK];

  return (
    <TourStage stageRef={stage} label="Notes full page">
      <div className="absolute inset-0 px-6 pt-[26px]">
        <div className="flex">
          <BackPill />
        </div>
        <p className="mt-6 font-display text-[38px] leading-[1.2]">{PROJECT}</p>
        <div className="mt-3 flex items-center gap-2">
          <span className="w-[288px] rounded-full bg-card px-4 py-2 text-[13px] text-sand-500 shadow-soft">Search notes</span>
          <span className="flex size-8 items-center justify-center rounded-full bg-card text-sand-700 shadow-soft">
            <ExpandAllIcon />
          </span>
        </div>
        <Section name="Key claims" count={claims.length}>
          {claims.map((n) => (
            <Tile key={n.id} note={n} picked={s.picked.includes(n.id)} merging={s.merge === "running" && n.id === "replace"} fresh={n.id === "merged"} />
          ))}
        </Section>
        <Section name="For the essay" count={ESSAY.length}>
          {ESSAY.map((n) => (
            <Tile key={n.id} note={n} />
          ))}
        </Section>
      </div>

      {s.picked.length === 2 && !s.compare && (
        <div className="menu-in absolute inset-x-0 bottom-6 z-[55] mx-auto flex w-fit items-center gap-3 rounded-full bg-card px-5 py-2.5 whitespace-nowrap shadow-float">
          <span className="text-[13px] text-sand-600">2 selected</span>
          <span data-t="compare" className={`rounded-full bg-clay px-3.5 py-1 text-xs font-semibold text-clay-fg${s.pressed === "compare" ? " brightness-110" : ""}`}>
            Compare
          </span>
          <span data-t="merge" className={`rounded-full bg-sage-600 px-3.5 py-1 text-xs font-semibold text-sage-fg${s.pressed === "merge" ? " brightness-110" : ""}`}>
            Merge with AI
          </span>
          <span className="rounded-full border border-line px-3 py-1 text-xs text-sand-700">Merge</span>
          <span className="rounded-full border border-line px-3 py-1 text-xs text-sand-700">Pin</span>
          <span className="rounded-full border border-line px-3 py-1 text-xs text-red-500">Delete</span>
          <span className="text-sand-500">✕</span>
        </div>
      )}
      {s.merge === "done" && (
        <div className="menu-in absolute inset-x-0 bottom-6 z-[55] mx-auto flex w-fit items-center gap-3 rounded-full bg-card px-5 py-2.5 whitespace-nowrap shadow-float">
          <span className="text-[13px] text-sand-600">2 notes merged into one</span>
          <span className="rounded-full bg-clay px-3.5 py-1 text-xs font-semibold text-clay-fg">Undo</span>
          <span className="text-sand-500">✕</span>
        </div>
      )}

      {s.compare && (
        <div className="content-in absolute inset-0 z-[60] flex flex-col bg-paper">
          <div className="flex items-center gap-3 border-b border-line px-5 py-3">
            <span data-t="compare-close" className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-sand-600">
              <ChevronLeftIcon size={14} />
              Notes
            </span>
            <span className="font-display text-[18px]">Compare · 2 notes</span>
            <span className="ml-auto flex rounded-full bg-sand-200 p-0.5 text-xs font-semibold">
              <span className="rounded-full bg-card px-3 py-1 text-clay-800 shadow-soft">Side by side</span>
              <span className="px-3 py-1 text-sand-600">Stacked</span>
            </span>
            <span className="flex w-48 items-center justify-between rounded-full border border-line bg-card px-3 py-1.5 text-xs text-sand-700">
              Add note…
              <ChevronDownIcon size={11} />
            </span>
          </div>
          <div className="flex min-h-0 flex-1 gap-4 p-5">
            {[REPLACE, FASTER].map((n) => (
              <div key={n.id} className="flex min-w-0 flex-1 flex-col rounded-2xl bg-card shadow-soft">
                <div className="flex items-center border-b border-line px-4 py-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
                  Key claims
                  <span className="ml-auto flex size-6 items-center justify-center text-sand-500">✕</span>
                </div>
                <div className="p-5">
                  <div className="flex justify-end gap-3 text-sand-700">
                    <LocateIcon size={16} />
                    <PinIcon size={16} />
                  </div>
                  <p className="note-title mt-1">{n.title}</p>
                  <div className={prose}>
                    {n.body}
                    <Quote note={n} />
                  </div>
                  <span className="mt-2 flex items-center gap-1.5 text-[11px] text-sand-600">
                    <PersonBadge person={MAYA} size={14} />
                    {MAYA.name}
                  </span>
                  <span className="mt-1.5 flex w-fit items-center gap-1.5 rounded-full border border-sand-300 bg-card px-3 py-1 text-[12.5px] font-semibold text-sand-800">
                    <ReplyIcon size={13} />
                    Reply
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}

function Quote({ note }: { note: Note }) {
  if (!note.quote) return null;
  return (
    <blockquote className="note-quote-linked">
      <p>{note.quote.text}</p>
      <span className="note-quote-source">
        <AnchorIcon />
        <span className="truncate">{note.quote.doc}</span>
      </span>
    </blockquote>
  );
}

function AnchorIcon() {
  return (
    <svg aria-hidden width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22V8M5 12H2a10 10 0 0 0 20 0h-3" />
      <circle cx="12" cy="5" r="3" />
    </svg>
  );
}

function Section({ name, count, children }: { name: string; count: number; children: ReactNode }) {
  return (
    <div className="mt-5 flex h-[288px] flex-col gap-2.5 rounded-[28px] bg-sand-100 p-5">
      <div className="flex items-center gap-2.5">
        <span className="grid grid-cols-2 gap-[3px] text-sand-500">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="size-[3px] rounded-full bg-current" />
          ))}
        </span>
        <span className="font-display text-[22px] leading-[1.3]">{name}</span>
        <span className="text-[13px] text-sand-600">{count}</span>
        <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-[12.5px] leading-[18px] font-semibold text-sand-700 shadow-soft">
          <PlusIcon size={15} />
          Note
        </span>
        <span className="inline-flex items-center rounded-full bg-clay-100 px-2.5 py-1.5 text-clay-800">
          <MicIcon size={13} />
        </span>
      </div>
      <div className="note-sticky flex gap-3">{children}</div>
    </div>
  );
}

function Tile({ note, picked = false, merging = false, fresh = false }: { note: Note; picked?: boolean; merging?: boolean; fresh?: boolean }) {
  return (
    <div className={`note-tile flex w-[204px] flex-col overflow-hidden p-3.5 shadow-soft${picked ? " outline-2 outline-clay-300" : ""}${fresh ? " si-t-rise" : ""}`}>
      <div className="flex h-[18px] items-center justify-end gap-1.5">
        {merging ? (
          <ThinkingIndicator label="Merging with AI…" className="mr-auto text-[11px]" />
        ) : (
          <>
            <span className="flex size-6 items-center justify-center text-sand-500">
              <PinIcon size={13} />
            </span>
            <span
              data-t={`pick-${note.id}`}
              className={`flex size-[18px] items-center justify-center rounded-full border ${picked ? "border-clay bg-clay text-clay-fg" : "border-sand-400 bg-card text-transparent opacity-60"}`}
            >
              <CheckIcon size={10} />
            </span>
          </>
        )}
      </div>
      <p className="note-title mt-2 shrink-0">{note.title}</p>
      <div className={`note-tile-body mt-1 min-h-0 flex-1 overflow-hidden${note.quote ? " note-tile-cut" : ""}`} style={{ opacity: merging ? 0.45 : 1 }}>
        <div className={prose}>
          {note.body}
          <Quote note={note} />
        </div>
      </div>
      {(note.quote || note.quotes) && (
        <span className="mt-2 flex items-center gap-1 text-[11px] leading-none text-sand-500">
          <AnchorIcon />
          {note.quotes ?? 1}
        </span>
      )}
    </div>
  );
}
