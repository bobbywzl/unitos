"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@/lib/held-router";
import type { GeneratedDocumentView, GraphEdge, GraphEdgeLink, GraphNode, RecommendedLinkView } from "@/lib/types";
import { api } from "@/lib/api";
import { useCollab } from "@/components/collab/collab-context";
import { AuthorChip } from "@/components/collab/person-badge";
import { ReplyThread } from "@/components/collab/reply-thread";
import { ArrowLeftIcon, ChevronDownIcon, EyeIcon, EyeOffIcon, PageIcon, UnlinkIcon } from "@/components/icons";
import { setRecommendedShown, useRecommendedShown } from "@/lib/graph/recommended-shown";
import {
  markSimilarLinksSeen,
  readSeenSimilarLinks,
  SIMILAR_LINKS_EVENT,
  type SimilarLinksEvent,
} from "@/lib/links/similar-ask";
import { useT } from "@/components/lang-provider";
import { Presence } from "@/components/presence";
import { clipWords } from "@/lib/markdown-preview";
import { GeneratedList } from "@/components/graph/generated-list";
import { AwayLinkBar, AwayLinksContext } from "@/components/graph/away-link";
import type { SharedShape } from "@/lib/graph/shared-shape";
import { LinkDetail, LinkTitleField } from "@/components/graph/link-detail";
import { acceptBody, useReasonDrafts } from "@/lib/links/reason-drafts";
import { AllLinksActions } from "@/components/graph/all-links";
import { GraphUndoPill, useLinkUndo } from "@/components/graph/graph-undo";
import { undoIdOf } from "@/lib/graph/undo";
import { LinkSearch } from "@/components/graph/link-search";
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
// content. The assistant's box (SPEC.md §22; code: stitch) floats at the foot
// of the canvas: the graph's search and the conversation with the assistant.
const HEAD_PILL =
  "flex items-center gap-1.5 rounded-full px-3.5 py-[7px] text-[13px] shadow-soft disabled:opacity-40";
const PILL_OFF = `${HEAD_PILL} bg-sand-100 text-sand-700 hover:bg-clay-100 hover:text-clay-800`;
const PILL_ON = `${HEAD_PILL} bg-clay text-clay-fg`;
const COUNT = "rounded-full bg-card px-1.5 text-[11px] font-semibold tabular-nums text-sand-700";

const NO_AWAY_LINKS: Record<string, string> = {};

