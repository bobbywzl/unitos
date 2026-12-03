"use client";

import { useState } from "react";
import { isImeKey } from "@/lib/ime";
import type { AnnotationSectionView } from "@/lib/annotations/sections";
import { renameAnnotationSection } from "@/lib/annotations/sections-store";
import { annotationKindColor } from "@/lib/annotations/kind";
import { useT } from "@/components/lang-provider";

// An annotation section's title (SPEC.md §6), in the Annotations tab and on
// the annotations full page: a color's label carries the color's dot. A
// press opens the title for a rename; Enter saves.
export function SectionTitle({ section, className = "" }: { section: AnnotationSectionView; className?: string }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const dot = section.color && (
    <span className="size-2.5 shrink-0 rounded-full" style={{ background: annotationKindColor("highlight", section.color) }} />
  );
  if (draft !== null) {
    return (
      <span className={`flex min-w-0 items-center gap-1.5 ${className}`}>
        {dot}
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (isImeKey(e)) return;
            if (e.key === "Escape") setDraft(null);
            if (e.key === "Enter") {
              e.preventDefault();
              const title = draft.trim();
              setDraft(null);
              if (title && title !== section.title) void renameAnnotationSection(section.id, title).catch(() => {});
            }
          }}
          maxLength={80}
          aria-label={t("panels.renameSectionTitle")}
          className="min-w-0 flex-1 rounded-lg bg-card px-1.5 outline-none"
        />
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setDraft(section.title)}
      data-track="annotation-section-rename"
      data-section-title={section.id}
      data-tip={t("panels.renameSectionTitle")}
      className={`flex min-w-0 items-center gap-1.5 text-left hover:text-clay-800 ${className}`}
    >
      {dot}
      <span className="truncate">{section.title}</span>
    </button>
  );
}
