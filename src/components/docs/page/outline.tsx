"use client";

import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useEffect, useMemo, useState } from "react";
import { useCollab } from "@/components/collab/collab-context";
import { PlusIcon, SparkleIcon, SpinnerIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { OutlineIcon } from "@/components/docs/icons";
import { importedOf } from "@/components/docs/insert/figure";
import { ArrowBackIcon } from "@/components/docs/insert/icons";
import { flashInPage } from "@/components/docs/layer/events";
import { scrollParent } from "@/components/docs/page/geometry";
import { usePageRect } from "@/components/docs/page/ruler";
import { OUTLINE_MAX, OUTLINE_MIN, useDrawnSetup, usePageState, type PageStore } from "@/components/docs/page/store";
import { PartTitleField, PickHint, RemoveMark, useContents } from "@/components/reader/contents-menu";
import { StopPill } from "@/components/thinking";
import type { ContentsEntry } from "@/lib/contents";

// The outline panel (SPEC.md §29), Google Docs' left panel: the
// document's headings — the Title and Heading 1–6, never the Subtitle —
// each nested under the heading above it, and among them, where they
// start, the stored parts of the contents (SPEC.md §26) that are not
// headings: one list, in the document's order. The item that owns the top
// of the view is marked as the page scrolls; a press on an item scrolls
// to it and puts the caret there, and a part flashes where it starts. An
// editor's pointer on an item shows an X: the item leaves the list (the
// document's text does not change), and Undo at the panel's foot puts it
// back. The foot holds Part — the next click in the text is where the
// reader's own part starts, and its title opens for typing — and, on an
// import with no AI-written parts, Generate contents. While the panel is
// closed, a small button at the canvas's top left opens it. In a pane
// under 600 px (a phone) the panel lies over the page, and a jump closes it.

// blockId: the item's paragraph, which the X and a new title name the item
// by (a heading typed since the last save has none yet). part: the item is
// a stored part of the contents, not a heading of the text.
type OutlineItem = { pos: number; level: number; depth: number; text: string; blockId?: string; part?: ContentsEntry };

/** The document's outline: the Title (level 0) and the headings, each nested
    under the nearest item above it with a lower level. Empty headings are
    left out. */
function outlineOf(doc: PMNode): OutlineItem[] {
  const items: OutlineItem[] = [];
  const open: number[] = [];
  doc.descendants((node, pos) => {
    const isHeading = node.type.name === "heading";
    const isTitle = node.type.name === "paragraph" && node.attrs.docStyle === "title";
    if (isHeading || isTitle) {
      const level = isHeading ? Number(node.attrs.level) || 1 : 0;
      const text = node.textContent.replace(/\s+/g, " ").trim();
      if (text) {
        while (open.length > 0 && open[open.length - 1] >= level) open.pop();
        const blockId: unknown = node.attrs.blockId;
        items.push({ pos, level, depth: open.length, text, blockId: typeof blockId === "string" ? blockId : undefined });
        open.push(level);
      }
      return false;
    }
    return !node.isTextblock;
  });
  return items;
}

/** The stored contents parts where their paragraphs stand, in reading
    order, a level 2 part under the level 1 part before it. A part whose
    paragraph is gone is left out. */
function partsOf(doc: PMNode, parts: ContentsEntry[]): OutlineItem[] {
  if (parts.length === 0) return [];
  const wanted = new Set(parts.map((p) => p.blockId));
  const at = new Map<string, number>();
  doc.descendants((node, pos) => {
    const id: unknown = node.attrs.blockId;
    if (typeof id === "string" && wanted.has(id) && (node.isTextblock || node.isAtom)) at.set(id, pos);
    return !node.isTextblock && !node.isAtom;
  });
  let top = false;
  return parts
    .flatMap((part) => {
      const pos = at.get(part.blockId);
      return pos === undefined ? [] : [{ pos, part }];
    })
    .sort((a, b) => a.pos - b.pos)
    .map(({ pos, part }) => {
      const depth = part.level === 2 && top ? 1 : 0;
      if (depth === 0) top = true;
      return { pos, level: part.level, depth, text: part.title, blockId: part.blockId, part };
    });
}

/** The editor's document, read again a frame after each change. */
function useDoc(editor: Editor): PMNode {
  const [doc, setDoc] = useState(() => editor.state.doc);
  useEffect(() => {
    let frame = 0;
    const onUpdate = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setDoc(editor.state.doc);
      });
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [editor]);
  return doc;
}

/** The item at the top of the view: the last one whose top has passed the
    view's top. */
