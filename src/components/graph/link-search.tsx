"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { isImeKey } from "@/lib/ime";
import { linkSearchWords, searchLinks } from "@/lib/graph/link-search";
import { markWords } from "@/lib/graph/search";
import type { GraphEdge, GraphEdgeLink } from "@/lib/types";

// Link search (SPEC.md §22): the field in the graph's head. The links that
// hold every word typed stand in a list under the field, a row each, the
// matched words bold. A click on a row, or Enter on the row the arrow keys
// chose, opens the link in its pair's links panel. The words stay in the
// field. The documents' text is never searched here (lib/graph/link-search.ts).
export function LinkSearch({ edges, onOpen }: { edges: GraphEdge[]; onOpen: (link: GraphEdgeLink) => void }) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const words = useMemo(() => linkSearchWords(query), [query]);
  const hits = useMemo(() => searchLinks(edges, words), [edges, words]);
  const open = focused && words.length > 0;
  const chosen = Math.min(active, hits.length - 1);
  useEffect(() => {
    if (open) document.querySelector(`[data-link-search-row="${chosen}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, chosen]);
  function openHit(link: GraphEdgeLink) {
    inputRef.current?.blur();
    onOpen(link);
  }
  return (
    <div className="relative z-30 w-[240px] max-w-full">
      <label className="flex items-center gap-2 rounded-full bg-sand-100 py-[7px] pr-2 pl-3 text-sand-600 shadow-soft focus-within:bg-card focus-within:ring-2 focus-within:ring-clay-300">
        <SearchIcon size={14} />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (isImeKey(e) || !open || hits.length === 0) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((chosen + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              openHit(hits[chosen].link);
            }
          }}
          placeholder={t("panes.linkSearch")}
          aria-label={t("panes.linkSearch")}
          data-track="graph-link-search"
          data-link-search
          // The label draws the focus ring; the page's own would double it.
          style={{ outline: "none" }}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-sand-900 placeholder:text-sand-500 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            // A press keeps the keys in the field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            data-track="graph-link-search-clear"
            aria-label={t("stitch.stitchPickClear")}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] text-sand-600 hover:bg-sand-200"
          >
            ✕
          </button>
        )}
      </label>
      {open && (
        <div
          role="listbox"
          aria-label={t("panes.linkSearch")}
          data-link-search-list={hits.length}
          onMouseDown={(e) => e.preventDefault()}
          className="menu-in absolute top-full right-0 mt-2 flex max-h-[min(60vh,520px)] w-[min(440px,calc(100vw-40px))] flex-col gap-0.5 overflow-y-auto rounded-[24px] bg-card p-2 shadow-float"
        >
          <p className="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-wide text-sand-500 uppercase">
            {hits.length === 0 ? t("stitch.searchNone") : hits.length === 1 ? t("panes.graphLinksOne") : t("panes.graphLinks", { n: hits.length })}
          </p>
          {hits.map(({ link, snippet }, index) => (
            <button
              key={link.id}
              type="button"
              role="option"
              aria-selected={index === chosen}
              data-link-search-row={index}
              data-track="graph-link-search-open"
              onClick={() => openHit(link)}
              onMouseMove={() => setActive(index)}
              className={`flex w-full items-start gap-2.5 rounded-[14px] px-3 py-2 text-left ${index === chosen ? "bg-clay-100" : "hover:bg-sand-100"}`}
            >
              {/* The curve's color: slate a reader's link, clay an AI link, a clay ring a recommended link. */}
              <span
                className="mt-[7px] h-[8px] w-[8px] shrink-0 rounded-full"
                style={
                  link.recommended
                    ? { border: "1.5px dotted var(--clay-600)" }
                    : { background: link.ai ? "var(--clay-600)" : "var(--kind-link)" }
                }
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="line-clamp-2 text-[14px] text-sand-700">
                  {markWords(snippet, words).map((run, i) =>
                    run.match ? (
                      <b key={i} className="font-semibold text-sand-900">
                        {run.text}
                      </b>
                    ) : (
                      <span key={i}>{run.text}</span>
                    ),
                  )}
                </span>
                <span className="truncate text-[12px] text-sand-500">
                  {link.fromTitle} ⇄ {link.toTitle}
                  {link.recommended ? ` · ${t("stitch.searchRecommended")}` : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
