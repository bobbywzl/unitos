"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/lang-provider";
import { Logo } from "@/components/logo";
import { Presence } from "@/components/presence";
import { INTRO_EVENT, introOn } from "./intro";

// The beta notice on /signin: Unitos is in beta, thanks to every beta user,
// and every beta account gets Unitos free, with no limit on token usage,
// signed by the Unitos team. It reads as a note from the team: a sheet of
// paper held by a strip of tape, few words set large, the title and the
// signature in the handwriting face, the signature at the bottom right.
// Above the card a figure faces the reader and bows in thanks. It opens
// once per tab (sessionStorage), after the intro (signin/intro.tsx) has
// ended, so the check-your-email step and a mode switch do not show it
// again; Continue, Escape, or a click outside closes
// it. Revealed one frame after the page paints, so hydration renders
// nothing and matches the server. While it is open the document carries
// data-beta-notice, and NOTICE_EVENT tells the reader deck when that
// changes: the tour waits for the notice to close (reader-deck.tsx).

const SEEN_KEY = "unitos-beta-notice";
const NOTICE_EVENT = "unitos-beta-notice";

// The bowing figure: the upper half of a person seen from the front, palms
// pressed together at the chest, standing behind the card. The box clips at
// the card's top edge, so the waist stays behind the card. The bow is
// toward the reader, and it is CSS (bow-* in globals.css, origins in the
// viewBox's units): the torso shortens from the waist, the head comes down
// and forward, the face turns down and the top of the head shows, the
// hands dip with the chest. Beside the figure, Thank you shows while the
// bow holds. Under reduced motion the figure stands and Thank you shows.
function BowingFigure({ thanks }: { thanks: string }) {
  return (
    <div aria-hidden className="relative mx-auto h-[178px] w-full overflow-hidden">
      <svg
        width="240"
        height="189"
        viewBox="0 0 160 126"
        className="absolute top-0 left-1/2 -translate-x-1/2 [filter:drop-shadow(0_0_14px_rgba(217,138,82,0.45))]"
      >
        {/* The torso, and the collar's two lines */}
        <g className="bow-torso">
          <path d="M38 130V96c0-15 11-24 26-24h32c15 0 26 9 26 24v34Z" fill="#c67139" />
          <path d="m70 73 10 12 10-12" fill="none" stroke="#8c491a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        {/* The head: the face, the hair, and the top of the head, which shows in the bow */}
        <g className="bow-head">
          <circle cx="80" cy="42" r="20" fill="#f0b98c" />
          <path d="M60.4 39C61.5 27.500 69.500 21 80 21s18.500 6.500 19.600 18c-5.600-4.500-12-6.500-19.600-6.500S66 34.500 60.400 39Z" fill="#5a3a22" />
          <g className="bow-face" fill="none" stroke="#5a3a22" strokeWidth="2.2" strokeLinecap="round">
            <path d="M69.500 45q3.500 3 7 0M83.500 45q3.500 3 7 0" />
            <path d="M74.500 52.500q5.500 4.500 11 0" />
          </g>
          <circle className="bow-crown" cx="80" cy="40" r="18.500" fill="#5a3a22" />
        </g>
        {/* The arms, and the palms pressed together */}
        <g className="bow-hands">
          <path d="M40 126c3-13 15-22 33-27l5 10c-11 3-19 9-23 17Z" fill="#d98a52" />
          <path d="M120 126c-3-13-15-22-33-27l-5 10c11 3 19 9 23 17Z" fill="#d98a52" />
          <path d="M80 73c-5.500 7.500-8.500 15-8.500 26h17c0-11-3-18.500-8.500-26Z" fill="#f8dcc3" />
          <path d="M80 77.500V99" fill="none" stroke="#c9966b" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      </svg>
      <span className="bow-thanks absolute top-[30px] left-[calc(50%+104px)] font-hand text-[40px] leading-none whitespace-nowrap text-[#ffd9b8] max-sm:top-[8px] max-sm:left-[calc(50%+62px)] max-sm:text-[26px]">
        {thanks}
      </span>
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
    const show = () => {
      if (introOn() || seen()) return;
      try {
        sessionStorage.setItem(SEEN_KEY, "1");
      } catch {
        // storage unavailable: showing again next load is the worst case
      }
      setOpen(true);
    };
    const id = requestAnimationFrame(show);
    // The intro has ended: the page loads in first, then the notice opens.
    let wait = 0;
    const afterIntro = () => {
      wait = window.setTimeout(show, 700);
    };
    window.addEventListener(INTRO_EVENT, afterIntro);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(wait);
      window.removeEventListener(INTRO_EVENT, afterIntro);
    };
  }, []);

  // The reader deck's tour waits while the notice is open.
  useEffect(() => {
    if (!open) return;
    document.documentElement.dataset.betaNotice = "open";
    window.dispatchEvent(new Event(NOTICE_EVENT));
    return () => {
      delete document.documentElement.dataset.betaNotice;
      window.dispatchEvent(new Event(NOTICE_EVENT));
    };
  }, [open]);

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
          className="dialog-in fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[3px]"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal
          aria-labelledby="beta-notice-title"
        >
          <div className="w-[520px] max-w-full">
            <BowingFigure thanks={t("signin.betaBow")} />
            <div className="relative">
              {/* The strip of tape that holds the sheet. */}
              <span aria-hidden className="si-tape absolute -top-3 left-1/2 z-10 h-6 w-[92px]" />
              <div
                onClick={(e) => e.stopPropagation()}
                className="si-paper rounded-[20px] p-6 sm:p-8"
                style={{ ["--on-light" as string]: "1" }}
              >
                <div className="flex items-center gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-clay/30 bg-clay/12">
                    <Logo size={24} className="text-clay" />
                  </span>
                  <h2 id="beta-notice-title" className="font-hand text-[34px] leading-none text-ink sm:text-[42px]">
                    {t("signin.betaTitle")}
                  </h2>
                </div>
                <p className="mt-5 text-[17px] leading-relaxed text-sand-800 sm:text-lg">{t("signin.betaThanks")}</p>
                <p className="mt-3 text-[19px] leading-snug font-semibold text-ink sm:text-[21px]">{t("signin.betaFree")}</p>
                <p className="mt-4 text-right font-hand text-[30px] leading-none text-clay">{t("signin.betaSigned")}</p>
                <button
                  onClick={() => setOpen(false)}
                  className="mt-6 flex h-[52px] w-full items-center justify-center rounded-full bg-clay text-[17px] font-bold text-clay-fg hover:brightness-110 active:scale-[0.99]"
                >
                  {t("signin.betaContinue")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Presence>
  );
}
