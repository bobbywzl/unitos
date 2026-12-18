"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { OriginalMark } from "@/app/api/documents/[documentId]/original-marks/route";
import { AnswerMarkdown } from "@/components/assistant/answer-markdown";
import { deleteConversationWithUndo } from "@/components/assistant/conversation-delete";
import { SEND_CLASS } from "@/components/assistant/decision-classes";
import { failureLine, modelFetch } from "@/components/assistant/failure";
import { SaveAsNote } from "@/components/assistant/save-as-note";
import { useThinking } from "@/components/assistant/thinking-chips";
import { useWeb } from "@/components/assistant/web-chip";
import { ExpandIcon, SparkleIcon, StopIcon, TrashIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { Markdown } from "@/components/markdown";
import { RatingButtons } from "@/components/rating-buttons";
import { CardMore } from "@/components/reader/card-more";
import { ConversationView } from "@/components/reader/conversation-view";
import { HIGHLIGHT_HUES, HUE_DOT, HUE_KEY, type HighlightHue } from "@/components/reader/hues";
import { STROKE_WIDTH } from "@/components/reader/page-block";
import { ThinkingIndicator } from "@/components/thinking";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";
import { annotationKindColor } from "@/lib/annotations/kind";
import { api } from "@/lib/api";
import { useRemovedNotes } from "@/lib/notes/undo-pill";
import type { ChatTurn } from "@/lib/conversation";
import { splitStreamError, splitStreamNote } from "@/lib/derive/config";
import { useRouter } from "@/lib/held-router";
import { useImeGuard } from "@/lib/ime";
import type { AssistantPlan } from "@/lib/types";
import { regionBounds, regionPathD, strokePathD, type Region } from "@/lib/video/types";

// Selection on the pages of a PDF import's Original view (SPEC.md §30). Three
// tools on the view's bar pick how a region of a page is drawn:
// - Lasso: a drag draws a loop around a spot.
// - Box: a drag draws a rectangle.
// - Highlighter: a click starts it, the pointer paints a haze as it moves
//   with no button held, and a click stops it. A finger or a pen drags. A
//   mouse's pointer carries the next step beside it.
// The region opens the card of a handwritten page (Highlight & ask): Ask,
// Explain, Comment, a color to keep it as a highlight, and Add to notes. A
// region anchors by the PDF's page (`Source.page`), so it never orphans.
// Ask and Explain start a conversation with the assistant, in the card the
// assistant's conversation on selected words draws (reader-interactions.tsx):
// the head, the turns, the box, Expand for the full conversation view. A
// press on the region of a conversation opens the card with every turn.

export type OriginalTool = "lasso" | "box" | "highlighter";
const TOOLS: OriginalTool[] = ["lasso", "box", "highlighter"];
const TOOL_KEY = "unitos-original-tool";
// A stored region keeps this many points at most (lib/video/types.ts).
const POINTS_MAX = 400;
const STROKES_MAX = 40;

// ── The tool in use: one pick per browser ───────────────────────────────────
let tool: OriginalTool | null | undefined;
const toolListeners = new Set<() => void>();

function readTool(): OriginalTool | null {
  if (tool !== undefined) return tool;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(TOOL_KEY);
  } catch {
    // The pick lasts for the visit.
  }
  if (stored === "off") tool = null;
  else if (TOOLS.includes(stored as OriginalTool)) tool = stored as OriginalTool;
  // Until a pick: the lasso with a mouse; no tool where a finger scrolls.
  else tool = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches ? "lasso" : null;
  return tool;
}

function chooseTool(next: OriginalTool | null): void {
  tool = next;
  try {
    localStorage.setItem(TOOL_KEY, next ?? "off");
  } catch {
    // The pick lasts for the visit.
  }
  for (const listener of toolListeners) listener();
}

function useOriginalTool(): OriginalTool | null {
  return useSyncExternalStore(
    (listener) => {
      toolListeners.add(listener);
      return () => toolListeners.delete(listener);
    },
    readTool,
    () => null,
  );
}

/** The three tools on the Original view's bar. A press on the tool in use
    puts it away. */
export function OriginalTools() {
  const t = useT();
  const current = useOriginalTool();
  const names: Record<OriginalTool, string> = {
    lasso: t("docsPage.originalLasso"),
    box: t("docsPage.originalBox"),
    highlighter: t("docsPage.originalHighlighter"),
  };
  return (
    <div className="docs-original-tools" role="group" aria-label={t("docsPage.originalTools")}>
      {TOOLS.map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={current === name}
          aria-label={names[name]}
          data-tip={names[name]}
          data-track={`docs:original-tool:${name}`}
          onClick={() => chooseTool(current === name ? null : name)}
        >
          <ToolIcon tool={name} />
        </button>
      ))}
    </div>
  );
}

