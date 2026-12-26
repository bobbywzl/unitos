"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useRouter } from "@/lib/held-router";
import { useCollab } from "@/components/collab/collab-context";
import { LinkIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { setPendingLink, startLinkOnNoteCard, usePendingLink } from "@/lib/links/pending";
import type { NoteLinkView } from "@/lib/types";

// A link that starts on a note's own card (SPEC.md §13). Two ways in: the
// link button at the card's top left corner, shown on hover, and Link over
// words selected inside the note. Either makes the note the pending link's
// first end; every other note then carries Link here (link-here.tsx). The
// server finds the note's document, so the card names none.

/** The link button at a note's top left corner. Pressed again, it gives the
    link up. The card is the positioned group it shows on the hover of. */
export function NoteLinkButton({ notebookId, noteId, words }: { notebookId: string; noteId: string; words: string }) {
  const t = useT();
  const pending = usePendingLink(notebookId);
  const active = pending?.noteId === noteId && pending.fromNote === true;
  return (
    <button
      type="button"
      data-note-link={noteId}
      data-no-drag
      data-track="note-link"
      aria-pressed={active}
      aria-label={t("reader.linkFromNote")}
      data-tip={active ? t("reader.cancelLink") : t("reader.linkFromNote")}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (active) setPendingLink(notebookId, null);
        else startLinkOnNoteCard(notebookId, { noteId, documentId: "", words });
      }}
      // A tab that fills the card's own corner: nothing outside the card, so
      // no list clips it, and clear of the chevron beside it.
      className={`absolute top-0 left-0 z-10 flex size-[21px] items-center justify-center rounded-tl-2xl rounded-br-[10px] transition-opacity focus-visible:opacity-100 pointer-coarse:size-6 ${
        active
          ? "bg-[color:var(--kind-link)] text-white opacity-100"
          : "bg-[color:color-mix(in_srgb,var(--kind-link)_16%,transparent)] text-[color:var(--kind-link)] opacity-0 group-hover/edit:opacity-100 group-hover/note:opacity-100 hover:bg-[color:var(--kind-link)] hover:text-white pointer-coarse:group-data-[note-editing]/edit:opacity-100"
      }`}
    >
      <LinkIcon size={11} />
    </button>
  );
}

type Pick = { noteId: string; words: string; x: number; y: number };

/** The selection inside an accepted note's card, if there is one: the words
    of the note the reader selected, in its text or in its editor. */
function pickedInNote(): Pick | null {
  const active = document.activeElement;
  // A plain field (the title) keeps its own selection.
  if (active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === "text")) {
    const card = active.closest<HTMLElement>("[data-note-id][data-note-status='ACCEPTED']");
    const start = active.selectionStart ?? 0;
    const end = active.selectionEnd ?? 0;
    if (!card || end <= start || active.closest("[data-note-assistant], [data-reply-thread]")) return null;
    const words = active.value.slice(start, end).trim();
    const box = active.getBoundingClientRect();
    return words ? { noteId: card.dataset.noteId ?? "", words, x: box.left + box.width / 2, y: box.top } : null;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const element = (node: Node) => (node instanceof Element ? node : node.parentElement);
  const card = element(range.startContainer)?.closest<HTMLElement>("[data-note-id][data-note-status='ACCEPTED']");
  if (!card || card !== element(range.endContainer)?.closest("[data-note-id]")) return null;
  // The note's assistant and its replies are not the note's words.
  if (element(range.startContainer)?.closest("[data-note-assistant], [data-reply-thread], button")) return null;
  const words = selection.toString().trim();
  const box = range.getBoundingClientRect();
  if (!words || (box.width === 0 && box.height === 0)) return null;
  return { noteId: card.dataset.noteId ?? "", words, x: box.left + box.width / 2, y: box.top };
}

