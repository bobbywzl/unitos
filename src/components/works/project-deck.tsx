"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useT } from "@/components/lang-provider";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";

// The deck (SPEC.md §6): the projects as one row of covers that slides
// sideways, the way Cover Flow slid album covers. The cover at the middle
// faces the reader; the covers beside it turn away and stand behind it, so
// about three read at once. A two-finger swipe on a trackpad, a swipe on a
// touch screen, ← and →, and the two arrows slide it; the row stops with one
// cover at the middle. A press on one of the three covers in view opens the
// project; a press on a cover farther out brings it to the middle. With three
// projects or more the row opens on the second cover, so three show at once
// and the project last worked on is the first of them.
//
// The row is a native scroller with scroll snap, so the slide has the
// system's own momentum. Each cover's turn is set from its distance to the
// middle on every scroll frame: no transition runs behind the finger.
//
// The deck fills the first screen: the row runs from the window's left edge
// to its right edge, and a cover is as tall as the room from the row's top to
// the window's foot (`.project-deck`, globals.css). The first deck measures
// where its row starts (`--deck-top`) and stands at least that room tall, so
// what follows it on the page starts under the first screen.

/** How far a cover beside the middle turns, and how much smaller it stands. */
const TURN_DEG = 30;
const SIDE_SCALE = 0.88;
/** From one cover to the next, in covers: the covers overlap a little (DECK_COVER, works-shelf.tsx). */
const STEP = 0.88;
/** A cover two or more steps away fades to this. */
const FAR_OPACITY = 0.55;

