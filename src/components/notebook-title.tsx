"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useRouter } from "@/lib/held-router";
import { isImeKey, useImeGuard } from "@/lib/ime";
import { useT } from "@/components/lang-provider";

export function NotebookTitle({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const t = useT();
  const ime = useImeGuard();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);

  async function save() {
    const trimmed = draft.trim();
    setEditing(false);
    if (!trimmed || trimmed === title) {
      setDraft(title);
      return;
    }
    await api(`/api/notebooks/${id}`, "PATCH", { title: trimmed });
    router.refresh();
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void save()}
        {...ime.props}
        onKeyDown={(e) => {
          if (ime.isImeEnter(e) || isImeKey(e)) return;
          if (e.key === "Enter") void save();
          if (e.key === "Escape") {
            setDraft(title);
            setEditing(false);
          }
        }}
        aria-label={t("works.corpusTitle")}
        className="min-w-0 rounded-full bg-card px-4 py-1 font-display text-xl shadow-soft outline-none"
      />
    );
  }

  // On a phone the title gives up its room before the document pill does:
  // the pill names the open document.
  return (
    <button
      onClick={() => setEditing(true)}
      data-track="project-title"
      className="max-w-[120px] min-w-14 shrink-[3] truncate font-display text-lg sm:max-w-64 sm:shrink-0 sm:text-xl"
      data-tip={t("works.renameCorpus")}
    >
      {title}
    </button>
  );
}
