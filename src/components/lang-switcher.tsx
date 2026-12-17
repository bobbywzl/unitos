"use client";

import { useLang } from "@/components/lang-provider";
import { useRouter } from "@/lib/held-router";
import { LANGS, langLabel, writeLangCookie, type Lang } from "@/lib/i18n/config";

// A big choice button: one of two side by side, the picked one filled
// (Settings: Language, Theme, More).
export const bigChoice = (active: boolean) =>
  `rounded-2xl px-4 py-4 text-base font-semibold ${
    active ? "bg-ink text-paper" : "bg-card text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
  }`;

// Language pills. Sets the cookie and re-renders the tree server-side, so
// every surface switches at once. The billing pages (SPEC.md §24) draw the
// pills on a track in their own colors: light on a Unitos Premium page,
// night on a Unitos Ultra page. Settings draws them as two big buttons.
export function LangSwitcher({ tone = "app" }: { tone?: "app" | "billing" | "big" }) {
  const router = useRouter();
  const active = useLang();

  function choose(lang: Lang) {
    if (lang === active) return;
    writeLangCookie(lang);
    router.refresh();
  }

  const pill = (lang: Lang) =>
    tone === "billing"
      ? active === lang
        ? "bg-(--bl-pill) font-bold text-(--bl-title) shadow-(--bl-pill-shadow)"
        : "font-semibold text-(--bl-muted) hover:text-(--bl-link)"
      : active === lang
        ? "bg-ink font-semibold text-paper"
        : "bg-card font-semibold text-sand-600 shadow-soft hover:text-clay-800";

  return (
    <div
      className={
        tone === "big"
          ? "grid grid-cols-2 gap-3"
          : `flex gap-1 ${tone === "billing" ? "rounded-full bg-(--bl-track) p-[3px]" : ""}`
      }
    >
      {LANGS.map((lang) => (
        <button
          key={lang}
          onClick={() => choose(lang)}
          aria-pressed={active === lang}
          className={tone === "big" ? bigChoice(active === lang) : `rounded-full px-3 py-1 text-xs ${pill(lang)}`}
        >
          {langLabel(lang)}
        </button>
      ))}
    </div>
  );
}