/** Link over words selected inside a note: one for the whole page. */
export function NoteSelectionLink({ notebookId }: { notebookId: string }) {
  const t = useT();
  const { canEdit } = useCollab();
  const [pick, setPick] = useState<Pick | null>(null);
  useEffect(() => {
    if (!canEdit) return;
    let frame = 0;
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPick(pickedInNote()));
    };
    const hide = () => setPick(null);
    document.addEventListener("selectionchange", read);
    document.addEventListener("pointerup", read);
    document.addEventListener("keyup", read);
    window.addEventListener("scroll", hide, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", read);
      document.removeEventListener("pointerup", read);
      document.removeEventListener("keyup", read);
      window.removeEventListener("scroll", hide, true);
    };
  }, [canEdit]);
  if (!pick || !pick.noteId) return null;
  return (
    <button
      type="button"
      data-note-selection-link
      data-no-drag
      data-track="note-selection-link"
      // The press must not take the selection, nor close the note's editor.
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        startLinkOnNoteCard(notebookId, { noteId: pick.noteId, documentId: "", words: pick.words, quote: pick.words });
        window.getSelection()?.removeAllRanges();
        setPick(null);
      }}
      style={{ left: Math.max(44, Math.min(pick.x, window.innerWidth - 44)), top: Math.max(8, pick.y - 36) }}
      className="menu-in fixed z-[70] flex -translate-x-1/2 items-center gap-1 rounded-full bg-[color:var(--kind-link)] px-3 py-1 text-[12px] font-semibold whitespace-nowrap text-white shadow-float print:hidden"
    >
      <LinkIcon size={12} />
      {t("reader.linkFromNote")}
    </button>
  );
}

/** The note's links, under its words: one row per link, the other end's
    words. A click opens the other end; ✕ removes the link. */
export function NoteLinks({ links, className = "" }: { links: NoteLinkView[] | undefined; className?: string }) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  const [removed, setRemoved] = useState<string[]>([]);
  const shown = (links ?? []).filter((l) => !removed.includes(l.id));
  if (shown.length === 0) return null;
  function open(link: NoteLinkView) {
    // The other note is on this page: open it here.
    const card = link.kind === "note" && link.noteId ? document.querySelector<HTMLElement>(`[data-note-id="${link.noteId}"]`) : null;
    if (card && card.getClientRects().length > 0) {
      window.dispatchEvent(new CustomEvent("dissect:open-note", { detail: { noteId: link.noteId } }));
      requestAnimationFrame(() => {
        const now = document.querySelector<HTMLElement>(`[data-note-id="${link.noteId}"]`) ?? card;
        now.scrollIntoView({ behavior: "smooth", block: "center" });
        now.classList.add("anchor-flash");
        setTimeout(() => now.classList.remove("anchor-flash"), 2000);
      });
      return;
    }
    router.push(link.href);
  }
  async function remove(link: NoteLinkView) {
    setRemoved((ids) => [...ids, link.id]);
    try {
      await api(`/api/links/${link.id}`, "DELETE");
      router.refresh();
    } catch {
      setRemoved((ids) => ids.filter((id) => id !== link.id));
    }
  }
  return (
    <div data-note-links data-no-drag className={`flex flex-wrap items-center gap-1 ${className}`}>
      {shown.map((link) => (
        <span
          key={link.id}
          data-note-link-row={link.id}
          className="group/link flex max-w-full min-w-0 items-center rounded-full bg-sand-100 text-[11.5px] leading-[18px] text-sand-800 hover:bg-clay-100"
        >
          <button
            type="button"
            data-track="note-link-open"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              open(link);
            }}
            className="flex min-w-0 items-center gap-1 py-0.5 pr-1 pl-2 hover:text-clay-800"
          >
            <span className="flex shrink-0 text-[color:var(--kind-link)]">
              <LinkIcon size={11} />
            </span>
            <span className="truncate">{link.text}</span>
          </button>
          {canEdit && (
            <button
              type="button"
              data-track="note-link-remove"
              aria-label={t("common.remove")}
              data-tip={t("common.remove")}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void remove(link);
              }}
              className="mr-1 flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] text-sand-500 opacity-0 group-hover/link:opacity-100 hover:bg-sand-200 hover:text-clay-800 focus-visible:opacity-100 pointer-coarse:opacity-100"
            >
              ✕
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
