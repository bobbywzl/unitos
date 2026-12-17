"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useRouter } from "@/lib/held-router";
import { askSimilarLinks } from "@/lib/links/similar-ask";
import { LinkIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { setPendingLink, usePendingLink } from "@/lib/links/pending";

// Link here on an annotation or a note (SPEC.md §13): while a link is
// pending, every annotation and every note of the project carries this
// button, and a press makes it the link's other end. The link is then from
// the pending passage (with the annotation or the note it started on) to
// this annotation or note, with the words it quotes. Nothing shows while no
// link is pending. The annotation or the note itself is not changed.

export function LinkHere({ notebookId, noteId, className = "" }: { notebookId: string; noteId: string; className?: string }) {
  const t = useT();
  const router = useRouter();
  const pending = usePendingLink(notebookId);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const [failure, setFailure] = useState<string | null>(null);

  async function link() {
    if (!pending || busy) return;
    setBusy(true);
    try {
      const { anchor } = pending;
      const created = await api<{ id: string }>("/api/links", "POST", {
        fromDocumentId: pending.fromDocumentId,
        ...(anchor.blockId
          ? {
              anchor: {
                blockId: anchor.blockId,
                startOffset: anchor.startOffset,
                endOffset: anchor.endOffset,
                quotedText: anchor.quotedText,
                prefix: anchor.prefix,
                suffix: anchor.suffix,
              },
            }
          : {}),
        ...(pending.noteId ? { fromNoteId: pending.noteId } : {}),
        toNoteId: noteId,
      });
      askSimilarLinks(notebookId, created.id);
      setState("done");
      setPendingLink(notebookId, null);
      router.refresh();
      setTimeout(() => setState("idle"), 2500);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : t("reader.linkFailed"));
      setState("failed");
    } finally {
      setBusy(false);
    }
  }

  if (state === "done") {
    return (
      <span
        data-link-here-done
        className={`shrink-0 rounded-full bg-sage-600 px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-sage-fg ${className}`}
      >
        {t("reader.linked")}
      </span>
    );
  }
  // The annotation or the note the link starts on is not its own other end.
  if (!pending || pending.noteId === noteId) return null;
  return (
    <button
      type="button"
      data-link-here={noteId}
      data-no-drag
      data-track="link-here-note"
      disabled={busy}
      data-tip={state === "failed" ? (failure ?? undefined) : undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        void link();
      }}
      className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap disabled:opacity-40 ${
        state === "failed" ? "bg-red-600 text-white" : "bg-sage-600 text-sage-fg hover:bg-sage-700"
      } ${className}`}
    >
      <LinkIcon size={11} />
      {t("reader.closeLink")}
    </button>
  );
}
