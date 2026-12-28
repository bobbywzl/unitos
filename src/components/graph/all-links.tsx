"use client";

import { useState } from "react";
import { useRouter } from "@/lib/held-router";
import { api } from "@/lib/api";
import { useT } from "@/components/lang-provider";
import { acceptBody } from "@/lib/links/reason-drafts";
import { useLinkUndo } from "@/components/graph/graph-undo";
import { undoIdOf } from "@/lib/graph/undo";

// Accept all and Dismiss all (SPEC.md §13): the two buttons at the head of a
// list of recommended links, for an editor, when the list holds two links
// at the least. A press asks first, in the same place: the button names how
// many links, "Dismiss 14", beside Cancel. Each link then goes through its
// own route, as its own Accept or Dismiss does (Accept with the description
// the reader typed on the link), four at a time, and the
// count runs while they go. A link that fails stays in the list. The Undo
// pill then takes the whole press back (graph-undo.tsx).

const TEXT_BUTTON = "rounded-full px-2 py-0.5 text-[12px] font-semibold disabled:opacity-40";
const AT_ONCE = 4;

export function AllLinksActions({
  notebookId,
  linkIds,
  drafts,
  onDraft,
  onError,
}: {
  notebookId: string;
  /** Undo of Accept all gives a typed description back as its draft. */
  onDraft?: (linkId: string, reason: string | null) => void;
  linkIds: string[];
  /** The descriptions typed on these links before Accept (lib/links/reason-drafts.ts). */
  drafts: Record<string, string>;
  onError: (text: string | null) => void;
}) {
  const t = useT();
  const router = useRouter();
  const [asking, setAsking] = useState<"accept" | "dismiss" | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const n = linkIds.length;
  const linkUndo = useLinkUndo(notebookId);

  async function run(action: "accept" | "dismiss") {
    if (done !== null) return;
    const ids = [...linkIds];
    setDone(0);
    onError(null);
    let failure: string | null = null;
    let next = 0;
    const undoIds: (string | null)[] = [];
    const typed = Object.fromEntries(ids.flatMap((id) => (drafts[id] ? [[id, drafts[id]] as const] : [])));
    async function worker() {
      while (next < ids.length) {
        const id = ids[next++];
        try {
          undoIds.push(
            undoIdOf(
              await (action === "accept" ? api(`/api/links/${id}`, "PATCH", acceptBody(drafts, id)) : api(`/api/links/${id}`, "DELETE")),
            ),
          );
        } catch (err) {
          failure ??= err instanceof Error ? err.message : t("common.requestFailed");
        }
        setDone((d) => (d ?? 0) + 1);
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    onError(failure);
    linkUndo(action === "accept" ? "accepted" : "dismissed", undoIds, () => {
      for (const [id, reason] of Object.entries(typed)) onDraft?.(id, reason);
    });
    setAsking(null);
    setDone(null);
    router.refresh();
  }

  if (n < 2) return null;
  if (done !== null) {
    return (
      <span data-all-links-progress className="ml-auto text-[12px] font-normal text-sand-600">
        {done} / {n}
      </span>
    );
  }
  if (asking) {
    return (
      <span data-all-links-ask={asking} className="ml-auto flex items-center gap-1.5">
        <button
          onClick={() => void run(asking)}
          data-track={asking === "accept" ? "links-accept-all-confirm" : "links-dismiss-all-confirm"}
          className={
            asking === "accept"
              ? "rounded-full bg-sage-600 px-3 py-1 text-[12px] font-semibold text-sage-fg hover:bg-sage-700"
              : "rounded-full bg-red-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-red-700"
          }
        >
          {t(asking === "accept" ? "panes.acceptAllLinksYes" : "panes.dismissAllLinksYes", { n })}
        </button>
        <button
          onClick={() => setAsking(null)}
          data-track="links-all-cancel"
          className="rounded-full bg-card px-3 py-1 text-[12px] font-semibold text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
        >
          {t("common.cancel")}
        </button>
      </span>
    );
  }
  return (
    <span className="ml-auto flex items-center gap-0.5">
      <button
        onClick={() => setAsking("accept")}
        data-track="links-accept-all"
        className={`${TEXT_BUTTON} text-sage-700 hover:bg-sage-600 hover:text-sage-fg`}
      >
        {t("panes.acceptAllLinks")}
      </button>
      <button
        onClick={() => setAsking("dismiss")}
        data-track="links-dismiss-all"
        className={`${TEXT_BUTTON} text-sand-600 hover:bg-clay-100 hover:text-clay-800`}
      >
        {t("panes.dismissAllLinks")}
      </button>
    </span>
  );
}
