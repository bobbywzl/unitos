"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { setCommentResolved } from "@/lib/annotations/resolve";
import { isImeKey } from "@/lib/ime";
import type { AnnotationItem, NoteView, SectionView } from "@/lib/types";
import { useCollab } from "@/components/collab/collab-context";
import { ChevronLeftIcon, MoreIcon, PlusIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { shortNoteId } from "@/components/outline/note-id";
import { NOTE_ABSORBED_EVENT } from "@/components/outline/use-outline";
import { referenceMarkdownForDrop } from "@/components/outline/reference-drop";
import { ANNOTATION_KIND_KEY } from "@/lib/annotations/kind";
import { postUndoPill } from "@/lib/notes/undo-pill";
import { refreshWhenOnline } from "@/lib/offline/queue";
import { flatSections, menuRowClass as item, NotePicker } from "@/components/reader/note-picker";
import { annotationReferenceOf, annotationSummary } from "@/components/panels/annotation-card";
import { LinkHere } from "@/components/links/link-here";
import { startLinkFromNote } from "@/lib/links/pending";

// The menu on every annotation card (SPEC.md §6): the three dots at the
// right of the header open it, collapsed or not. It puts the annotation into
// notes without a drag — Add to note opens one list: New note makes a note
// of it, in a section the reader picks, and the Notes tab opens on that
// note; a note of the list takes what a hold of the card dropped on it
// lands, with the Undo pill —
// and carries Link, Delete, and a resolved comment's Reopen. A double-click
// on the card jumps to its mark (annotation-card.tsx). Either way the annotation stays where it
// is, still painted in the article: a note gets its own copy of the text
// and the anchors. The notes list is the NotePicker (reader/note-picker.tsx),
// the same list the reader's Add to notes draws.

type Mode = "menu" | "notes";

export function AnnotationMenu({
  annotation,
  notebookId,
  documentId,
  sections,
  onDelete,
}: {
  annotation: AnnotationItem;
  notebookId: string;
  documentId: string | null;
  /** The project's sections with their notes: where the annotation can go. */
  sections: SectionView[];
  onDelete: (id: string) => Promise<void>;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("menu");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the last action did, shown under the header for a moment.
  const [done, setDone] = useState<string | null>(null);
  const flat = flatSections(sections);

  function close() {
    setOpen(false);
    setMode("menu");
    setError(null);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isImeKey(e)) close();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 3500);
    return () => clearTimeout(timer);
  }, [done]);

  async function run(action: () => Promise<string>) {
    if (working) return;
    setWorking(true);
    setError(null);
    try {
      const message = await action();
      close();
      if (message) setDone(message);
      // Offline the write is queued: a refresh would load the page anew.
      refreshWhenOnline(router);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setWorking(false);
    }
  }

  /** New note: a note of the annotation's text and anchors, in this section.
      The Notes tab opens on it. */
  function newNote(sectionId: string, label: string) {
    void run(async () => {
      const note = await api<{ id?: string }>("/api/notes", "POST", { sectionId, fromAnnotationId: annotation.id });
      if (note?.id) window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId: note.id } }));
      return t("panels.annotationNoteMade", { id: note?.id ? shortNoteId(note.id) : "", section: label });
    });
  }

  /** Add to a note: what a hold of the card dropped on the note lands
      (SPEC.md §6) — the quote, the annotation reference row, and the text
      under it, with copies of its anchors as the note's sources — and the
      Undo pill takes it back out. */
  function addTo(note: NoteView) {
    void run(async () => {
      const message = t("panels.annotationNoteAdded", { id: shortNoteId(note.id) });
      if (!documentId) {
        // Anchored in no document: no reference can point to it; its text joins.
        await api("/api/notes/merge", "POST", { targetId: note.id, sourceIds: [annotation.id], mode: "join" });
        return message;
      }
      const reference = annotationReferenceOf(
        annotation,
        documentId,
        t(ANNOTATION_KIND_KEY[annotation.kind]),
        annotation.gist ?? annotationSummary(annotation),
      );
      const markdown = await referenceMarkdownForDrop(notebookId, reference, t);
      const answer = await api<{ content?: unknown; addedSourceIds?: unknown } | null>(`/api/notes/${note.id}`, "PATCH", {
        append: markdown,
        ...(reference.quote ? { copySourcesFrom: annotation.id } : {}),
      });
      window.dispatchEvent(new CustomEvent(NOTE_ABSORBED_EVENT, { detail: { noteId: note.id } }));
      const after = typeof answer?.content === "string" ? answer.content : null;
      const before = after?.endsWith(markdown) ? after.slice(0, -markdown.length).replace(/\n+$/, "") : null;
      const added = Array.isArray(answer?.addedSourceIds)
        ? answer.addedSourceIds.filter((id): id is string => typeof id === "string")
        : [];
      // Undo takes the words and the copied sources back out, while the
      // note still reads as the add left it: newer words are never undone.
      const taken =
        after !== null && before
          ? postUndoPill({
              message,
              undo: async () => {
                await api(`/api/notes/${note.id}`, "PATCH", {
                  content: before,
                  baseContent: after,
                  ...(added.length > 0 ? { removeSources: added } : {}),
                });
                refreshWhenOnline(router);
              },
            })
          : false;
      // No pill on this page: the line under the menu says it.
      return taken ? "" : message;
    });
  }

  /** Reopen: the resolved comment paints again; its card moving back under
      Comments says so. */
  function reopen() {
    void run(async () => {
      await setCommentResolved(annotation.id, false);
      return "";
    });
  }

  return (
    <div ref={rootRef} className="relative flex shrink-0 items-center gap-1.5">
      {/* While a link is pending, the annotation can be its other end (SPEC.md §13). */}
      {canEdit && !annotation.resolved && <LinkHere notebookId={notebookId} noteId={annotation.id} />}
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        data-track="annotation-menu"
        data-no-drag
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("panels.annotationMenu")}
        data-tip={t("panels.annotationMenuTitle")}
        className="flex size-[22px] items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:-m-[7px] pointer-coarse:size-9"
      >
        <MoreIcon size={14} />
      </button>
      {done && !open && (
        <span className="absolute top-full right-0 z-20 mt-1 rounded-full bg-sage-600 px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-sage-fg shadow-soft">
          {done}
        </span>
      )}
      {open && (
        <div
          role="menu"
          className="menu-in absolute top-full right-0 z-30 mt-1 w-64 rounded-2xl border border-line bg-card p-1.5 shadow-float"
        >
          {mode !== "menu" && (
            <button
              type="button"
              onClick={() => setMode("menu")}
              className={`${item} text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase`}
            >
              <ChevronLeftIcon size={12} />
              {t("panels.annotationAddToNote")}
            </button>
          )}
          {error && <p className="px-2.5 py-1 text-[11px] text-red-500">{error}</p>}

          {mode === "menu" && (
            <>
              {canEdit && annotation.resolved && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={working}
                  onClick={reopen}
                  data-track="comment-reopen"
                  data-tip={t("panels.reopenCommentTitle")}
                  className={item}
                >
                  {t("common.reopen")}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={working}
                  onClick={() => setMode("notes")}
                  data-track="annotation-add-to-note"
                  className={item}
                >
                  {t("panels.annotationAddToNote")}
                </button>
              )}
              {/* Link across texts (SPEC.md §13): the annotation is a
                  link's first end; the other end is a passage, another
                  annotation, or a note. */}
              {canEdit && documentId && annotation.sourceId && !annotation.orphaned && !annotation.resolved && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    startLinkFromNote(notebookId, {
                      noteId: annotation.id,
                      documentId,
                      words: annotation.quotedText ?? annotationSummary(annotation),
                    });
                  }}
                  data-track="annotation-link"
                  className={item}
                >
                  {t("panels.annotationLink")}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={working}
                  onClick={() => {
                    close();
                    void onDelete(annotation.id);
                  }}
                  data-track="annotation-delete"
                  className={`${item} text-red-500 hover:text-red-700`}
                >
                  {t("common.delete")}
                </button>
              )}
            </>
          )}

          {/* One list: a new note first, one row per section, then the notes. */}
          {mode === "notes" && flat.length > 0 && (
            <div className="mb-1 flex max-h-32 flex-col overflow-y-auto border-b border-line pb-1">
              {flat.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="menuitem"
                  disabled={working}
                  onClick={() => newNote(s.id, s.label)}
                  data-track="annotation-new-note"
                  className={item}
                >
                  <PlusIcon size={12} />
                  <span className="min-w-0 flex-1 truncate">
                    {flat.length === 1 ? t("panels.annotationNewNote") : t("panels.annotationNewNoteIn", { section: s.label })}
                  </span>
                </button>
              ))}
            </div>
          )}
          {mode === "notes" && (
            <NotePicker
              sections={sections}
              onPick={addTo}
              onEscape={() => setMode("menu")}
              disabled={working}
              track="annotation-add-to-note-pick"
            />
          )}
        </div>
      )}
    </div>
  );
}
