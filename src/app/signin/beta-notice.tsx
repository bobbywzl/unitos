"use client";

import { Caveat } from "next/font/google";
import { useEffect, useState } from "react";
import { useT } from "@/components/lang-provider";
import { Logo } from "@/components/logo";
import { Presence } from "@/components/presence";

// The beta notice on /signin: Unitos is in beta, thanks to every beta user,
// and every beta account gets Unitos free and without limits on token usage,
// signed by the Unitos team. It reads as a note from the team: few words, set
// large, the free line the brightest, and the signature in a handwriting
// face at the bottom right. Above the card, a figure bows in thanks. It
// opens once per tab (sessionStorage), so the check-your-email step and a
// mode switch do not show it again; Continue, Escape, or a click outside
// closes it. Revealed one frame after the page paints, so hydration renders
// nothing and matches the server.

// The signature's face: handwriting, as a note is signed. Latin only; the
// Chinese signature falls back to the body face.
const hand = Caveat({ weight: "700", subsets: ["latin"], display: "swap" });

const SEEN_KEY = "unitos-beta-notice";

// The bowing figure: the upper half of a person in profile, drawn in the
// mark's outlined style — head, torso, one arm — standing behind the card.
// The box clips at the card's top edge, so the waist, and the arm's swing,
// stay behind the card. The bow itself is CSS (bow-* in globals.css, origins
// in the viewBox's units): the body tips forward from the hip, the arm
// swings to keep hanging, the head nods a little further; a hold at the
// bottom, then up, then a pause. Still under reduced motion.
function BowingFigure() {
  return (
    <div
      aria-hidden
      className="mx-auto h-[120px] w-[163px] overflow-hidden text-clay [filter:drop-shadow(0_0_12px_rgba(217,138,82,0.4))]"
    >
      <svg
        width="163"
        height="144"
        viewBox="0 0 136 120"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <g className="bow-body">
          {/* The torso, open at the waist */}
          <path d="M39 124V74c0-12 8-18 19-18h6c8 0 13 5 13 14v54" />
          {/* The arm, hanging from the shoulder */}
          <path className="bow-arm" d="M53 61a5 5 0 0 1 10 0v31a5 5 0 0 1-10 0Z" />
          {/* The head */}
          <circle className="bow-head" cx="66" cy="38" r="13" />
        </g>
      </svg>
    </div>
  );
}

function seen(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false; // storage unavailable: the notice shows
  }
}

export function BetaNotice() {
  const t = useT();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (seen()) return;
      try {
        sessionStorage.setItem(SEEN_KEY, "1");
      } catch {
        // storage unavailable: showing again next load is the worst case
      }
      setOpen(true);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  // Escape closes the dialog, like every dialog.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <Presence show={open} exit="dialog">
      {open && (
        <div
          className="dialog-in fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal
          aria-labelledby="beta-notice-title"
        >
          <div className="w-[520px] max-w-full">
            <BowingFigure />
            <div
              onClick={(e) => e.stopPropagation()}
              className="rounded-[24px] bg-card p-6 shadow-float sm:p-8"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-clay/30 bg-clay/12">
                  <Logo size={24} className="text-clay" />
                </span>
                <h2
                  id="beta-notice-title"
                  className="font-hero text-[26px] leading-none text-ink uppercase sm:text-[34px]"
                >
                  {t("signin.betaTitle")}
                </h2>
              </div>
              <p className="mt-5 text-[17px] leading-relaxed text-sand-800 sm:text-lg">
                {t("signin.betaThanks")}
              </p>
              <p className="mt-3 text-[19px] leading-snug font-semibold text-ink sm:text-[21px]">
                {t("signin.betaFree")}
              </p>
              <p className={`${hand.className} mt-4 text-right text-[28px] leading-none font-bold text-clay`}>
                {t("signin.betaSigned")}
              </p>
              <button
                onClick={() => setOpen(false)}
                className="mt-6 flex h-[52px] w-full items-center justify-center rounded-full bg-clay text-[17px] font-bold text-clay-fg hover:brightness-110 active:scale-[0.99]"
              >
                {t("signin.betaContinue")}
              </button>
            </div>
          </div>
        </div>
      )}
    </Presence>
  );
}
