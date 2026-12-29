"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@/lib/held-router";
import type { AnnotationItem, LinkIn, LinkOut, SectionView } from "@/lib/types";
import type { AnnotationGroup } from "@/lib/annotations/load";
import { useSidebarScope } from "@/lib/sidebar-scope";
import { ScopeSwitch } from "@/components/scope-switch";
import { api } from "@/lib/api";
import { annotationMatches, linkMatches } from "@/lib/annotations/search";
import { isImeKey } from "@/lib/ime";
import { searchHit } from "@/lib/search-hits";
import { useSidebarSearch } from "@/lib/sidebar-search";
import { Highlight } from "@/components/highlight";
import { deleteNoteWithUndo, deletedKey, useRemovedNotes } from "@/lib/notes/undo-pill";
import { refreshWhenOnline } from "@/lib/offline/queue";
import { LINK_KIND_VAR } from "@/lib/annotations/kind";
import { useCollab } from "@/components/collab/collab-context";
import { AuthorChip } from "@/components/collab/person-badge";
import { ReplyThread } from "@/components/collab/reply-thread";
import { CollapsedViewToggle } from "@/components/collapsed-view-toggle";
import { LinkIcon, MaximizeIcon, SparkleIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { NEW_GLOW_CLASS, NewPill, useNewFeature } from "@/components/new-feature";
import type { TKey } from "@/lib/i18n/dictionaries";
import { TOOL_KINDS, type ToolKind } from "@/lib/conversation";
import { ToolSymbol } from "@/components/reader/block-view";
import { ConversationView } from "@/components/reader/conversation-view";
import { AnnotationMenu } from "@/components/panels/annotation-menu";
import {
  ANNOTATIONS_VIEW_STORE,
  AnnotationActions,
  AnnotationBody,
  AnnotationCard,
  AnnotationKindIcon,
  annotationSummary,
  CONVERSATION_TITLE,
  GroupLabel,
  hasConversation,
} from "@/components/panels/annotation-card";
import { useCollapsedView } from "@/components/use-collapsed-view";
import { stripSimplifyMarkers } from "@/lib/sentences";
import { useAnnotationPins, withPins } from "@/lib/annotations/pins";
import { pinnedFirst } from "@/lib/notes/pinned";
import { ByTypeIcon, ChevronDownIcon, ChevronRightIcon, EyeIcon, EyeOffIcon, FilmIcon, InOrderIcon } from "@/components/icons";
import { setStitchLinksShown, useStitchLinksShown } from "@/lib/links/stitch-links-shown";

// A link's card carries the link kind color (lib/annotations/kind.ts).
// A link's card: the kind box's frame in the link's color (globals.css .kind-box).
const card = "kind-box p-3.5 shadow-soft";
const chip =
  "rounded-full bg-clay-100 px-2.5 py-0.5 text-[11px] font-semibold text-clay-800 hover:bg-clay-200";

// What a link is about, under its quotes: the stored text with Edit, or a
// Describe button that opens the box. Save stores it on the link.
function LinkAbout({
  linkId,
  reason,
  busy,
  onSave,
}: {
  linkId: string;
  reason: string | null;
  busy: boolean;
  onSave: (id: string, reason: string) => Promise<void>;
}) {
  const t = useT();
  const { canEdit } = useCollab();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(reason ?? "");
  // The stored text changed under the box (a refresh): the box follows.
  const [prevReason, setPrevReason] = useState(reason);
  if (prevReason !== reason) {
    setPrevReason(reason);
    setDraft(reason ?? "");
    setEditing(false);
  }

  async function save() {
    await onSave(linkId, draft.trim());
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="mt-2 flex flex-col gap-1.5">
        <textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void save();
            }
            if (e.key === "Escape") setEditing(false);
          }}
          placeholder={t("panels.linkAboutPlaceholder")}
          rows={2}
          className="field-sizing-content w-full resize-none rounded-xl bg-sand-100 px-2.5 py-2 text-[13px] outline-none placeholder:text-sand-500"
        />
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={() => setEditing(false)}
            data-track="link-about-cancel"
            className="rounded-full px-2.5 py-1 text-[11px] text-sand-600 hover:bg-clay-100 hover:text-clay-800"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={() => void save()}
            data-track="link-about-save"
            disabled={busy || draft.trim() === (reason ?? "")}
            className="rounded-full bg-clay px-3 py-1 text-[11px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
          >
            {t("common.save")}
          </button>
        </div>
      </div>
    );
  }
  if (reason) {
    return (
      <p className="mt-2 flex items-start gap-2 text-[13px] text-sand-800">
        <span className="min-w-0 flex-1 whitespace-pre-wrap">{reason}</span>
        {canEdit && (
          <button
            onClick={() => setEditing(true)}
            data-track="link-about-edit"
            data-tip={t("panels.editLinkAboutTitle")}
            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800"
          >
            {t("common.edit")}
          </button>
        )}
      </p>
    );
  }
  if (!canEdit) return null;
  return (
    <button
      onClick={() => setEditing(true)}
      data-track="link-about-describe"
      data-tip={t("panels.describeLinkTitle")}
      className="mt-2 rounded-full px-2 py-0.5 text-[11px] font-semibold text-sand-600 hover:bg-clay-100 hover:text-clay-800"
    >
      {t("panels.describeLink")}
    </button>
  );
}

