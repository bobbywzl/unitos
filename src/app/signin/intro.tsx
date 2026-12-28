"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { Logo } from "@/components/logo";

// The intro on /signin, once per tab (sessionStorage): the page opens on
// its plain off-white ground. Two lines fade in at the center, huge, in the
// page's display face: "Your Second Brain." and the name. Then the mark
// fades in at the top left, with no frame around it. Then the two lines
// fade out, the mark stays, and the page loads in under it.
//
// The motion is CSS (si-intro-* in globals.css), so it runs before the
// script does. The script decides only whether the intro plays: a tab that
// has seen it, or a reader who asked for reduced motion, gets the page at
// once. While the intro plays the document carries data-signin-intro, and
// INTRO_EVENT says when it ends: the page's content waits for it
// (.si-after-intro), and so do the beta notice and the reader deck's tour.

const SEEN_KEY = "unitos-signin-intro";
export const INTRO_EVENT = "unitos-signin-intro";
/** How long the intro covers the page, in ms: the content loads in as the cover fades. */
const INTRO_MS = 3300;
/** When the cover is gone and comes off the page. */
const COVER_MS = 4100;

export const introOn = () => document.documentElement.dataset.signinIntro === "on";

function seen(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false; // storage unavailable: the intro plays
  }
}

export function SigninIntro({ lineA, lineB }: { lineA: string; lineB: string }) {
  // play: the cover is on the page. done: the cover is off, the mark stays.
  const [state, setState] = useState<"play" | "done">("play");

  // Before the first paint after hydration: mark the document while the
  // intro plays, so nothing that waits for it starts early.
  useLayoutEffect(() => {
    if (seen() || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    document.documentElement.dataset.signinIntro = "on";
    return () => {
      delete document.documentElement.dataset.signinIntro;
    };
  }, []);

  useEffect(() => {
    if (!introOn()) {
      const id = requestAnimationFrame(() => setState("done"));
      return () => cancelAnimationFrame(id);
    }
    // The words have gone: the tab has seen the intro, and the page loads in.
    const shown = window.setTimeout(() => {
      try {
        sessionStorage.setItem(SEEN_KEY, "1");
      } catch {
        // storage unavailable: the intro plays again next load
      }
      delete document.documentElement.dataset.signinIntro;
      window.dispatchEvent(new Event(INTRO_EVENT));
    }, INTRO_MS);
    const gone = window.setTimeout(() => setState("done"), COVER_MS);
    return () => {
      clearTimeout(shown);
      clearTimeout(gone);
    };
  }, []);

  return (
    <>
      {state === "play" && (
        <div aria-hidden className="si-intro-cover fixed inset-0 z-40 flex items-center justify-center bg-[#f5ead8] px-6">
          <p className="si-intro-words text-center font-hero text-[length:clamp(1.9rem,8.3vw,9rem)] leading-[1.02] text-[#201e1d] uppercase">
            <span className="block whitespace-nowrap">{lineA}</span>
            <span className="block text-[1.3em] leading-[0.95] text-[#ae6332]">{lineB}</span>
          </p>
        </div>
      )}
      {/* The mark, at the top left: over the cover while the intro plays, and on the page after. */}
      <div className={`absolute top-5 left-5 z-50 text-[#ae6332] sm:top-7 sm:left-9 ${state === "play" ? "si-intro-mark" : ""}`}>
        <Logo size={72} className="max-sm:!size-14" />
      </div>
    </>
  );
}
