"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/components/lang-provider";
import { useModKey } from "@/components/outline/note-editor";
import { hideGraphUndo, pushGraphUndo, takeGraphUndo, undoOnServer, useGraphUndo } from "@/lib/graph/undo";
import { useRouter } from "@/lib/held-router";

// The Undo pill in the graph (SPEC.md §13): after every action in the graph
// — a structure, Arrange, a moved node, links accepted, dismissed, removed,
// or recommended by a command, a page written — it shows in the graph's
// head: what happened, Undo, and ✕. Undo takes the newest step back and
// the pill then shows the step before it. It stays until ✕ or the next
// step, with no timer: a command's result is read before it is judged.
// Ctrl+Z (⌘Z on a Mac) outside a text box presses Undo. The same look as
// the notes' Undo pill (components/outline/merge-undo.tsx).
export function GraphUndoPill({ notebookId }: { notebookId: string }) {
  const t = useT();
  const mod = useModKey();
  const step = useGraphUndo(notebookId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const undo = useCallback(async () => {
    if (busyRef.current) return;
    const taken = takeGraphUndo(notebookId);
    if (!taken) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await taken.run();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [notebookId, t]);

  const offered = step !== null;
  useEffect(() => {
    if (!offered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement ||
          active.isContentEditable)
      )
        return;
      e.preventDefault();
      void undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [offered, undo]);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(timer);
  }, [error]);

  if (!step && !error) return null;
  return (
    <div
      role="status"
      data-graph-undo={step?.id ?? ""}
      className="menu-in flex max-w-[calc(100vw-32px)] items-center gap-3 rounded-full bg-card py-1.5 pr-2 pl-4 whitespace-nowrap shadow-float"
    >
      {error ? (
        <span className="pr-2 text-[13px] text-red-500">{error}</span>
      ) : (
        step && (
          <>
            <span className="max-w-[46vw] truncate text-[13px] text-sand-600">{step.label}</span>
            <button
              type="button"
              onClick={() => void undo()}
              disabled={busy}
              data-track="graph-undo"
              data-tip={`${t("outline.undo")}\n${mod}+Z`}
              className="shrink-0 rounded-full bg-clay px-3.5 py-1 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40 pointer-coarse:py-2.5"
            >
              {t("outline.undo")}
            </button>
            <button
              type="button"
              onClick={() => hideGraphUndo(notebookId)}
              data-track="graph-undo-close"
              aria-label={t("common.close")}
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-sand-100 hover:text-clay-700 pointer-coarse:size-9"
            >
              ✕
            </button>
          </>
        )
      )}
    </div>
  );
}

/** The steps for actions on links: each takes the undo ids the link routes
    answered with (lib/undo.ts). Undo puts the links back on the server and
    the graph draws them again. `after` runs once the links are back. */
export function useLinkUndo(notebookId: string) {
  const t = useT();
  const router = useRouter();
  return useCallback(
    (action: "accepted" | "dismissed" | "removed", undoIds: (string | null)[], after?: () => void) => {
      const ids = undoIds.filter((id): id is string => id !== null);
      if (ids.length === 0) return;
      const label =
        action === "removed"
          ? t("panes.graphUndoRemoved")
          : action === "accepted"
            ? ids.length === 1
              ? t("panes.graphUndoAccepted1")
              : t("panes.graphUndoAcceptedN", { n: ids.length })
            : ids.length === 1
              ? t("panes.graphUndoDismissed1")
              : t("panes.graphUndoDismissedN", { n: ids.length });
      pushGraphUndo(notebookId, {
        label,
        run: async () => {
          try {
            await undoOnServer(ids);
            after?.();
          } finally {
            router.refresh();
          }
        },
      });
    },
    [notebookId, router, t],
  );
}