function ToolIcon({ tool: name }: { tool: OriginalTool }) {
  const shared = {
    width: 17,
    height: 17,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "lasso") {
    return (
      <svg {...shared}>
        <path d="M12 4c4.6 0 8 2.4 8 5.6s-3.4 5.6-8 5.600c-1 0-1.900-.1-2.800-.3" strokeDasharray="2.6 2.6" />
        <path d="M9.200 14.900C6.100 14.200 4 12.200 4 9.600 4 6.400 7.400 4 12 4" strokeDasharray="2.6 2.6" />
        <path d="M7.500 15.500a1.800 1.800 0 1 0 2 1.800c0 1.600-1 3-2.700 3.700" />
      </svg>
    );
  }
  if (name === "box") {
    return (
      <svg {...shared}>
        <rect x="4" y="5" width="16" height="14" rx="1.500" strokeDasharray="3 2.800" />
      </svg>
    );
  }
  return (
    <svg {...shared}>
      <path d="M15.200 4.200l4.600 4.600-8.400 8.400-4.900.3.300-4.900z" />
      <path d="M4 20.500h7" />
    </svg>
  );
}

// ── One page's layer ────────────────────────────────────────────────────────

type Point = [number, number];
type Draw =
  | { tool: "lasso"; points: Point[] }
  | { tool: "box"; from: Point; to: Point }
  // held: a finger or a pen paints while it is down; a mouse paints between
  // two clicks.
  | { tool: "highlighter"; points: Point[]; held: boolean };
// The conversation in the card. tool: Explain's output and the turns after
// it (a tool conversation, SPEC.md §21); else the assistant's. live: Explain's
// output as it streams.
type Chat = { noteId: string | null; tool: boolean; turns: ChatTurn[]; live: string | null };
const CHAT_WIDTH = 420;
// The conversation's card beside the page: the width of the assistant's
// card beside the words, and its gap from the page.
const SIDE_WIDTH = 320;
const SIDE_MIN = 260;
const SIDE_GAP = 16;
const SIDE_EDGE = 8;
// A round action of a card's head or foot, as on the assistant's card.
const CARD_ACTION =
  "flex size-6 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-800 pointer-coarse:size-9";
const ASK_WIDTH = 344;

const round = ([x, y]: Point): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100];

/** At most POINTS_MAX points of a pointer's path. */
function capped(points: Point[]): Point[] {
  const step = Math.max(1, Math.ceil(points.length / POINTS_MAX));
  return points.filter((_, i) => i % step === 0).map(round);
}

