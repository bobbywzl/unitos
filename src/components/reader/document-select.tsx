"use client";

import { useEffect, useState } from "react";
import { CheckIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { Collapse } from "@/components/presence";
import { LoadingDots } from "@/components/thinking";
import { otherPlaces, readDocumentReach, type DocumentReach } from "@/components/reader/document-delete";

// Select in the document list (SPEC.md §6): the circle at the list's top
// right turns the rows into picks, each with a circle of its own, and the
// bar at the list's foot deletes the picked documents after one confirm.
// Every delete runs through Delete document's own route, one document at a
// time, so its rules hold (SPEC.md §5).

const EASE = "ease-[cubic-bezier(0.22,1,0.36,1)]";

/** The circle at the list's top right: Select, and Done while selecting. */
export function SelectButton({ selecting, onToggle }: { selecting: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <button
      onClick={onToggle}
      data-track="documents-select"
      aria-pressed={selecting}
      aria-label={t(selecting ? "panes.selectDone" : "panes.selectDocuments")}
      data-tip={t(selecting ? "panes.selectDone" : "panes.selectDocuments")}
      className={`flex size-[26px] shrink-0 items-center justify-center rounded-full border transition-[background-color,border-color,color,scale] duration-200 ${EASE} pointer-coarse:size-9 ${
        selecting
          ? "border-clay bg-clay text-clay-fg"
          : "border-sand-300 text-sand-500 hover:border-clay hover:bg-clay-100 hover:text-clay-800"
      }`}
    >
      <CheckIcon size={13} />
    </button>
  );
}

/** A row's circle: it slides in at the row's left as Select turns on, and
    fills when the row is picked. */
export function SelectCircle({ shown, on }: { shown: boolean; on: boolean }) {
  return (
    <span
      aria-hidden
      // -mr-2 takes back the row's gap while the circle is away.
      className={`flex shrink-0 items-center overflow-hidden transition-[width,opacity,margin,scale] duration-300 ${EASE} ${
        shown ? "w-[18px] scale-100 opacity-100" : "-mr-2 w-0 scale-50 opacity-0"
      }`}
    >
      <span
        className={`flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-[background-color,border-color] duration-200 ${
          on ? "border-clay bg-clay text-clay-fg" : "border-sand-400 bg-transparent"
        }`}
      >
        <CheckIcon
          size={11}
          className={`transition-[scale,opacity] duration-200 ${EASE} ${on ? "scale-100 opacity-100" : "scale-0 opacity-0"}`}
        />
      </span>
    </span>
  );
}

// What the picked documents' delete reaches, added up from each document's
// footprint: null while it loads.
type Reached = { annotations: number; elsewhere: boolean };

function useReached(ids: string[], asking: boolean, notebookId: string): Reached | null {
  const key = ids.join(",");
  const [state, setState] = useState<{ key: string; reached: Reached } | null>(null);
  useEffect(() => {
    if (!asking || key === "") return;
    let cancelled = false;
    void Promise.all(key.split(",").map((id) => readDocumentReach(id, true))).then((reaches) => {
      if (cancelled) return;
      // A document another account's project holds only leaves the reader's
      // projects: nothing of it goes.
      const own = reaches.filter((r): r is DocumentReach => r !== null && !r.shared);
      setState({
        key,
        reached: {
          annotations: own.reduce((sum, r) => sum + r.annotations, 0),
          elsewhere: own.some((r) => otherPlaces(r, notebookId).names.length > 0),
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [asking, key, notebookId]);
  return asking && state?.key === key ? state.reached : null;
}

/** The bar at the list's foot while selecting: All and Delete, then the
    confirm, "Delete 3?", with what goes with the documents. */
export function SelectBar({
  notebookId,
  ids,
  allIds,
  asking,
  busy,
  error,
  onAll,
  onAsk,
  onDelete,
}: {
  notebookId: string;
  /** The picked documents. */
  ids: string[];
  /** The rows All picks: the project's own list. */
  allIds: string[];
  asking: boolean;
  busy: boolean;
  error: string | null;
  onAll: (ids: string[]) => void;
  onAsk: (asking: boolean) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const n = ids.length;
  const reached = useReached(ids, asking, notebookId);
  const every = allIds.length > 0 && allIds.every((id) => ids.includes(id));
  const quiet = "rounded-full px-3 py-1 text-[12.5px] text-sand-600 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";
  return (
    <div className="flex flex-col border-t border-line px-3 pt-2 pb-2" data-no-drag>
      <Collapse open={asking}>
        {asking && (
          <div role="alertdialog" aria-label={t("panes.selectDeleteAsk", { n })} className="flex flex-col gap-0.5 px-1 pb-2">
            <p className="text-[13px] font-semibold text-ink">{t("panes.selectDeleteAsk", { n })}</p>
            {reached && reached.annotations > 0 && (
              <p className="text-[11.5px] text-sand-600">
                {reached.annotations === 1
                  ? t("panes.selectAnnotationsOne")
                  : t("panes.selectAnnotations", { n: reached.annotations })}
              </p>
            )}
            {reached?.elsewhere && <p className="text-[11.5px] text-sand-600">{t("panes.selectEveryProject")}</p>}
          </div>
        )}
      </Collapse>
      {error && <p className="px-1 pb-1.5 text-[11.5px] text-red-600">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        {asking ? (
          <button onClick={() => onAsk(false)} disabled={busy} data-track="documents-select-cancel" className={quiet}>
            {t("common.cancel")}
          </button>
        ) : allIds.length > 0 ? (
          <button
            onClick={() => onAll(every ? [] : allIds)}
            data-track="documents-select-all"
            className={quiet}
          >
            {t(every ? "panes.selectNone" : "panes.selectAll")}
          </button>
        ) : (
          <span />
        )}
        <button
          onClick={asking ? onDelete : () => onAsk(true)}
          data-track={asking ? "documents-select-delete-confirm" : "documents-select-delete"}
          // The confirm's Delete waits for what it reaches.
          disabled={n === 0 || busy || (asking && reached === null)}
          className={`flex min-h-[28px] items-center rounded-full px-3.5 py-1 text-[12.5px] font-semibold transition-[background-color,color,opacity] duration-200 disabled:opacity-40 ${
            asking
              ? "bg-red-600 text-white hover:bg-red-700"
              : "bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950 dark:hover:bg-red-900"
          }`}
        >
          {busy ? <LoadingDots /> : asking || n === 0 ? t("panes.selectDelete") : t("panes.selectDeleteCount", { n })}
        </button>
      </div>
    </div>
  );
}
