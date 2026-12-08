"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeneratedDocumentView, GraphEdge, GraphNode, RecommendedLinkView } from "@/lib/types";
import { api } from "@/lib/api";
import { useCollab } from "@/components/collab/collab-context";
import { AuthorChip } from "@/components/collab/person-badge";
import { ReplyThread } from "@/components/collab/reply-thread";
import { ArrowLeftIcon, EyeIcon, EyeOffIcon, PageIcon, SparkleIcon, UnlinkIcon } from "@/components/icons";
import { setStitchLinksShown, useStitchLinksShown } from "@/lib/links/stitch-links-shown";
import { useT } from "@/components/lang-provider";
import { Presence } from "@/components/presence";
import { StopPill } from "@/components/thinking";
import { formatElapsed, useElapsed } from "@/components/reader/ingest-progress";
import { guardStall } from "@/lib/derive/stages";
import { readNdjson } from "@/lib/ndjson";
import { GeneratedList } from "@/components/graph/generated-list";
import { LinkDetail } from "@/components/graph/link-detail";
import { createLink, LinkPanel, PANEL_BUTTON, PANEL_SHELL, PanelHead, type LinkSelection } from "@/components/graph/link-panel";
import { readStitchPick, StitchBox, writeStitchPick } from "@/components/graph/stitch-box";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { isImeKey } from "@/lib/ime";
import { enterGraphHistory, graphNavigate, leaveGraphHistory } from "@/components/graph/graph-history";

// reactflow loads only when the graph opens — the workspace bundle stays lean.
const GraphView = dynamic(() => import("@/components/graph/graph-view"), {
  ssr: false,
  loading: () => null,
});

// "1 document", "7 documents"; "1 link", "3 links".
const countDocs = (t: TFunc, n: number) => (n === 1 ? t("panes.graphDocsOne") : t("panes.graphDocs", { n }));
const countLinks = (t: TFunc, n: number) => (n === 1 ? t("panes.graphLinksOne") : t("panes.graphLinks", { n }));

// The graph (SPEC.md §13): a full page over the workspace, in the look of
// the notes full page and the annotations full page — Back at the top left,
// the title, the solid pills at the right, the documents as nodes. One box
// stands at the right of the canvas at a time: the links panel (a click on a
// node or a curve, link-panel.tsx), the recommended links, or the generated
// content. Stitch (SPEC.md §22) is the button at the bottom left, and,
// pressed, the chat box along the bottom edge.
const HEAD_PILL =
  "flex items-center gap-1.5 rounded-full px-3.5 py-[7px] text-[13px] shadow-soft disabled:opacity-40";
const PILL_OFF = `${HEAD_PILL} bg-sand-100 text-sand-700 hover:bg-clay-100 hover:text-clay-800`;
const PILL_ON = `${HEAD_PILL} bg-clay text-clay-fg`;
const COUNT = "rounded-full bg-card px-1.5 text-[11px] font-semibold tabular-nums text-sand-700";

