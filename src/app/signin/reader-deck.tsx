"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { AnnotationsFullPageFrame } from "./deck/annotations-full-page";
import { CollaborationFrame } from "./deck/collaboration";
import { GraphFrame } from "./deck/graph";
import { ImportFrame } from "./deck/import";
import { NotesFullPageFrame } from "./deck/notes-full-page";
import { NotesInReaderFrame } from "./deck/notes-in-reader";
import { OverviewFrame } from "./deck/overview";
import { ReaderFrame } from "./deck/reader";
import { STAGE_H, STAGE_W } from "./deck/tour";

// The reader deck (signin/page.tsx): the tour. Eight screens of the app, one
// work session in order: import a PDF, read it with the AI tools, zoom out
// to every annotation, write notes, compare notes on the notes full page,
// sort annotations on the annotations full page, the graph, collaboration.
// The tour plays by itself: a screen tells the deck when its story has
// ended and the next screen takes its place; after the last, the first.
// Tabs above name the screens and jump to one; the round buttons step.
//
// Every screen is drawn at one fixed size (STAGE_W by STAGE_H) and the deck
// scales it to the column, so the layout a cursor was aimed at is the
// layout at every width. Four screens run a script (deck/tour.tsx); four
// are looping CSS demos, mounted fresh each time they show and left after
// one loop. The tour holds while the beta notice is open, while the deck is
// out of view, and while the tab is hidden. With reduced motion nothing
// moves by itself: each screen shows its last state and the tabs and the
// buttons still work.

type Tour = ComponentType<{ active: boolean; onDone: () => void }>;
type Screen = { tour: Tour } | { loop: ComponentType; ms: number };

const SCREENS: Screen[] = [
  { tour: ImportFrame },
  { tour: ReaderFrame },
  { tour: OverviewFrame },
  { loop: NotesInReaderFrame, ms: 12000 },
  { loop: NotesFullPageFrame, ms: 12000 },
  { tour: AnnotationsFullPageFrame },
  { loop: GraphFrame, ms: 12000 },
  { loop: CollaborationFrame, ms: 11000 },
];

/** The beta notice (signin/beta-notice.tsx) marks the document while it is open and sends this event when that changes. */
const NOTICE_EVENT = "unitos-beta-notice";
const noticeOpen = () => document.documentElement.dataset.betaNotice === "open";

/** A looping demo, shown for one loop. */
function LoopScreen({ Frame, ms, active, onDone }: { Frame: ComponentType; ms: number; active: boolean; onDone: () => void }) {
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (!active || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setTimeout(() => done.current(), ms);
    return () => clearTimeout(id);
  }, [active, ms]);
  return (
    <div style={{ display: "flex", width: STAGE_W, height: STAGE_H }}>
      <Frame />
    </div>
  );
}

export function ReaderDeck({
  tabs,
  captions,
  prevLabel,
  nextLabel,
}: {
  tabs: string[];
  captions: string[];
  prevLabel: string;
  nextLabel: string;
}) {
  const view = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  // Counts the times the tour took up again, so a looping demo starts from its first frame.
  const [run, setRun] = useState(0);
  const [playing, setPlaying] = useState(false);

  // The stage's scale: the view's width over the stage's.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const fit = () => el.style.setProperty("--deck-k", String(el.clientWidth / STAGE_W));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The tour plays while the deck is in view, the tab shows, and the beta notice is closed.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    let inView = false;
    let was = false;
    const update = () => {
      const now = inView && !document.hidden && !noticeOpen();
      if (now === was) return;
      was = now;
      if (now) setRun((n) => n + 1);
      setPlaying(now);
    };
    const io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        update();
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    document.addEventListener("visibilitychange", update);
    window.addEventListener(NOTICE_EVENT, update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener(NOTICE_EVENT, update);
    };
  }, []);

  const go = useCallback((i: number) => {
    setSlide(((i % SCREENS.length) + SCREENS.length) % SCREENS.length);
  }, []);
  const next = useCallback(() => setSlide((n) => (n + 1) % SCREENS.length), []);

  const screen = SCREENS[slide];

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist">
        {tabs.map((label, i) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={i === slide}
            onClick={() => go(i)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
              i === slide ? "bg-clay/[0.18] text-[#f3c9a8] ring-1 ring-clay/50" : "text-sand-600 hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="rounded-3xl bg-gradient-to-b from-clay/35 via-white/10 to-transparent p-px shadow-[0_0_80px_-30px_rgba(217,138,82,0.45)]">
        <div className="rounded-[23px] bg-[rgba(28,23,18,0.9)] p-3.5 backdrop-blur-xl">
          <div ref={view} className="si-deck-view" aria-hidden>
            <div key={`${slide}-${"loop" in screen ? run : 0}`} className="si-deck-scale" style={{ width: STAGE_W, height: STAGE_H }}>
              {"tour" in screen ? (
                <screen.tour active={playing} onDone={next} />
              ) : (
                <LoopScreen Frame={screen.loop} ms={screen.ms} active={playing} onDone={next} />
              )}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2.5">
            <p className="min-w-0 flex-1 text-[13px] leading-normal text-sand-600 text-pretty">{captions[slide]}</p>
            <button
              type="button"
              onClick={() => go(slide - 1)}
              aria-label={prevLabel}
              className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-ink hover:bg-white/[0.18]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => go(slide + 1)}
              aria-label={nextLabel}
              className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-clay text-[#1d1610] hover:brightness-110"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
