"use client";

import { formatTimeRange } from "@/lib/video/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AnnotationItem, SectionView } from "@/lib/types";
import type { AnnotationGroup } from "@/lib/annotations/load";
import { ANNOTATION_KIND_KEY, annotationKindColor } from "@/lib/annotations/kind";
import { sectionOf, type AnnotationSectionView } from "@/lib/annotations/sections";
import {
  createAnnotationSection,
  deleteAnnotationSection,
  placeAnnotation,
  useAnnotationSections,
} from "@/lib/annotations/sections-store";
import { deleteNoteWithUndo, deletedKey, useRemovedNotes } from "@/lib/notes/undo-pill";
import { refreshWhenOnline } from "@/lib/offline/queue";
import { TOOL_KINDS, type ToolKind } from "@/lib/conversation";
import { isImeKey } from "@/lib/ime";
import type { TKey } from "@/lib/i18n/dictionaries";
import { stripSimplifyMarkers } from "@/lib/sentences";
import { CollabProvider, type CollabState } from "@/components/collab/collab-context";
import { SyncRefresh } from "@/components/collab/sync-refresh";
import { FilmIcon, PlusIcon, SparkleIcon, TrashIcon } from "@/components/icons";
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
import { SectionPlus } from "@/components/panels/section-plus";
import { SectionTitle } from "@/components/panels/section-title";
import { ToolSymbol } from "@/components/reader/block-view";
import { ConversationView } from "@/components/reader/conversation-view";
import { PostedUndoPill } from "@/components/outline/merge-undo";
import type { CollapsedViewModel } from "@/components/use-collapsed-view";
import { inLayer, LayerSwitch, type AnnotationLayer } from "@/components/panels/layer-switch";

// The annotations full page (SPEC.md §6). Every annotation is a tile; the
// tiles stand in boxes. The switch at the top right says what a box is: a
// kind of annotation (the default), an annotation section (the default once
// the account has made one), or a document. By section, a tile drags from
// box to box: a drop on a section places the annotation in it, a drop on No
// section takes it out. The scope is the open article, the project, or
// every project of the account — a section spans them all. A press on a
// tile opens the annotation's card over the page, with its menu and its
// plus. A document's resolved comments list last in its box.

