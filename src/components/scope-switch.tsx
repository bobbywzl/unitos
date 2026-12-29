"use client";

import { useT } from "@/components/lang-provider";
import type { SidebarScope } from "@/lib/sidebar-scope";

// The sidebar's scope as a switch (lib/sidebar-scope.ts): This document and
// All, side by side, the picked one under a thumb that slides. The first
// row of the Notes tab and of the Annotations tab.
export function ScopeSwitch({
  scope,
  onScope,
  track,
}: {
  scope: SidebarScope;
  onScope: (s: SidebarScope) => void;
  /** The click's id: `<track>:<scope>` (lib/clicks.ts). */
  track: string;
}) {
  const t = useT();
  return (
    <div
      role="radiogroup"
      aria-label={t("panes.scope")}
      data-scope={scope}
      className="relative grid shrink-0 grid-cols-2 rounded-full bg-sand-200 p-0.5 text-[13px]"
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-card shadow-soft transition-transform duration-200 ease-out motion-reduce:transition-none ${
          scope === "project" ? "translate-x-full" : ""
        }`}
      />
      {(["document", "project"] as const).map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={scope === s}
          onClick={() => onScope(s)}
          data-track={`${track}:${s}`}
          className={`relative rounded-full px-3 py-1.5 font-semibold ${
            scope === s ? "text-clay-800" : "text-sand-600 hover:text-clay-800"
          }`}
        >
          {t(s === "document" ? "panes.scopeDocument" : "panes.scopeAll")}
        </button>
      ))}
    </div>
  );
}
