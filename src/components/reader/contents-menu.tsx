"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { ContentsEntry } from "@/lib/contents";
import { useEscapeLayer } from "@/lib/escape-layers";
import { useCollab } from "@/components/collab/collab-context";
import { ContentsIcon, PlusIcon, SparkleIcon, SpinnerIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { Presence } from "@/components/presence";
import { StopPill } from "@/components/thinking";

// Contents (SPEC.md §26): the button at the top left of the article, in the
// article menu's place, and the list it opens — the article's parts, each a
// jump to the block it starts at. With none stored the list shows the
// article's own headings. The foot of the list holds two quiet rows for an
// editor: Part, which adds the reader's own part where the reader clicks
// next in the text, and Generate contents, the one model call (POST
// /api/documents/[documentId]/contents {generate: true}) that writes and
// stores the parts; while it runs the row reads Stop. A row shows an X on
// hover (an editor): the part leaves the list, and Undo puts it back. A
// double-click on a title writes a new one. No line says that AI wrote
// the parts. A click on a part scrolls the reader to its block and
// flashes it (dissect:flash-block). The button stays at the top left of the
// pane as the article scrolls (reader-interactions.tsx articleMenu). The
// parts are kept per document for the browser tab, so a reopen shows them
// at once, and read again on every open: a re-parse gives the blocks new
// ids and carries the parts onto them (lib/contents.ts), so the kept list
// is replaced by the stored one as soon as it answers.

// generated: the parts are the stored, AI-written contents. false: the
// article's headings stand in, and nothing is stored.
// removed: the blocks whose part the reader took out of the list; the page
// editor's panel hides its headings by them.
type Loaded = { parts: ContentsEntry[]; generated: boolean; removed: string[] };
const loaded = new Map<string, Loaded>();

type Answer = { parts: ContentsEntry[]; fallback: boolean; removed?: string[] };
const toLoaded = (answer: Answer): Loaded => ({
  parts: answer.parts,
  generated: !answer.fallback,
  removed: answer.removed ?? [],
});

/** Wait for the reader's next click in the document's text: the block
    under it is where a new part starts. The click does nothing else. A
    click anywhere else, Escape, or the signal ends the wait with null.
    While it waits the body carries data-contents-pick (globals.css: the
    block under the pointer is ringed). */
function pickBlock(documentId: string, signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const quiet = ["pointerdown", "mousedown", "pointerup", "mouseup"] as const;
    const kept = (e: Event) => (e.target as Element | null)?.closest?.("[data-contents-pick-keep]");
    const swallow = (e: Event) => {
      if (kept(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const done = (blockId: string | null) => {
      for (const type of quiet) window.removeEventListener(type, swallow, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
      signal.removeEventListener("abort", onAbort);
      delete document.body.dataset.contentsPick;
      resolve(blockId);
    };
    const onClick = (e: MouseEvent) => {
      if (kept(e)) return;
      swallow(e);
      const block = (e.target as Element | null)?.closest?.<HTMLElement>("[data-block-id]");
      const inDocument = block?.closest(`[data-document-id="${CSS.escape(documentId)}"]`);
      done(block && inDocument ? (block.dataset.blockId ?? null) : null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      swallow(e);
      done(null);
    };
    const onAbort = () => done(null);
    for (const type of quiet) window.addEventListener(type, swallow, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    signal.addEventListener("abort", onAbort);
    document.body.dataset.contentsPick = "";
  });
}

/** The article's own headings, read from the page (block-view.tsx draws a
    HEADING block as h1–h6 with its id): what the read answers when nothing
    is stored, so the list draws at the press instead of after the read. A
    first heading that stands above every other heading is the title, as
    lib/contents.ts reads it. */
function headingsOnPage(documentId: string): ContentsEntry[] | null {
  if (typeof document === "undefined") return null;
  const root = document.querySelector(`[data-document-id="${CSS.escape(documentId)}"]`);
  if (!root) return null;
  const blocks = [...root.querySelectorAll<HTMLElement>("[data-block-id]")];
  const depth = (el: HTMLElement) => (/^H([1-6])$/.exec(el.tagName) ? Number(el.tagName[1]) : null);
  const headings = blocks.filter((el) => depth(el) !== null && (el.textContent ?? "").trim() !== "");
  const top = blocks[0] && depth(blocks[0]) !== null ? blocks[0] : null;
  const title = top && headings.slice(1).every((el) => depth(el)! > depth(top)!) ? top : null;
  const out: ContentsEntry[] = [];
  let hasTop = false;
  for (const el of headings) {
    if (el === title) continue;
    const level: 1 | 2 = depth(el)! >= 3 && hasTop ? 2 : 1;
    if (level === 1) hasTop = true;
    out.push({ title: (el.textContent ?? "").trim().slice(0, 200), blockId: el.dataset.blockId ?? "", level });
    if (out.length >= 80) break;
  }
  return out.length > 0 ? out : null;
}

/** A document's contents for this tab, read when `open` turns on, and
    Generate contents: the Contents menu's, and the page editor's tabs &
    outlines panel's (docs/page/outline.tsx). */
export function useContents(documentId: string, open: boolean) {
  const t = useT();
  // What this tab has for the document: the stored answer, or the answer
  // of the read or the generation in hand. reading is derived: open with
  // nothing to show and no failure means the read is running.
  const [fetched, setFetched] = useState<{ id: string; data: Loaded } | null>(null);
  const [readFailure, setReadFailure] = useState<{ id: string; message: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const state = fetched?.id === documentId ? fetched.data : (loaded.get(documentId) ?? null);
  const readError = readFailure?.id === documentId ? readFailure.message : null;
  const reading = open && !state && !readError;

  // The stored parts, or the headings, load when the list opens: the kept
  // answer shows at once, and the read replaces it when it lands. No model
  // call: that is Generate contents.
  useEffect(() => {
    if (!open || readError) return;
    let live = true;
    api<Answer>(`/api/documents/${documentId}/contents`, "POST", {})
      .then((answer) => {
        if (!live) return;
        const next = toLoaded(answer);
        loaded.set(documentId, next);
        setFetched({ id: documentId, data: next });
      })
      .catch((err: unknown) => {
        if (!live || loaded.has(documentId)) return;
        setReadFailure({ id: documentId, message: err instanceof Error ? err.message : t("common.requestFailed") });
      });
    return () => {
      live = false;
    };
  }, [open, documentId, readError, t]);

  // The generation on its way: the button's Stop ends it, and so does
  // leaving the document.
  const generateAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      generateAbort.current?.abort();
      generateAbort.current = null;
    },
    [documentId],
  );

  // The second click: the one model call that writes and stores the parts.
  // While it runs, a press is Stop.
  async function generate() {
    if (generating) {
      generateAbort.current?.abort();
      return;
    }
    setGenerating(true);
    setGenerateError(null);
    const controller = new AbortController();
    generateAbort.current = controller;
    try {
      const answer = await api<Answer>(
        `/api/documents/${documentId}/contents`,
        "POST",
        { generate: true },
        { signal: controller.signal },
      );
      const next = toLoaded(answer);
      loaded.set(documentId, next);
      setFetched({ id: documentId, data: next });
    } catch (err) {
      // Stopped, not failed: no message.
      if (controller.signal.aborted) return;
      setGenerateError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      if (generateAbort.current === controller) generateAbort.current = null;
      setGenerating(false);
    }
  }

  // The reader's edits of the list (PATCH, an editor). removed: the part
  // the X just took out, for Undo. fresh: the block of the part just
  // added, whose title opens for typing. picking: Part was pressed and the
  // next click in the text says where the part starts.
  const [removedPart, setRemovedPart] = useState<{ id: string; part: ContentsEntry } | null>(null);
  const [freshPart, setFreshPart] = useState<{ id: string; blockId: string } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const pickAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pickAbort.current?.abort();
      pickAbort.current = null;
    },
    [documentId],
  );

  async function edit(body: { remove: string } | { set: { blockId: string; title?: string; level?: 1 | 2 } }) {
    setEditError(null);
    try {
      const answer = await api<Answer>(`/api/documents/${documentId}/contents`, "PATCH", body);
      const next = toLoaded(answer);
      loaded.set(documentId, next);
      setFetched({ id: documentId, data: next });
      return true;
    } catch (err) {
      setEditError(err instanceof Error ? err.message : t("common.requestFailed"));
      return false;
    }
  }

  /** The X on a row: the part leaves the list at once. */
  async function remove(part: ContentsEntry) {
    if (state) {
      const next = {
        ...state,
        parts: state.parts.filter((p) => p.blockId !== part.blockId),
        removed: [...state.removed, part.blockId],
      };
      setFetched({ id: documentId, data: next });
    }
    setFreshPart(null);
    if (await edit({ remove: part.blockId })) setRemovedPart({ id: documentId, part });
    else if (state) setFetched({ id: documentId, data: state });
  }

  /** Undo of the X. */
  async function undoRemove() {
    const part = removedPart?.id === documentId ? removedPart.part : null;
    if (!part) return;
    setRemovedPart(null);
    await edit({ set: part });
  }

  /** A new title for a part. */
  async function rename(part: ContentsEntry, title: string) {
    setFreshPart(null);
    const next = title.trim();
    if (!next || next === part.title) return;
    await edit({ set: { ...part, title: next } });
  }

  /** Part: the next click in the text is where the part starts. A second
      press ends the wait. Answers the new part's block. */
  async function add(): Promise<string | null> {
    if (pickAbort.current) {
      pickAbort.current.abort();
      return null;
    }
    const controller = new AbortController();
    pickAbort.current = controller;
    setPicking(true);
    setRemovedPart(null);
    const blockId = await pickBlock(documentId, controller.signal);
    if (pickAbort.current === controller) pickAbort.current = null;
    setPicking(false);
    if (!blockId || controller.signal.aborted) return null;
    if (!(await edit({ set: { blockId } }))) return null;
    setFreshPart({ id: documentId, blockId });
    return blockId;
  }

  return {
    state,
    reading,
    readError,
    generating,
    generateError,
    generate,
    remove,
    undoRemove,
    rename,
    add,
    picking,
    editError,
    removedPart: removedPart?.id === documentId ? removedPart.part : null,
    freshPart: freshPart?.id === documentId ? freshPart.blockId : null,
    clearRemoved: () => setRemovedPart(null),
  };
}

/** The X of a row of the contents. */
export function RemoveMark({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
    </svg>
  );
}

/** A part's title as a field: Enter or leaving it saves, Escape leaves it
    as it was. It opens with the title selected. */
export function PartTitleField({
  title,
  className,
  onDone,
}: {
  title: string;
  className?: string;
  onDone: (title: string | null) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLInputElement | null>(null);
  const settled = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const settle = (value: string | null) => {
    if (settled.current) return;
    settled.current = true;
    onDone(value);
  };
  return (
    <input
      ref={ref}
      defaultValue={title}
      maxLength={200}
      aria-label={t("reader.contentsPartName")}
      data-contents-title
      className={className}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") settle(e.currentTarget.value);
        if (e.key === "Escape") settle(null);
      }}
      onBlur={(e) => settle(e.currentTarget.value)}
    />
  );
}

/** The line that stands at the window's top while Part waits for the
    click: what to do, and ✕. */
export function PickHint({ onCancel }: { onCancel: () => void }) {
  const t = useT();
  return (
    <div
      data-contents-pick-keep
      role="status"
      className="pop-in fixed left-1/2 top-4 z-[90] flex -translate-x-1/2 items-center gap-2 rounded-full bg-sand-900 py-1.5 pl-4 pr-1.5 text-[13px] font-semibold text-white shadow-float"
    >
      {t("reader.contentsPick")}
      <button
        type="button"
        onClick={onCancel}
        aria-label={t("common.cancel")}
        className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/15"
      >
        <RemoveMark />
      </button>
    </div>
  );
}

/** The part the reader is in: the last one whose block has passed the
    reading line, 80px under the top of the pane that scrolls the document. */
function currentPart(documentId: string, parts: ContentsEntry[]): number {
  if (typeof document === "undefined") return -1;
  const root = document.querySelector<HTMLElement>(`[data-document-id="${CSS.escape(documentId)}"]`);
  if (!root) return -1;
  let pane: HTMLElement | null = root;
  while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
  const line = (pane?.getBoundingClientRect().top ?? 0) + 88;
  let found = -1;
  parts.forEach((part, i) => {
    const el = root.querySelector(`[data-block-id="${CSS.escape(part.blockId)}"]`);
    if (el && el.getBoundingClientRect().top <= line) found = i;
  });
  return found;
}

export function ContentsMenu({
  documentId,
  open,
  onOpenChange,
  inTopMenu = false,
}: {
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Below md the button is the Contents tile of the phone menu
      (top-menu.tsx): the list alone draws here. */
  inTopMenu?: boolean;
}) {
  const t = useT();
  const { canEdit } = useCollab();
  const contents = useContents(documentId, open);
  const { readError, generating, generateError, generate, picking, editError, removedPart, freshPart } = contents;
  // Before the first read of this tab lands, the headings on the page stand
  // in: the list draws at the press, with no Loading row.
  const onPage = useMemo(
    () => (open && !contents.state ? headingsOnPage(documentId) : null),
    [open, contents.state, documentId],
  );
  const state = contents.state ?? (onPage ? { parts: onPage, generated: false, removed: [] } : null);
  const reading = contents.reading && !onPage;
  const parts = state?.parts;
  // The part the reader is in, read when the list opens.
  const current = useMemo(() => (open && parts ? currentPart(documentId, parts) : -1), [open, parts, documentId]);
  // The part whose title is a field: the one just added, or one the reader
  // double-clicked.
  const [naming, setNaming] = useState<string | null>(null);
  const named = naming ?? freshPart;
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A click outside the list and the button (both carry data-contents)
  // closes the list. Not while Part waits for its click in the text.
  useEffect(() => {
    if (!open || picking) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-contents]")) return;
      onOpenChange(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [open, picking, onOpenChange]);
  // Escape closes the list as one layer (lib/escape-layers.ts).
  useEscapeLayer(open && !picking, () => onOpenChange(false));
  const { clearRemoved } = contents;
  useEffect(() => {
    if (!open) clearRemoved();
    // clearRemoved is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function jump(blockId: string) {
    onOpenChange(false);
    window.dispatchEvent(new CustomEvent("dissect:flash-block", { detail: { blockId, part: true } }));
  }

  // An editor's double-click names the part, so the jump of the first
  // click waits to see whether a second follows.
  function pressPart(blockId: string, clicks: number) {
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = null;
    if (!canEdit) jump(blockId);
    else if (clicks === 1) jumpTimer.current = setTimeout(() => jump(blockId), 220);
    else setNaming(blockId);
  }

  const note = "px-4 text-[12px] leading-snug text-sand-600";
  const foot = "flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-left text-[12px] font-semibold text-clay-800 hover:bg-clay-100/70";

  const list = parts && parts.length > 0 && (
    <ol className="flex max-h-[min(480px,60vh)] flex-col overflow-y-auto px-2">
      {parts.map((part, i) => (
        <li key={`${part.blockId}:${i}`} className="group/part relative">
          {named === part.blockId && canEdit ? (
            <PartTitleField
              title={part.title}
              className={`w-full rounded-lg border border-clay-400 bg-card py-1.5 pr-2 text-[13px] outline-none ${
                part.level === 2 ? "pl-6" : "pl-2 font-semibold"
              }`}
              onDone={(title) => {
                setNaming(null);
                void contents.rename(part, title ?? part.title);
              }}
            />
          ) : (
            <a
              href={`#block-${part.blockId}`}
              onClick={(e) => {
                e.preventDefault();
                pressPart(part.blockId, e.detail);
              }}
              data-track="contents-part"
              aria-current={i === current ? "location" : undefined}
              className={`block truncate rounded-lg py-1.5 pr-8 text-left text-[13px] hover:bg-clay-100/70 hover:text-clay-800 ${
                part.level === 2 ? "pl-6 text-sand-700" : "pl-2 font-semibold text-sand-800"
              } ${i === current ? "bg-clay-100/70 text-clay-800" : ""}`}
            >
              {part.title}
            </a>
          )}
          {canEdit && named !== part.blockId && (
            <button
              type="button"
              onClick={() => void contents.remove(part)}
              data-track="contents-part-remove"
              data-tip={t("reader.contentsRemove")}
              aria-label={t("reader.contentsRemove")}
              className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-sand-500 opacity-0 hover:bg-sand-200 hover:text-sand-900 focus-visible:opacity-100 group-hover/part:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <RemoveMark />
            </button>
          )}
        </li>
      ))}
    </ol>
  );

  async function addPart() {
    const adding = !picking;
    // The list covers the text: it steps aside while the reader clicks.
    if (adding) onOpenChange(false);
    const blockId = await contents.add();
    if (blockId) onOpenChange(true);
  }

  return (
    <>
      <button
        data-contents
        data-track="contents"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        data-tip={t("reader.contentsTitle")}
        aria-label={t("reader.contents")}
        className={`pointer-events-auto flex items-center gap-1.5 rounded-full bg-card px-3 py-2 text-[12px] font-semibold shadow-float ${
          inTopMenu ? "max-md:hidden " : ""
        }${
          open ? "text-clay-800" : "text-clay-800 hover:text-clay-600"
        }`}
      >
        <ContentsIcon size={13} />
        {/* While a note floats the column stands at the pane's left and the
            button shows its symbol alone (globals.css). */}
        <span className="contents-label">{t("reader.contents")}</span>
      </button>
      <Presence show={open} exit="pop">
        {open && (
          <nav
            data-contents
            aria-label={t("reader.contents")}
            className="pop-in pointer-events-auto order-last flex w-full max-w-[400px] origin-top-left flex-col gap-2 rounded-[24px] bg-card py-3 shadow-float"
          >
            {reading && (
              <p className={`flex items-center gap-2 ${note}`}>
                <SpinnerIcon size={14} className="animate-spin" />
                {t("common.loading")}
              </p>
            )}
            {readError && <p className={`${note} text-red-600`}>{readError}</p>}

            {/* The parts: the stored ones, else the article's headings. */}
            {list}
            {state && state.parts.length === 0 && (
              <p className={note}>{t(state.generated && state.removed.length === 0 ? "reader.contentsEmpty" : "reader.contentsNone")}</p>
            )}

            {/* The foot (an editor): Undo of the last X, then Part and,
                while AI has written no parts, Generate contents. */}
            {state && canEdit && (
              <div className="flex flex-col gap-1 border-t border-line px-2 pt-2">
                {removedPart && (
                  <p className="flex items-center justify-between gap-2 px-2.5 text-[12px] text-sand-600">
                    <span className="truncate">{t("reader.contentsRemoved", { title: removedPart.title })}</span>
                    <button
                      type="button"
                      onClick={() => void contents.undoRemove()}
                      data-track="contents-part-undo"
                      className="shrink-0 font-semibold text-clay-800 hover:underline"
                    >
                      {t("reader.undo")}
                    </button>
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => void addPart()} data-track="contents-part-add" data-tip={t("reader.contentsAddTitle")} className={foot}>
                    <PlusIcon size={13} />
                    {t("reader.contentsAdd")}
                  </button>
                  {!state.generated && (
                    <button
                      type="button"
                      onClick={() => void generate()}
                      data-track={generating ? "contents-stop" : "contents-generate"}
                      data-tip={t(generating ? "reader.contentsStopTitle" : "reader.contentsGenerateTitle")}
                      className={foot}
                    >
                      {generating ? <SpinnerIcon size={13} className="animate-spin" /> : <SparkleIcon size={13} />}
                      {t(generating ? "reader.contentsBuilding" : "reader.contentsGenerate")}
                      {generating && <StopPill />}
                    </button>
                  )}
                </div>
                {(generateError || editError) && (
                  <p className="px-2.5 text-[12px] leading-snug text-red-600">
                    {generateError ? t("reader.contentsFailed", { reason: generateError }) : editError}
                  </p>
                )}
              </div>
            )}
          </nav>
        )}
      </Presence>
      {picking && <PickHint onCancel={() => void contents.add()} />}
    </>
  );
}