export function GraphOverlay({
  notebookId,
  activeDocumentId,
  nodes,
  edges,
  recommended,
  generated,
  shape = null,
  awayLinks = NO_AWAY_LINKS,
  initial,
  onClose,
}: {
  /** The shape the project's people share (lib/graph/shared-shape.ts). */
  shape?: SharedShape | null;
  /** The links collaborators changed while the account was away. */
  awayLinks?: Record<string, string>;
  /** The pair and the link the graph opens on: the link whose end the
      reader just picked a quote for (lib/links/pick.ts). */
  initial?: { a: string; b: string; linkId: string } | null;
  notebookId: string;
  activeDocumentId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  recommended: RecommendedLinkView[];
  generated: GeneratedDocumentView[];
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
  // Similar links (SPEC.md §13): a link the reader made gets one run for
  // similar links. The notice says a run is looking, then how many similar
  // links the reader has not been shown yet. Show opens the links panel of
  // the document they start from.
  const [looking, setLooking] = useState(0);
  const [seenSimilar, setSeenSimilar] = useState<Set<string>>(() => readSeenSimilarLinks(notebookId));
  useEffect(() => {
    const onSimilar = (e: Event) => {
      const detail = (e as CustomEvent<SimilarLinksEvent>).detail;
      if (detail.notebookId !== notebookId) return;
      setLooking((n) => Math.max(0, n + (detail.state === "looking" ? 1 : -1)));
      if (detail.state === "done" && detail.linkCount > 0) router.refresh();
    };
    window.addEventListener(SIMILAR_LINKS_EVENT, onSimilar);
    return () => window.removeEventListener(SIMILAR_LINKS_EVENT, onSimilar);
  }, [notebookId, router]);
  const newSimilar = useMemo(
    () => recommended.filter((l) => l.similarToId !== null && !seenSimilar.has(l.id)),
    [recommended, seenSimilar],
  );
  const closeSimilar = () => {
    markSimilarLinksSeen(notebookId, newSimilar.map((l) => l.id));
    setSeenSimilar(readSeenSimilarLinks(notebookId));
  };
  const list = typeof side === "string" ? side : null;
  const listOpen = list === "recommended";
  // The reader can hide the recommended links: the graph then draws the
  // links alone. The lists keep them. Hiding removes no link.
  const recommendedShown = useRecommendedShown();
  const drawn = useMemo(
    () =>
      recommendedShown
        ? edges
        : edges.flatMap((e) => {
            if (e.recommended === 0) return [e];
            if (e.accepted === 0) return [];
            return [{ ...e, recommended: 0, links: e.links.filter((l) => !l.recommended) }];
          }),
    [edges, recommendedShown],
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
  // The annotation or the note the new link starts from, chosen in the
  // panel; null = the document.
  const [linkFromNoteId, setLinkFromNoteId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  async function linkTo(documentId: string) {
    if (!linkFromId) return;
    setLinkError(null);
    try {
      await createLink(linkFromId, documentId, "", linkFromNoteId ? { fromNoteId: linkFromNoteId } : {});
      setAdding(false);
      setLinkFromNoteId(null);
      router.refresh();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }
  // The link the links panel opens on: the one the graph opened with, then
  // the one a search row named.
  const [openLinkId, setOpenLinkId] = useState<string | undefined>(initial?.linkId);
  const select = useCallback((next: LinkSelection | null) => {
    setAdding(false);
    setLinkFromNoteId(null);
    setOpenLinkId(undefined);
    setSide(next);
  }, []);
  // A search row's link opens in its pair's links panel.
  const showLink = useCallback((link: GraphEdgeLink) => {
    setAdding(false);
    const [a, b] = [link.fromDocumentId, link.toDocumentId].sort();
    setSide({ a, b });
    setOpenLinkId(link.id);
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
    <AwayLinksContext.Provider value={awayLinks}>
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
            // The links alone: the recommended links stand on their own pill.
            links: countLinks(t, edges.reduce((sum, e) => sum + e.accepted, 0)),
          })}
        </span>
        {/* The Undo pill (graph-undo.tsx): in the head, so it covers no node. */}
        <span className="mr-auto empty:hidden">
          <GraphUndoPill notebookId={notebookId} />
        </span>
        {/* Link search (link-search.tsx): the links alone, never the documents' text. */}
        {edges.length > 0 && <LinkSearch edges={edges} onOpen={showLink} />}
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
        {recommended.length > 0 && (
          <button
            onClick={() => setRecommendedShown(!recommendedShown)}
            data-track={recommendedShown ? "graph-recommended-hide" : "graph-recommended-show"}
            aria-pressed={!recommendedShown}
            aria-label={t(recommendedShown ? "panes.graphRecommendedHide" : "panes.graphRecommendedShow")}
            data-tip={t(recommendedShown ? "panes.graphRecommendedHide" : "panes.graphRecommendedShow")}
            className={`${PILL_OFF} !px-2.5${recommendedShown ? "" : " opacity-60"}`}
          >
            {recommendedShown ? <EyeIcon size={15} /> : <EyeOffIcon size={15} />}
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
      {linkError && <p className="px-5 pt-1 text-xs text-red-600">{linkError}</p>}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {nodes.length < 2 ? (
            <p className="flex h-full items-center justify-center px-8 text-center text-sm text-sand-600">
              {t("panes.graphEmpty")}
            </p>
          ) : (
            // The canvas ends over the assistant's box, so the box covers no
            // node when the graph fits itself.
            <div className="absolute inset-x-0 top-0 bottom-[84px]">
            <GraphView
              notebookId={notebookId}
              activeDocumentId={activeDocumentId}
              nodes={nodes}
              edges={drawn}
              selection={selection}
              onSelect={select}
              linkFromId={linkFromId}
              onLinkTo={(id) => void linkTo(id)}
              selectedIds={selectedIds}
              picking={picking}
              onToggleSelect={canEdit ? toggleSelect : undefined}
              onOpenNode={(id) => {
                graphNavigate(router, `/n/${notebookId}?doc=${id}`);
                onClose();
              }}
              shared={shape}
              awayLinks={awayLinks}
            />
            </div>
          )}
          {(newSimilar.length > 0 || looking > 0) && (
            <div
              data-similar-links={newSimilar.length}
              role="status"
              className="menu-in absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-card py-1.5 pr-1.5 pl-4 text-[13px] shadow-float"
            >
              {newSimilar.length > 0 ? (
                <>
                  <span className="font-semibold">
                    {newSimilar.length === 1 ? t("panes.graphSimilarOne") : t("panes.graphSimilar", { n: newSimilar.length })}
                  </span>
                  <button
                    onClick={() => {
                      select({ nodeId: newSimilar[0].fromDocumentId });
                      closeSimilar();
                    }}
                    data-track="graph-similar-show"
                    className="rounded-full bg-clay px-3 py-1 text-[12px] font-semibold text-clay-fg"
                  >
                    {t("panes.graphSimilarShow")}
                  </button>
                  <button
                    onClick={closeSimilar}
                    data-track="graph-similar-close"
                    aria-label={t("common.close")}
                    className="flex h-6 w-6 items-center justify-center rounded-full text-sand-600 hover:bg-sand-100"
                  >
                    ✕
                  </button>
                </>
              ) : (
                <span className="pr-2.5 text-sand-600">{t("panes.graphSimilarLooking")}</span>
              )}
            </div>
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
              edges={edges}
              onShowDocument={(id) => select({ nodeId: id })}
              onShowLink={showLink}
            />
          )}
        </div>
        {selection && (
          <LinkPanel
            key={`${"nodeId" in selection ? selection.nodeId : `${selection.a}|${selection.b}`}|${openLinkId ?? ""}`}
            notebookId={notebookId}
            selection={selection}
            nodes={nodes}
            edges={edges}
            adding={adding}
            fromNoteId={linkFromNoteId}
            onFromNoteIdChange={setLinkFromNoteId}
            onAddingChange={setAdding}
            onClose={() => select(null)}
            onOpenDocument={onClose}
            initialOpenId={openLinkId}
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
    </AwayLinksContext.Provider>
  );
}

// The folded list: every recommended link of the project, newest first. A
// click on a link expands it: why the AI made it, and the passage at each
// end, with a button that opens the reader there. A link becomes real on
// Accept; Dismiss deletes it without a history entry — it never was one.
// Both refresh the page, so the curves redraw. Accept all and Dismiss all
// under the head do the same to every link of the list (all-links.tsx).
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
  // The descriptions typed on the links, sent with Accept.
  const [drafts, setDraft] = useReasonDrafts(notebookId);
  const linkUndo = useLinkUndo(notebookId);
  // An opened link shows from its top, as in the links panel.
  useEffect(() => {
    if (!openId) return;
    const row = document.querySelector<HTMLElement>(`[data-link-row="${CSS.escape(openId)}"]`);
    const box = row?.closest<HTMLElement>("aside");
    if (!row || !box) return;
    // A row taller than the panel shows from its top; a shorter one moves
    // only as far as it takes to show whole.
    row.scrollIntoView({ block: row.offsetHeight > box.clientHeight ? "start" : "nearest", behavior: "smooth" });
  }, [openId]);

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

  function openDocument(documentId: string, linkId: string, blockId?: string) {
    graphNavigate(router, `/n/${notebookId}?doc=${documentId}${blockId ? `&block=${blockId}` : `&link=${linkId}`}`);
    onOpenDocument();
  }

  const quoteChip =
    "max-w-full truncate rounded-full bg-sand-200 px-2.5 py-0.5 text-left text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800";

  return (
    <aside data-track-surface="sidebar" className={PANEL_SHELL}>
      <PanelHead title={t("panes.recommendedLinks")} count={links.length} onClose={onClose} />
      {canEdit && links.length > 1 && (
        <div className="flex px-1">
          <AllLinksActions
            notebookId={notebookId}
            linkIds={links.map((l) => l.id)}
            drafts={drafts}
            onDraft={setDraft}
            onError={setErrorText}
          />
        </div>
      )}
      {errorText && <p className="px-1 text-[13px] text-red-600">{errorText}</p>}
      {links.length === 0 && (
        <p className="px-1 text-[13px] text-sand-600">{t("panes.recommendedLinksEmpty")}</p>
      )}
      {links.map((l) => {
        const open = openId === l.id;
        return (
        <div key={l.id} data-link-row={l.id} className="relative scroll-mt-1 rounded-[18px] bg-card p-3.5 shadow-soft">
          <AwayLinkBar linkId={l.id} />
          {/* An editor's open link shows its title as a field to type in:
              a draft until Accept. */}
          {open && canEdit && (
            <div className="mb-1 flex items-start gap-1.5">
              <button
                onClick={() => setOpenId(null)}
                data-track="graph-link-expand"
                aria-expanded
                aria-label={t("common.close")}
                className="mt-[2px] flex size-4 shrink-0 items-center justify-center rounded text-sand-500 hover:text-clay-800"
              >
                <ChevronDownIcon size={12} />
              </button>
              <LinkTitleField
                base={l.reason ?? l.title ?? ""}
                draft={drafts[l.id]}
                onDraft={(typed) => setDraft(l.id, typed.trim() === (l.reason ?? l.title ?? "") ? null : typed)}
              />
            </div>
          )}
          {!(open && canEdit) && (
          <button
            onClick={() => setOpenId(open ? null : l.id)}
            data-track="graph-link-expand"
            aria-expanded={open}
            className="block w-full rounded-lg text-left hover:bg-clay-100/60"
          >
            <p className="text-[15px] leading-[1.35] font-semibold">{drafts[l.id]?.trim() || (l.reason ?? l.title ?? clipWords(l.quotedText, 80))}</p>
            {!open && l.reason && (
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
          )}
          {open && (
            <div className="mt-2">
              <LinkDetail
                link={l}
                onOpen={(documentId, blockId) => openDocument(documentId, l.id, blockId)}
              />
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
                    void mutate(l.id, async () => {
                      const typed = drafts[l.id];
                      const answer = await api(`/api/links/${l.id}`, "PATCH", acceptBody(drafts, l.id));
                      setDraft(l.id, null);
                      linkUndo("accepted", [undoIdOf(answer)], () => typed && setDraft(l.id, typed));
                    })
                  }
                  data-track="link-accept"
                  disabled={busyId !== null}
                  data-tip={t("panes.acceptLinkTitle")}
                  className="rounded-full bg-sage-600 px-3 py-1 text-[12px] font-semibold text-sage-fg hover:bg-sage-700 disabled:opacity-40"
                >
                  {t("panes.acceptLink")}
                </button>
                <button
                  onClick={() =>
                    void mutate(l.id, async () => {
                      const typed = drafts[l.id];
                      const answer = await api(`/api/links/${l.id}`, "DELETE");
                      setDraft(l.id, null);
                      linkUndo("dismissed", [undoIdOf(answer)], () => typed && setDraft(l.id, typed));
                    })
                  }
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