export function ProjectDeck({
  children,
  label,
  fill = false,
}: {
  children: React.ReactNode;
  label: string;
  /** The page's first deck: it measures the room and fills the first screen. */
  fill?: boolean;
}) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLUListElement>(null);
  const frame = useRef(0);

  const covers = () => Array.from(rowRef.current?.children ?? []) as HTMLElement[];

  /** Each cover's distance to the middle, in covers: 0 at the middle. */
  const distances = useCallback(() => {
    const row = rowRef.current;
    if (!row) return [];
    const middle = row.scrollLeft + row.clientWidth / 2;
    return covers().map((el) => (el.offsetLeft + el.offsetWidth / 2 - middle) / (el.offsetWidth || 1));
  }, []);

  const draw = useCallback(() => {
    frame.current = 0;
    const ds = distances();
    covers().forEach((el, i) => {
      const d = ds[i];
      const near = Math.max(-1, Math.min(1, d));
      const away = Math.min(1, Math.abs(d));
      // The turn is whole at the neighbor's place and stays whole past it.
      const turn = Math.max(-1, Math.min(1, d / STEP));
      // The eye stands four covers away, so a cover of any size turns the same.
      el.style.transform = `perspective(${Math.round((el.offsetWidth || 270) * 4.1)}px) translateX(${-near * 4}%) rotateY(${-turn * TURN_DEG}deg) scale(${1 - (1 - SIDE_SCALE) * Math.min(1, Math.abs(d) / STEP)})`;
      el.style.zIndex = String(1000 - Math.round(Math.abs(d) * 100));
      el.style.opacity = String(1 - (1 - FAR_OPACITY) * Math.max(0, Math.min(1, Math.abs(d) / STEP - 1)));
      // The middle cover and the one on each side of it open on a press.
      el.toggleAttribute("data-deck-near", Math.abs(d) < STEP * 1.5);
      el.toggleAttribute("data-deck-middle", away < STEP / 2);
    });
  }, [distances]);

  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  }, [draw]);

  /** The row from window edge to window edge, and where it starts on the page. */
  const measure = useCallback(() => {
    const box = boxRef.current;
    const parent = box?.parentElement;
    if (!box || !parent) return;
    const around = parent.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    box.style.marginLeft = `${-around.left}px`;
    box.style.marginRight = `${around.right - width}px`;
    if (fill) {
      const top = Math.round(box.getBoundingClientRect().top + window.scrollY);
      document.documentElement.style.setProperty("--deck-top", `${top}px`);
    }
  }, [fill]);

  // Before the first paint, and when the search changes which covers show:
  // the second cover at the middle when there are three or more, else the
  // first. Then again when the width changes.
  const placedFor = useRef(-1);
  useLayoutEffect(() => {
    measure();
    const row = rowRef.current;
    const list = covers();
    if (row && placedFor.current !== list.length) {
      placedFor.current = list.length;
      const start = list[list.length >= 3 ? 1 : 0];
      if (start) row.scrollLeft = start.offsetLeft + start.offsetWidth / 2 - row.clientWidth / 2;
    }
    draw();
  });
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    // A new size moves every cover: the cover at the middle stays there.
    let width = row.clientWidth;
    let cover = covers()[0]?.offsetWidth ?? 0;
    const onSize = () => {
      measure();
      const list = covers();
      const nextCover = list[0]?.offsetWidth ?? 0;
      if (row.clientWidth !== width || nextCover !== cover) {
        const at = cover ? Math.round((row.scrollLeft + width / 2 - (list[0]?.offsetLeft ?? 0) - cover / 2) / (cover * STEP)) : 0;
        width = row.clientWidth;
        cover = nextCover;
        const keep = list[Math.max(0, Math.min(list.length - 1, at))];
        if (keep) row.scrollLeft = keep.offsetLeft + keep.offsetWidth / 2 - row.clientWidth / 2;
      }
      schedule();
    };
    const observer = new ResizeObserver(onSize);
    observer.observe(row);
    // What stands above the deck can change height (a dismissed notification).
    if (fill) observer.observe(document.body);
    window.addEventListener("resize", onSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onSize);
      if (fill) document.documentElement.style.removeProperty("--deck-top");
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [schedule, measure, fill]);

  function bring(el: HTMLElement) {
    const row = rowRef.current;
    if (!row) return;
    row.scrollTo({ left: el.offsetLeft + el.offsetWidth / 2 - row.clientWidth / 2, behavior: "smooth" });
  }

  /** Slides by one cover: -1 to the left, 1 to the right. */
  function step(by: -1 | 1) {
    const ds = distances();
    const list = covers();
    let middle = 0;
    ds.forEach((d, i) => {
      if (Math.abs(d) < Math.abs(ds[middle])) middle = i;
    });
    const next = list[Math.max(0, Math.min(list.length - 1, middle + by))];
    if (next) bring(next);
  }

  const arrow =
    "absolute top-1/2 z-[1100] hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-card text-sand-700 shadow-lift transition-colors hover:bg-clay-100 hover:text-clay-800 sm:flex";
  return (
    <div ref={boxRef} className="relative isolate mx-[calc(50%-50vw)]" data-project-deck data-deck-fill={fill ? "" : undefined}>
      <ul
        ref={rowRef}
        aria-label={label}
        onScroll={schedule}
        // The three covers in view open on a press. A press on a cover
        // farther out brings it to the middle and opens nothing.
        onClickCapture={(e) => {
          const cover = (e.target as HTMLElement).closest<HTMLElement>("[data-project-deck] > ul > li");
          if (!cover || cover.hasAttribute("data-deck-near")) return;
          e.preventDefault();
          e.stopPropagation();
          bring(cover);
        }}
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest("input, [data-card-menu]")) return;
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          step(e.key === "ArrowLeft" ? -1 : 1);
        }}
        // Tab lands on a cover: it comes to the middle.
        onFocusCapture={(e) => {
          const cover = (e.target as HTMLElement).closest<HTMLElement>("[data-project-deck] > ul > li");
          if (cover && !cover.hasAttribute("data-deck-middle") && (e.target as HTMLElement).matches(":focus-visible")) bring(cover);
        }}
        className="project-deck flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain items-center px-[calc(50%-var(--deck-cover)/2)] pt-8 pb-8 [mask-image:linear-gradient(to_right,transparent,black_9%,black_91%,transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </ul>
      <button type="button" onClick={() => step(-1)} aria-label={t("works.deckPrevious")} data-tip={t("works.deckPrevious")} data-track="deck-previous" className={`${arrow} left-[max(1rem,calc(50%-var(--deck-cover)*1.27-3.25rem))]`}>
        <ChevronLeftIcon size={18} />
      </button>
      <button type="button" onClick={() => step(1)} aria-label={t("works.deckNext")} data-tip={t("works.deckNext")} data-track="deck-next" className={`${arrow} right-[max(1rem,calc(50%-var(--deck-cover)*1.27-3.25rem))]`}>
        <ChevronRightIcon size={18} />
      </button>
    </div>
  );
}
