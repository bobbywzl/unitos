"use client";

import { useEffect, useMemo, useState } from "react";
import { BoltIcon, LinkIcon, PageIcon, SearchIcon, SparkleIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import type { Intent } from "@/lib/graph/intent";
import { holdsWords, markWords, searchGraph, searchWords, type TextHit } from "@/lib/graph/search";
import type { GraphEdge, GraphEdgeLink, GraphNode } from "@/lib/types";

// The search panel of the graph assistant (SPEC.md §22): what is typed in
// the assistant's box is matched against the project as it is typed, before
// anything is sent — the documents' titles, the links, and the documents'
// text — and the matches stand in a panel over the box, a row each, the
// matched words bold. The first row sends the words to the assistant, as
// Enter does, and reads the intent of the words: Ask or Task. A click on a row, or Enter on the row the arrow keys chose,
// opens it: a document's links panel, a link in its pair's links panel, a
// passage in its document.

export type SearchRow =
  | { kind: "document"; key: string; node: GraphNode }
  | { kind: "link"; key: string; link: GraphEdgeLink; snippet: string }
  | { kind: "text"; key: string; hit: TextHit };

const DEBOUNCE_MS = 160;

/** The rows for what is typed: titles and links at once, the documents'
    text when the route answers. words: empty when the text is not a search. */
export function useAssistantSearch(notebookId: string, query: string, nodes: GraphNode[], edges: GraphEdge[]) {
  const words = useMemo(() => searchWords(query), [query]);
  const wordsKey = words.join(" ");
  const local = useMemo(() => searchGraph(nodes, edges, words), [nodes, edges, words]);
  const [text, setText] = useState<{ key: string; hits: TextHit[] }>({ key: "", hits: [] });
  useEffect(() => {
    if (!wordsKey) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/notebooks/${notebookId}/search?q=${encodeURIComponent(wordsKey)}`, { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<{ hits: TextHit[] }>) : { hits: [] }))
        .then((data) => setText({ key: wordsKey, hits: data.hits }))
        .catch(() => {});
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [notebookId, wordsKey]);
  const rows = useMemo<SearchRow[]>(() => {
    if (!wordsKey) return [];
    return [
      ...local.documents.map((node) => ({ kind: "document" as const, key: `d:${node.id}`, node })),
      ...local.links.map(({ link, snippet }) => ({ kind: "link" as const, key: `l:${link.id}`, link, snippet })),
      // The rows of the words before these stay until the new ones land, so
      // the panel does not blink while the reader types.
      ...(text.key === wordsKey ? text.hits : text.hits.filter((hit) => holdsWords(hit.snippet, words))).map((hit) => ({ kind: "text" as const, key: `t:${hit.blockId}`, hit })),
    ];
  }, [local, text, wordsKey, words]);
  return { words, rows };
}

function Marked({ text, words }: { text: string; words: string[] }) {
  return (
    <>
      {markWords(text, words).map((run, i) =>
        run.match ? (
          <b key={i} className="font-semibold text-sand-900">
            {run.text}
          </b>
        ) : (
          <span key={i}>{run.text}</span>
        ),
      )}
    </>
  );
}

/** The word for each intent. */
export const INTENT_LABEL = { ask: "stitch.intentAsk", task: "stitch.intentTask" } as const satisfies Record<Intent, string>;

const GROUPS = [
  ["document", "stitch.searchDocuments"],
  ["link", "stitch.searchLinks"],
  ["text", "stitch.searchText"],
] as const;

export function AssistantSearchPanel({
  query,
  words,
  rows,
  active,
  onActive,
  canAsk,
  intent,
  onAsk,
  onOpen,
}: {
  query: string;
  words: string[];
  rows: SearchRow[];
  /** 0 is the row that asks the assistant (when canAsk); the matches follow. */
  active: number;
  onActive: (index: number) => void;
  canAsk: boolean;
  /** What the first row reads: the intent of the words typed. */
  intent: Intent;
  onAsk: () => void;
  onOpen: (row: SearchRow) => void;
}) {
  const t = useT();
  const offset = canAsk ? 1 : 0;
  // The row the arrow keys chose stays in view.
  useEffect(() => {
    document.querySelector(`[data-search-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const rowClass = (index: number) =>
    `flex w-full items-center gap-3 rounded-[14px] px-3 py-2 text-left ${index === active ? "bg-clay-100" : "hover:bg-sand-100"}`;
  const tile = "flex size-8 shrink-0 items-center justify-center rounded-[10px]";
  return (
    <div
      role="listbox"
      aria-label={t("stitch.search")}
      data-assistant-search
      // A press on a row keeps the keys in the box.
      onMouseDown={(e) => e.preventDefault()}
      className="menu-in flex max-h-[min(56vh,480px)] flex-col gap-0.5 overflow-y-auto rounded-[24px] bg-card p-2 shadow-float"
    >
      {canAsk && (
        <button
          type="button"
          role="option"
          aria-selected={active === 0}
          data-search-row={0}
          data-track="assistant-search-ask"
          data-intent={intent}
          onClick={onAsk}
          // A pointer that moves chooses the row; a row drawn under a still
          // pointer does not, so Enter still asks.
          onMouseMove={() => onActive(0)}
          className={rowClass(0)}
        >
          <span className={`${tile} bg-clay-100 text-clay`}>
            {intent === "task" ? <BoltIcon size={15} /> : <SparkleIcon size={15} />}
          </span>
          <span className="min-w-0 flex-1 truncate text-[14px] text-sand-800">
            <b className="font-semibold">{t(INTENT_LABEL[intent])}</b> {query.trim()}
          </span>
          <kbd className="shrink-0 rounded-md bg-sand-100 px-1.5 py-0.5 text-[11px] text-sand-600">↵</kbd>
        </button>
      )}
      {GROUPS.map(([kind, label]) => {
        const group = rows.map((row, i) => ({ row, index: i + offset })).filter(({ row }) => row.kind === kind);
        if (group.length === 0) return null;
        return (
          <div key={kind} className="flex flex-col gap-0.5">
            <p className="px-3 pt-2 pb-0.5 text-[11px] font-semibold tracking-wide text-sand-500 uppercase">{t(label)}</p>
            {group.map(({ row, index }) => (
              <button
                key={row.key}
                type="button"
                role="option"
                aria-selected={active === index}
                data-search-row={index}
                data-search-kind={row.kind}
                data-track={`assistant-search-open:${row.kind}`}
                onClick={() => onOpen(row)}
                onMouseMove={() => onActive(index)}
                className={rowClass(index)}
              >
                {row.kind === "document" ? (
                  <>
                    <span className={`${tile} bg-sand-100 text-sand-700`}>
                      <PageIcon size={15} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[14px] text-sand-700">
                      <Marked text={row.node.title} words={words} />
                    </span>
                  </>
                ) : row.kind === "link" ? (
                  <>
                    <span className={`${tile} bg-sand-100 text-sand-700`}>
                      <LinkIcon size={15} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[14px] text-sand-700">
                        <Marked text={row.snippet} words={words} />
                      </span>
                      <span className="truncate text-[12px] text-sand-500">
                        {row.link.fromTitle} ⇄ {row.link.toTitle}
                        {row.link.recommended ? ` · ${t("stitch.searchRecommended")}` : ""}
                      </span>
                    </span>
                  </>
                ) : (
                  <>
                    <span className={`${tile} bg-sand-100 text-sand-700`}>
                      <SearchIcon size={15} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[14px] text-sand-700">
                        <Marked text={row.hit.snippet} words={words} />
                      </span>
                      <span className="truncate text-[12px] text-sand-500">{row.hit.title}</span>
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
        );
      })}
      {rows.length === 0 && !canAsk && <p className="px-3 py-2 text-[13px] text-sand-500">{t("stitch.searchNone")}</p>}
    </div>
  );
}