export function GraphOverlay({
  notebookId,
  activeDocumentId,
  nodes,
  edges: everyEdge,
  recommended,
  generated,
  linkScansLeft,
  initial,
  onClose,
}: {
  /** The pair and the link the graph opens on: the link whose end the
      reader just picked a quote for (lib/links/pick.ts). */
  initial?: { a: string; b: string; linkId: string } | null;
  notebookId: string;
  activeDocumentId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  recommended: RecommendedLinkView[];
  generated: GeneratedDocumentView[];
  /** Runs of Recommend links this account has left this month. */
  linkScansLeft: number;
  onClose: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  // The one box at the right of the canvas: a document's or a pair's links,
  // the recommended links, or the generated content.
  const [side, setSide] = useState<LinkSelection | "recommended" | "generated" | null>(
    initial ? { a: initial.a, b: initial.b } : null,
  );
  // Mentions (SPEC.md §13): the annotations and notes that name another
  // document of the project propose their links when the graph opens, so
  // the ones written before this rule are in the list too. No model runs.
  const mentionsAsked = useRef(false);
  useEffect(() => {
    if (!canEdit || mentionsAsked.current) return;
    mentionsAsked.current = true;
    void api<{ linkCount: number }>(`/api/notebooks/${notebookId}/mention-links`, "POST", {})
      .then((result) => {
        if (result.linkCount > 0) router.refresh();
      })
      .catch(() => {});
  }, [canEdit, notebookId, router]);
  const list = typeof side === "string" ? side : null;
  const listOpen = list === "recommended";
  // Stitch links (lib/links/stitch-link.ts) draw thin and dotted, and the
  // reader can hide them: the curves, the counts, and the links panel then
  // hold the other links alone. Hiding removes no link.
  const stitchShown = useStitchLinksShown();
  const stitchCount = everyEdge.reduce((sum, e) => sum + e.stitch, 0);
  const edges = useMemo(
    () =>
      stitchShown || stitchCount === 0
        ? everyEdge
        : everyEdge.flatMap((e) => {
            if (e.stitch === 0) return [e];
            const links = e.links.filter((l) => !l.stitch);
            return links.length > 0 ? [{ ...e, accepted: e.accepted - e.stitch, stitch: 0, links }] : [];
          }),
    [everyEdge, stitchShown, stitchCount],
  );
  const stored = side !== null && typeof side !== "string" ? side : null;
  // A selection whose document left the graph closes with it.
  const selection = useMemo(() => {
    if (!stored) return null;
    const ids = new Set(nodes.map((n) => n.id));
    const held = "nodeId" in stored ? ids.has(stored.nodeId) : ids.has(stored.a) && ids.has(stored.b);
    return held ? stored : null;
  }, [stored, nodes]);
  // The links panel is asking which document to link to: a click on a node
  // answers, as a row of the panel's list does.
  const [adding, setAdding] = useState(false);
  const linkFromId = adding && selection && "nodeId" in selection ? selection.nodeId : null;
  const [linkError, setLinkError] = useState<string | null>(null);
  async function linkTo(documentId: string) {
    if (!linkFromId) return;
    setLinkError(null);
    try {
      await createLink(linkFromId, documentId, "");
      setAdding(false);
      router.refresh();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }
  const select = useCallback((next: LinkSelection | null) => {
    setAdding(false);
    setSide(next);
  }, []);
  // The documents picked for Stitch (SPEC.md §22): a ⇧-click on a node, or
  // any click while picking. Empty = every document. A node that leaves
  // the graph leaves the pick: the pick the canvas and the box read is the
  // stored one cut to the nodes. The pick is kept per project for the
  // browser tab, with the typed command (stitch-box.tsx): closing the graph
  // and opening it again keeps both.
  const [pickedIds, setPickedIdsState] = useState<Set<string>>(() => readStitchPick(notebookId));
  const setPickedIds = useCallback(
    (update: Set<string> | ((prev: Set<string>) => Set<string>)) => {
      setPickedIdsState((prev) => {
        const next = typeof update === "function" ? update(prev) : update;
        writeStitchPick(notebookId, next);
        return next;
      });
    },
    [notebookId],
  );
  const [picking, setPicking] = useState(false);
  const toggleSelect = useCallback(
    (documentId: string) => {
      setPickedIds((prev) => {
        const next = new Set(prev);
        if (next.has(documentId)) next.delete(documentId);
        else next.add(documentId);
        return next;
      });
    },
    [setPickedIds],
  );
  const selectedIds = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id));
    return new Set([...pickedIds].filter((id) => ids.has(id)));
  }, [nodes, pickedIds]);
  // Recommend links (SPEC.md §13): the scan the reader asks for. It reads
  // every document of the project whole against the others, so it runs only
  // here and only a few times a month; the button says how many are left.
  // A run counts only when it proposed a link. While it runs the button
  // says which document it reads, of how many, and the time, with Stop: a
  // press ends the scan and the links it already proposed stay. Closing the
  // graph lets the scan finish.
  const [scanning, setScanning] = useState(false);
  const [scanAt, setScanAt] = useState<{ done: number; total: number; startedAt: number } | null>(null);
  const [scanLeft, setScanLeft] = useState(linkScansLeft);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const scanAbort = useRef<AbortController | null>(null);

  async function scan() {
    if (scanning) {
      scanAbort.current?.abort();
      return;
    }
    if (scanLeft <= 0) return;
    setScanning(true);
    setScanNotice(null);
    setScanAt({ done: 0, total: 0, startedAt: Date.now() });
    const controller = new AbortController();
    scanAbort.current = controller;
    type ScanResult = { linkCount: number; documentsLeft: number; documentsFailed?: number; runsLeft: number };
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progress: true }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string; runsLeft?: number } | null;
        if (typeof detail?.runsLeft === "number") setScanLeft(detail.runsLeft);
        throw new Error(detail?.error ?? t("common.requestFailed"));
      }
      let result: ScanResult | null = null;
      // One line as each document's scan starts, then the result; a stream
      // that goes silent ends with the line that says so.
      for await (const event of readNdjson<{ done: number; total: number } | ScanResult | { error: string }>(guardStall(res))) {
        if ("error" in event) throw new Error(event.error);
        if ("done" in event) setScanAt((at) => (at ? { ...at, done: event.done, total: event.total } : at));
        else result = event;
      }
      if (!result) throw new Error(t("common.streamIncomplete"));
      const done: ScanResult = result;
      setScanLeft(done.runsLeft);
      setScanNotice(
        done.linkCount === 0
          ? // No link because the scans did not answer is a failure, not an
            // answer that the documents hold none.
            t((done.documentsFailed ?? 0) > 0 ? "panes.recommendScanFailed" : "panes.recommendScanNone")
          : done.documentsLeft > 0
            ? t("panes.recommendScanPartial", {
                links: countLinks(t, done.linkCount),
                docs: countDocs(t, done.documentsLeft),
              })
            : t("panes.recommendScanDone", { links: countLinks(t, done.linkCount) }),
      );
      if (done.linkCount > 0) {
        setSide("recommended");
        router.refresh();
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setScanNotice(err instanceof Error && err.name !== "TypeError" ? err.message : t("common.requestFailed"));
      }
      // Stopped or failed: the links proposed before it are on the page
      // after a refresh, and the run counts only if it proposed one.
      router.refresh();
      void fetch(`/api/notebooks/${notebookId}/connect`)
        .then((res) => (res.ok ? (res.json() as Promise<{ runsLeft?: number }>) : null))
        .then((left) => {
          if (typeof left?.runsLeft === "number") setScanLeft(left.runsLeft);
        })
        .catch(() => {});
    } finally {
      if (scanAbort.current === controller) scanAbort.current = null;
      setScanning(false);
      setScanAt(null);
    }
  }

  // Back closes the graph as it would a page (graph-history.ts).
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => enterGraphHistory(() => onCloseRef.current()), []);

  // Escape takes one layer at a time: in a text box (the Stitch box, a
  // reply) it leaves the box, the typed words kept; then an open list beside
  // the canvas closes; then the graph. An IME's Escape is the IME's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKey(e)) return;
      e.stopPropagation();
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest("textarea, input, [contenteditable=true]")) {
        active.blur();
        return;
      }
      if (adding) {
        setAdding(false);
        return;
      }
      if (side !== null) {
        setSide(null);
        return;
      }
      leaveGraphHistory(onClose);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, side, adding]);

  return (
    <div data-track-surface="sidebar" className="graph-overlay-in fixed inset-0 z-50 flex flex-col bg-paper">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 pt-4 pb-1">
        <button
          onClick={() => leaveGraphHistory(onClose)}
          data-track="graph-close"
          aria-label={t("common.back")}
          className="flex items-center gap-2 rounded-full bg-sand-100 py-[7px] pr-4 pl-3 text-[13px] text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
        >
          <ArrowLeftIcon size={15} />
          {t("common.back")}
        </button>
        <h1 className="ml-2 text-[30px] leading-none">{t("panes.graph")}</h1>
        <span className="mr-auto text-[13px] text-sand-600">
          {t("panes.graphCounts", {
            docs: countDocs(t, nodes.length),
            links: countLinks(t, edges.reduce((sum, e) => sum + e.accepted + e.recommended, 0)),
          })}
        </span>
        {canEdit && nodes.length >= 2 && (
          <button
            onClick={() => void scan()}
            data-track={scanning ? "graph-recommend-links-stop" : "graph-recommend-links"}
            disabled={!scanning && scanLeft <= 0}
            data-tip={
              scanning
                ? t("panes.recommendScanStopTitle")
                : scanLeft > 0
                  ? t("panes.recommendScanTitle", { left: scanLeft })
                  : t("panes.recommendScanSpentTitle")
            }
            className={PILL_OFF}
          >
            <SparkleIcon size={13} />
            {scanning ? <ScanRunning at={scanAt} /> : t("panes.recommendScan")}
            {scanning ? <StopPill /> : <span className={COUNT}>{t("panes.recommendScanLeft", { n: scanLeft })}</span>}
          </button>
        )}
        <button
          onClick={() => setSide((v) => (v === "recommended" ? null : "recommended"))}
          data-track="graph-recommended-links"
          aria-expanded={listOpen}
          data-tip={t("panes.recommendedLinksToggleTitle")}
          className={listOpen ? PILL_ON : PILL_OFF}
        >
          <UnlinkIcon size={13} />
          {t("panes.recommendedLinks")}
          <span className={COUNT}>{recommended.length}</span>
        </button>
        {stitchCount > 0 && (
          <button
            onClick={() => setStitchLinksShown(!stitchShown)}
            data-track={stitchShown ? "stitch-links-hide" : "stitch-links-show"}
            aria-pressed={!stitchShown}
            data-tip={t(stitchShown ? "panels.stitchLinksHide" : "panels.stitchLinksShow")}
            className={`${PILL_OFF}${stitchShown ? "" : " opacity-60"}`}
          >
            {stitchShown ? <EyeIcon size={13} /> : <EyeOffIcon size={13} />}
            {t("panels.stitchLinks")}
            <span className={COUNT}>{stitchCount}</span>
          </button>
        )}
        <button
          onClick={() => setSide((v) => (v === "generated" ? null : "generated"))}
          data-track="graph-generated"
          aria-expanded={list === "generated"}
          data-tip={t("stitch.generatedToggleTitle")}
          className={list === "generated" ? PILL_ON : PILL_OFF}
        >
          <PageIcon size={13} />
          {t("stitch.generated")}
          <span className={COUNT}>{generated.length}</span>
        </button>
      </div>
      {(scanNotice || linkError) && (
        <p className={`px-5 pt-1 text-xs ${linkError ? "text-red-600" : "text-sand-600"}`}>{linkError ?? scanNotice}</p>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {nodes.length < 2 ? (
            <p className="flex h-full items-center justify-center px-8 text-center text-sm text-sand-600">
              {t("panes.graphEmpty")}
            </p>
          ) : (
            <GraphView
              notebookId={notebookId}
              activeDocumentId={activeDocumentId}
              nodes={nodes}
              edges={edges}
              selection={selection}
              onSelect={select}
              linkFromId={linkFromId}
              onLinkTo={(id) => void linkTo(id)}
              selectedIds={selectedIds}
              picking={picking}
              onToggleSelect={canEdit ? toggleSelect : undefined}
            />
          )}
          {nodes.length >= 2 && (
            <StitchBox
              notebookId={notebookId}
              nodes={nodes}
              selectedIds={selectedIds}
              picking={picking}
              onPickingChange={setPicking}
              onUnpick={toggleSelect}
              onClearPick={() => setPickedIds(new Set())}
              onOpenDocument={onClose}
            />
          )}
        </div>
        {selection && (
          <LinkPanel
            key={"nodeId" in selection ? selection.nodeId : `${selection.a}|${selection.b}`}
            notebookId={notebookId}
            selection={selection}
            nodes={nodes}
            edges={edges}
            adding={adding}
            onAddingChange={setAdding}
            onSelect={select}
            onClose={() => select(null)}
            onOpenDocument={onClose}
            initialOpenId={initial?.linkId}
          />
        )}
        <Presence show={listOpen} exit="menu">
        {listOpen && (
          <RecommendedLinkList
            notebookId={notebookId}
            links={recommended}
            onOpenDocument={onClose}
            onClose={() => setSide(null)}
          />
        )}
        </Presence>
        <Presence show={list === "generated"} exit="menu">
        {list === "generated" && (
          <GeneratedList
            notebookId={notebookId}
            generated={generated}
            onOpenDocument={onClose}
            onClose={() => setSide(null)}
          />
        )}
        </Presence>
      </div>
    </div>
  );
}

/** The running scan on its button: the document it reads, of how many,
    and the time. "Reading 2/5 · 0:14". */
function ScanRunning({ at }: { at: { done: number; total: number; startedAt: number } | null }) {
  const t = useT();
  const [mountedAt] = useState(() => Date.now());
  const elapsed = useElapsed(at?.startedAt ?? mountedAt, true);
  return (
    <span className="tabular-nums">
      {at && at.total > 0
        ? t("panes.recommendScanReading", { done: at.done, total: at.total })
        : t("panes.recommendScanRunning")}
      {" · "}
      {formatElapsed(elapsed)}
    </span>
  );
}

// The folded list: every recommended link of the project, newest first. A
// click on a link expands it: why the AI made it, and the passage at each
// end, with a button that opens the reader there. A link becomes real on
// Accept; Dismiss deletes it without a history entry — it never was one.
// Both refresh the page, so the curves redraw.
export function RecommendedLinkList({
  notebookId,
  links,
  onOpenDocument,
  onClose,
}: {
  notebookId: string;
  links: RecommendedLinkView[];
  onOpenDocument: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  async function mutate(id: string, run: () => Promise<unknown>) {
    if (busyId) return;
    setBusyId(id);
    setErrorText(null);
    try {
      await run();
      router.refresh();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setBusyId(null);
    }
  }

  function openDocument(documentId: string, linkId: string) {
    graphNavigate(router, `/n/${notebookId}?doc=${documentId}&link=${linkId}`);
    onOpenDocument();
  }

  const quoteChip =
    "max-w-full truncate rounded-full bg-sand-200 px-2.5 py-0.5 text-left text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800";

  return (
    <aside data-track-surface="sidebar" className={PANEL_SHELL}>
      <PanelHead title={t("panes.recommendedLinks")} count={links.length} onClose={onClose} />
      {errorText && <p className="px-1 text-[13px] text-red-600">{errorText}</p>}
      {links.length === 0 && (
        <p className="px-1 text-[13px] text-sand-600">{t("panes.recommendedLinksEmpty")}</p>
      )}
      {links.map((l) => {
        const open = openId === l.id;
        return (
        <div key={l.id} className="rounded-[18px] bg-card p-3.5 shadow-soft">
          <button
            onClick={() => setOpenId(open ? null : l.id)}
            data-track="graph-link-expand"
            aria-expanded={open}
            className="block w-full rounded-lg text-left hover:bg-clay-100/60"
          >
            <p className="text-[12.5px] leading-snug font-semibold">{l.reason ?? t("panes.linkNoReason")}</p>
            {!open && (
              <p className="mt-1.5 line-clamp-2 border-l-2 border-clay-300 pl-2 text-xs text-sand-600">
                {l.quotedText}
              </p>
            )}
            {!open && l.toQuotedText && (
              <p className="mt-1 line-clamp-2 border-l-2 border-sand-300 pl-2 text-xs text-sand-500">
                {l.toQuotedText}
              </p>
            )}
          </button>
          {open && (
            <div className="mt-2">
              <LinkDetail link={l} onOpen={(documentId) => openDocument(documentId, l.id)} />
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!open && (
              <>
                <button
                  onClick={() => openDocument(l.fromDocumentId, l.id)}
                  data-track="graph-link-open"
                  data-tip={t("panes.openLinkEnd", { title: l.fromTitle })}
                  className={quoteChip}
                >
                  {l.fromTitle}
                </button>
                <span className="text-[11px] text-sand-500">⇄</span>
                <button
                  onClick={() => openDocument(l.toDocumentId, l.id)}
                  data-track="graph-link-open"
                  data-tip={t("panes.openLinkEnd", { title: l.toTitle })}
                  className={quoteChip}
                >
                  {l.toTitle}
                </button>
              </>
            )}
            <AuthorChip createdById={l.createdById} nameless />
            {canEdit && (
              <span className="ml-auto flex items-center gap-2">
                <button
                  onClick={() =>
                    void mutate(l.id, () => api(`/api/links/${l.id}`, "PATCH", { accept: true }))
                  }
                  data-track="link-accept"
                  disabled={busyId !== null}
                  data-tip={t("panes.acceptLinkTitle")}
                  className="rounded-full bg-sage-600 px-3 py-1 text-[12px] font-semibold text-sage-fg hover:bg-sage-700 disabled:opacity-40"
                >
                  {t("panes.acceptLink")}
                </button>
                <button
                  onClick={() => void mutate(l.id, () => api(`/api/links/${l.id}`, "DELETE"))}
                  data-track="link-dismiss"
                  disabled={busyId !== null}
                  data-tip={t("panes.dismissLinkTitle")}
                  className={`${PANEL_BUTTON} bg-sand-100`}
                >
                  {t("panes.dismissLink")}
                </button>
              </span>
            )}
          </div>
          <ReplyThread target={{ docLinkId: l.id }} replies={l.replies} />
        </div>
        );
      })}
    </aside>
  );
}
