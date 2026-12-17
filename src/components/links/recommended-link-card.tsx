"use client";

import { useEffect, useState } from "react";
import { api, LINKS_RECOMMENDED_EVENT, type RecommendedLinkNotice } from "@/lib/api";
import { LinkIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { useRouter } from "@/lib/held-router";

// The recommended link card (SPEC.md §13): a comment, a highlight's note, or
// a note the reader just saved names another document of the project, so a
// link from its passage to that document is recommended (lib/links/recommend.ts).
// The card stands at the foot of the window, one row per link: the
// document's title, Link, and ✕. Link accepts it; ✕ dismisses it, and the
// same mention never asks again. A row left alone stays a recommended link
// in the graph.

/** How long a row stays when the reader does nothing. */
const STAY_MS = 20_000;

export function RecommendedLinkCard() {
  const t = useT();
  const router = useRouter();
  const [links, setLinks] = useState<RecommendedLinkNotice[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const onRecommended = (e: Event) => {
      const added = (e as CustomEvent<RecommendedLinkNotice[]>).detail;
      setLinks((prev) => [...prev, ...added.filter((a) => !prev.some((p) => p.id === a.id))]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        setLinks((prev) => prev.filter((p) => !added.some((a) => a.id === p.id)));
      }, STAY_MS);
      timers.add(timer);
    };
    window.addEventListener(LINKS_RECOMMENDED_EVENT, onRecommended);
    return () => {
      window.removeEventListener(LINKS_RECOMMENDED_EVENT, onRecommended);
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  async function answer(id: string, accept: boolean) {
    if (busy) return;
    setBusy(id);
    try {
      if (accept) await api(`/api/links/${id}`, "PATCH", { accept: true });
      else await api(`/api/links/${id}`, "DELETE");
      router.refresh();
    } catch {
      // The link stays a recommended link in the graph.
    } finally {
      setBusy(null);
      setLinks((prev) => prev.filter((p) => p.id !== id));
    }
  }

  if (links.length === 0) return null;
  return (
    <div
      data-recommended-link-card
      data-track-surface="recommended-link-card"
      className="menu-in fixed bottom-5 left-1/2 z-[70] flex w-[min(420px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-1.5 print:hidden"
    >
      {links.map((l) => (
        <div key={l.id} className="flex items-center gap-2 rounded-full bg-card py-1.5 pr-1.5 pl-3.5 shadow-float">
          <span className="flex shrink-0 text-[color:var(--kind-link)]">
            <LinkIcon size={14} />
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink" title={l.toTitle}>
            {l.toTitle}
          </span>
          <button
            onClick={() => void answer(l.id, true)}
            disabled={busy !== null}
            data-track="recommended-link-accept"
            className="shrink-0 rounded-full bg-sage-600 px-3.5 py-1 text-[12.5px] font-semibold text-sage-fg hover:bg-sage-700 disabled:opacity-40"
          >
            {t("panes.linkAdd")}
          </button>
          <button
            onClick={() => void answer(l.id, false)}
            disabled={busy !== null}
            data-track="recommended-link-dismiss"
            aria-label={t("panes.dismissLink")}
            data-tip={t("panes.dismissLink")}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-sand-100 hover:text-clay-700"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
