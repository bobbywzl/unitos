"use client";

import { AwayLinkBar } from "@/components/graph/away-link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/held-router";
import type { GraphEdge, GraphEdgeLink, GraphNode, LinkEndChoice, LinkNote } from "@/lib/types";
import { api } from "@/lib/api";
import { askSimilarLinks } from "@/lib/links/similar-ask";
import { useCollab } from "@/components/collab/collab-context";
import { ReplyThread } from "@/components/collab/reply-thread";
import { ChevronDownIcon, PlusIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { clipWords } from "@/lib/markdown-preview";
import { graphNavigate } from "@/components/graph/graph-history";
import { LinkDetail, LinkEndLabel, LinkTitleField, linkEndColor, linkEndSource, type LinkEndName } from "@/components/graph/link-detail";
import { groupByDocument } from "@/lib/graph/link-parts";
import { storeLinkPick } from "@/lib/links/pick";
import { acceptBody, useReasonDrafts } from "@/lib/links/reason-drafts";
import { AllLinksActions } from "@/components/graph/all-links";
import { useLinkUndo } from "@/components/graph/graph-undo";
import { undoIdOf } from "@/lib/graph/undo";

// The links panel (SPEC.md §13): the box at the right of the graph that a
// click on a node or on a curve opens. It holds two flat lists and nothing
// else: Links, then Recommended, each under a head with the line the graph
// draws for it. A closed row is the link's title alone: the title a reader
// typed, else its link title, which AI writes once for a link with none
// (lib/links/link-title.ts). A document's rows stand by the document at the
// other end, the most links first. A click opens a row, which reads like a
// note: the title, which an editor types over, the passage at each end, for
// an editor Remove, or Accept and Dismiss, and the replies under them.
// A closed row whose end is an annotation or a note says so under its
// title: the two ends' labels. An editor adds a link here: from the document
// or one of its annotations and notes, to another document or one of that
// document's annotations and notes.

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
  fromNoteId,
  onFromNoteIdChange: setFromNoteId,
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
  /** Add link: the annotation or the note the link starts from; null = the
      document. The graph holds it: a click on a node answers too. */
  fromNoteId: string | null;
  onFromNoteIdChange: (noteId: string | null) => void;
  onClose: () => void;
  onOpenDocument: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  const [openId, setOpenId] = useState<string | null>(initialOpenId ?? null);
  // An opened link shows from its top: the panel scrolls the row's head
  // into view, so no part of it starts above the panel's edge.
  useEffect(() => {
    if (!openId) return;
    const row = document.querySelector<HTMLElement>(`[data-link-row="${CSS.escape(openId)}"]`);
    const box = row?.closest<HTMLElement>("aside");
    if (!row || !box) return;
    // A row taller than the panel shows from its top; a shorter one moves
    // only as far as it takes to show whole.
    row.scrollIntoView({ block: row.offsetHeight > box.clientHeight ? "start" : "nearest", behavior: "smooth" });
  }, [openId]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  // The descriptions typed on recommended links, sent with Accept.
  const [drafts, setDraft] = useReasonDrafts(notebookId);
  // Add link: the annotations and the notes of the project a link can end
  // on, asked for once when the box first opens, and the document whose
  // list is open.
  const [ends, setEnds] = useState<LinkEndChoice[] | null>(null);
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const endsAsked = useRef(false);
  useEffect(() => {
    if (!adding || endsAsked.current) return;
    endsAsked.current = true;
    void fetch(`/api/notebooks/${notebookId}/link-ends`)
      .then((res) => (res.ok ? (res.json() as Promise<{ ends: LinkEndChoice[] }>) : { ends: [] }))
      .then((result) => setEnds(result.ends))
      .catch(() => setEnds([]));
  }, [adding, notebookId]);

  const titleOf = new Map(nodes.map((n) => [n.id, n.title]));
  const nodeId = "nodeId" in selection ? selection.nodeId : null;
  const pair = "a" in selection ? selection : null;
  const shown = edges.filter((e) => (nodeId ? e.a === nodeId || e.b === nodeId : e.a === pair?.a && e.b === pair?.b));
  const every = shown.flatMap((e) => e.links);
  // The link titles written while the panel is open. The panel asks once
  // for the links it lists that have no description and no link title.
  const [written, setWritten] = useState<Record<string, string>>({});
  const asked = useRef(false);
  const untitled = every.filter((l) => !l.reason && !l.title).map((l) => l.id);
  const untitledKey = untitled.join(",");
  useEffect(() => {
    if (asked.current || untitledKey === "") return;
    asked.current = true;
    void api<{ titles: Record<string, string> }>(`/api/notebooks/${notebookId}/link-titles`, "POST", {
      linkIds: untitledKey.split(",").slice(0, 60),
    })
      .then((result) => setWritten(result.titles))
      .catch(() => {});
  }, [notebookId, untitledKey]);
  // A document's rows stand by the document at the other end.
  const ordered = (recommended: boolean) =>
    nodeId
      ? groupByDocument(nodeId, edges, (l) => l.recommended === recommended).flatMap((d) => d.links)
      : every.filter((l) => l.recommended === recommended);
  // One list's head: the line the graph draws for it, its name, how many,
  // and for an editor Accept all and Dismiss all on Recommended.
  function listHead(kind: "links" | "recommended", n: number, ids: string[]) {
    return (
      <h2 data-link-list={kind} className="flex items-center gap-2 px-1 pt-1 text-[12.5px] font-semibold text-sand-800">
        <svg width="26" height="8" aria-hidden className="shrink-0">
          <path
            d="M 2 4 H 24"
            stroke={kind === "links" ? "var(--kind-link)" : "var(--clay-500)"}
            strokeWidth={kind === "links" ? 3 : 2.4}
            strokeLinecap="round"
            strokeDasharray={kind === "links" ? undefined : "0.01 7"}
          />
        </svg>
        {t(kind === "links" ? "panels.links" : "panes.linkRecommended")}
        <span className="text-[12px] font-normal text-sand-500">{n}</span>
        {kind === "recommended" && canEdit && <AllLinksActions notebookId={notebookId} linkIds={ids} drafts={drafts} onDraft={setDraft} onError={setErrorText} />}
      </h2>
    );
  }

  // One list: its head, then its rows.
  function list(kind: "links" | "recommended") {
    const links = ordered(kind === "recommended");
    if (links.length === 0) return null;
    return (
      <section className="flex flex-col gap-2">
        {listHead(kind, links.length, links.map((l) => l.id))}
        {links.map(row)}
      </section>
    );
  }
  const title = nodeId
    ? (titleOf.get(nodeId) ?? "")
    : `${titleOf.get(pair?.a ?? "") ?? ""} ⇄ ${titleOf.get(pair?.b ?? "") ?? ""}`;

  const linkUndo = useLinkUndo(notebookId);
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

  function open(documentId: string, linkId?: string, blockId?: string) {
    const at = blockId ? `&block=${blockId}` : linkId ? `&link=${linkId}` : "";
    graphNavigate(router, `/n/${notebookId}?doc=${documentId}${at}`);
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

  function endLabel(notes: LinkNote[]) {
    const source = linkEndSource(notes);
    const linked = notes.find((n) => n.linked);
    return <LinkEndLabel source={source} color={linkEndColor(source, linked)} kind={linked?.kind} small />;
  }

  // Add link: one annotation or note as a row, its label then its words.
  function choice(c: LinkEndChoice, chosen: boolean, onClick: () => void, track: string) {
    const source = c.kind === "note" ? "note" : "annotation";
    return (
      <button
        key={c.id}
        onClick={onClick}
        data-track={track}
        data-link-end-choice={c.id}
        aria-pressed={chosen}
        disabled={busy}
        className={`flex w-full flex-col items-start gap-1 rounded-xl px-3 py-2 text-left text-[12.5px] leading-snug text-sand-800 hover:bg-clay-100 disabled:opacity-40 ${
          chosen ? "bg-clay-100 ring-2 ring-clay-400" : "bg-sand-100"
        }`}
      >
        <LinkEndLabel source={source} color={linkEndColor(source, c)} kind={c.kind} small />
        <span className="line-clamp-2 break-words">{c.text}</span>
      </button>
    );
  }

  function row(l: GraphEdgeLink) {
    const isOpen = openId === l.id;
    // The link's title: the one a reader typed, else its link title, else
    // its quote's first words until the title is written.
    const draft = l.recommended ? drafts[l.id]?.trim() : undefined;
    const base = l.reason ?? l.title ?? written[l.id] ?? "";
    const title = draft || base || clipWords(l.fromWhole ? (l.toQuotedText ?? l.toTitle) : l.quotedText, 80);
    // An editor's open link shows its title as a field to type in.
    const field = isOpen && canEdit;
    const toggle = () => {
      setOpenId(isOpen ? null : l.id);
      setConfirmId(null);
    };
    // An end that is an annotation or a note: the closed row names both ends.
    const noteEnded = linkEndSource(l.fromNotes) !== "document" || linkEndSource(l.toNotes) !== "document";
    // Who made the link, by the curve's color: slate a reader, clay AI.
    const made = !l.recommended && (
      <span
        data-link-made={l.ai ? "ai" : "reader"}
        data-tip={t(l.ai ? "panes.graphKeyAi" : "panes.graphKeyLink")}
        className="mt-[6px] block size-[8px] shrink-0 rounded-full"
        style={{ background: l.ai ? "var(--clay-600)" : "var(--kind-link)" }}
      />
    );
    return (
      <div key={l.id} data-link-row={l.id} className="relative scroll-mt-1 rounded-[18px] bg-card p-3 shadow-soft">
        <AwayLinkBar linkId={l.id} />
        {/* The head, as a note's: the chevron, then the title. */}
        <div className="flex items-start gap-1.5">
          <button
            onClick={toggle}
            data-track="graph-link-expand"
            aria-expanded={isOpen}
            aria-label={title}
            className="mt-[2px] flex size-4 shrink-0 items-center justify-center rounded text-sand-500 hover:text-clay-800"
          >
            <span className={isOpen ? "" : "-rotate-90"}>
              <ChevronDownIcon size={12} />
            </span>
          </button>
          {made}
          {field ? (
            <LinkTitleField
              key={base}
              base={base}
              draft={l.recommended ? drafts[l.id] : undefined}
              onSave={l.recommended ? undefined : (reason) => void run(() => api(`/api/links/${l.id}`, "PATCH", { reason }))}
              onDraft={l.recommended ? (typed) => setDraft(l.id, typed.trim() === base ? null : typed) : undefined}
            />
          ) : (
            <button onClick={toggle} tabIndex={-1} className="min-w-0 flex-1 text-left hover:text-clay-800">
              <span className={`block text-[15px] leading-[1.35] font-semibold break-words${isOpen ? "" : " line-clamp-2"}`}>
                {title}
              </span>
              {!isOpen && noteEnded && (
                <span data-link-row-ends className="mt-1.5 flex items-center gap-1.5">
                  {endLabel(l.fromNotes)}
                  <span aria-hidden className="text-[11px] text-sand-500">
                    ↔
                  </span>
                  {endLabel(l.toNotes)}
                </span>
              )}
            </button>
          )}
        </div>
        {isOpen && (
          <div className="mt-2.5">
            <LinkDetail
              link={l}
              onOpen={(documentId, blockId) => open(documentId, l.id, blockId)}
              edit={
                !canEdit || l.recommended
                  ? undefined
                  : {
                        busy,
                        onPick: (end) => pick(l, end),
                        onWhole: (end) =>
                          void run(() =>
                            api(`/api/links/${l.id}`, "PATCH", end === "from" ? { anchor: null } : { toAnchor: null }),
                          ),
                      }
              }
            />
          </div>
        )}
        {isOpen && canEdit && confirmId !== l.id && (
          <div className="mt-2.5 flex items-center justify-end gap-2">
            {l.recommended ? (
              <>
                <button
                  onClick={() =>
                    void run(async () => {
                      const typed = drafts[l.id];
                      const answer = await api(`/api/links/${l.id}`, "PATCH", acceptBody(drafts, l.id));
                      setDraft(l.id, null);
                      linkUndo("accepted", [undoIdOf(answer)], () => typed && setDraft(l.id, typed));
                    })
                  }
                  data-track="link-accept"
                  disabled={busy}
                  className="rounded-full bg-sage-600 px-3 py-1 text-[12px] font-semibold text-sage-fg hover:bg-sage-700 disabled:opacity-40"
                >
                  {t("panes.acceptLink")}
                </button>
                <button
                  onClick={() =>
                    void run(async () => {
                      const typed = drafts[l.id];
                      const answer = await api(`/api/links/${l.id}`, "DELETE");
                      setDraft(l.id, null);
                      linkUndo("dismissed", [undoIdOf(answer)], () => typed && setDraft(l.id, typed));
                    })
                  }
                  data-track="link-dismiss"
                  disabled={busy}
                  className={PANEL_BUTTON}
                >
                  {t("panes.dismissLink")}
                </button>
              </>
            ) : (
              <button
                onClick={() => setConfirmId(l.id)}
                data-track="graph-link-remove"
                className="rounded-full px-3 py-1 text-[12px] font-semibold text-red-600 hover:bg-red-600 hover:text-white"
              >
                {t("panes.linkRemove")}
              </button>
            )}
          </div>
        )}
        {isOpen && confirmId === l.id && (
          <div className="mt-2.5 flex items-center gap-2">
            <span className="mr-auto text-[12px] text-sand-700">{t("panes.linkRemoveAsk")}</span>
            <button
              onClick={() =>
                void run(async () => linkUndo("removed", [undoIdOf(await api(`/api/links/${l.id}`, "DELETE"))]))
              }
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
        {isOpen && <ReplyThread target={{ docLinkId: l.id }} replies={l.replies} />}
      </div>
    );
  }

  // The documents a new link can go to: every other document of the graph.
  const targets = nodes.filter((n) => n.id !== nodeId);
  // The annotations and the notes of this document a new link can start from.
  const fromChoices = (ends ?? []).filter((c) => c.documentId === nodeId);
  // Add the link: from the document or the annotation or note chosen, to
  // the document, or to one of its annotations and notes.
  function addLink(toDocumentId: string, toNoteId?: string) {
    if (!nodeId) return;
    void run(async () => {
      const created = await createLink(nodeId, toDocumentId, reason, {
        ...(fromNoteId && fromChoices.some((c) => c.id === fromNoteId) ? { fromNoteId } : {}),
        ...(toNoteId ? { toNoteId } : {}),
      });
      askSimilarLinks(notebookId, created.id);
      setReason("");
      setFromNoteId(null);
      setUnfolded(null);
      onAddingChange(false);
    });
  }

  return (
    <aside data-track-surface="graph-links" data-link-panel className={PANEL_SHELL}>
      <PanelHead title={title} onClose={onClose} />
      {nodeId && canEdit && targets.length > 0 && (
        <div className="flex items-center gap-2 px-1">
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
        </div>
      )}
      {errorText && <p className="px-1 text-[12.5px] text-red-600">{errorText}</p>}

      {nodeId && adding && (
        <div data-link-add className="flex flex-col gap-2 rounded-[18px] bg-card p-3 shadow-soft">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("panes.linkAddWhy")}
            maxLength={2000}
            className="rounded-full bg-sand-100 px-3 py-1.5 text-[13px] outline-none placeholder:text-sand-500"
          />
          {fromChoices.length > 0 && (
            <>
              <span className="text-[13px] font-semibold">{t("panes.linkAddFrom")}</span>
              <div data-link-add-from className="flex max-h-[200px] flex-col gap-1 overflow-y-auto p-[2px]">
                <button
                  onClick={() => setFromNoteId(null)}
                  data-track="graph-link-add-from-document"
                  aria-pressed={fromNoteId === null}
                  className={`flex w-full items-center rounded-xl px-3 py-2 text-left hover:bg-clay-100 ${
                    fromNoteId === null ? "bg-clay-100 ring-2 ring-clay-400" : "bg-sand-100"
                  }`}
                >
                  <LinkEndLabel source="document" color={linkEndColor("document")} small />
                </button>
                {fromChoices.map((c) =>
                  choice(c, fromNoteId === c.id, () => setFromNoteId(c.id), "graph-link-add-from-note"),
                )}
              </div>
            </>
          )}
          <span className="text-[13px] font-semibold">{t("panes.linkAddTo")}</span>
          <div className="flex flex-col gap-1">
            {targets.map((n) => {
              const choices = (ends ?? []).filter((c) => c.documentId === n.id);
              const open = unfolded === n.id;
              return (
                <div key={n.id} className="flex flex-col gap-1">
                  <div className="flex items-stretch gap-1">
                    <button
                      onClick={() => addLink(n.id)}
                      data-track="graph-link-add-to"
                      disabled={busy}
                      className="min-w-0 flex-1 truncate rounded-xl bg-sand-100 px-3 py-2 text-left text-[13px] text-sand-800 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
                    >
                      {n.title}
                    </button>
                    {choices.length > 0 && (
                      <button
                        onClick={() => setUnfolded(open ? null : n.id)}
                        data-track="graph-link-add-unfold"
                        data-link-add-unfold={n.id}
                        aria-expanded={open}
                        aria-label={t("panes.linkEndChoices")}
                        data-tip={t("panes.linkEndChoices")}
                        className="flex shrink-0 items-center gap-1 rounded-xl bg-sand-100 px-2.5 text-[12px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
                      >
                        {choices.length}
                        <span className={open ? "rotate-180" : ""}>
                          <ChevronDownIcon size={12} />
                        </span>
                      </button>
                    )}
                  </div>
                  {open && (
                    <div data-link-add-choices={n.id} className="ml-3 flex max-h-[240px] flex-col gap-1 overflow-y-auto">
                      {choices.map((c) => choice(c, false, () => addLink(n.id, c.id), "graph-link-add-to-note"))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {every.length === 0 && !adding && <p className="px-1 text-[13px] text-sand-600">{t("panes.linkNone")}</p>}
      {list("links")}
      {list("recommended")}
    </aside>
  );
}

/** A link drawn in the graph: document to document, or with an annotation
    or a note at an end. The server anchors a from end with no quote on the
    from document's first words, and reads an annotation's or a note's own
    quote (api/links). */
export function createLink(
  fromDocumentId: string,
  toDocumentId: string,
  reason: string,
  notes: { fromNoteId?: string; toNoteId?: string } = {},
): Promise<{ id: string }> {
  return api<{ id: string }>("/api/links", "POST", {
    fromDocumentId,
    toDocumentId,
    ...notes,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  });
}
