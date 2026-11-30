"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { REJECT_CLASS } from "@/components/assistant/decision-classes";
import { hasSuggestRun, SUGGEST_EVENT, type SuggestRequest } from "@/components/assistant/suggestion-row";
import { ChevronDownIcon, SparkleIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { actionBlockId, dropEdit, editCount, pendingEdits, subscribeEdits, type EditNoticeItem } from "@/lib/assistant/edit-notice";
import { annotationKindColor } from "@/lib/annotations/kind";
import type { AssistantAction } from "@/lib/types";

// The edit notice (SPEC.md §7): the card at the window's top right that
// lists the changes the assistant proposes outside the open document. One
// line says how many and where; opened, it lists each document. A
// document's row opens that document at the change, where its reader takes
// the changes for approval (the plan card, or the assistant's suggestions);
// Reject drops them. Nothing is written before the reader approves.

type DocumentItem = EditNoticeItem;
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

  const count = editCount(items);
  const where = items.length > 1 ? `${items[0].title} +${items.length - 1}` : items[0].title;
  const rowButton = "min-w-0 flex-1 rounded-lg px-1.5 py-1 text-left hover:bg-sand-100";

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
        <span className="shrink-0 font-semibold">{t("assistant.editNotice", { n: count, s: plural(count) })}</span>
        <span className="min-w-0 flex-1 truncate text-sand-600">{where}</span>
        <ChevronDownIcon size={14} className={`shrink-0 text-sand-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto border-t border-line px-1.5 py-1.5">
          {items.map((item) => (
            <li key={item.id} className="flex flex-col">
              <div className="flex items-start gap-1.5">
                <button type="button" onClick={() => openDocument(item)} data-track="edit-notice:open" data-tip={t("assistant.editNoticeOpen")} className={rowButton}>
                  <span className="block truncate font-semibold">{item.title}</span>
                  {item.actions.slice(0, 3).map((action, i) => (
                    <span key={i} className="block truncate text-sand-600">
                      {action.description}
                    </span>
                  ))}
                  {item.actions.length > 3 && <span className="block text-sand-500">+{item.actions.length - 3}</span>}
                </button>
                <button type="button" onClick={() => dropEdit(notebookId, item.id)} data-track="edit-notice:reject" className={`${REJECT_CLASS} mt-1 shrink-0 px-2`}>
                  {t("common.reject")}
                </button>
              </div>
              {error?.id === item.id && <p className="mx-1.5 mt-1 text-[11.5px] font-medium text-amber-700 dark:text-amber-400">⚠ {error.text}</p>}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}