function useCurrent(editor: Editor, items: OutlineItem[], viewTop: number): number {
  const [current, setCurrent] = useState(-1);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      let found = -1;
      for (let i = 0; i < items.length; i++) {
        const dom = editor.view.nodeDOM(items[i].pos);
        if (!(dom instanceof HTMLElement)) continue;
        if (dom.getBoundingClientRect().top <= viewTop + 48) found = i;
        else break;
      }
      setCurrent(found);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    schedule();
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [editor, items, viewTop]);
  return current;
}

/** Scroll an item's paragraph to near the top of the view and put the
    caret at its start (a figure takes no caret). Returns its element. */
function goTo(editor: Editor, item: OutlineItem, viewTop: number): HTMLElement | null {
  const node = editor.view.nodeDOM(item.pos);
  const chain = editor.chain().focus(undefined, { scrollIntoView: false });
  if (editor.state.doc.nodeAt(item.pos)?.isTextblock) chain.setTextSelection(item.pos + 1);
  chain.run();
  if (!(node instanceof HTMLElement)) return null;
  const dom = node;
  const scroller = scrollParent(dom);
  if (scroller) scroller.scrollTop += dom.getBoundingClientRect().top - viewTop - 24;
  return dom;
}

/** The items as the panel lists them: nested by depth, the current one
    marked. onRemove: an editor's X on an item. named: the block of the
    part whose title is a field. */
