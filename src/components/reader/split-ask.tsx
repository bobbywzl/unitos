"use client";

import { useState } from "react";
import { useT } from "@/components/lang-provider";
import { pageRangesLabel } from "@/lib/pdf-pages";
import { cutSlices, cutsLabel, planCuts, readCuts, type SplitPlan } from "@/lib/pdf-split";

// The split ask (SPEC.md §15): the upload box proposes to add a long PDF
// that holds several documents as several documents. The list shows the
// documents the cuts make; Split at holds the cuts, the first page of each
// new document, and the reader changes them there. Split adds the
// documents at the same time; Keep one adds the PDF as one document.
export function SplitAsk({ plan, onChoose }: { plan: SplitPlan; onChoose: (cuts: number[] | null) => void }) {
  const t = useT();
  const [text, setText] = useState(cutsLabel(planCuts(plan)));
  const read = readCuts(text, plan.pageCount);
  const cuts = "cuts" in read ? read.cuts : null;
  const slices = cuts ? cutSlices(cuts, plan.pageCount) : [];
  const problem = "error" in read ? read.error : null;
  const proposed = (from: number) => plan.slices.find((slice) => slice.from === from);
  return (
    <div className="flex flex-col gap-3" data-split-ask>
      <p className="text-[13px] font-semibold text-sand-800">
        {t("panes.splitTitle", { n: Math.max(2, slices.length) })}
      </p>
      <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-2xl bg-sand-100 p-2">
        {slices.map(([from, to]) => {
          const slice = proposed(from);
          return (
            <li key={from} className="flex items-baseline gap-2 px-2 py-1 text-[13px] text-sand-800" data-split-slice>
              <span className="w-16 shrink-0 tabular-nums text-sand-500">{pageRangesLabel([[from, to]])}</span>
              <span className="min-w-0 truncate">
                {slice?.title || t(slice?.kind === "slides" ? "panes.splitSlides" : "panes.splitDocument")}
              </span>
            </li>
          );
        })}
      </ul>
      <label className="flex items-center gap-2 text-xs text-sand-600">
        <span className="shrink-0">{t("panes.splitAt")}</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="5, 13"
          data-track="split-at"
          data-tip={
            problem ? t(problem === "past" ? "panes.splitAtPast" : "panes.splitAtFormat", { n: plan.pageCount }) : t("panes.splitAtExample")
          }
          aria-invalid={problem !== null}
          maxLength={400}
          className={`h-8 min-w-0 flex-1 rounded-full border bg-card px-3 text-[13px] text-sand-800 outline-none placeholder:text-sand-500 ${
            problem ? "border-red-400" : "border-line focus:border-clay"
          }`}
        />
      </label>
      <div className="flex items-center gap-2">
        <button
          onClick={() => cuts && cuts.length > 0 && onChoose(cuts)}
          disabled={!cuts || cuts.length === 0}
          data-track="split-do"
          className="rounded-full bg-clay px-5 py-2 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
        >
          {t("panes.splitDo")}
        </button>
        <button
          onClick={() => onChoose(null)}
          data-track="split-keep-one"
          className="rounded-full px-3.5 py-1.5 text-xs text-sand-600 hover:bg-clay-100 hover:text-clay-800"
        >
          {t("panes.splitKeepOne")}
        </button>
      </div>
    </div>
  );
}
