"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ACCEPT_CLASS, REJECT_CLASS } from "@/components/assistant/decision-classes";
import { hasSuggestRun, SUGGEST_EVENT, type SuggestRequest } from "@/components/assistant/suggestion-row";
import { ChevronDownIcon, SparkleIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { showCitedNote } from "@/components/markdown";
import { actionBlockId, dropEdit, editCount, markNoteEdit, pendingEdits, subscribeEdits, type EditNoticeItem } from "@/lib/assistant/edit-notice";
import { annotationKindColor } from "@/lib/annotations/kind";
import type { AssistantAction } from "@/lib/types";

// The edit notice (SPEC.md §7): the card at the window's top right that
// lists the changes the assistant proposes outside the open document. One
// line says how many and where; opened, it lists each document and each
// note. A document's row opens that document at the change, where its
// reader takes the changes for approval (the plan card, or the assistant's
// suggestions); a note's row carries Accept and Reject itself. Nothing is
// written before the reader approves.

type DocumentItem = Extract<EditNoticeItem, { kind: "document" }>;
type SuggestAction = Extract<AssistantAction, { type: "suggest" }>;

// How long an opened document's reader has to take its changes.
const ARRIVE_MS = 20_000;
const ARRIVE_STEP_MS = 300;

const plural = (n: number) => (n === 1 ? "" : "s");

/** Hands a document's changes to the reader that shows it: the plan card
    takes the actions, and the page takes a suggest action as the
    assistant's suggestions. `done` keeps what a reader took already, so a
    second try sends the rest alone. True once every part is taken. */
function deliver(item: DocumentItem, done: { plan: boolean; suggest: boolean }): boolean {
  const suggest = item.actions.find((a): a is SuggestAction => a.type === "suggest");
  const rest = item.actions.filter((a) => a.type !== "suggest");
  if (!done.plan && rest.length > 0) {
    const detail = { documentId: item.documentId, actions: rest, warnings: item.warnings, taken: false };
    window.dispatchEvent(new CustomEvent("dissect:assistant-plan", { detail }));
    done.plan = detail.taken;
  }
  if (!done.suggest && suggest) {
    const request: SuggestRequest = {
      documentId: item.documentId,
      key: `notice-${item.id}`,
      command: (item.command.trim() || suggest.instruction).slice(0, 4000),
      instruction: suggest.instruction,
      blockIds: suggest.blockIds,
      sections: suggest.sections,
      reorder: suggest.reorder,
      material: item.material,
      history: item.history,
    };
    window.dispatchEvent(new CustomEvent(SUGGEST_EVENT, { detail: request }));
    done.suggest = hasSuggestRun(request.key);
  }
  return (done.plan || rest.length === 0) && (done.suggest || !suggest);
}

export function EditNotice() {
  const t = useT();
  const router = useRouter();
  const notebookId = /^\/n\/([^/?#]+)/.exec(usePathname() ?? "")?.[1] ?? null;
  const items = useSyncExternalStore(subscribeEdits, () => pendingEdits(notebookId), () => pendingEdits(null));
  const [open, setOpen] = useState(false);
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  // The document the reader is on the way to, and what its reader took.
  const arriving = useRef<{ item: DocumentItem; done: { plan: boolean; suggest: boolean }; timer: number } | null>(null);

  const stopArriving = useCallback(() => {
    if (arriving.current) window.clearInterval(arriving.current.timer);
    arriving.current = null;
  }, []);
  useEffect(() => stopArriving, [stopArriving]);

  if (!notebookId || items.length === 0) return null;

  const openDocument = (item: DocumentItem) => {
    stopArriving();
    setError(null);
    const done = { plan: false, suggest: false };
    if (deliver(item, done)) {
      const blockId = item.actions.map(actionBlockId).find(Boolean);
      if (blockId) window.dispatchEvent(new CustomEvent("dissect:flash-block", { detail: { blockId } }));
      dropEdit(notebookId, item.id);
      return;
    }
    // Another document: open it at the change, then its reader takes them.
    const blockId = item.actions.map(actionBlockId).find(Boolean);
    router.push(`/n/${notebookId}?doc=${encodeURIComponent(item.documentId)}${blockId ? `&block=${encodeURIComponent(blockId)}` : ""}`);
    let tries = 0;
    const timer = window.setInterval(() => {
      const now = arriving.current;
      if (!now) return;
      const here = new URLSearchParams(window.location.search).get("doc");
      if (here === item.documentId && deliver(item, now.done)) {
        stopArriving();
        dropEdit(notebookId, item.id);
      } else if (++tries * ARRIVE_STEP_MS > ARRIVE_MS) {
        stopArriving();
        // A part a reader took is not sent again.
        if (now.done.plan || now.done.suggest) dropEdit(notebookId, item.id);
        else setError({ id: item.id, text: t("assistant.editNoticeNotOpened") });
      }
    }, ARRIVE_STEP_MS);
    arriving.current = { item, done, timer };
  };

  // Accept writes the new text; Undo writes the old text back. Either way
  // the text the write replaces stays a version in the note's history, and
  // the note keeps its sources.
  const writeNote = async (item: Extract<EditNoticeItem, { kind: "note" }>, accept: boolean) => {
    setBusy(item.id);
    setError(null);
    const [content, baseContent] = accept ? [item.action.content, item.action.before] : [item.action.before, item.action.content];
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(item.action.noteId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // baseContent: a note changed since is not written over.
        body: JSON.stringify({ content, baseContent, newEdit: true, keepBefore: true, keepSources: true }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(res.status === 409 ? t("assistant.editNoticeNoteChanged") : (json?.error ?? t("assistant.failedServer")));
      }
      markNoteEdit(notebookId, item.id, accept);
      router.refresh();
    } catch (err) {
      setError({ id: item.id, text: err instanceof Error ? err.message : t("assistant.failedServer") });
    } finally {
      setBusy(null);
    }
  };

  // The line counts what still waits; an accepted note's row stays for Undo.
  const waiting = items.filter((item) => !(item.kind === "note" && item.accepted));
  const count = editCount(waiting);
  const places = (waiting.length > 0 ? waiting : items).map((item) => (item.kind === "document" ? item.title : t(item.action.annotation ? "assistant.editNoticeAnnotation" : "assistant.editNoticeNote")));
  const where = places.length > 1 ? `${places[0]} +${places.length - 1}` : places[0];
  const rowButton = "min-w-0 flex-1 rounded-lg px-1.5 py-1 text-left hover:bg-sand-100";
  const smallReject = `${REJECT_CLASS} shrink-0 px-2`;

  return (
    <aside
      data-track-surface="edit-notice"
      aria-label={t("assistant.editNotice", { n: count, s: plural(count) })}
      className="fixed top-14 right-3 z-[55] w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-card text-[12.5px] text-sand-800 shadow-float print:hidden"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-track="edit-notice:toggle"
        className="flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left"
      >
        <span style={{ color: annotationKindColor("assistant", null) }}>
          <SparkleIcon size={14} />
        </span>
        <span className="shrink-0 font-semibold">{count > 0 ? t("assistant.editNotice", { n: count, s: plural(count) }) : t("assistant.editNoticeAccepted")}</span>
        <span className="min-w-0 flex-1 truncate text-sand-600">{where}</span>
        <ChevronDownIcon size={14} className={`shrink-0 text-sand-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto border-t border-line px-1.5 py-1.5">
          {items.map((item) => (
            <li key={item.id} className="flex flex-col">
              <div className="flex items-start gap-1.5">
                {item.kind === "document" ? (
                  <>
                    <button type="button" onClick={() => openDocument(item)} data-track="edit-notice:open" data-tip={t("assistant.editNoticeOpen")} className={rowButton}>
                      <span className="block truncate font-semibold">{item.title}</span>
                      {item.actions.slice(0, 3).map((action, i) => (
                        <span key={i} className="block truncate text-sand-600">
                          {action.description}
                        </span>
                      ))}
                      {item.actions.length > 3 && <span className="block text-sand-500">+{item.actions.length - 3}</span>}
                    </button>
                    <button type="button" onClick={() => dropEdit(notebookId, item.id)} data-track="edit-notice:reject" className={`${smallReject} mt-1`}>
                      {t("common.reject")}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenNote((id) => (id === item.id ? null : item.id));
                        void showCitedNote(item.action.noteId, (href) => router.push(href));
                      }}
                      data-track="edit-notice:show-note"
                      data-tip={t("assistant.editNoticeOpen")}
                      className={rowButton}
                    >
                      <span className="block truncate font-semibold">{t(item.action.annotation ? "assistant.editNoticeAnnotation" : "assistant.editNoticeNote")}</span>
                      <span className="block truncate text-sand-600">{item.action.description}</span>
                    </button>
                    <span className="mt-1 flex shrink-0 gap-1">
                      {item.accepted ? (
                        <>
                          <button type="button" disabled={busy === item.id} onClick={() => void writeNote(item, false)} data-track="edit-notice:undo" className={smallReject}>
                            {t("assistant.noteAssistantUndo")}
                          </button>
                          <button type="button" onClick={() => dropEdit(notebookId, item.id)} data-track="edit-notice:done" className={smallReject}>
                            {t("common.done")}
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" disabled={busy === item.id} onClick={() => void writeNote(item, true)} data-track="edit-notice:accept" className={`${ACCEPT_CLASS} px-2`}>
                            {t("common.accept")}
                          </button>
                          <button type="button" onClick={() => dropEdit(notebookId, item.id)} data-track="edit-notice:reject" className={smallReject}>
                            {t("common.reject")}
                          </button>
                        </>
                      )}
                    </span>
                  </>
                )}
              </div>
              {item.kind === "note" && openNote === item.id && (
                <p className="mx-1.5 mt-1 max-h-40 overflow-y-auto rounded-lg bg-sand-100 px-2 py-1.5 whitespace-pre-wrap text-sand-800">{item.action.content}</p>
              )}
              {error?.id === item.id && <p className="mx-1.5 mt-1 text-[11.5px] font-medium text-amber-700 dark:text-amber-400">⚠ {error.text}</p>}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
