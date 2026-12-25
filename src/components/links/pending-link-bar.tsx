"use client";

import { LinkIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { setPendingLink, usePendingLink } from "@/lib/links/pending";

// The pending link on a full page (SPEC.md §13): the words the link starts
// on, at the foot of the annotations full page and the notes full page,
// with ✕ to give the link up. Link here on an annotation or a note closes
// it (link-here.tsx).

export function PendingLinkBar({ notebookId }: { notebookId: string }) {
  const t = useT();
  const pending = usePendingLink(notebookId);
  if (!pending) return null;
  const quote = pending.anchor.quotedText.replace(/\s+/g, " ");
  return (
    <div
      data-pending-link-bar
      className="menu-in fixed bottom-5 left-1/2 z-[60] flex max-w-[min(560px,calc(100vw-24px))] -translate-x-1/2 items-center gap-2 rounded-full bg-card py-1.5 pr-1.5 pl-3.5 shadow-float print:hidden"
    >
      <span className="flex shrink-0 text-[color:var(--kind-link)]">
        <LinkIcon size={14} />
      </span>
      {pending.fromNote && (
        <span data-link-activated className="shrink-0 text-[13px] font-semibold text-sand-800">
          {t("reader.linkActivated")}
        </span>
      )}
      <span className={`min-w-0 flex-1 truncate text-[13px] ${pending.fromNote ? "text-sand-600" : "text-sand-800"}`}>“{quote}”</span>
      <button
        type="button"
        onClick={() => setPendingLink(notebookId, null)}
        data-track="cancel-link"
        aria-label={t("reader.cancelLink")}
        data-tip={t("reader.cancelLink")}
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-sand-100 hover:text-clay-700"
      >
        ✕
      </button>
    </div>
  );
}