/** How far the points reach across and down, in percent. */
function reach(points: Point[]): number {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/** A click is not a region: a region's path has moved. */
function isRegion(points: Point[]): boolean {
  return points.length >= 3 && reach(points) >= 1;
}

export function OriginalLayer({
  documentId,
  notebookId,
  page,
  marks,
  canEdit,
  sectionId,
  active,
  onActive,
  onSaved,
}: {
  documentId: string;
  notebookId: string;
  page: number;
  marks: OriginalMark[];
  canEdit: boolean;
  // Where Add to notes lands; null = the project has no section.
  sectionId: string | null;
  // One page holds a region at a time: the page drawn on last.
  active: boolean;
  onActive: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const ime = useImeGuard();
  const router = useRouter();
  const picked = useOriginalTool();
  const current = canEdit ? picked : null;
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [draw, setDraw] = useState<Draw | null>(null);
  const [pending, setPending] = useState<Region | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"ask" | "save" | null>(null);
  const [chat, setChat] = useState<Chat | null>(null);
  // The full conversation view (SPEC.md §21), over the pane: the element it
  // draws in, null while the card alone shows.
  const [viewIn, setViewIn] = useState<Element | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const thinking = useThinking();
  const web = useWeb();
  // The conversations of this visit, by note: a region opens its
  // conversation with the turns just sent, before the stored regions are
  // read again.
  const removed = useRemovedNotes();
  const visitRef = useRef(new Map<string, { region: Region; chat: Chat }>());
  const turnsRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // The page's height in units of its width, times 100: the SVG's viewBox,
  // so a band is as wide down the page as across it.
  const [viewH, setViewH] = useState(141);
  const [pageW, setPageW] = useState(0);
  useEffect(() => {
    const el = overlayRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewH((r.height / r.width) * 100);
        setPageW(r.width);
      }
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const sy = viewH / 100;
  const aspect = 100 / viewH;

  const close = useCallback(() => {
    abortRef.current?.abort();
    setDraw(null);
    setPending(null);
    setChat(null);
    setViewIn(null);
    setError(null);
    setQuestion("");
  }, []);
  // A region on another page, or another tool, puts this page's region away.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!active) close();
  }, [active, close]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraw(null);
  }, [current]);
  // Escape puts the highlighter's running stroke away.
  const painting = draw?.tool === "highlighter" && !draw.held;
  useEffect(() => {
    if (!painting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDraw(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [painting]);

  // The highlighter's next step, beside a mouse's pointer: Click to start,
  // then Move, then Click to stop once the stroke is a region.
  const tipRef = useRef<HTMLSpanElement | null>(null);
  const [hover, setHover] = useState(false);
  const step =
    current !== "highlighter" || !hover || busy !== null
      ? null
      : !(draw?.tool === "highlighter" && !draw.held)
        ? "start"
        : isRegion(draw.points)
          ? "stop"
          : "move";
  // The tip follows the pointer with no render per move.
  const tipAt = useRef({ x: 0, y: 0 });
  const placeTip = useCallback(() => {
    const el = tipRef.current;
    if (!el) return;
    const { x, y } = tipAt.current;
    const left = x + 16 + el.offsetWidth > window.innerWidth ? x - 12 - el.offsetWidth : x + 16;
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(y + 18)}px)`;
  }, []);
  useEffect(() => {
    if (step) placeTip();
  }, [step, placeTip]);
  function trackTip(e: React.PointerEvent<HTMLDivElement>) {
    if (current !== "highlighter") return;
    const mouse = e.pointerType === "mouse";
    if (mouse !== hover) setHover(mouse);
    if (!mouse) return;
    tipAt.current = { x: e.clientX, y: e.clientY };
    placeTip();
  }

  function percentAt(e: { clientX: number; clientY: number }): Point | null {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return [
      Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
      Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)),
    ];
  }

  // The smallest stored mark under a point.
  function markAt([x, y]: Point): OriginalMark | null {
    const visit: OriginalMark[] = [...visitRef.current]
      .filter(([noteId]) => !removed.has(noteId) && !marks.some((m) => m.noteId === noteId))
      .map(([noteId, { region, chat }]) => ({
        sourceId: noteId,
        noteId,
        kind: chat.tool ? "explain" : "assistant",
        color: null,
        page,
        region,
        turns: chat.turns,
      }));
    const hits = [...marks, ...visit]
      .map((m) => ({ m, b: regionBounds(m.region, aspect) }))
      .filter(({ b }) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2)
      .sort((a, z) => (a.b.x2 - a.b.x1) * (a.b.y2 - a.b.y1) - (z.b.x2 - z.b.x1) * (z.b.y2 - z.b.y1));
    return hits[0]?.m ?? null;
  }
  function openAt(p: Point | undefined) {
    const mark = p ? markAt(p) : null;
    if (!mark) return;
    // A conversation opens in the card, on its region, with every turn.
    if ((mark.kind === "assistant" || mark.kind === "explain") && mark.turns) {
      if (busy !== null) return;
      onActive();
      setError(null);
      setQuestion("");
      setPending(mark.region);
      setChat(visitRef.current.get(mark.noteId)?.chat ?? { noteId: mark.noteId, tool: mark.kind === "explain", turns: mark.turns, live: null });
      return;
    }
    window.dispatchEvent(
      mark.kind === "note"
        ? new CustomEvent("dissect:show-note", { detail: { noteId: mark.noteId } })
        : new CustomEvent("dissect:focus-annotation", { detail: { sourceId: mark.sourceId } }),
    );
  }

  // A new region opens the card; a highlighter stroke while the card shows
  // the question adds to the haze.
  function land(region: Region) {
    onActive();
    setError(null);
    if (
      region.kind === "stroke" &&
      pending?.kind === "stroke" &&
      chat === null &&
      pending.strokes.length < STROKES_MAX
    ) {
      setPending({ ...pending, strokes: [...pending.strokes, ...region.strokes] });
      return;
    }
    abortRef.current?.abort();
    setPending(region);
    setQuestion("");
    setChat(null);
    setViewIn(null);
  }
  function finish(done: Draw) {
    setDraw(null);
    if (done.tool === "box") {
      const [x1, y1] = done.from;
      const [x2, y2] = done.to;
      if (Math.abs(x2 - x1) < 1 || Math.abs(y2 - y1) < 1) return openAt(done.to);
      const [l, r, top, bottom] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)];
      return land({ kind: "path", points: ([[l, top], [r, top], [r, bottom], [l, bottom]] as Point[]).map(round) });
    }
    // A click is not a region: it opens the mark under it.
    if (!isRegion(done.points)) return openAt(done.points[done.points.length - 1]);
    if (done.tool === "lasso") return land({ kind: "path", points: capped(done.points) });
    land({ kind: "stroke", width: STROKE_WIDTH, strokes: [capped(done.points)] });
  }

  function onDown(e: React.PointerEvent<HTMLDivElement>) {
    trackTip(e);
    if (e.button !== 0) return;
    const p = percentAt(e);
    if (!p) return;
    if (current === null || busy !== null) return;
    // The second click stops the highlighter.
    if (draw?.tool === "highlighter" && !draw.held) return finish(draw);
    if (current === "highlighter") {
      const held = e.pointerType !== "mouse";
      if (held) e.currentTarget.setPointerCapture(e.pointerId);
      onActive();
      setDraw({ tool: "highlighter", points: [p], held });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraw(current === "box" ? { tool: "box", from: p, to: p } : { tool: "lasso", points: [p] });
  }
  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    trackTip(e);
    if (!draw) return;
    const held = draw.tool !== "highlighter" || draw.held;
    if (held && !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const p = percentAt(e);
    if (!p) return;
    if (draw.tool === "box") return setDraw({ ...draw, to: p });
    const [lx, ly] = draw.points[draw.points.length - 1];
    if (Math.hypot(p[0] - lx, (p[1] - ly) * sy) < 0.4) return;
    setDraw({ ...draw, points: [...draw.points, p] });
  }
  function onUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!draw) return;
    if (draw.tool === "highlighter" && !draw.held) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    finish(draw);
  }

  const target = { page, region: pending };

  // Explain streams EXPLAIN on the region.
  async function explain() {
    if (!pending || busy !== null) return;
    const before = chat;
    setBusy("ask");
    setError(null);
    setChat({ noteId: null, tool: true, turns: [], live: "" });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/derive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ type: "EXPLAIN", documentId, notebookId, page: target }),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? t("common.requestFailedStatus", { status: res.status }));
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let raw = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        const live = splitStreamNote(splitStreamError(raw).text).text;
        setChat({ noteId: null, tool: true, turns: [], live });
      }
      const { text: withoutError, error: streamError } = splitStreamError(raw);
      const { text: content, noteId } = splitStreamNote(withoutError);
      // Nothing stored: what stood stays, with the reason.
      if (!noteId || !content.trim()) {
        setChat(before);
        setError(streamError ?? t("common.requestFailed"));
        return;
      }
      const next: Chat = { noteId, tool: true, turns: [{ role: "assistant", content }], live: null };
      visitRef.current.set(noteId, { region: pending, chat: next });
      setChat(next);
      setError(streamError);
      if (!streamError) {
        onSaved();
        router.refresh();
      }
    } catch (err) {
      // What stood stays: the question, or the output Run again ran on.
      setChat(before);
      // Stopped, not failed.
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(null);
    }
  }

  // One message to the assistant about the region: the first starts the
  // conversation, the next continue it. The conversation is stored with the
  // region as its source, so the region opens it again. A message that did
  // not go (a failed request, Stop) stores nothing: its words go back to the
  // box.
  async function send(text: string) {
    if (!pending || busy !== null || !text) return;
    const before = chat;
    const history = before?.turns ?? [];
    setBusy("ask");
    setError(null);
    setQuestion("");
    setChat({
      noteId: before?.noteId ?? null,
      tool: before?.tool ?? false,
      turns: [...history, { role: "user", content: text }],
      live: null,
    });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await modelFetch(
        "/api/assistant/act",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            notebookId,
            documentId,
            command: text,
            thinking,
            web,
            // Explain's output continues on its own annotation; the
            // assistant's conversation carries the region and its turns.
            ...(before?.tool && before.noteId
              ? { toolNoteId: before.noteId }
              : {
                  page: target,
                  history: history.slice(-12).map(({ role, content }) => ({ role, content: content.slice(0, 8000) })),
                  conversationNoteId: before?.noteId ?? undefined,
                }),
          }),
        },
        t,
      );
      const plan = (await res.json().catch(() => null)) as (AssistantPlan & { error?: string }) | null;
      if (!res.ok || !plan || plan.error) throw new Error(plan?.error ?? t("assistant.failedServer"));
      const reply = plan.reply ?? t("video.assistantNoReply");
      const next: Chat = {
        noteId: plan.conversationNoteId ?? before?.noteId ?? null,
        tool: before?.tool ?? false,
        turns: [...history, { role: "user", content: text }, { role: "assistant", content: reply }],
        live: null,
      };
      if (next.noteId) visitRef.current.set(next.noteId, { region: pending, chat: next });
      setChat(next);
      onSaved();
      router.refresh();
    } catch (err) {
      setChat(before);
      setQuestion(text);
      // Stopped, not failed.
      if (controller.signal.aborted) return;
      setError(failureLine(err, t));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(null);
    }
  }

  // The conversation's card stands beside the page, at its right, level with
  // the region, as the assistant's card stands beside the words. Where the
  // right margin is too narrow the pages move left to make the room
  // (--docs-original-shift, import.css); where the pane is too narrow for
  // that, the card stands under the region.
  const [dock, setDock] = useState<"side" | "under">("under");
  const [sideWidth, setSideWidth] = useState(SIDE_WIDTH);
  const [resized, setResized] = useState(0);
  const chatShown = chat !== null;
  useEffect(() => {
    if (!chatShown) return;
    const onResize = () => setResized((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [chatShown]);
  useLayoutEffect(() => {
    const layer = overlayRef.current;
    const root = layer?.closest<HTMLElement>(".docs-original");
    if (!chatShown || !layer || !root) return;
    const owner = String(page);
    const held = parseFloat(root.style.getPropertyValue("--docs-original-shift")) || 0;
    const pane = root.getBoundingClientRect();
    const sheet = layer.getBoundingClientRect();
    // The page's margins with no shift.
    const left = sheet.left + held - pane.left;
    const right = pane.right - (sheet.right + held);
    // The card is 260 to 320 wide, as wide as the two margins leave.
    const width = Math.min(SIDE_WIDTH, Math.floor(left + right - SIDE_GAP - 2 * SIDE_EDGE));
    const fits = width >= SIDE_MIN;
    const shift = Math.max(0, Math.ceil(width + SIDE_GAP + SIDE_EDGE - right));
    if (fits) root.style.setProperty("--docs-original-shift", `${shift}px`);
    else root.style.removeProperty("--docs-original-shift");
    root.dataset.originalShiftPage = owner;
    setDock(fits ? "side" : "under");
    if (fits) setSideWidth(width);
    return () => {
      // Another page's card may hold the room by now.
      if (root.dataset.originalShiftPage !== owner) return;
      root.style.removeProperty("--docs-original-shift");
      delete root.dataset.originalShiftPage;
    };
  }, [chatShown, page, pageW, resized]);

  // The card follows the conversation: the newest question at the top of
  // the turns, and the card's foot in view.
  const turnCount = chat?.turns.length ?? 0;
  const chatOpen = chat !== null;
  useEffect(() => {
    if (!chatOpen) return;
    const box = turnsRef.current;
    if (box) {
      const asked = box.querySelectorAll<HTMLElement>("[data-original-turn='user']");
      const last = asked[asked.length - 1];
      box.scrollTop = last ? last.offsetTop : 0;
    }
    cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [chatOpen, turnCount]);

  // Comment saves the typed text; a color keeps the region as a highlight,
  // and typed text rides on it.
  async function annotate(payload: { comment?: string; color?: HighlightHue }) {
    if (!pending || busy !== null) return;
    setBusy("save");
    setError(null);
    try {
      await api("/api/annotations", "POST", { notebookId, documentId, page: { ...target, ...payload } });
      close();
      onSaved();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setBusy(null);
    }
  }

  // Add to notes: a new note in the project's first section, the region its
  // source; the typed text is its words, else the page's label.
  async function addToNotes() {
    if (!pending || busy !== null || !sectionId) return;
    setBusy("save");
    setError(null);
    try {
      const content = question.trim() || t("docsPage.originalPage", { page: String(page) });
      const note = await api<{ id: string }>("/api/notes", "POST", {
        sectionId,
        content,
        page: { documentId, ...target },
      });
      close();
      onSaved();
      router.refresh();
      window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId: note.id } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setBusy(null);
    }
  }

  // Delete, as on the assistant's card: the conversation leaves the page at
  // once and the notes' Undo pill brings it back.
  function deleteChat() {
    const noteId = chat?.noteId;
    if (!noteId || busy !== null) return;
    const kept = visitRef.current.get(noteId);
    deleteConversationWithUndo({
      noteId,
      message: t("outline.conversationDeleted"),
      gone: () => {
        visitRef.current.delete(noteId);
        window.dispatchEvent(new CustomEvent("dissect:note-removed", { detail: { noteId } }));
        close();
      },
      back: () => {
        if (kept) visitRef.current.set(noteId, kept);
        window.dispatchEvent(new CustomEvent("dissect:note-restored", { detail: { noteId } }));
      },
      failed: () => setError(t("common.notSaved")),
    });
  }

  const typed = question.trim();
  const kind = annotationKindColor("assistant", null);
  const asking = busy === "ask";
  // The turns, as the assistant's card draws them; inView: in the full
  // conversation view, a size larger.
  const turns = (shown: Chat, inView: boolean) => {
    const bubble = `self-end rounded-2xl bg-clay-100 whitespace-pre-wrap text-clay-800 ${
      inView ? "ml-10 px-3.5 py-2 text-[13.5px]" : "ml-6 px-3 py-1.5 text-[12.5px]"
    }`;
    return (
      <>
        {/* Explain's output answers the press on Explain. */}
        {shown.tool && (
          <p data-original-turn="user" className={bubble}>
            {t("panes.pageExplain")}
          </p>
        )}
        {shown.turns.map((turn, i, list) =>
          turn.role === "user" ? (
            <p key={i} data-original-turn="user" className={bubble}>
              {turn.content}
            </p>
          ) : (
            <div key={i} data-original-turn="assistant" className={inView ? "text-[14px]" : "text-[13px]"}>
              <AnswerMarkdown>{turn.content}</AnswerMarkdown>
              {!asking && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <RatingButtons
                    tool="act"
                    input={list[i - 1]?.content ?? ""}
                    output={turn.content}
                    notebookId={notebookId}
                    documentId={documentId}
                    noteId={shown.noteId}
                    inRow
                  />
                  {canEdit && (
                    <SaveAsNote
                      notebookId={notebookId}
                      documentId={documentId}
                      origin="act"
                      question={list[i - 1]?.content ?? ""}
                      answer={turn.content}
                      className="ml-auto"
                    />
                  )}
                </div>
              )}
            </div>
          ),
        )}
        {shown.live && (
          <div className={inView ? "text-[14px]" : "text-[13px]"}>
            <Markdown>{shown.live}</Markdown>
          </div>
        )}
        {asking && !shown.live && <ThinkingIndicator className="py-0.5 text-[12px]" />}
      </>
    );
  };
  // The box, as on the assistant's card: the field, then the microphone,
  // Send (Stop while an answer runs), and Delete.
  const foot = (shown: Chat, className: string, errorClassName: string) => (
    <>
      <form
        className={`${className} flex-wrap`}
        onSubmit={(e) => {
          e.preventDefault();
          void send(typed);
        }}
      >
        <textarea
          autoFocus
          value={question}
          rows={1}
          onChange={(e) => setQuestion(e.target.value)}
          {...ime.props}
          onKeyDown={(e) => {
            if (!ime.isSendEnter(e)) return;
            e.preventDefault();
            void send(typed);
          }}
          placeholder={t("assistant.messagePlaceholder")}
          aria-label={t("reader.messageAssistant")}
          data-original-follow-up
          className="field-sizing-content max-h-40 min-h-8 basis-full resize-none rounded-xl bg-sand-100 px-3 py-1.5 text-[12.5px] outline-none placeholder:text-sand-500"
        />
        <VoiceTypingButton track="original-voice-typing" className="ml-auto size-8" size={14} />
        <button
          type="submit"
          data-track="original-send"
          onClick={(e) => {
            if (!asking) return;
            e.preventDefault();
            abortRef.current?.abort();
          }}
          disabled={busy === "save" || (!asking && !typed)}
          data-tip={t(asking ? "reader.stopAssistant" : "reader.sendTitle")}
          aria-label={asking ? t("reader.stopAssistant") : undefined}
          className={SEND_CLASS}
        >
          {asking ? <StopIcon size={11} /> : t("reader.send")}
        </button>
        <CardMore
          items={
            shown.noteId && !asking
              ? [
                  {
                    label: t("common.delete"),
                    tip: t("reader.deleteConversationTitle"),
                    track: "original-chat-delete",
                    icon: <TrashIcon size={13} />,
                    danger: true,
                    onSelect: deleteChat,
                  },
                ]
              : []
          }
          className={CARD_ACTION}
        />
      </form>
      {error && (
        <p role="alert" className={`${errorClassName} text-[12px] font-medium text-red-600`}>
          {error}
        </p>
      )}
    </>
  );
  const bounds = pending ? regionBounds(pending, aspect) : null;
  // The card is wider once it holds a conversation, and stays on the page.
  const cardWidth = Math.min(chat ? CHAT_WIDTH : ASK_WIDTH, pageW > 0 ? pageW * 0.96 : ASK_WIDTH);
  const cardHalf = pageW > 0 ? Math.min(50, (cardWidth / pageW) * 50 + 1) : 23;
  const cardLeft = bounds ? Math.max(cardHalf, Math.min(100 - cardHalf, (bounds.x1 + bounds.x2) / 2)) : 50;
  const cardTop = bounds ? Math.min(96, bounds.y2 + 1.5) : 50;
  const beside = chat !== null && dock === "side";
  const chatPlace: React.CSSProperties = beside
    ? { left: `calc(100% + ${SIDE_GAP}px)`, top: `${bounds ? Math.max(0, Math.min(92, bounds.y1)) : 0}%`, width: sideWidth }
    : { left: `${cardLeft}%`, top: `${cardTop}%`, width: cardWidth };
  const scaled = (points: Point[]): Point[] => points.map(([x, y]): Point => [x, y * sy]);
  const loop = { fill: "rgba(246, 160, 107, 0.1)", stroke: "var(--clay-400)", strokeWidth: 2, strokeLinejoin: "round" as const, vectorEffect: "non-scaling-stroke" as const };
  const haze = { fill: "none", stroke: "var(--clay-400)", strokeOpacity: 0.34, strokeWidth: STROKE_WIDTH, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const buttonClass =
    "rounded-full bg-clay px-3.5 py-1 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40";
  const quietButtonClass =
    "rounded-full px-3 py-1 text-xs font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

  return (
    <>
      <div
        ref={overlayRef}
        className="docs-original-layer"
        data-original-tool={current ?? undefined}
        data-painting={painting || undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => setDraw(null)}
        onPointerEnter={trackTip}
        onPointerLeave={() => setHover(false)}
        onClick={current === null ? (e) => openAt(percentAt(e) ?? undefined) : undefined}
      />
      {step && (
        <span ref={tipRef} className="docs-original-step" role="status" data-step={step}>
          {t(
            step === "start"
              ? "docsPage.originalHighlighterStart"
              : step === "move"
                ? "docsPage.originalHighlighterMove"
                : "docsPage.originalHighlighterStop",
          )}
        </span>
      )}
      <svg aria-hidden viewBox={`0 0 100 ${viewH}`} preserveAspectRatio="none" className="docs-original-marks">
        {marks.map((m) => {
          // A kept highlight paints in its color; the rest keep the clay glow.
          const hue = m.kind === "highlight" && m.color && m.color in HUE_DOT ? HUE_DOT[m.color as HighlightHue] : null;
          const region = m.region;
          if (region.kind === "stroke") {
            return (
              <g key={m.sourceId} data-source-id={m.sourceId} className="page-haze">
                {region.strokes.map((points, i) => (
                  <path key={i} d={strokePathD(scaled(points))} {...haze} stroke={hue ?? "var(--clay-400)"} strokeOpacity={hue ? 0.3 : 0.26} strokeWidth={region.width} />
                ))}
              </g>
            );
          }
          const shared = {
            "data-source-id": m.sourceId,
            ...loop,
            fill: hue ? `color-mix(in srgb, ${hue} 22%, transparent)` : "rgba(246, 160, 107, 0.07)",
            stroke: hue ?? "var(--clay-400)",
          };
          return region.kind === "ellipse" ? (
            <ellipse key={m.sourceId} cx={region.cx} cy={region.cy * sy} rx={region.rx} ry={region.ry * sy} {...shared} />
          ) : (
            <path key={m.sourceId} d={regionPathD(scaled(region.points))} {...shared} />
          );
        })}
        {/* The region the card is about, and the one under the pointer. */}
        <g className="page-haze" data-original-pending={pending || draw ? "" : undefined}>
          {pending?.kind === "stroke" && pending.strokes.map((points, i) => <path key={i} d={strokePathD(scaled(points))} {...haze} />)}
          {draw?.tool === "highlighter" && <path d={strokePathD(scaled(draw.points))} {...haze} />}
        </g>
        {/* Outside the haze's blur: a loop's line stays sharp. */}
        <g>
          {pending?.kind === "path" && <path d={regionPathD(scaled(pending.points))} {...loop} />}
          {draw?.tool === "lasso" && draw.points.length > 1 && <path d={strokePathD(scaled(draw.points))} {...loop} fill="none" />}
          {draw?.tool === "box" && (
            <rect
              x={Math.min(draw.from[0], draw.to[0])}
              y={Math.min(draw.from[1], draw.to[1]) * sy}
              width={Math.abs(draw.to[0] - draw.from[0])}
              height={Math.abs(draw.to[1] - draw.from[1]) * sy}
              {...loop}
            />
          )}
        </g>
      </svg>

      {pending && chat !== null && (
        <div
          ref={cardRef}
          data-selection-popover
          data-original-card
          data-original-chat
          data-original-dock={dock}
          className={`kind-card kind-card-flush absolute z-20 flex scroll-my-4 flex-col overflow-hidden rounded-[20px] border bg-card text-left shadow-float print:hidden ${
            beside ? "bubble-in" : "pop-in -translate-x-1/2"
          }`}
          style={{ ...chatPlace, "--kind": kind } as React.CSSProperties}
        >
          <div className="kind-card-head flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase" style={{ color: kind }}>
              <SparkleIcon size={12} />
              {t("reader.assistant")}
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              {chat.turns.length > 0 && (
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setViewIn(cardRef.current?.closest("[data-reader-root]")?.parentElement ?? null)}
                  data-track="original-chat-expand"
                  className={CARD_ACTION}
                  aria-label={t("reader.expandConversation")}
                  data-tip={t("reader.expandConversationTitle")}
                >
                  <ExpandIcon size={13} />
                </button>
              )}
              <button onClick={close} data-track="original-close" className={`${CARD_ACTION} text-xs`} aria-label={t("common.close")} data-tip={t("common.close")}>
                ✕
              </button>
            </span>
          </div>
          <div ref={turnsRef} className="relative flex max-h-[min(60vh,30rem)] min-h-0 flex-col gap-2 overflow-y-auto px-4 py-2">
            {turns(chat, false)}
          </div>
          {canEdit && chat.live === null && !viewIn && foot(chat, "flex items-end gap-1.5 px-3 pb-3", "px-3 pb-1.5")}
        </div>
      )}
      {/* The conversation read whole, over the pane (SPEC.md §21). */}
      {chat !== null &&
        viewIn &&
        createPortal(
          <ConversationView
            title={t("reader.assistant")}
            icon={<SparkleIcon size={12} />}
            messages={chat.turns}
            turns={turns(chat, true)}
            busy={asking}
            foot={canEdit && chat.live === null ? foot(chat, "flex items-end gap-1.5", "pt-1.5") : undefined}
            onClose={() => setViewIn(null)}
          />,
          viewIn,
        )}
      {pending && chat === null && (
        <div
          ref={cardRef}
          data-selection-popover
          data-original-card
          className="pop-in absolute z-20 -translate-x-1/2 scroll-mb-4 rounded-2xl bg-card p-3 text-left shadow-float print:hidden"
          style={{ left: `${cardLeft}%`, top: `${cardTop}%`, width: cardWidth }}
        >
          <div className="mb-2 flex items-center gap-1">
            <span className="mr-auto text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">{t("panes.circleAsk")}</span>
            {sectionId && (
              <button onClick={() => void addToNotes()} data-track="original-add-to-notes" disabled={busy !== null} className={quietButtonClass}>
                {t("panes.addToNotes")}
              </button>
            )}
            <button
              onClick={close}
              data-track="original-close"
              disabled={busy === "save"}
              aria-label={t("common.close")}
              data-tip={t("common.close")}
              className="rounded-full px-1.5 text-sand-500 hover:text-clay-800 disabled:opacity-40"
            >
              ✕
            </button>
          </div>
          <textarea
            autoFocus
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            {...ime.props}
            onKeyDown={(e) => {
              if (!ime.isSendEnter(e)) return;
              e.preventDefault();
              if (typed) void send(typed);
              else void explain();
            }}
            placeholder={t("panes.pageAskPlaceholder")}
            rows={2}
            className="field-sizing-content mb-2 max-h-40 min-h-[calc(2lh+1rem)] w-full resize-none rounded-xl bg-sand-100 px-3 py-2 text-[13px] outline-none placeholder:text-sand-500"
          />
          {error && <p className="mb-2 text-[12px] text-red-600">{error}</p>}
          <div className="flex items-center gap-1.5">
            <button onClick={() => void send(typed)} data-track="original-ask" disabled={busy !== null || !typed} className={buttonClass}>
              {t("panes.pageAsk")}
            </button>
            <button onClick={() => void explain()} data-track="original-explain" disabled={busy !== null} className={quietButtonClass}>
              {t("panes.pageExplain")}
            </button>
            <button onClick={() => void annotate({ comment: typed })} data-track="original-comment" disabled={busy !== null || !typed} className={quietButtonClass}>
              {t("panes.pageComment")}
            </button>
            <VoiceTypingButton track="original-voice-typing" />
            <span className="ml-auto flex items-center gap-1.5" data-tip={t("panes.pageHighlightTitle")}>
              {HIGHLIGHT_HUES.map((color) => (
                <button
                  key={color}
                  onClick={() => void annotate({ color, ...(typed ? { comment: typed } : {}) })}
                  data-track={`original-highlight:${color}`}
                  disabled={busy !== null}
                  aria-label={t(HUE_KEY[color])}
                  className="size-4 rounded-full transition-transform hover:scale-110 disabled:opacity-40"
                  style={{ background: HUE_DOT[color] }}
                />
              ))}
            </span>
          </div>
        </div>
      )}
    </>
  );
}