// What the tab lists by, kept per browser: "place" (the default) or "type".
const LIST_BY_STORE = "unitos-annotations-list-by";

// Annotations tab of the reader side panel. Highlights, comments, explanations,
// analyses, visualizations, simplified rewrites, then accepted links, each group under its tool's symbol
// — each annotation card jumps to its anchor and deletes in place. Recommended
// links list in the graph instead.
export function AnnotationsPanel({
  notebookId,
  documentId,
  annotations: listed,
  linksOut,
  linksIn,
  sections,
}: {
  notebookId: string;
  documentId: string | null;
  annotations: AnnotationItem[];
  linksOut: LinkOut[];
  linksIn: LinkIn[];
  /** The project's sections with their notes: where an annotation can go (annotation-menu.tsx). */
  sections: SectionView[];
}) {
  const router = useRouter();
  const t = useT();
  const { canEdit } = useCollab();
  // A deleted annotation's row goes at once, with its mark; Undo brings it back.
  const removed = useRemovedNotes();
  // The pinned first in every group (lib/notes/pinned.ts): the groups below
  // filter this list, so each keeps the order.
  const pins = useAnnotationPins();
  const all = pinnedFirst(withPins(removed.size > 0 ? listed.filter((a) => !removed.has(a.id)) : listed, pins));
  // The sidebar's one search (lib/sidebar-search.ts): the words typed here
  // or in the Notes tab. Plain text, no model. The field takes every key at
  // once; the list follows a moment later.
  const [typed, setQuery] = useSidebarSearch(notebookId);
  const query = useDeferredValue(typed);
  const needle = query.trim();
  const hit = searchHit(query);
  const every = needle ? all.filter((a) => annotationMatches(a, query)) : all;
  // This document (the default): the open document's annotations alone.
  // All: the other documents' annotations under them, a group per document,
  // each in its document's order (lib/sidebar-scope.ts, SPEC.md §6). Read
  // when All is picked, and again when the page's own list changes.
  const [scope, setScope] = useSidebarScope();
  const showAll = scope === "project" && documentId !== null;
  const [project, setProject] = useState<{ groups: AnnotationGroup[] } | "failed" | null>(null);
  useEffect(() => {
    if (!showAll) return;
    let stale = false;
    fetch(`/api/notebooks/${notebookId}/annotations`)
      .then((res) => (res.ok ? (res.json() as Promise<{ groups: AnnotationGroup[] }>) : Promise.reject(new Error(String(res.status)))))
      .then((data) => {
        if (!stale) setProject({ groups: data.groups });
      })
      .catch(() => {
        // Offline, or the server failed: the list read before stays.
        if (!stale) setProject((prev) => prev ?? "failed");
      });
    return () => {
      stale = true;
    };
  }, [showAll, notebookId, listed]);
  // The open document's own annotations, and the conversations it lists,
  // are the cards above: every other one stands under its document.
  const here = new Set(listed.map((a) => a.id));
  const elsewhere =
    showAll && project && project !== "failed"
      ? project.groups
          .filter((g) => g.documentId !== documentId)
          .map((g) => ({
            ...g,
            items: pinnedFirst(withPins(g.items.filter((a) => !here.has(a.id) && !removed.has(a.id)), pins)),
          }))
          .filter((g) => g.items.length > 0)
      : [];
  const elsewhereShown = needle
    ? elsewhere.map((g) => ({ ...g, items: g.items.filter((a) => annotationMatches(a, query)) })).filter((g) => g.items.length > 0)
    : elsewhere;
  const everywhere = [...all, ...elsewhere.flatMap((g) => g.items)];
  const view = useCollapsedView(`${ANNOTATIONS_VIEW_STORE}:${notebookId}`);
  // The New glow (SPEC.md §18) on the four arrows until they are pressed.
  const fullPageNew = useNewFeature("annotationsFullPage");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  // The annotation read as a full conversation over the page (SPEC.md §21).
  // The id, not the annotation: a refresh replaces the list.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // One list in the document's order, top to bottom (the default), or a
  // group per kind. The reader's own choice is kept in this browser.
  const [listBy, setListBy] = useState<"place" | "type">("place");
  useLayoutEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem(LIST_BY_STORE) === "type") setListBy("type");
    } catch {
      // storage unavailable: the default stands
    }
  }, []);
  function chooseListBy(next: "place" | "type") {
    setListBy(next);
    try {
      localStorage.setItem(LIST_BY_STORE, next);
    } catch {
      // storage unavailable: the choice lasts until the page reloads
    }
  }
  // The list arrives in the document's order (lib/annotations/order.ts), and
  // every filter below keeps it: one list, or a group per kind, reads top to
  // bottom as the article does. Annotation sections are gone from the app
  // (their rows stay in the database, unread).
  // Video annotations (SPEC.md §11) list under their own label, in the
  // video's order: a comment or an explanation on a moment of the video.
  const videoAnnotations = every.filter((a) => a.video !== null && !a.resolved);
  const annotations = every.filter((a) => a.video === null || a.resolved);
  const highlights = annotations.filter((a) => a.kind === "highlight");
  // Recommended links list in the graph (SPEC.md §13); only accepted ones
  // here, with the whole text's annotations: a link joins the texts.
  const allOut = linksOut.filter((l) => !l.recommended);
  const allIn = linksIn.filter((l) => !l.recommended);
  const acceptedOut = needle ? allOut.filter((l) => linkMatches(l, query)) : allOut;
  const acceptedIn = needle ? allIn.filter((l) => linkMatches(l, query)) : allIn;
  // Stitch links list apart, folded: a generated document makes many, and
  // they would bury the reader's own links (lib/links/stitch-link.ts).
  const ownOut = acceptedOut.filter((l) => !l.stitch);
  const ownIn = acceptedIn.filter((l) => !l.stitch);
  const stitchOut = acceptedOut.filter((l) => l.stitch);
  const stitchIn = acceptedIn.filter((l) => l.stitch);
  const stitchCount = stitchOut.length + stitchIn.length;
  const [stitchOpen, setStitchOpen] = useState(false);
  const stitchShown = useStitchLinksShown();
  const comments = annotations.filter((a) => a.kind === "comment" && !a.resolved);
  const resolved = annotations.filter((a) => a.resolved);
  const explanations = annotations.filter((a) => a.kind === "explain");
  const analyses = annotations.filter((a) => a.kind === "analyze");
  const visualizations = annotations.filter((a) => a.kind === "visualize");
  const conversations = annotations.filter((a) => a.kind === "assistant");
  const simplifications = annotations.filter((a) => a.kind === "simplify");

  async function mutate(id: string, run: () => Promise<unknown>) {
    if (busyId) return;
    setBusyId(id);
    setErrorText(null);
    try {
      await run();
      // Offline the write is queued: a refresh would load the page anew.
      refreshWhenOnline(router);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setBusyId(null);
    }
  }

  async function deleteAnnotation(id: string) {
    // The reader fades the annotation's mark at once (reader-interactions.tsx),
    // and puts it back if the delete fails. The notes' pill offers Undo
    // (lib/notes/undo-pill.ts).
    const kind = everywhere.find((a) => a.id === id)?.kind ?? "";
    await mutate(id, () => deleteNoteWithUndo(id, t(deletedKey(kind)), () => router.refresh()));
  }

  async function removeLink(id: string) {
    await mutate(id, () => api(`/api/links/${id}`, "DELETE"));
  }

  // What a link is about: typed after Close link, or here. Save stores it as
  // the link's reason; an empty box clears it.
  async function describeLink(id: string, reason: string) {
    await mutate(id, () => api(`/api/links/${id}`, "PATCH", { reason }));
  }

  const empty = all.length === 0 && allOut.length === 0 && allIn.length === 0 && elsewhere.length === 0;
  const noMatch =
    Boolean(needle) && every.length === 0 && acceptedOut.length === 0 && acceptedIn.length === 0 && elsewhereShown.length === 0;

  // One link's card: this document's end, the other end under it, what the
  // link is about, and where it goes.
  const outCard = (l: LinkOut) => (
            <div key={l.id} className={card} style={{ "--kind": LINK_KIND_VAR } as React.CSSProperties}>
              <p className="line-clamp-2 text-[13px]">
                <Highlight text={l.quotedText} needle={hit} />
              </p>
              {l.targetQuotedText && (
                <p className="mt-1.5 line-clamp-2 border-l-2 border-sand-300 pl-2 text-xs text-sand-500">
                  <Highlight text={l.targetQuotedText} needle={hit} />
                </p>
              )}
              <LinkAbout linkId={l.id} reason={l.reason} busy={busyId === l.id} onSave={describeLink} />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {l.detached ? (
                  <span className="rounded-full bg-sand-200 px-2.5 py-0.5 text-[11px] font-semibold text-sand-600">
                    ⇄ {l.toTitle} · {t("panels.notAttached")}
                  </span>
                ) : (
                  <Link
                    href={`/n/${notebookId}?doc=${l.toDocumentId}${l.targetQuotedText ? `&link=${l.id}` : ""}`}
                    className={chip}
                  >
                    ⇄ {l.toTitle}
                  </Link>
                )}
                {l.orphaned && (
                  <span className="text-[11px] font-semibold text-red-500">
                    {t("panels.anchorUnresolved")}
                  </span>
                )}
                {l.targetOrphaned && (
                  <span className="text-[11px] font-semibold text-red-500">
                    {t("panels.otherEndUnresolved")}
                  </span>
                )}
                <AuthorChip createdById={l.createdById} nameless />
                {canEdit && (
                  <button
                    onClick={() => void removeLink(l.id)}
                    data-track="link-remove"
                    data-tip={t("panels.removeLinkTitle")}
                    className="text-xs text-red-500 hover:text-red-700"
                  >
                    {t("common.remove")}
                  </button>
                )}
              </div>
              <ReplyThread target={{ docLinkId: l.id }} replies={l.replies} />
            </div>
  );
  const inCard = (l: LinkIn) => (
            <div key={l.id} className={card} style={{ "--kind": LINK_KIND_VAR } as React.CSSProperties}>
              <p className="line-clamp-2 text-[13px]">
                <Highlight text={l.hereQuotedText ?? l.quotedText} needle={hit} />
              </p>
              {l.hereQuotedText && (
                <p className="mt-1.5 line-clamp-2 border-l-2 border-sand-300 pl-2 text-xs text-sand-500">
                  <Highlight text={l.quotedText} needle={hit} />
                </p>
              )}
              <LinkAbout linkId={l.id} reason={l.reason} busy={busyId === l.id} onSave={describeLink} />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <Link href={`/n/${notebookId}?doc=${l.fromDocumentId}&link=${l.id}`} className={chip}>
                  ⇄ {l.fromTitle}
                </Link>
                {l.orphaned && (
                  <span className="text-[11px] font-semibold text-red-500">
                    {t("panels.anchorUnresolved")}
                  </span>
                )}
                {l.fromOrphaned && (
                  <span className="text-[11px] font-semibold text-red-500">
                    {t("panels.otherEndUnresolved")}
                  </span>
                )}
                <AuthorChip createdById={l.createdById} nameless />
                {canEdit && (
                  <button
                    onClick={() => void removeLink(l.id)}
                    data-track="link-remove"
                    data-tip={t("panels.removeLinkTitle")}
                    className="text-xs text-red-500 hover:text-red-700"
                  >
                    {t("common.remove")}
                  </button>
                )}
              </div>
              <ReplyThread target={{ docLinkId: l.id }} replies={l.replies} />
            </div>
  );

  // The three-dots menu at the right of every card's header: New note, Add
  // to a note, Jump, Delete — in reach while the card is collapsed too.
  const menuFor = (a: AnnotationItem, inDocumentId: string | null = documentId) => (
    <AnnotationMenu
      annotation={a}
      notebookId={notebookId}
      documentId={inDocumentId}
      sections={sections}
      onDelete={deleteAnnotation}
    />
  );

  // The same actions under every annotation body.
  const actionsFor = (a: AnnotationItem) => (
    <AnnotationActions
      annotation={a}
      onExpand={setExpandedId}
    />
  );

  // Expand: the annotation's conversation read whole, over the page. A tool's
  // output is its first message; the assistant's own conversation is its turns.
  const expanded = everywhere.find((a) => a.id === expandedId && hasConversation(a)) ?? null;
  const expandedTool =
    expanded && (TOOL_KINDS as readonly string[]).includes(expanded.kind)
      ? (expanded.kind as ToolKind)
      : null;
  const conversationOverlay = expanded && (
    <div className="fixed inset-0 z-50">
      <ConversationView
        title={t(CONVERSATION_TITLE[expanded.kind] ?? "panels.conversation")}
        icon={
          expandedTool ? (
            <ToolSymbol tool={expandedTool} plus size={12} />
          ) : (
            <SparkleIcon size={12} />
          )
        }
        output={
          expandedTool
            ? expandedTool === "simplify"
              ? stripSimplifyMarkers(expanded.content)
              : expanded.content
            : null
        }
        messages={expanded.conversation}
        onClose={() => setExpandedId(null)}
      />
    </div>
  );

  // In order: one list with no label, every card naming its kind, then the
  // resolved comments under Resolved (SPEC.md §29). By type: a group per
  // kind, each under its kind's symbol. Either way the cards stand in the
  // document's order.
  type Group = { kind: AnnotationItem["kind"]; labelKey: TKey | null; items: AnnotationItem[]; icon?: React.ReactNode };
  const kindGroups: Group[] =
    listBy === "place"
      ? [
          { kind: "comment", labelKey: null, items: every.filter((a) => !a.resolved) },
          { kind: "comment", labelKey: "panels.resolved", items: resolved },
        ]
      : [
          { kind: "comment", labelKey: "panels.videoAnnotations", items: videoAnnotations, icon: <FilmIcon size={12} /> },
          { kind: "highlight", labelKey: "panels.highlights", items: highlights },
          { kind: "comment", labelKey: "panels.comments", items: comments },
          { kind: "comment", labelKey: "panels.resolved", items: resolved },
          { kind: "explain", labelKey: "panels.explanations", items: explanations },
          { kind: "analyze", labelKey: "panels.analyses", items: analyses },
          { kind: "visualize", labelKey: "panels.visualizations", items: visualizations },
          { kind: "assistant", labelKey: "panels.assistant", items: conversations },
          { kind: "simplify", labelKey: "panels.simplified", items: simplifications },
        ];
  const nextListBy = listBy === "place" ? "type" : "place";
  const listByLabel = t(nextListBy === "type" ? "panels.listByType" : "panels.listInOrder");

  // The annotations full page, one press away (SPEC.md §6): every annotation
  // of the project, grouped by document.
  const fullPageLink = (
    <Link
      href={`/n/${notebookId}/annotations${documentId ? `?doc=${encodeURIComponent(documentId)}` : ""}`}
      onClick={fullPageNew.seen}
      data-track="annotations-full-page"
      aria-label={t("panels.annotationsFullPage")}
      data-tip={t("panels.annotationsFullPageTitle")}
      className={`flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800${
        fullPageNew.isNew ? ` ${NEW_GLOW_CLASS}` : ""
      }`}
    >
      <MaximizeIcon size={15} />
    </Link>
  );

  return (
    <div className="flex flex-col gap-3.5">
      {/* On the body: inside the tray a transformed ancestor (the sheet
          rising in) would hold the page-wide overlay to the tray's box. */}
      {conversationOverlay && typeof document !== "undefined" && createPortal(conversationOverlay, document.body)}
      {errorText && <p className="text-[13px] text-red-600">{errorText}</p>}
      {/* This document or All (components/scope-switch.tsx), as in the
          Notes tab: one pick for both. */}
      {documentId && <ScopeSwitch scope={scope} onScope={setScope} track="annotations-scope" />}
      {/* One row before the cards, as in the Notes tab: the search, the
          order, Expand all, and the annotations full page. */}
      <div className="flex items-center justify-end gap-1.5">
        {(!empty || typed) && (
          <input
            value={typed}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && !isImeKey(e) && setQuery("")}
            placeholder={t("panels.searchAnnotations")}
            aria-label={t("panels.searchAnnotations")}
            type="search"
            className="min-w-0 flex-1 rounded-full bg-card px-4 py-2 text-[13px] shadow-soft outline-none placeholder:text-sand-500"
          />
        )}
        {all.length > 1 && (
          <button
            type="button"
            onClick={() => chooseListBy(nextListBy)}
            data-track={`annotations-list-by:${nextListBy}`}
            data-list-by={listBy}
            aria-label={listByLabel}
            data-tip={listByLabel}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
          >
            {nextListBy === "type" ? <ByTypeIcon size={15} /> : <InOrderIcon size={15} />}
          </button>
        )}
        {everywhere.length > 0 && (
          <CollapsedViewToggle view={view.view} onChange={view.setView} track="annotations-view" />
        )}
        {fullPageNew.isNew && <NewPill />}
        {fullPageLink}
      </div>
      {empty && !needle && !(showAll && project === null) && (
        <p className="text-[13px] text-sand-600">{t("panels.annotationsEmpty")}</p>
      )}
      {noMatch && <p className="text-[13px] text-sand-600">{t("panels.noAnnotationsMatch", { query: needle })}</p>}
      {kindGroups.map(
        (group) =>
          group.items.length > 0 && (
            <div key={group.labelKey ?? "place"} className="flex flex-col gap-2">
              {group.labelKey && (
                <GroupLabel icon={group.icon ?? <AnnotationKindIcon kind={group.kind} size={12} />}>{t(group.labelKey)}</GroupLabel>
              )}
              {group.items.map((a) => (
                <AnnotationCard
                  key={a.id}
                  documentId={documentId}
                  annotation={a}
                  view={view}
                  menu={menuFor(a)}
                  summary={annotationSummary(a)}
                  showKind={listBy === "place"}
                  jumpNotebookId={notebookId}
                  search={query}
                >
                  <AnnotationBody annotation={a} search={query} />
                  {actionsFor(a)}
                </AnnotationCard>
              ))}
            </div>
          ),
      )}

      {/* All: the other documents' annotations, a group per document under
          its title, which opens the document. A card's quote symbol opens
          the document at its words. */}
      {elsewhereShown.map((group) => (
        <div key={group.documentId ?? "project"} data-annotation-document={group.documentId ?? "project"} className="flex flex-col gap-2">
          {group.documentId ? (
            <Link
              href={`/n/${notebookId}?doc=${encodeURIComponent(group.documentId)}`}
              data-track="annotations-open-document"
              className="min-w-0 truncate text-[13px] font-semibold text-sand-800 hover:text-clay-800"
            >
              {group.title}
            </Link>
          ) : (
            <span className="text-[13px] font-semibold text-sand-800">{group.title}</span>
          )}
          {group.items.map((a) => (
            <AnnotationCard
              key={a.id}
              documentId={group.documentId}
              annotation={a}
              view={view}
              menu={menuFor(a, group.documentId)}
              summary={annotationSummary(a)}
              showKind
              notebookId={notebookId}
              search={query}
            >
              <AnnotationBody annotation={a} search={query} />
              {actionsFor(a)}
            </AnnotationCard>
          ))}
        </div>
      ))}
      {showAll && project === null && <p className="text-[13px] text-sand-600">{t("common.loading")}</p>}
      {showAll && project === "failed" && <p className="text-[13px] text-sand-600">{t("common.notLoaded")}</p>}

      {(ownOut.length > 0 || ownIn.length > 0) && (
        <div className="flex flex-col gap-2">
          <GroupLabel icon={<LinkIcon size={12} />}>{t("panels.links")}</GroupLabel>
          {ownOut.map(outCard)}
          {ownIn.map(inCard)}
        </div>
      )}

      {/* Stitch links (lib/links/stitch-link.ts): folded, under the reader's
          own annotations and links. The eye hides their marks in the text. */}
      {stitchCount > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setStitchOpen((v) => !v)}
              data-track="stitch-links-fold"
              aria-expanded={stitchOpen || Boolean(needle)}
              className="flex min-w-0 items-center gap-1 text-sand-600 hover:text-clay-800"
            >
              {stitchOpen || needle ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
              <GroupLabel>{t("panels.stitchLinks")}</GroupLabel>
              <span className="text-[11px] font-semibold tabular-nums text-sand-500">{stitchCount}</span>
            </button>
            {stitchIn.length > 0 && (
              <button
                onClick={() => setStitchLinksShown(!stitchShown)}
                data-track={stitchShown ? "stitch-links-hide" : "stitch-links-show"}
                aria-pressed={!stitchShown}
                aria-label={t(stitchShown ? "panels.stitchLinksHide" : "panels.stitchLinksShow")}
                data-tip={t(stitchShown ? "panels.stitchLinksHide" : "panels.stitchLinksShow")}
                className="ml-auto flex size-6 items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800"
              >
                {stitchShown ? <EyeIcon size={14} /> : <EyeOffIcon size={14} />}
              </button>
            )}
          </div>
          {(stitchOpen || needle) && stitchOut.map(outCard)}
          {(stitchOpen || needle) && stitchIn.map(inCard)}
        </div>
      )}
    </div>
  );
}
