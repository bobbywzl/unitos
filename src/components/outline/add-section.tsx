"use client";

import { useState } from "react";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { PlusIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";

export function AddSection({
  onAdd,
  fill,
}: {
  onAdd: (title: string) => Promise<void>;
  /** The tray: the button and the form take the whole row. */
  fill?: boolean;
}) {
  const t = useT();
  const ime = useImeGuard();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        data-track="section-add"
        data-add-section
        aria-label={t("outline.addSection")}
        data-tip={t("outline.addSectionTitle")}
        className={`flex items-center gap-2 rounded-full bg-card text-sand-700 shadow-soft px-[18px] py-2 text-[13px] transition-colors hover:bg-clay-100 hover:text-clay-800 ${
          fill ? "w-full justify-center font-semibold" : "self-start"
        }`}
      >
        <PlusIcon size={14} />
        {t("outline.addSectionBtn")}
      </button>
    );
  }

  return (
    <form
      className={`flex items-center gap-2 ${fill ? "w-full" : "self-start"}`}
      onSubmit={async (e) => {
        e.preventDefault();
        const trimmed = title.trim();
        if (!trimmed) return;
        await onAdd(trimmed);
        setTitle("");
        setOpen(false);
      }}
    >
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        {...ime.props}
        onKeyDown={(e) => {
          if (ime.isImeEnter(e)) {
            e.preventDefault();
            return;
          }
          if (isImeKey(e)) return;
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder={t("outline.sectionTitle")}
        aria-label={t("outline.sectionTitle")}
        className={`${fill ? "min-w-0 flex-1" : "w-64"} rounded-full bg-card px-4 py-2 text-sm shadow-soft outline-none placeholder:text-sand-500`}
      />
      <button
        type="submit"
        className="shrink-0 rounded-full bg-clay px-4 py-2 text-xs font-semibold text-clay-fg hover:bg-clay-600"
      >
        {t("common.add")}
      </button>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="shrink-0 rounded-full bg-card px-3 py-2 shadow-soft text-xs text-sand-700 hover:bg-clay-100 hover:text-clay-800"
      >
        {t("common.cancel")}
      </button>
    </form>
  );
}
