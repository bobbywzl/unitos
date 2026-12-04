"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isImeKey } from "@/lib/ime";
import { sectionOf, sectionsForKind } from "@/lib/annotations/sections";
import { createAnnotationSection, placeAnnotation, useAnnotationSections } from "@/lib/annotations/sections-store";
import { CheckIcon, PlusIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { menuRowClass } from "@/components/reader/note-picker";

// The plus at the top right of an annotation's box (SPEC.md §6): it lists
// the sections made for the annotation's kind, and New section. A press on
// a section places the annotation in it; a press on the section it is in
// takes it out. New section opens a box: Enter makes the section with the
// annotation in it.
export function SectionPlus({
  noteId,
  kind,
  color = null,
  className,
}: {
  noteId: string;
  kind: string;
  color?: string | null;
  className: string;
}) {
  const t = useT();
  const state = useAnnotationSections();
  const rootRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dx, setDx] = useState(0);
  const sections = sectionsForKind(state.sections, kind);
  const placed = state.items[noteId] ?? null;
  const current = sectionOf(state, { id: noteId, kind, color });

  function close() {
    setOpen(false);
    setNaming(false);
    setTitle("");
    setError(null);
  }

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const root = rootRef.current;
    if (!open || !menu || !root) return;
    const button = root.getBoundingClientRect();
    const left = button.right - menu.offsetWidth;
    const next = Math.max(8 - left, 0);
    setDx((d) => (d === next ? d : next));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKey(e)) return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  return (
    <span ref={rootRef} className="relative flex shrink-0 items-center" data-no-drag onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        data-track="annotation-section-plus"
        data-section-plus
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("panels.addToSection")}
        data-tip={current ? current.title : t("panels.addToSection")}
        className={`${className}${placed ? " !text-clay-800" : ""}`}
      >
        <PlusIcon size={13} />
      </button>
      {open && (
        <span
          ref={menuRef}
          role="menu"
          data-section-menu
          className="menu-in absolute top-full z-30 mt-1 flex max-h-64 w-48 cursor-default flex-col overflow-y-auto rounded-2xl border border-line bg-card p-1.5 text-left font-normal tracking-normal normal-case shadow-float"
          style={{ right: -dx }}
        >
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              role="menuitem"
              onClick={() => void run(() => placeAnnotation(noteId, placed === s.id ? null : s.id))}
              data-track="annotation-section-pick"
              className={menuRowClass}
            >
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              {placed === s.id && <CheckIcon size={12} />}
            </button>
          ))}
          {naming ? (
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (isImeKey(e)) return;
                e.stopPropagation();
                if (e.key === "Escape") close();
                if (e.key === "Enter" && title.trim()) {
                  e.preventDefault();
                  void run(() => createAnnotationSection({ title: title.trim(), kind, noteId }));
                }
              }}
              maxLength={80}
              placeholder={t("panels.sectionName")}
              aria-label={t("panels.newSection")}
              className="w-full rounded-xl bg-sand-100 px-2.5 py-1.5 text-[12.5px] text-sand-900 outline-none placeholder:text-sand-500"
            />
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => setNaming(true)}
              data-track="annotation-section-new"
              className={`${menuRowClass} font-semibold`}
            >
              <PlusIcon size={12} />
              {t("panels.newSection")}
            </button>
          )}
          {error && <span className="px-2.5 py-1 text-[11.5px] text-red-600">{error}</span>}
        </span>
      )}
    </span>
  );
}