export type AnnotationScope = "article" | "project" | "all";
type SortBy = "type" | "section" | "document";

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
  /** A box that takes a dropped tile: the section it places the annotation in, or null for No section. */
  drop?: { sectionId: string | null };
  section?: AnnotationSectionView;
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
  const sectionState = useAnnotationSections();
  const [errorText, setErrorText] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // The annotation read as a full conversation over the page (SPEC.md §21).
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // The whole text and the collapsed view keep their own annotations (SPEC.md §28).
  const [layer, setLayer] = useState<AnnotationLayer>("whole");
  // What a box is. The reader's own choice is kept in this browser; until
  // there is one, by section once the account has a section, else by type.
  const [chosen, setChosen] = useState<SortBy | null>(null);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(SORT_STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored === "type" || stored === "section" || stored === "document") setChosen(stored);
    } catch {
      // storage unavailable: the default stands
    }
  }, []);
  const ownSections = sectionState.sections.filter((s) => s.color === null);
  const sortBy: SortBy = chosen ?? (ownSections.length > 0 ? "section" : "type");
  function choose(next: SortBy) {
    setChosen(next);
    try {
      localStorage.setItem(SORT_STORE, next);
    } catch {
      // storage unavailable: the choice lasts until the page reloads
    }
  }
  const [naming, setNaming] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  // The tile being dragged, and the box under it.
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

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
  if (sortBy === "section") {
    const sectionIdOf = (x: Tile) => (x.item.resolved ? null : (sectionOf(sectionState, x.item)?.id ?? null));
    boxes = [
      ...sectionState.sections.map((section) => ({
        key: section.id,
        title: <SectionTitle section={section} />,
        tiles: tiles.filter((x) => sectionIdOf(x) === section.id),
        section,
        // A color's label holds the color's highlights; nothing is dropped on it.
        ...(section.color === null ? { drop: { sectionId: section.id } } : {}),
      })),
      {
        key: "none",
        title: t("panels.noSection"),
        tiles: tiles.filter((x) => sectionIdOf(x) === null),
        drop: { sectionId: null },
      },
    ].filter((b) => b.key !== "none" || b.tiles.length > 0 || sectionState.sections.length === 0);
  } else if (sortBy === "type") {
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

  const boxesRef = useRef(boxes);
  useEffect(() => {
    boxesRef.current = boxes;
  });

  async function place(noteId: string, sectionId: string | null) {
    setErrorText(null);
    try {
      await placeAnnotation(noteId, sectionId);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  // A tile drags by the pointer: a ghost follows it, the box under it lights
  // up, and the release places the annotation. A press without a move opens
  // the annotation's card.
  function startDrag(e: React.PointerEvent<HTMLElement>, tile: Tile) {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const droppable = sortBy === "section";
    const startX = e.clientX;
    const startY = e.clientY;
    const source = e.currentTarget;
    const box = source.getBoundingClientRect();
    const grabX = e.clientX - box.left;
    const grabY = e.clientY - box.top;
    let ghost: HTMLElement | null = null;
    let target: string | null = null;
    const boxAt = (x: number, y: number) => {
      for (const el of document.elementsFromPoint(x, y)) {
        const box = el.closest<HTMLElement>("[data-section-drop]");
        if (box) return box.dataset.sectionDrop ?? null;
      }
      return null;
    };
    const onMove = (ev: PointerEvent) => {
      if (!ghost) {
        if (!droppable || Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        // The tile itself follows the pointer: a copy of it, lifted and
        // tilted, held where it was pressed.
        ghost = source.cloneNode(true) as HTMLElement;
        ghost.removeAttribute("data-annotation-tile");
        ghost.style.cssText = `position:fixed;left:0;top:0;z-index:60;width:${box.width}px;height:${box.height}px;margin:0;pointer-events:none;box-shadow:var(--shadow-float);rotate:2deg;scale:1.03;opacity:1;will-change:transform;`;
        document.body.append(ghost);
        setDragging(tile.item.id);
        window.getSelection()?.removeAllRanges();
      }
      ghost.style.transform = `translate(${ev.clientX - grabX}px, ${ev.clientY - grabY}px)`;
      target = boxAt(ev.clientX, ev.clientY);
      setOver(target);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!ghost) {
        setOpenId(tile.item.id);
        return;
      }
      ghost.remove();
      setDragging(null);
      setOver(null);
      const box = boxesRef.current.find((b) => b.key === target);
      if (!box?.drop || box.tiles.some((x) => x.item.id === tile.item.id)) return;
      void place(tile.item.id, box.drop.sectionId);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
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

  async function newSection() {
    const title = newTitle.trim();
    if (!title) return;
    setErrorText(null);
    try {
      await createAnnotationSection({ title });
      setNaming(false);
      setNewTitle("");
      choose("section");
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  async function removeSection(section: AnnotationSectionView) {
    if (!window.confirm(t("panels.deleteSectionConfirm"))) return;
    try {
      await deleteAnnotationSection(section.id);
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
    { sort: "type", labelKey: "panels.byType" },
    { sort: "section", labelKey: "panels.bySection" },
    { sort: "document", labelKey: "panels.byDocument" },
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
                  <>
                    <SectionPlus
                      noteId={open.item.id}
                      kind={open.item.kind}
                      color={open.item.color}
                      className="flex size-6 items-center justify-center rounded-full text-sand-600 hover:bg-card hover:text-clay-800"
                    />
                    <AnnotationMenu
                      annotation={open.item}
                      notebookId={open.project.notebookId}
                      documentId={open.documentId}
                      sections={open.project.sections}
                      onDelete={deleteAnnotation}
                    />
                  </>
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
          const lit = dragging !== null && over === box.key && box.drop !== undefined;
          return (
            <section
              key={box.key}
              data-annotation-box={box.key}
              data-section-drop={box.drop ? box.key : undefined}
              className={`group/box mb-5 flex break-inside-avoid flex-col gap-3 rounded-[28px] border-2 p-4 transition-[background-color,border-color,box-shadow] duration-200 ${
                lit
                  ? "border-clay bg-clay-100 shadow-float"
                  : dragging !== null && box.drop
                    ? "border-sand-300 bg-sand-100"
                    : "border-transparent bg-sand-100"
              }`}
            >
              <div className="flex items-center gap-2 px-1">
                <span className="min-w-0 font-display text-[19px]">{box.title}</span>
                <span className="text-[12.5px] text-sand-600">{box.tiles.length}</span>
                {box.section && (
                  <button
                    type="button"
                    onClick={() => void removeSection(box.section!)}
                    data-track="annotation-section-delete"
                    aria-label={t("panels.deleteSection")}
                    data-tip={t("panels.deleteSection")}
                    className="ml-auto flex size-7 items-center justify-center rounded-full text-sand-500 opacity-0 group-hover/box:opacity-100 hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100"
                  >
                    <TrashIcon size={13} />
                  </button>
                )}
              </div>
              {box.tiles.length === 0 ? (
                <p className="rounded-2xl bg-card/60 px-3 py-5 text-center text-[12.5px] text-sand-500">
                  {box.drop ? t("panels.dropHere") : ""}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {box.tiles.map((x) => (
                    <AnnotationTile
                      key={x.item.id}
                      tile={x}
                      showProject={several}
                      showDocument={sortBy !== "document"}
                      lifted={dragging === x.item.id}
                      onPointerDown={(e) => startDrag(e, x)}
                      onOpen={() => setOpenId(x.item.id)}
                      onPin={(pinned) => void pin(x.item.id, pinned)}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {/* A new section: the box that makes one. */}
        <section className="mb-5 break-inside-avoid rounded-[28px] bg-card p-4 shadow-soft transition-colors hover:bg-clay-100">
          {naming ? (
            <input
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onBlur={() => !newTitle.trim() && setNaming(false)}
              onKeyDown={(e) => {
                if (isImeKey(e)) return;
                if (e.key === "Escape") {
                  setNaming(false);
                  setNewTitle("");
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  void newSection();
                }
              }}
              maxLength={80}
              placeholder={t("panels.sectionName")}
              aria-label={t("panels.newSection")}
              className="w-full bg-transparent px-1 font-display text-[19px] outline-none placeholder:text-sand-500"
            />
          ) : (
            <button
              type="button"
              onClick={() => setNaming(true)}
              data-track="annotation-section-new"
              data-new-section
              className="flex w-full items-center gap-2 px-1 text-[14px] font-semibold text-sand-600 hover:text-clay-800"
            >
              <PlusIcon size={14} />
              {t("panels.newSection")}
            </button>
          )}
        </section>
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
  lifted,
  onPointerDown,
  onOpen,
  onPin,
}: {
  tile: Tile;
  showProject: boolean;
  showDocument: boolean;
  lifted: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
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
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`kind-box flex min-h-[112px] cursor-grab flex-col gap-1.5 !rounded-[18px] p-3 text-left shadow-soft transition-transform select-none hover:-translate-y-0.5 active:cursor-grabbing ${
        lifted ? "opacity-40" : item.resolved ? "opacity-60" : ""
      }`}
      style={{ "--kind": annotationKindColor(item.kind, item.color) } as React.CSSProperties}
    >
      <span className="kind-box-name">
        <span className="kind-box-icon">
          {item.kind === "highlight" ? <ColorDot color={item.color} /> : <AnnotationKindIcon kind={item.kind} size={12} />}
        </span>
        {item.resolved ? t("panels.resolved") : t(ANNOTATION_KIND_KEY[item.kind])}
        {!item.resolved && !lifted && (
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
        {!item.resolved && !lifted && tile.project.collab.canEdit && (
          <LinkHere notebookId={tile.project.notebookId} noteId={item.id} className="ml-auto" />
        )}
      </span>
    </div>
  );
}
