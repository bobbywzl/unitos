"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isImeKey } from "@/lib/ime";
import { annotationSectionsNow, createAnnotationSection } from "@/lib/annotations/sections-store";
import { annotationKindColor } from "@/lib/annotations/kind";
import { useT } from "@/components/lang-provider";

// A highlight color's label (SPEC.md §6): what the color means to this
// account — gold for numbers, sage for new knowledge. The first highlight
// in a color opens this box under the highlighted words. Enter saves the
// label and the box becomes the label for a moment; a press anywhere else
// closes it, and the color is not asked about again in this browser.

const SKIPPED_STORE = "unitos-hue-label-skipped";

function skipped(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(SKIPPED_STORE) ?? "[]");
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function skip(color: string) {
  try {
    localStorage.setItem(SKIPPED_STORE, JSON.stringify([...new Set([...skipped(), color])]));
  } catch {
    // storage unavailable: the box opens again on the next highlight
  }
}

/** Whether the first highlight in this color should ask for the color's label. */
export async function hueLabelWanted(color: string): Promise<boolean> {
  if (skipped().includes(color)) return false;
  const state = await annotationSectionsNow();
  return !state.sections.some((s) => s.color === color);
}

export type HueLabelAsk = {
  color: string;
  /** Viewport coordinates of the box's top left. */
  left: number;
  top: number;
  /** The label as it stands, when the box renames it. */
  title?: string;
};

export function HueLabelBox({ ask, onClose }: { ask: HueLabelAsk; onClose: () => void }) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(ask.title ?? "");
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const renaming = ask.title !== undefined;

  useEffect(() => {
    if (saved !== null) {
      const timer = window.setTimeout(onClose, 1600);
      return () => window.clearTimeout(timer);
    }
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      if (!renaming) skip(ask.color);
      onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [saved, renaming, ask.color, onClose]);

  async function save() {
    const label = title.trim();
    if (!label) return;
    setError(null);
    try {
      await createAnnotationSection({ title: label, color: ask.color });
      setSaved(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  const left = Math.max(8, Math.min(ask.left, window.innerWidth - 216));
  const top = Math.max(8, Math.min(ask.top, window.innerHeight - 48));
  return createPortal(
    <div
      ref={rootRef}
      data-hue-label={ask.color}
      data-selection-popover
      className="pop-in fixed z-[70] flex items-center gap-2 rounded-full border border-line bg-card py-1.5 pr-3 pl-2.5 shadow-float"
      style={{ left, top }}
    >
      <span className="size-3 shrink-0 rounded-full" style={{ background: annotationKindColor("highlight", ask.color) }} />
      {saved !== null ? (
        <span data-hue-label-saved className="max-w-44 truncate text-[12.5px] font-semibold text-sand-800">
          {saved}
        </span>
      ) : (
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (isImeKey(e)) return;
            e.stopPropagation();
            if (e.key === "Escape") {
              if (!renaming) skip(ask.color);
              onClose();
            }
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            }
          }}
          maxLength={80}
          placeholder={t("panels.colorLabel")}
          aria-label={t("panels.colorLabel")}
          data-tip={t("panels.colorLabelTitle")}
          className="w-40 bg-transparent text-[12.5px] text-sand-900 outline-none placeholder:text-sand-500"
        />
      )}
      {error && <span className="text-[11.5px] text-red-600">{error}</span>}
    </div>,
    document.body,
  );
}
