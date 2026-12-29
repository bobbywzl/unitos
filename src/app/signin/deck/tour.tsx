"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import "./tour.css";

// The tour's stage and its cursor (signin/reader-deck.tsx). A screen of the
// tour is a window of the app STAGE_W by STAGE_H, and the deck scales it to
// the column, so a screen's layout is the same at every width. What stands
// in the window is the app's own: its classes, its icons, its components
// (deck/app.tsx, deck/paper.tsx), so the tour looks like the app. A
// screen's story is a script: it moves the cursor to an element of the
// screen by name (data-t), presses, waits, and sets the screen's state. The
// cursor's place comes from the element's own box at that moment, so a
// press lands on the button it names whatever the layout is.

export const STAGE_W = 1000;
export const STAGE_H = 625;

// The cursor's tip inside its 26px drawing.
const TIP_X = 6;
const TIP_Y = 3.5;

/** Where on a target the cursor goes: fractions of its box, then px. */
export type Aim = { ax?: number; ay?: number; dx?: number; dy?: number; ms?: number };
export type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };

export type Director = {
  /** Wait. */
  sleep: (ms: number) => Promise<void>;
  /** Wait for the screen to draw its last state change. */
  drawn: () => Promise<void>;
  /** Move the cursor to an element of the screen; each frame of the way calls onFrame with the tip's place. */
  move: (target: string, aim?: Aim, onFrame?: (p: Point) => void) => Promise<void>;
  /** Move to an element and press it: the cursor dips, and onDown runs at the dip. */
  press: (target: string, aim?: Aim, onDown?: () => void) => Promise<void>;
  /** The cursor dips where it is, or rises. */
  hold: (down: boolean) => void;
  /** An element's box, in the stage's own px. */
  box: (target: string) => Box | null;
  /** Type a text one character per beat. */
  type: (text: string, onText: (shown: string) => void, ms?: number) => Promise<void>;
};

class Cancelled extends Error {}

const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

/** Runs a screen's script while the screen is the one showing. start puts
    the screen back to its first state; done tells the deck the story has
    ended. With reduced motion the script does not run: still shows the
    screen's last state instead. */
export function useTour(
  active: boolean,
  stage: RefObject<HTMLDivElement | null>,
  cursor: RefObject<HTMLDivElement | null>,
  script: (d: Director) => Promise<void>,
  start: () => void,
  still: () => void,
  done: () => void,
) {
  // The newest callbacks, so the effect depends on `active` alone.
  const fns = useRef({ script, start, still, done });
  useEffect(() => {
    fns.current = { script, start, still, done };
  });

  useEffect(() => {
    if (!active) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const id = requestAnimationFrame(() => fns.current.still());
      return () => cancelAnimationFrame(id);
    }
    let cancelled = false;
    const timers = new Set<number>();
    let frame = 0;
    const at: Point = { x: STAGE_W * 0.5, y: STAGE_H * 0.62 };

    const check = () => {
      if (cancelled) throw new Cancelled();
    };
    const place = () => {
      const el = cursor.current;
      el?.style.setProperty("transform", `translate(${at.x - TIP_X}px, ${at.y - TIP_Y}px)`);
    };
    const sleep = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (cancelled) return reject(new Cancelled());
        const id = window.setTimeout(() => {
          timers.delete(id);
          if (cancelled) reject(new Cancelled());
          else resolve();
        }, ms);
        timers.add(id);
      });
    const drawn = () =>
      new Promise<void>((resolve, reject) => {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => (cancelled ? reject(new Cancelled()) : resolve()));
        });
      });
    const box = (target: string): Box | null => {
      const root = stage.current;
      const el = root?.querySelector<HTMLElement>(`[data-t="${target}"]`);
      if (!root || !el) return null;
      const s = root.getBoundingClientRect();
      // A mark that wraps has one box per line: the first line is the target.
      const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
      const k = s.width / STAGE_W || 1;
      return {
        left: (r.left - s.left) / k,
        top: (r.top - s.top) / k,
        right: (r.right - s.left) / k,
        bottom: (r.bottom - s.top) / k,
      };
    };
    const move: Director["move"] = (target, aim = {}, onFrame) =>
      new Promise<void>((resolve, reject) => {
        const b = box(target);
        if (!b) return resolve();
        const to = {
          x: b.left + (b.right - b.left) * (aim.ax ?? 0.5) + (aim.dx ?? 0),
          y: b.top + (b.bottom - b.top) * (aim.ay ?? 0.5) + (aim.dy ?? 0),
        };
        const from = { ...at };
        const far = Math.hypot(to.x - from.x, to.y - from.y);
        const ms = aim.ms ?? Math.max(380, Math.min(900, 260 + far * 1.1));
        const t0 = performance.now();
        const step = (now: number) => {
          if (cancelled) return reject(new Cancelled());
          const k = Math.min(1, (now - t0) / ms);
          const e = ease(k);
          at.x = from.x + (to.x - from.x) * e;
          at.y = from.y + (to.y - from.y) * e;
          place();
          onFrame?.({ ...at });
          if (k < 1) frame = requestAnimationFrame(step);
          else resolve();
        };
        frame = requestAnimationFrame(step);
      });
    const hold = (down: boolean) => {
      cursor.current?.classList.toggle("si-t-down", down);
    };
    const press: Director["press"] = async (target, aim, onDown) => {
      await move(target, aim);
      await sleep(120);
      hold(true);
      onDown?.();
      await sleep(170);
      hold(false);
      await sleep(120);
    };
    const type: Director["type"] = async (text, onText, ms = 34) => {
      for (let i = 1; i <= text.length; i++) {
        check();
        onText(text.slice(0, i));
        await sleep(ms);
      }
    };

    fns.current.start();
    place();
    hold(false);
    (async () => {
      try {
        await drawn();
        await fns.current.script({ sleep, drawn, move, press, hold, box, type });
        if (!cancelled) fns.current.done();
      } catch (e) {
        if (!(e instanceof Cancelled)) throw e;
      }
    })();
    return () => {
      cancelled = true;
      timers.forEach((id) => clearTimeout(id));
      cancelAnimationFrame(frame);
    };
  }, [active, stage, cursor]);
}

/** The cursor: an arrow whose tip is the place the script names. */
export function TourCursor({ cursorRef }: { cursorRef: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={cursorRef} aria-hidden className="si-t-cursor">
      <span className="si-t-ring" />
      <svg width="26" height="26" viewBox="0 0 24 24">
        <path
          d="M5.5 3.2v16.2l4.1-3.9 2.5 5.6 2.7-1.2-2.5-5.5 5.6-.6L5.5 3.2Z"
          fill="#1a1611"
          stroke="#fff"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

/** One screen's stage: the fixed-size box a screen draws in. */
export function TourStage({
  stageRef,
  label,
  children,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  label: string;
  children: ReactNode;
}) {
  return (
    <div ref={stageRef} className="si-t-stage" data-screen-label={label} style={{ width: STAGE_W, height: STAGE_H }}>
      {children}
    </div>
  );
}
