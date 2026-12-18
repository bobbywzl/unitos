"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLang, useT } from "@/components/lang-provider";
import { Presence } from "@/components/presence";
import { TierMark } from "@/components/tier-mark";
import { formatDate } from "@/lib/billing/format";

// The trial's end (TIERS.md): the trial ended and the account has chosen no
// tier. The dashboard opens this dialog once per tab: Choose a tier opens
// the plans page; Not now closes it. The dashboard mounts it only while
// billing is on and the account is expired with no subscription.
const SEEN_KEY = "unitos-trial-ended";

export function TrialEnded({ endedAt }: { endedAt: string | null }) {
  const t = useT();
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const date = endedAt ? formatDate(endedAt, lang) : "";

  // Marked seen as it opens, like the beta notice: once per tab.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        if (sessionStorage.getItem(SEEN_KEY) === "1") return;
        sessionStorage.setItem(SEEN_KEY, "1");
      } catch {
        // no storage: the dialog opens on each load
      }
      setOpen(true);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const close = () => setOpen(false);

  // Escape closes the dialog, like every dialog.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <Presence show={open} exit="dialog">
      {open && (
        <div
          className="dialog-in fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
          onClick={close}
          role="dialog"
          aria-modal
          aria-labelledby="trial-ended-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[440px] max-w-full rounded-[24px] p-6 shadow-float tier-card-ultra"
          >
            <div className="flex items-center gap-3">
              <TierMark state="ultra" size={34} />
              <h2 id="trial-ended-title" className="tier-card-title font-display text-[22px]">
                {t("billing.trialEndedTitle")}
              </h2>
            </div>
            <p className="tier-card-muted mt-4 text-sm leading-relaxed">{t("billing.trialEndedBody", { date })}</p>
            <Link
              href="/plans"
              onClick={close}
              data-track="trial-ended-choose"
              className="mt-5 flex h-11 w-full items-center justify-center rounded-full bg-clay text-sm font-semibold text-clay-fg hover:brightness-110 active:scale-[0.99]"
            >
              {t("billing.chooseTier")}
            </Link>
            <button
              type="button"
              onClick={close}
              className="tier-card-muted mt-2 flex h-10 w-full items-center justify-center rounded-full text-xs font-semibold hover:text-clay-800"
            >
              {t("billing.askNotNow")}
            </button>
          </div>
        </div>
      )}
    </Presence>
  );
}
