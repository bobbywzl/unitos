"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { GraphEdge, GraphEdgeLink, GraphNode } from "@/lib/types";
import { api } from "@/lib/api";
import { useCollab } from "@/components/collab/collab-context";
import { ChevronRightIcon, PlusIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { clipWords } from "@/lib/markdown-preview";
import { graphNavigate } from "@/components/graph/graph-history";
import { LinkDetail, type LinkEndName } from "@/components/graph/link-detail";
import { groupByDocument, groupByPart } from "@/lib/graph/link-parts";
import { storeLinkPick } from "@/lib/links/pick";

// The links panel (SPEC.md §13): the box at the right of the graph that a
// click on a node or on a curve opens. A node's panel lists every link of
// that document in folded groups: by the part of the document the link
// sits in, then by the document at the other end. A group opens on a click.
// A document with no parts lists the other documents alone. A curve's panel
// lists the links of its pair. A row opens the link: why it was made and the
// passage at each end. An editor adds a link to another document here and
// removes one: the red ✕ asks first. A recommended link takes Accept or
// Dismiss.

/** What the panel shows: one document's links, or one pair's. */
export type LinkSelection = { nodeId: string } | { a: string; b: string };

export const PANEL_SHELL =
  "menu-in flex w-[400px] shrink-0 flex-col gap-3 overflow-y-auto rounded-[28px] bg-sand-100 p-4 max-md:absolute max-md:inset-3 max-md:z-30 max-md:w-auto max-md:shadow-float md:my-4 md:mr-4";
export const PANEL_BUTTON =
  "rounded-full bg-card px-3 py-1 text-[12px] font-semibold text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

export function PanelHead({ title, count, onClose }: { title: string; count?: number; onClose: () => void }) {
  const t = useT();
  return (
    <div className="flex items-start gap-2 px-1">
      <span className="min-w-0 flex-1 font-display text-[19px] leading-tight break-words">
        {title}
        {count !== undefined && <span className="ml-2 font-sans text-[12.5px] text-sand-600">{count}</span>}
      </span>
      <button
        onClick={onClose}
        data-track="graph-panel-close"
        aria-label={t("common.close")}
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-card text-sand-600 shadow-soft hover:bg-clay-100 hover:text-clay-800"
      >
        ✕
      </button>
    </div>
  );
}

export function LinkPanel({
  notebookId,
  selection,
  nodes,
  edges,
  adding,
  onAddingChange,
  onClose,
  onOpenDocument,
  initialOpenId,
}: {
  notebookId: string;
  selection: LinkSelection;
  /** The link the panel opens on: the one whose end the reader just picked. */
  initialOpenId?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** The panel is asking which document to link to: a click on a node of the
      graph answers too (graph-overlay.tsx). */
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
  onClose: () => void;
  onOpenDocument: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  const [openId, setOpenId] = useState<string | null>(initialOpenId ?? null);
  // The groups the reader opened ("part" and "part|document" keys). Every
  // group starts folded, but the ones that hold the link the panel opens on.
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => {
    const open = new Set<string>();
    if (!initialOpenId || !("nodeId" in selection)) return open;
    for (const part of groupByPart(selection.nodeId, edges)) {
      for (const d of part.documents) {
        if (!d.links.some((l) => l.id === initialOpenId)) continue;
        open.add(part.key);
        open.add(`${part.key}|${d.otherId}`);
        open.add(`|${d.otherId}`);
      }
    }
    return open;
  });
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const titleOf = new Map(nodes.map((n) => [n.id, n.title]));
  const nodeId = "nodeId" in selection ? selection.nodeId : null;
  const pair = "a" in selection ? selection : null;
  // One group per document at the other end; a pair is one group.
  const groups = edges
    .filter((e) => (nodeId ? e.a === nodeId || e.b === nodeId : e.a === pair?.a && e.b === pair?.b))
    .map((e) => ({ edge: e, otherId: nodeId ? (e.a === nodeId ? e.b : e.a) : e.b }))
    .sort((x, y) => y.edge.links.length - x.edge.links.length);
  const count = groups.reduce((sum, g) => sum + g.edge.links.length, 0);
  const parts = nodeId ? groupByPart(nodeId, edges) : [];
  // A document with no parts: the other documents alone.
  const byPart = parts.some((p) => p.kind === "part");

  function toggleGroup(key: string) {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  // One folded group's head: the chevron, the name, and how many links.
  function groupHead(key: string, label: string, n: number, level: "part" | "document") {
    const isOpen = openGroups.has(key);
    return (
      <button
        onClick={() => toggleGroup(key)}
        data-track={level === "part" ? "graph-panel-part" : "graph-panel-other"}
        data-link-group={key}
        aria-expanded={isOpen}
        className={`flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-[13px] font-semibold hover:bg-clay-100 hover:text-clay-800 ${
          level === "part" ? "bg-card text-sand-800 shadow-soft" : "bg-sand-200 text-sand-700"
        }`}
      >
        <ChevronRightIcon size={13} className={`shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="text-[12px] font-normal text-sand-500">{n}</span>
      </button>
    );
  }

  // The documents at the other end, each a folded group of its links.
  function documentGroups(partKey: string, documents: { otherId: string; links: GraphEdgeLink[] }[]) {
    return documents.map((d) => {
      const key = `${partKey}|${d.otherId}`;
      return (
        <section key={key} className="flex flex-col gap-2">
          {groupHead(
            key,
            d.otherId === nodeId ? t("panes.linkSameDocument") : (titleOf.get(d.otherId) ?? ""),
            d.links.length,
            "document",
          )}
          {openGroups.has(key) && d.links.map(row)}
        </section>
      );
    });
  }
  const title = nodeId
    ? (titleOf.get(nodeId) ?? "")
    : `${titleOf.get(pair?.a ?? "") ?? ""} ⇄ ${titleOf.get(pair?.b ?? "") ?? ""}`;

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setErrorText(null);
    try {
      await action();
      setConfirmId(null);
      router.refresh();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  function open(documentId: string, linkId?: string) {
    graphNavigate(router, `/n/${notebookId}?doc=${documentId}${linkId ? `&link=${linkId}` : ""}`);
    onOpenDocument();
  }

  // Specific quote: the end's document opens, the reader selects the words
  // there, and Link here moves the end onto them (lib/links/pick.ts).
  function pick(l: GraphEdgeLink, end: LinkEndName) {
    const documentId = end === "from" ? l.fromDocumentId : l.toDocumentId;
    const [a, b] = [l.fromDocumentId, l.toDocumentId].sort();
    storeLinkPick({ notebookId, linkId: l.id, end, documentId, a, b });
    graphNavigate(router, `/n/${notebookId}?doc=${documentId}`);
    onOpenDocument();
  }

  function row(l: GraphEdgeLink) {
    const isOpen = openId === l.id;
    return (
      <div key={l.id} data-link-row={l.id} className="rounded-[18px] bg-card p-3 shadow-soft">
        <div className="flex items-start gap-2">
          <button
            onClick={() => setOpenId(isOpen ? null : l.id)}
            data-track="graph-link-expand"
            aria-expanded={isOpen}
            className="min-w-0 flex-1 text-left hover:text-clay-800"
          >
            <span className="block text-[13px] leading-snug font-semibold">
              {(isOpen && canEdit && !l.recommended ? null : l.reason) ??
                (l.fromWhole ? l.toTitle : clipWords(l.quotedText, 80))}
            </span>
            {!isOpen && l.reason && (
              <span className="mt-1 line-clamp-2 block text-[12px] leading-snug text-sand-600">{l.quotedText}</span>
            )}
          </button>
          {canEdit && !l.recommended && (
            <button
              onClick={() => setConfirmId(confirmId === l.id ? null : l.id)}
              data-track="graph-link-remove"
              aria-label={t("panes.linkRemove")}
              data-tip={t("panes.linkRemove")}
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-red-600 hover:bg-red-600 hover:text-white"
            >
              ✕
            </button>
          )}
        </div>
        {l.recommended && (
          <div className="mt-2 flex items-center gap-2">
            <span className="mr-auto rounded-full bg-clay-100 px-2 py-0.5 text-[11px] font-semibold text-clay-800">
              {t("panes.linkRecommended")}
            </span>
            {canEdit && (
              <>
                <button
                  onClick={() => void run(() => api(`/api/links/${l.id}`, "PATCH", { accept: true }))}
                  data-track="link-accept"
                  disabled={busy}
                  className="rounded-full bg-sage-600 px-3 py-1 text-[12px] font-semibold text-sage-fg hover:bg-sage-700 disabled:opacity-40"
                >
                  {t("panes.acceptLink")}
                </button>
                <button
                  onClick={() => void run(() => api(`/api/links/${l.id}`, "DELETE"))}
                  data-track="link-dismiss"
                  disabled={busy}
                  className={PANEL_BUTTON}
                >
                  {t("panes.dismissLink")}
                </button>
              </>
            )}
          </div>
        )}
        {confirmId === l.id && (
          <div className="mt-2 flex items-center gap-2">
            <span className="mr-auto text-[12px] text-sand-700">{t("panes.linkRemoveAsk")}</span>
            <button
              onClick={() => void run(() => api(`/api/links/${l.id}`, "DELETE"))}
              data-track="graph-link-remove-confirm"
              disabled={busy}
              className="rounded-full bg-red-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              {t("panes.linkRemoveYes")}
            </button>
            <button onClick={() => setConfirmId(null)} className={PANEL_BUTTON}>
              {t("common.cancel")}
            </button>
          </div>
        )}
        {isOpen && (
          <div className="mt-2.5">
            <LinkDetail
              link={l}
              onOpen={(documentId) => open(documentId, l.id)}
              edit={
                canEdit && !l.recommended
                  ? {
                      busy,
                      onReason: (reason) => void run(() => api(`/api/links/${l.id}`, "PATCH", { reason })),
                      onPick: (end) => pick(l, end),
                      onWhole: (end) =>
                        void run(() =>
                          api(`/api/links/${l.id}`, "PATCH", end === "from" ? { anchor: null } : { toAnchor: null }),
                        ),
                    }
                  : undefined
              }
            />
          </div>
        )}
      </div>
    );
  }

  // The documents a new link can go to: every other document of the graph.
  const targets = nodes.filter((n) => n.id !== nodeId);

  return (
    <aside data-track-surface="graph-links" data-link-panel className={PANEL_SHELL}>
      <PanelHead title={title} count={count} onClose={onClose} />
      {nodeId && (
        <div className="flex items-center gap-2 px-1">
          <button onClick={() => open(nodeId)} data-track="graph-open-document" className={PANEL_BUTTON}>
            {t("panes.linkOpenDocument")}
          </button>
          {canEdit && targets.length > 0 && (
            <button
              onClick={() => onAddingChange(!adding)}
              data-track="graph-link-add"
              aria-pressed={adding}
              className={
                adding
                  ? "flex items-center gap-1 rounded-full bg-clay px-3 py-1 text-[12px] font-semibold text-clay-fg shadow-soft"
                  : `flex items-center gap-1 ${PANEL_BUTTON}`
              }
            >
              <PlusIcon size={12} />
              {t("panes.linkAdd")}
            </button>
          )}
        </div>
      )}
      {errorText && <p className="px-1 text-[12.5px] text-red-600">{errorText}</p>}

      {nodeId && adding && (
        <div data-link-add className="flex flex-col gap-2 rounded-[18px] bg-card p-3 shadow-soft">
          <span className="text-[13px] font-semibold">{t("panes.linkAddTo")}</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("panes.linkAddWhy")}
            maxLength={2000}
            className="rounded-full bg-sand-100 px-3 py-1.5 text-[13px] outline-none placeholder:text-sand-500"
          />
          <div className="flex flex-col gap-1">
            {targets.map((n) => (
              <button
                key={n.id}
                onClick={() =>
                  void run(async () => {
                    await createLink(nodeId, n.id, reason);
                    setReason("");
                    onAddingChange(false);
                  })
                }
                data-track="graph-link-add-to"
                disabled={busy}
                className="truncate rounded-xl bg-sand-100 px-3 py-2 text-left text-[13px] text-sand-800 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
              >
                {n.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {count === 0 && !adding && <p className="px-1 text-[13px] text-sand-600">{t("panes.linkNone")}</p>}
      {!nodeId && groups.map(({ edge }) => (
        <section key={`${edge.a}|${edge.b}`} className="flex flex-col gap-2">
          {edge.links.map(row)}
        </section>
      ))}
      {nodeId && !byPart && documentGroups("", groupByDocument(nodeId, edges))}
      {nodeId &&
        byPart &&
        parts.map((p) => (
          <section key={p.key} className="flex flex-col gap-2">
            {groupHead(
              p.key,
              p.kind === "whole" ? t("panes.linkEndWholeDocument") : p.kind === "start" ? t("panes.linkPartStart") : (p.title ?? ""),
              p.count,
              "part",
            )}
            {openGroups.has(p.key) && <div className="flex flex-col gap-2 pl-3">{documentGroups(p.key, p.documents)}</div>}
          </section>
        ))}
    </aside>
  );
}

/** A link drawn in the graph, document to document: the server anchors it
    on the from document's first words (api/links). */
export function createLink(fromDocumentId: string, toDocumentId: string, reason: string): Promise<unknown> {
  return api("/api/links", "POST", {
    fromDocumentId,
    toDocumentId,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  });
}
