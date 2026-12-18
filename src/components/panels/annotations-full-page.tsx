"use client";

import { useRouter } from "@/lib/held-router";
import { formatTimeRange } from "@/lib/video/types";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { AnnotationItem, SectionView } from "@/lib/types";
import type { AnnotationGroup } from "@/lib/annotations/load";
import { ANNOTATION_KIND_KEY, annotationKindColor } from "@/lib/annotations/kind";
import { deleteNoteWithUndo, deletedKey, useRemovedNotes } from "@/lib/notes/undo-pill";
import { refreshWhenOnline } from "@/lib/offline/queue";
import { TOOL_KINDS, type ToolKind } from "@/lib/conversation";
import type { TKey } from "@/lib/i18n/dictionaries";
import { stripSimplifyMarkers } from "@/lib/sentences";
import { CollabProvider, type CollabState } from "@/components/collab/collab-context";
import { SyncRefresh } from "@/components/collab/sync-refresh";
import { FilmIcon, SparkleIcon } from "@/components/icons";
import { PinButton } from "@/components/pin-button";
import { setAnnotationPinned, useAnnotationPins, withPins } from "@/lib/annotations/pins";
import { pinnedFirst } from "@/lib/notes/pinned";
import { useT } from "@/components/lang-provider";
import { AnnotationMenu } from "@/components/panels/annotation-menu";
import { LinkHere } from "@/components/links/link-here";
import { PendingLinkBar } from "@/components/links/pending-link-bar";
import {
  AnnotationActions,
  AnnotationBody,
  AnnotationCard,
  AnnotationKindIcon,
  annotationSummary,
  ColorDot,
  CONVERSATION_TITLE,
  hasConversation,
} from "@/components/panels/annotation-card";
import { ToolSymbol } from "@/components/reader/block-view";
import { ConversationView } from "@/components/reader/conversation-view";
import { PostedUndoPill } from "@/components/outline/merge-undo";
import type { CollapsedViewModel } from "@/components/use-collapsed-view";
import { inLayer, LayerSwitch, type AnnotationLayer } from "@/components/panels/layer-switch";

// The annotations full page (SPEC.md §6). Every annotation is a tile; the
// tiles stand in boxes. The switch at the top right says what a box is: a
// document (the default: its tiles in the document's order, top to bottom),
// a kind of annotation (the same order inside each kind), or, as built, an
// annotation section. By section, a tile drags from
// box to box: a drop on a section places the annotation in it, a drop on No
// section takes it out. The scope is the open article, the project, or
// every project of the account — a section spans them all. A press on a
// tile opens the annotation's card over the page, with its menu and its
// plus. A document's resolved comments list last in its box.

export type AnnotationScope = "article" | "project" | "all";
type SortBy = "type" | "document";

export type ProjectView = {
  notebookId: string;
  title: string;
  collab: CollabState;
  groups: AnnotationGroup[];
  /** The project's sections with their notes: where an annotation can go (annotation-menu.tsx). */
  sections: SectionView[];
};

type Tile = {
  item: AnnotationItem;
  /** The item's pin: the pinned tiles stand first in their box. */
  pinned: boolean;
  project: ProjectView;
  documentId: string | null;
  documentTitle: string;
};

type Box = {
  key: string;
  title: React.ReactNode;
  tiles: Tile[];
};

const SORT_STORE = "unitos-annotations-sort";
const KIND_ORDER: { kind: AnnotationItem["kind"]; labelKey: TKey }[] = [
  { kind: "highlight", labelKey: "panels.highlights" },
  { kind: "comment", labelKey: "panels.comments" },
  { kind: "explain", labelKey: "panels.explanations" },
  { kind: "analyze", labelKey: "panels.analyses" },
  { kind: "visualize", labelKey: "panels.visualizations" },
  { kind: "assistant", labelKey: "panels.assistant" },
  { kind: "simplify", labelKey: "panels.simplified" },
];
const OPEN_VIEW: CollapsedViewModel = {
  view: "expanded",
  isCollapsed: () => false,
  toggle: () => {},
  setView: () => {},
};
const pill = "rounded-full px-3 py-1 text-[12.5px] font-semibold";
const pillOn = `${pill} bg-clay text-clay-fg`;
const pillOff = `${pill} text-sand-700 hover:bg-clay-100 hover:text-clay-800`;