function OutlineList({
  items,
  current,
  onPick,
  onRemove,
  named,
  onName,
  onNamed,
}: {
  items: OutlineItem[];
  current: number;
  onPick: (item: OutlineItem) => void;
  onRemove?: (item: OutlineItem) => void;
  named: string | null;
  onName?: (item: OutlineItem) => void;
  onNamed: (item: OutlineItem, title: string | null) => void;
}) {
  const t = useT();
  return (
    <ol className="docs-outline-list">
      {items.map((item, i) => (
        <li key={`${item.pos}-${i}`} className="docs-outline-row">
          {item.part && named === item.blockId ? (
            <PartTitleField
              title={item.text}
              className="docs-outline-field"
              onDone={(title) => onNamed(item, title)}
            />
          ) : (
            <button
              type="button"
              className={`docs-outline-item${item.depth === 0 ? " docs-outline-top" : ""}${i === current ? " docs-outline-current" : ""}`}
              style={{ paddingLeft: 21 + 12 * item.depth }}
              aria-label={t("docsPage.outlineLevel", { text: item.text, n: item.depth + 1 })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                // A double-click names a part: its first click does not jump.
                if (e.detail > 1 && item.part && onName) return;
                onPick(item);
              }}
              onDoubleClick={() => item.part && onName?.(item)}
            >
              <span className="docs-outline-text">{item.text}</span>
            </button>
          )}
          {onRemove && item.blockId && !(item.part && named === item.blockId) && (
            <button
              type="button"
              className="docs-outline-remove"
              aria-label={t("reader.contentsRemove")}
              data-tip={t("reader.contentsRemove")}
              data-track="contents-part-remove"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onRemove(item)}
            >
              <RemoveMark />
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Show the outline, at Google Docs' place at the canvas's top left
    (32 px in beside the vertical ruler, else 50), always there. While the
    page would come under it (the cards move the page left), it moves left
    with the page, down to the canvas's edge, and then stands over the page's
    margin. */
export function OutlineButton({ editor, store, ruler }: { editor: Editor; store: PageStore; ruler: boolean }) {
  const t = useT();
  const setup = useDrawnSetup(store);
  const scale = usePageState(store, (s) => s.scale);
  const page = usePageRect(editor, [setup, scale]);
  const home = ruler ? 32 : 50;
  const left = page ? Math.max(ruler ? 20 : 4, Math.min(home, page.x - 16 - 36)) : home;
  return (
    <button
      type="button"
      className="docs-outline-open"
      style={{ left }}
      aria-label={t("docsPage.showOutline")}
      data-tip={t("docsPage.showOutline")}
      data-track="docs:outline-open"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => store.set({ outlineOpen: true })}
    >
      <OutlineIcon size={20} />
    </button>
  );
}

export function OutlinePanel({
  editor,
  store,
  documentId,
  left,
  height,
  viewTop,
  over = false,
}: {
  editor: Editor;
  store: PageStore;
  documentId: string;
  left: number;
  height: number;
  /** The view's top below the header, client px. */
  viewTop: number;
  /** A narrow pane: the panel lies over the page, and a jump closes it. */
  over?: boolean;
}) {
  const t = useT();
  const width = usePageState(store, (s) => s.outlineWidth);
  const doc = useDoc(editor);
  const { canEdit } = useCollab();
  const contents = useContents(documentId, true);
  const { state, generating, generateError, editError, removedPart, freshPart, picking } = contents;
  // One list: the headings, less the ones the reader removed, and the
  // stored parts that start anywhere else, in the document's order.
  const items = useMemo(() => {
    const removed = new Set(state?.removed ?? []);
    const headings = outlineOf(doc).filter((item) => !item.blockId || !removed.has(item.blockId));
    const places = new Set(headings.map((item) => item.pos));
    // A part nests like a heading: under the Title when the document has one.
    const under = headings.some((item) => item.level === 0) ? 1 : 0;
    const parts = partsOf(doc, state?.parts ?? [])
      .filter((item) => !places.has(item.pos))
      .map((item) => ({ ...item, depth: item.depth + under }));
    return [...headings, ...parts].sort((a, b) => a.pos - b.pos);
  }, [doc, state]);
  const current = useCurrent(editor, items, viewTop);
  const imported = importedOf(editor);
  const [naming, setNaming] = useState<string | null>(null);
  const named = naming ?? freshPart;
  const [draftWidth, setDraftWidth] = useState<number | null>(null);

  const startResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    let next = width;
    const onMove = (ev: PointerEvent) => {
      next = Math.max(OUTLINE_MIN, Math.min(OUTLINE_MAX, width + ev.clientX - x0));
      setDraftWidth(next);
    };
    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      setDraftWidth(null);
      store.set({ outlineWidth: next });
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  const shown = draftWidth ?? width;
  return (
    <nav
      className="docs-outline"
      data-over={over || undefined}
      style={{ left, width: shown, height }}
      aria-label={t("docsPage.tabsOutlines")}
      data-edit-control
    >
      <div className="docs-outline-hat">
        <button
          type="button"
          className="docs-outline-close"
          aria-label={t("docsPage.hideOutline")}
          data-tip={t("docsPage.hideOutline")}
          data-track="docs:outline-close"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => store.set({ outlineOpen: false })}
        >
          <ArrowBackIcon size={24} />
        </button>
      </div>
      {/* A document has one tab, so the panel names no tabs: the headings
          start under the back arrow (PAGE12-07). */}
      <div className="docs-outline-scroll">
        {items.length === 0 ? (
          <p className="docs-outline-empty">{t("docsPage.outlineEmpty")}</p>
        ) : (
          <OutlineList
            items={items}
            current={current}
            named={named}
            onName={canEdit ? (item) => setNaming(item.blockId ?? null) : undefined}
            onNamed={(item, title) => {
              setNaming(null);
              if (item.part) void contents.rename(item.part, title ?? item.part.title);
            }}
            onRemove={
              canEdit
                ? (item) => {
                    if (!item.blockId) return;
                    void contents.remove(
                      item.part ?? { title: item.text.slice(0, 200), blockId: item.blockId, level: item.depth === 0 ? 1 : 2 },
                    );
                  }
                : undefined
            }
            onPick={(item) => {
              const dom = goTo(editor, item, viewTop);
              if (dom && item.part) flashInPage(dom);
              if (over) store.set({ outlineOpen: false });
            }}
          />
        )}
        {canEdit && (
          <div className="docs-outline-foot">
            {removedPart && (
              <p className="docs-outline-undo">
                <span>{t("reader.contentsRemoved", { title: removedPart.title })}</span>
                <button type="button" data-track="contents-part-undo" onMouseDown={(e) => e.preventDefault()} onClick={() => void contents.undoRemove()}>
                  {t("reader.undo")}
                </button>
              </p>
            )}
            <div className="docs-outline-actions">
              <button
                type="button"
                className="docs-outline-act"
                data-tip={t("reader.contentsAddTitle")}
                data-track="contents-part-add"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void contents.add()}
              >
                <PlusIcon size={14} />
                {t("reader.contentsAdd")}
              </button>
              {imported && state && !state.generated && (
                <button
                  type="button"
                  className="docs-outline-act"
                  data-tip={t(generating ? "reader.contentsStopTitle" : "reader.contentsGenerateTitle")}
                  data-track={generating ? "contents-stop" : "contents-generate"}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void contents.generate()}
                >
                  {generating ? <SpinnerIcon size={14} className="animate-spin" /> : <SparkleIcon size={14} />}
                  {t(generating ? "reader.contentsBuilding" : "reader.contentsGenerate")}
                  {generating && <StopPill />}
                </button>
              )}
            </div>
            {(generateError || editError) && (
              <p className="docs-outline-note docs-outline-error">
                {generateError ? t("reader.contentsFailed", { reason: generateError }) : editError}
              </p>
            )}
          </div>
        )}
      </div>
      {picking && <PickHint onCancel={() => void contents.add()} />}
      <div
        className="docs-outline-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t("docsPage.resizePanel")}
        onPointerDown={startResize}
      />
    </nav>
  );
}