export function AnnotationsFullPage({
  notebookId,
  rev,
  scope,
  docId,
  projects,
}: {
  notebookId: string;
  rev: number;
  scope: AnnotationScope;
  /** The article the page was opened from; null: no Article scope. */
  docId: string | null;
  projects: ProjectView[];
}) {
  const router = useRouter();
  const t = useT();
  const [errorText, setErrorText] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // The annotation read as a full conversation over the page (SPEC.md §21).
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // The whole text and the collapsed view keep their own annotations (SPEC.md §28).
  const [layer, setLayer] = useState<AnnotationLayer>("whole");
  // What a box is: a document or a type. The reader's own choice is kept in
  // this browser; by document until there is one, so the tiles read in the
  // document's order. A browser that kept By section (annotation sections
  // are gone from the app) reads as the default.
  const [chosen, setChosen] = useState<SortBy | null>(null);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(SORT_STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored === "type" || stored === "document") setChosen(stored);
    } catch {
      // storage unavailable: the default stands
    }
  }, []);
  const sortBy: SortBy = chosen ?? "document";
  function choose(next: SortBy) {
    setChosen(next);
    try {
      localStorage.setItem(SORT_STORE, next);
    } catch {
      // storage unavailable: the choice lasts until the page reloads
    }
  }

  // A deleted annotation's tile goes at once; Undo brings it back.
  const removed = useRemovedNotes();
  // The pinned first in every box (lib/notes/pinned.ts): the boxes below
  // filter this list, so each keeps the order.
  const pins = useAnnotationPins();
  const every: Tile[] = pinnedFirst(
    projects.flatMap((project) =>
      project.groups.flatMap((g) =>
        withPins(g.items, pins)
          .filter((a) => !removed.has(a.id))
          .map((item) => ({ item, pinned: item.pinned, project, documentId: g.documentId, documentTitle: g.title })),
      ),
    ),
  );
  const counts = {
    whole: every.filter((x) => inLayer(x.item, "whole")).length,
    core: every.filter((x) => inLayer(x.item, "core")).length,
  };
  const tiles = every.filter((x) => inLayer(x.item, layer));
  const several = projects.length > 1;

  let boxes: Box[];
  if (sortBy === "type") {
    // Video annotations (SPEC.md §11) have a box of their own, first.
    const onVideo = tiles.filter((x) => x.item.video !== null && !x.item.resolved);
    const rest = tiles.filter((x) => x.item.video === null || x.item.resolved);
    const videoBox: Box = {
      key: "video",
      title: (
        <span className="flex items-center gap-2">
          <FilmIcon size={15} />
          {t("panels.videoAnnotations")}
        </span>
      ),
      tiles: onVideo,
    };
    boxes = [videoBox, ...KIND_ORDER.map(({ kind, labelKey }) => ({
      key: kind,
      title: (
        <span className="flex items-center gap-2">
          <span style={{ color: kind === "highlight" ? undefined : annotationKindColor(kind, null) }}>
            <AnnotationKindIcon kind={kind} size={15} />
          </span>
          {t(labelKey)}
        </span>
      ),
      tiles: rest.filter((x) => x.item.kind === kind),
    }))].filter((b) => b.tiles.length > 0);
  } else {
    boxes = projects.flatMap((project) =>
      project.groups.map((g) => ({
        key: `${project.notebookId}:${g.documentId ?? "project"}`,
        title: g.documentId ? (
          <Link
            href={`/n/${project.notebookId}?doc=${g.documentId}`}
            data-track="annotations-open-document"
            data-tip={t("panels.openDocumentTitle")}
            className="hover:text-clay-800"
          >
            {g.title}
          </Link>
        ) : (
          <span data-tip={t("panels.projectGroupHint")}>{g.title}</span>
        ),
        tiles: tiles
          .filter((x) => x.project === project && x.documentId === g.documentId)
          // A document's resolved comments list last.
          .sort((a, b) => Number(a.item.resolved) - Number(b.item.resolved)),
      })),
    ).filter((b) => b.tiles.length > 0);
  }

  async function pin(id: string, pinned: boolean) {
    setErrorText(null);
    try {
      await setAnnotationPinned(id, pinned);
      refreshWhenOnline(router);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  const open = tiles.find((x) => x.item.id === openId) ?? null;
  async function deleteAnnotation(id: string) {
    setErrorText(null);
    try {
      // The pill below offers Undo (lib/notes/undo-pill.ts).
      const kind = every.find((x) => x.item.id === id)?.item.kind ?? "";
      setOpenId(null);
      await deleteNoteWithUndo(id, t(deletedKey(kind)), () => router.refresh());
      // Offline the delete is queued: a refresh would load the page anew.
      refreshWhenOnline(router);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  const expanded = tiles.find((x) => x.item.id === expandedId && hasConversation(x.item))?.item ?? null;
  const expandedTool =
    expanded && (TOOL_KINDS as readonly string[]).includes(expanded.kind) ? (expanded.kind as ToolKind) : null;

  const scopeHref = (next: AnnotationScope) =>
    `/n/${notebookId}/annotations?scope=${next}${docId ? `&doc=${encodeURIComponent(docId)}` : ""}`;
  const scopes: { scope: AnnotationScope; labelKey: TKey }[] = [
    ...(docId ? [{ scope: "article" as const, labelKey: "panels.scopeArticle" as const }] : []),
    { scope: "project", labelKey: "panels.scopeProject" },
    { scope: "all", labelKey: "panels.scopeAll" },
  ];
  const sorts: { sort: SortBy; labelKey: TKey }[] = [
    { sort: "document", labelKey: "panels.byDocument" },
    { sort: "type", labelKey: "panels.byType" },
  ];
  const home = projects[0];

  return (
    <div className="flex flex-col">
      {home && (
        <CollabProvider value={home.collab}>
          <SyncRefresh notebookId={notebookId} rev={rev} />
        </CollabProvider>
      )}
      {expanded && (
        <div className="fixed inset-0 z-[60]">
          <ConversationView
            title={t(CONVERSATION_TITLE[expanded.kind] ?? "panels.conversation")}
            icon={expandedTool ? <ToolSymbol tool={expandedTool} plus size={12} /> : <SparkleIcon size={12} />}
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
      )}
      {/* The open tile: the annotation's card over the page. */}
      {open && (
        <div
          data-annotation-open
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/25 px-4 py-[10vh]"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setOpenId(null);
          }}
        >
          <div className="pop-in w-full max-w-[560px]">
            <CollabProvider value={open.project.collab}>
              <AnnotationCard
                annotation={open.item}
                documentId={open.documentId}
                view={{ ...OPEN_VIEW, toggle: () => setOpenId(null) }}
                summary={annotationSummary(open.item)}
                showKind
                notebookId={open.project.notebookId}
                menu={
                    <AnnotationMenu
                      annotation={open.item}
                      notebookId={open.project.notebookId}
                      documentId={open.documentId}
                      sections={open.project.sections}
                      onDelete={deleteAnnotation}
                    />
                }
              >
                <AnnotationBody annotation={open.item} />
                <AnnotationActions annotation={open.item} onExpand={setExpandedId} />
              </AnnotationCard>
            </CollabProvider>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="text-[38px]">{t("panels.annotationsPageTitle")}</h1>
        <span className="text-[13px] text-sand-600">{tiles.length || ""}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {counts.core > 0 && <LayerSwitch layer={layer} onChange={setLayer} counts={counts} />}
          <div className="flex items-center rounded-full bg-sand-100 p-1 shadow-soft" data-annotation-scope={scope}>
            {scopes.map((s) => (
              <Link
                key={s.scope}
                href={scopeHref(s.scope)}
                replace
                scroll={false}
                data-track={`annotations-scope:${s.scope}`}
                aria-current={s.scope === scope ? "true" : undefined}
                className={s.scope === scope ? pillOn : pillOff}
              >
                {t(s.labelKey)}
              </Link>
            ))}
          </div>
          <div
            className="flex items-center rounded-full bg-sand-100 p-1 shadow-soft"
            data-annotation-sort={sortBy}
            data-tip={t("panels.sortByTitle")}
          >
            {sorts.map((s) => (
              <button
                key={s.sort}
                type="button"
                onClick={() => choose(s.sort)}
                data-track={`annotations-sort:${s.sort}`}
                aria-pressed={s.sort === sortBy}
                className={s.sort === sortBy ? pillOn : pillOff}
              >
                {t(s.labelKey)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {errorText && <p className="mt-3 text-[13px] text-red-600">{errorText}</p>}

      <div className="columns-1 gap-5 pt-[22px] md:columns-2 xl:columns-3">
        {boxes.map((box) => {
          return (
            <section
              key={box.key}
              data-annotation-box={box.key}
              className="mb-5 flex break-inside-avoid flex-col gap-3 rounded-[28px] bg-sand-100 p-4"
            >
              <div className="flex items-center gap-2 px-1">
                <span className="min-w-0 font-display text-[19px]">{box.title}</span>
                <span className="text-[12.5px] text-sand-600">{box.tiles.length}</span>
              </div>
              {box.tiles.length > 0 && (
                <div className="grid grid-cols-2 gap-2.5">
                  {box.tiles.map((x) => (
                    <AnnotationTile
                      key={x.item.id}
                      tile={x}
                      showProject={several}
                      showDocument={sortBy !== "document"}
                      onOpen={() => setOpenId(x.item.id)}
                      onPin={(pinned) => void pin(x.item.id, pinned)}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {tiles.length === 0 && <p className="text-sm text-sand-600">{t("panels.annotationsPageEmpty")}</p>}
      {/* The notes' Undo pill: a delete here offers Undo for 12 seconds. */}
      <PostedUndoPill />
      <PendingLinkBar notebookId={notebookId} />
    </div>
  );
}

// One annotation as a tile: the kind in its color, the first words, and
// where it is from. A resolved comment's tile is dimmed.
function AnnotationTile({
  tile,
  showProject,
  showDocument,
  onOpen,
  onPin,
}: {
  tile: Tile;
  showProject: boolean;
  showDocument: boolean;
  onOpen: () => void;
  onPin: (pinned: boolean) => void;
}) {
  const t = useT();
  const { item } = tile;
  const from = [showProject ? tile.project.title : "", showDocument ? tile.documentTitle : ""].filter(Boolean).join(" · ");
  return (
    <div
      role="button"
      tabIndex={0}
      data-annotation-tile={item.id}
      data-annotation-kind={item.kind}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`kind-box flex min-h-[112px] cursor-pointer flex-col gap-1.5 !rounded-[18px] p-3 text-left shadow-soft transition-transform select-none hover:-translate-y-0.5 ${item.resolved ? "opacity-60" : ""}`}
      style={{ "--kind": annotationKindColor(item.kind, item.color) } as React.CSSProperties}
    >
      <span className="kind-box-name">
        <span className="kind-box-icon">
          {item.kind === "highlight" ? <ColorDot color={item.color} /> : <AnnotationKindIcon kind={item.kind} size={12} />}
        </span>
        {item.resolved ? t("panels.resolved") : t(ANNOTATION_KIND_KEY[item.kind])}
        {!item.resolved && (
          <PinButton
            pinned={item.pinned}
            canEdit={tile.project.collab.canEdit}
            onChange={onPin}
            track="annotation"
            size={13}
            className="-my-1 -mr-1 ml-auto"
          />
        )}
      </span>
      <span className="line-clamp-4 text-[12.5px] leading-snug break-words text-sand-900">
        {item.gist || annotationSummary(item)}
      </span>
      <span className="mt-auto flex items-center gap-1.5 pt-1">
        {item.video && (
          <span className="shrink-0 rounded-full bg-sand-200 px-2 text-[10.5px] leading-[18px] font-semibold tabular-nums text-sand-700">
            {formatTimeRange(item.video.startTime, item.video.endTime)}
          </span>
        )}
        {from && <span className="min-w-0 flex-1 truncate text-[10.5px] text-sand-500">{from}</span>}
        {/* While a link is pending, the annotation can be its other end (SPEC.md §13). */}
        {!item.resolved && tile.project.collab.canEdit && (
          <LinkHere notebookId={tile.project.notebookId} noteId={item.id} className="ml-auto" />
        )}
      </span>
    </div>
  );
}
