"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useCollab } from "@/components/collab/collab-context";
import { BoltIcon, SparkleIcon, StopIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { Markdown } from "@/components/markdown";
import { AnswerFold } from "@/components/assistant/answer-fold";
import {
  IngestProgress,
  advanceIngestSteps,
  initialIngestSteps,
  type IngestStep,
} from "@/components/reader/ingest-progress";
import { runHeartbeat } from "@/lib/derive/heartbeat-client";
import { STITCH_TURN_MAX } from "@/lib/graph/stitch-limits";
import { useRouter } from "@/lib/held-router";
import { useImeGuard } from "@/lib/ime";
import type { GraphEdge, GraphEdgeLink, GraphNode, StitchDocument, StitchRemoval, StitchResult } from "@/lib/types";
import { api } from "@/lib/api";
import { AssistantSearchPanel, INTENT_LABEL, useAssistantSearch, type SearchRow } from "@/components/graph/assistant-search";
import { useIntent } from "@/components/graph/use-intent";
import { transcriptErrorKey } from "@/lib/video/types";
import { graphNavigate } from "@/components/graph/graph-history";
import { useConversationStamp } from "@/lib/graph/assistant-conversation";
import { linkGroups, type GraphStructure, type StructureKind } from "@/lib/graph/structure";
import { ruleStructure } from "@/lib/graph/structure-command";
import { newGraphUndoId, pushGraphUndo, requestShape, takeGraphUndo, undoIdOf, undoOnServer, useGraphUndoIds } from "@/lib/graph/undo";
import { VoiceTypingButton } from "@/components/voice/voice-typing-button";
import { ClearConversation } from "@/components/assistant/clear-conversation";
import { useChatDraft, useKeptChat, writeChatDraft, type KeptTurn } from "@/lib/kept-chat";
import { readOpenFlag, writeOpenFlag } from "@/lib/open-cards";

// Stitch (SPEC.md §22): the button at the bottom left of the graph, and,
// pressed, the chat box along the graph's bottom edge — a conversation
// with the assistant across the project's documents: the thread, then the
// documents the command reads, then the box the command is typed in. It
// answers in the chat box:
// a question, or what the documents say on a topic, every point with the
// block it rests on (a ¶ chip opens that document at the block). It makes
// links or a new page only when the command asks for one. The command
// reads the documents picked in the graph, or every document when none is
// picked: the box says which, lists the pick as chips, and Pick documents
// turns a node click into a pick. Links await Accept under Recommended
// links, and a written page opens from Generated content. Under every reply, what was read of each document: a
// video or audio document reads as its transcript, and a document with
// nothing to read says why (the transcript still being written, or failed
// with the stored reason). The conversation is kept for the account per
// project (lib/kept-chat.ts), so closing the graph, leaving the page, or a
// reload keeps it; Clear conversation removes it.
//
// On a page Stitch wrote (`page`), the same conversation stands at the top
// right of the page: it opens with the page the first time the page is
// read, asks how it did, and takes what the reader wants changed. A message
// there is about the open page; a change it asks for is the page written
// again as a new document, which opens in the page's place, and the page
// that was open stays as it is. It reads every other document of the
// project, and answers, links, and writes as it does in the graph.

// structure: the turn answered a command that changed the graph's structure
// (lib/graph/structure.ts); undoId names its step for Undo (lib/graph/undo.ts).
type TurnStructure = { kind: StructureKind; undoId: string; undone?: boolean };
type Turn = KeptTurn & { data?: { result?: StitchResult; structure?: TurnStructure } };

const STRUCTURE_LABEL = {
  tree: "panes.graphUndoTree",
  groups: "panes.graphUndoGroups",
  grid: "panes.graphUndoGrid",
} as const;

// The pick, per project for the browser tab: Escape, a closed graph, or a
// reload never throws away the documents picked for a command (the command
// itself is a chat draft, lib/kept-chat.ts). Session storage, with the memory
// as the fallback when the store is blocked.
const picks = new Map<string, string[]>();
const pickKey = (notebookId: string) => `unitos-stitch-pick-${notebookId}`;

export function readStitchPick(notebookId: string): Set<string> {
  try {
    const stored = sessionStorage.getItem(pickKey(notebookId));
    if (stored !== null) {
      const ids: unknown = JSON.parse(stored);
      if (Array.isArray(ids)) return new Set(ids.filter((id): id is string => typeof id === "string"));
    }
  } catch {
    // Blocked store or a bad value: the memory's copy.
  }
  return new Set(picks.get(notebookId) ?? []);
}

export function writeStitchPick(notebookId: string, ids: Set<string>) {
  picks.set(notebookId, [...ids]);
  try {
    if (ids.size > 0) sessionStorage.setItem(pickKey(notebookId), JSON.stringify([...ids]));
    else sessionStorage.removeItem(pickKey(notebookId));
  } catch {
    // Blocked store: the memory keeps it for this tab.
  }
}

// The first two are answered in the box; the third asks for links and the
// fourth for a page, in so many words; the last two change the graph's
// structure.
const SUGGESTIONS = [
  "stitch.stitchSuggestGather",
  "stitch.stitchSuggestContradict",
  "stitch.stitchSuggestConnect",
  "stitch.stitchSuggestSynthesis",
  "stitch.stitchSuggestRemove",
  "stitch.stitchSuggestTree",
  "stitch.stitchSuggestGroups",
] as const;

const RESUMED_STEPS = initialIngestSteps("stitch");
const NO_EDGES: GraphEdge[] = [];

// The running command's progress card (SPEC.md §6): the stages the route
// sends, and when it started. Kept per project outside the box,
// as the conversation is (lib/kept-chat.ts): a run goes on while the graph
// is closed, and the box that opens again shows the step it is on.
type StitchRun = { steps: IngestStep[]; startedAt: number };
const runs = new Map<string, StitchRun>();
const runListeners = new Set<() => void>();
function watchRuns(listener: () => void) {
  runListeners.add(listener);
  return () => {
    runListeners.delete(listener);
  };
}
function setRun(notebookId: string, run: StitchRun | null) {
  if (run) runs.set(notebookId, run);
  else runs.delete(notebookId);
  for (const listener of runListeners) listener();
}

/** A run that starts now. */
function startedRun(): StitchRun {
  return { steps: initialIngestSteps("stitch"), startedAt: Date.now() };
}

export function StitchBox({
  notebookId,
  nodes,
  selectedIds,
  picking,
  onPickingChange,
  onUnpick,
  onClearPick,
  onOpenDocument,
  page,
  top,
  edges,
  onShowDocument,
  onShowLink,
}: {
  notebookId: string;
  nodes: GraphNode[];
  // The graph's links, for the search panel and for a link the assistant
  // proposes to remove; unset on a page.
  edges?: GraphEdge[];
  // A search row opens a document's links panel, or a link in its pair's.
  onShowDocument?: (documentId: string) => void;
  onShowLink?: (link: GraphEdgeLink) => void;
  // The documents picked in the graph; empty = every document.
  selectedIds: Set<string>;
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
  onUnpick: (documentId: string) => void;
  onClearPick: () => void;
  onOpenDocument: () => void;
  // The generated document the box stands on; unset in the graph.
  page?: { id: string };
  // On a page in the page editor: the px from the pane's top to under the
  // editor's header (under-docs-header.ts); null elsewhere.
  top?: number | null;
}) {
  const under = page && typeof top === "number" ? { top, maxHeight: `min(calc(100% - ${top + 16}px), 560px)` } : undefined;
  const t = useT();
  const router = useRouter();
  const ime = useImeGuard();
  const { canEdit } = useCollab();
  const kept = useKeptChat<Turn>(notebookId, "stitch");
  const { turns, setTurns } = kept;
  const running = kept.busy;
  const draftKey = `stitch:${notebookId}`;
  const [command, setCommandState] = useState("");
  useChatDraft(draftKey, setCommandState);
  // In the graph, a conversation in progress (lib/graph/assistant-conversation.ts):
  // the turns stand over the box and the box takes a reply, for an hour after
  // the reader last typed or sent. ✕ ends it, and the mark opens it again.
  const stamp = useConversationStamp(notebookId);
  function setCommand(text: string) {
    setCommandState(text);
    writeChatDraft(draftKey, text);
    // Words typed in a conversation keep it going; words typed in the
    // search box are a search and start none.
    if (!page && stamp.active && text.trim()) stamp.touch();
  }
  const [error, setError] = useState<string | null>(null);
  const progress = useSyncExternalStore(
    watchRuns,
    () => runs.get(notebookId) ?? null,
    () => null,
  );
  const setProgress = (next: StitchRun | null | ((was: StitchRun | null) => StitchRun | null)) =>
    setRun(notebookId, typeof next === "function" ? next(runs.get(notebookId) ?? null) : next);
  const [open, setOpen] = useState(false);
  // A page Stitch wrote opens with its box open, once per page for the tab:
  // closed, it stays closed while the reader reads.
  const pageId = page?.id;
  useEffect(() => {
    if (!pageId) return;
    const key = `unitos-stitch-page-${pageId}`;
    // After the page's first paint: the box opens over a page that is drawn.
    const frame = requestAnimationFrame(() => {
      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
      } catch {
        // Blocked store: the box opens with the page every time.
      }
      setOpen(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [pageId]);
  // On a page, the box opens small: the question and the box to answer in.
  // The conversation so far shows once the reader sends a message or presses
  // its count.
  const [threadShown, setThreadShown] = useState(!page);
  // The box across a full page load (lib/open-cards.ts): open with its
  // conversation, it opens again so, on the graph and on a page.
  const openKey = `stitch:${notebookId}:${pageId ?? ""}`;
  const openLoadedRef = useRef<string | null>(null);
  useEffect(() => {
    // The graph's box opens by the conversation's stamp, not by this flag.
    if (!pageId) return;
    if (openLoadedRef.current !== openKey) {
      openLoadedRef.current = openKey;
      if (readOpenFlag(openKey)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the kept box lives in sessionStorage
        setOpen(true);
        setThreadShown(true);
      }
      return;
    }
    writeOpenFlag(openKey, open);
  }, [openKey, open, pageId]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // The newest turn stays in view.
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [turns.length, running, open, threadShown, stamp.active]);

  // Pressed open, the chat box takes the keys: the command is typed at once.
  // On a page the reader came to read, the keys stay with the page.
  // The search panel (assistant-search.tsx): in the graph, what is typed is
  // matched against the project before it is sent.
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const search = useAssistantSearch(notebookId, page ? "" : command, nodes, edges ?? NO_EDGES);
  const conversation = !page && (stamp.active || running) && (turns.length > 0 || running);
  // A conversation's box takes a reply: the words typed are not a search.
  const searching = !page && focused && !conversation && search.words.length > 0;
  const rowCount = search.rows.length + (canEdit ? 1 : 0);
  // The intent of the words typed, Ask or Task (lib/graph/intent.ts): the
  // search panel's first row and the Send button read it while the reader
  // types. A short yes is read with the assistant's last reply.
  const lastReply = turns.findLast((turn) => turn.role === "assistant" && turn.content.trim())?.content ?? "";
  const intent = useIntent(notebookId, page ? "" : command, lastReply, canEdit && !page && !running);

  function openRow(row: SearchRow) {
    inputRef.current?.blur();
    if (row.kind === "document") onShowDocument?.(row.node.id);
    else if (row.kind === "link") onShowLink?.(row.link);
    else {
      graphNavigate(router, `/n/${notebookId}?doc=${row.hit.documentId}&block=${row.hit.blockId}`);
      onOpenDocument();
    }
  }

  // Remove on a link the assistant proposed to remove: the link's own
  // delete (a LINK_REMOVE in the history). Keep leaves it. The answer is
  // kept with the conversation.
  const [removalBusy, setRemovalBusy] = useState<string | null>(null);
  async function answerRemoval(turnIndex: number, id: string, state: "removed" | "kept") {
    if (removalBusy) return;
    setError(null);
    if (state === "removed") {
      setRemovalBusy(id);
      try {
        const undoId = undoIdOf(await api(`/api/links/${id}`, "DELETE"));
        router.refresh();
        // Undo puts the link back and its row asks again.
        if (undoId) {
          pushGraphUndo(notebookId, {
            label: t("panes.graphUndoRemoved"),
            run: async () => {
              await undoOnServer([undoId]);
              setRemovalState(turnIndex, id, undefined);
              router.refresh();
            },
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t("common.requestFailed"));
        setRemovalBusy(null);
        return;
      }
      setRemovalBusy(null);
    }
    setRemovalState(turnIndex, id, state);
  }
  function setRemovalState(turnIndex: number, id: string, state: "removed" | "kept" | undefined) {
    setTurns((prev) =>
      prev.map((turn, i) => {
        const result = turn.data?.result;
        if (i !== turnIndex || !result?.removals) return turn;
        return {
          ...turn,
          data: { ...turn.data, result: { ...result, removals: result.removals.map((r) => (r.id === id ? { ...r, state } : r)) } },
        };
      }),
    );
  }

  // ── Undo of what a command did (lib/graph/undo.ts) ──────────────────────
  // The steps the graph holds: a turn offers its own Undo while its step is there.
  const undoIds = useGraphUndoIds(notebookId);
  const hasStep = (id: string) => undoIds.split(" ").includes(id);
  function markResult(match: (result: StitchResult) => boolean, change: Partial<StitchResult>) {
    setTurns((prev) =>
      prev.map((turn) => {
        const result = turn.data?.result;
        return result && match(result) ? { ...turn, data: { ...turn.data, result: { ...result, ...change } } } : turn;
      }),
    );
  }
  /** The recommended links a command made are taken back (POST /api/undo). */
  async function undoMade(undoId: string) {
    await undoOnServer([undoId]);
    markResult((r) => r.undoId === undoId, { undone: true });
    router.refresh();
  }
  /** The page a command wrote is removed, as its ✕ in Generated content
      removes it: the same question first, the same delete. */
  const pageStep = (documentId: string) => `page:${documentId}`;
  async function undoPage(documentId: string) {
    if (!confirm(t("stitch.confirmDeleteGenerated"))) {
      pushGraphUndo(notebookId, { id: pageStep(documentId), label: t("panes.graphUndoPage"), run: () => undoPage(documentId) });
      return;
    }
    await api(`/api/documents/${documentId}`, "DELETE");
    markResult((r) => r.document?.id === documentId, { document: null });
    router.refresh();
  }
  /** Undo on a turn's own row: its step leaves the pill and runs. */
  async function undoStep(id: string, run: () => void | Promise<void>) {
    setError(null);
    takeGraphUndo(notebookId, id);
    try {
      await run();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  // A command that changes the graph's structure (SPEC.md §22): the canvas
  // lays it out and slides to it, and the turn says what the graph is now.
  function applyStructure(asked: GraphStructure) {
    // "Group these" with no model: the groups the links make. One picked
    // document is the root of a tree that names none.
    const structure: GraphStructure =
      asked.kind === "groups" && asked.groups.length === 0
        ? { kind: "groups", groups: linkGroups(nodes, edges ?? NO_EDGES) }
        : asked.kind === "tree" && asked.rootId === null && selectedIds.size === 1
          ? { kind: "tree", rootId: [...selectedIds][0] }
          : asked;
    if (structure.kind === "groups" && structure.groups.length === 0) {
      setTurns((prev) => [...prev, { role: "assistant", content: t("stitch.structureNoGroups") }]);
      return;
    }
    const undoId = newGraphUndoId();
    requestShape(notebookId, { type: "structure", structure, label: t(STRUCTURE_LABEL[structure.kind]), undoId });
    const content =
      structure.kind === "groups"
        ? t("stitch.structureGroups", { n: structure.groups.length })
        : t(structure.kind === "tree" ? "stitch.structureTree" : "stitch.structureGrid");
    setTurns((prev) => [...prev, { role: "assistant", content, data: { structure: { kind: structure.kind, undoId } } }]);
    // The result is the graph itself: the conversation folds so nothing
    // covers it. The Undo pill says what changed; the mark opens the turns.
    stamp.end();
  }
  function markStructureUndone(undoId: string) {
    setTurns((prev) =>
      prev.map((turn) =>
        turn.data?.structure?.undoId === undoId
          ? { ...turn, data: { ...turn.data, structure: { ...turn.data.structure, undone: true } } }
          : turn,
      ),
    );
  }
  // A link removed elsewhere (the links panel) reads as removed here too.
  const linkIds = edges ? new Set(edges.flatMap((e) => e.links.map((l) => l.id))) : null;

  const stop = kept.stop;

  async function send() {
    const text = command.trim();
    if (!text || running) return;
    setError(null);
    setThreadShown(true);
    setOpen(true);
    if (!page) stamp.touch();
    setCommand("");
    onPickingChange(false);
    // A turn with no text (an answer that was only links or a page) has
    // nothing for the model to read, and the route refuses an empty one.
    const history = turns
      .filter((turn) => turn.content.trim())
      .slice(-20)
      .map((turn) => ({ role: turn.role, content: turn.content.slice(0, STITCH_TURN_MAX) }));
    setTurns((prev) => [...prev, { role: "user", content: text }]);
    // The words are about the graph's structure (lib/graph/structure-command.ts).
    // A plain command ("show this as a tree") runs at once, with no model.
    const rule = !page && edges ? ruleStructure(text) : null;
    if (rule?.plain && rule.kind) {
      applyStructure(rule.kind === "groups" ? { kind: "groups", groups: [] } : rule.kind === "tree" ? { kind: "tree", rootId: null } : { kind: "grid" });
      return;
    }
    const controller = kept.begin();
    setProgress(startedRun());
    try {
      if (rule) {
        // The command says more ("group by topic"): the cheapest model reads
        // it with the documents' titles. It answers a structure, or "none":
        // the command is the assistant's. With no answer, the rules' reading.
        let asked: GraphStructure | "none" | null = null;
        try {
          asked = (
            await api<{ structure: GraphStructure | "none" | null }>(`/api/notebooks/${notebookId}/structure`, "POST", { command: text })
          ).structure;
        } catch {
          asked = null;
        }
        if (controller.signal.aborted) return;
        const structure: GraphStructure | null =
          asked && asked !== "none"
            ? asked
            : asked === null && rule.kind
              ? rule.kind === "groups"
                ? { kind: "groups", groups: [] }
                : rule.kind === "tree"
                  ? { kind: "tree", rootId: null }
                  : { kind: "grid" }
              : null;
        if (structure) {
          applyStructure(structure);
          return;
        }
      }
      const result = await runHeartbeat<StitchResult>(
        `/api/notebooks/${notebookId}/stitch`,
        {
          command: text,
          history,
          progress: true,
          ...(selectedIds.size > 0 ? { documentIds: [...selectedIds] } : {}),
          ...(pageId ? { pageId } : {}),
        },
        controller.signal,
        (stage) => setProgress((p) => (p ? { ...p, steps: advanceIngestSteps(p.steps, stage) } : p)),
      );
      setTurns((prev) => [...prev, { role: "assistant", content: result.reply, data: { result } }]);
      // The hour counts from the answer the reader waited for.
      if (!page) stamp.touch();
      // The graph's new curves and the generated list arrive with a refresh.
      if (result.linkCount > 0 || result.document) router.refresh();
      // What the command made leaves a step for Undo (lib/graph/undo.ts).
      if (!page && result.document) {
        const documentId = result.document.id;
        pushGraphUndo(notebookId, { id: pageStep(documentId), label: t("panes.graphUndoPage"), run: () => undoPage(documentId) });
      }
      if (!page && result.undoId) {
        const undoId = result.undoId;
        pushGraphUndo(notebookId, {
          id: undoId,
          label: t(result.linkCount === 1 ? "panes.graphUndoMade1" : "panes.graphUndoMadeN", { n: result.linkCount }),
          run: () => undoMade(undoId),
        });
      }
      // The page written again opens in the place of the page it answers.
      if (pageId && result.document) graphNavigate(router, `/n/${notebookId}?doc=${result.document.id}`);
    } catch (err) {
      // Stopped: the command stays in the thread and nothing more is stored.
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : t("common.requestFailed"));
      }
    } finally {
      kept.end(controller);
      setProgress(null);
    }
  }

  function suggest(key: (typeof SUGGESTIONS)[number]) {
    setCommand(t(key));
    inputRef.current?.focus();
  }

  function openDocument(documentId: string) {
    graphNavigate(router, `/n/${notebookId}?doc=${documentId}`);
    onOpenDocument();
  }

  // A ¶ chip in a reply cites a block of one of the documents read, which
  // is seldom the document open under the graph. A press on it opens that
  // document at the block (?block=, the reader's jump), in place of the
  // reader's own answer to the chip, which only looks in the open document.
  // A reply kept before replies carried their documents has no entry: its
  // chips go to the reader as before.
  const turnsRef = useRef(turns);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const openRef = useRef(onOpenDocument);
  useEffect(() => {
    openRef.current = onOpenDocument;
  }, [onOpenDocument]);
  useEffect(() => {
    const onChip = (e: Event) => {
      const blockId = (e as CustomEvent<{ blockId?: string }>).detail?.blockId;
      if (!blockId) return;
      let documentId: string | undefined;
      for (const turn of turnsRef.current) documentId ??= turn.data?.result?.cited?.[blockId];
      if (!documentId) return;
      e.stopImmediatePropagation();
      graphNavigate(router, `/n/${notebookId}?doc=${documentId}&block=${blockId}`);
      openRef.current();
    };
    // Capture: before the reader's listener on the same window.
    window.addEventListener("dissect:flash-block", onChip, true);
    return () => window.removeEventListener("dissect:flash-block", onChip, true);
  }, [notebookId, router]);

  const picked = nodes.filter((n) => selectedIds.has(n.id));

  const thread = (threadShown ? turns : []).map((turn, i) =>
    turn.role === "user" ? (
      <p key={i} className="ml-auto max-w-[85%] rounded-2xl bg-sand-100 px-4 py-2 text-[14px] whitespace-pre-wrap text-sand-800">
        {turn.content}
      </p>
    ) : (
      <div key={i} className="flex max-w-[92%] flex-col gap-1.5 text-[14px] text-sand-800">
        {turn.content && (
          <AnswerFold key={turn.content.slice(0, 40)}>
            <Markdown>{turn.content}</Markdown>
          </AnswerFold>
        )}
        {turn.data?.structure && (turn.data.structure.undone || hasStep(turn.data.structure.undoId)) && (
          <TurnUndo
            undone={turn.data.structure.undone === true}
            track="stitch-undo-structure"
            onUndo={() => {
              const id = turn.data!.structure!.undoId;
              const step = takeGraphUndo(notebookId, id);
              if (!step) return;
              void step.run();
              markStructureUndone(id);
            }}
          />
        )}
        {turn.data?.result && (
          <ResultLine
            result={turn.data.result}
            onOpen={openDocument}
            linkIds={linkIds}
            canEdit={canEdit}
            busyId={removalBusy}
            onRemoval={(id, state) => void answerRemoval(i, id, state)}
            onUndoLinks={canEdit ? (undoId) => void undoStep(undoId, () => undoMade(undoId)) : undefined}
            onUndoPage={
              canEdit ? (documentId) => void undoStep(pageStep(documentId), () => undoPage(documentId)) : undefined
            }
          />
        )}
      </div>
    ),
  );

  // In the graph: the assistant's box floats at the foot of the canvas, a
  // search box and a chat box in one. Over it stands one panel at a time:
  // the search panel while words are typed, else the conversation when it is
  // open, else, for a box with the keys and no conversation yet, the
  // commands to start from.
  if (!page) {
    const starting = focused && !searching && !conversation && canEdit && turns.length === 0 && !command.trim();
    const pickButton = (
      <button
        type="button"
        onClick={() => onPickingChange(!picking)}
        data-track="stitch-pick"
        aria-pressed={picking}
        className={`rounded-full px-2.5 py-0.5 text-[12px] hover:bg-clay-100 hover:text-clay-800 ${
          picking ? "bg-clay text-clay-fg hover:bg-clay-600 hover:text-clay-fg" : "bg-sand-100 text-sand-600"
        }`}
      >
        {t(picking ? "stitch.stitchPickDone" : "stitch.stitchPick")}
      </button>
    );
    return (
      <div
        data-track-surface="sidebar"
        role="region"
        aria-label={t("stitch.stitch")}
        className="pointer-events-none absolute inset-x-4 bottom-4 z-20 mx-auto flex max-w-[720px] flex-col gap-2 md:inset-x-16 print:hidden [&>*]:pointer-events-auto"
      >
        {searching && (
          <AssistantSearchPanel
            query={command}
            words={search.words}
            rows={search.rows}
            active={Math.min(active, Math.max(0, rowCount - 1))}
            onActive={setActive}
            canAsk={canEdit}
            intent={intent}
            onAsk={() => void send()}
            onOpen={openRow}
          />
        )}
        {conversation && (
          <div className="menu-in flex max-h-[min(56vh,480px)] flex-col rounded-[24px] bg-card shadow-float">
            <div className="flex items-center gap-2 px-5 pt-3">
              <SparkleIcon size={15} className="shrink-0 text-clay" />
              <span className="font-display text-[16px]">{t("stitch.stitch")}</span>
              <span className="mr-auto" />
              {canEdit && pickButton}
              {turns.length > 0 && !running && <ClearConversation onClear={kept.clear} track="stitch-clear" />}
              <button
                type="button"
                onClick={() => {
                  stamp.end();
                  onPickingChange(false);
                }}
                data-track="stitch-collapse"
                aria-label={t("stitch.stitchCollapse")}
                data-tip={t("stitch.stitchCollapse")}
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-700"
              >
                ✕
              </button>
            </div>
            <div ref={bodyRef} className="flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pt-3 pb-4">
              {thread}
              {running && (
                <div className="shrink-0 px-3 pt-1 pb-2">
                  <IngestProgress inline fileLabel="" steps={progress?.steps ?? RESUMED_STEPS} startedAt={progress?.startedAt} />
                </div>
              )}
            </div>
          </div>
        )}
        {starting && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            className="menu-in flex flex-wrap items-center gap-1.5 rounded-[24px] bg-card px-4 py-3 shadow-float"
          >
            {SUGGESTIONS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => suggest(key)}
                data-track={`stitch-suggest:${key.replace("stitch.stitchSuggest", "").toLowerCase()}`}
                className="rounded-full bg-sand-100 px-3 py-1 text-[12px] text-sand-700 hover:bg-clay-100 hover:text-clay-800"
              >
                {t(key)}
              </button>
            ))}
            {pickButton}
          </div>
        )}
        {error && <p className="rounded-full bg-card px-4 py-1.5 text-xs text-red-500 shadow-float">{error}</p>}
        {/* The pick: the documents the assistant reads. No pick reads every document. */}
        {canEdit && (picked.length > 0 || picking) && (
          <div className="flex flex-wrap items-center gap-1.5 self-start rounded-[18px] bg-card px-3 py-1.5 text-[12px] text-sand-600 shadow-float">
            <span className="font-semibold text-sand-700">
              {picked.length === 0
                ? t("stitch.stitchScopeAll", { n: nodes.length })
                : picked.length === 1
                  ? t("stitch.stitchScopePickedOne")
                  : t("stitch.stitchScopePicked", { n: picked.length })}
            </span>
            {picked.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => onUnpick(n.id)}
                data-track="stitch-unpick"
                data-tip={t("stitch.stitchUnpick", { title: n.title })}
                className="flex max-w-[200px] items-center gap-1 rounded-full bg-clay-100 px-2.5 py-0.5 text-clay-800 hover:bg-clay-200"
              >
                <span className="truncate">{n.title}</span>
                <span aria-hidden>✕</span>
              </button>
            ))}
            {picking && pickButton}
            {picked.length > 0 && (
              <button
                type="button"
                onClick={onClearPick}
                data-track="stitch-pick-clear"
                className="rounded-full px-2 py-0.5 text-sand-500 hover:bg-clay-100 hover:text-clay-800"
              >
                {t("stitch.stitchPickClear")}
              </button>
            )}
          </div>
        )}
        <form
          data-assistant-box
          className="flex items-end gap-2 rounded-[30px] bg-card p-2 shadow-float"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (turns.length === 0 && !running) inputRef.current?.focus();
              else if (stamp.active) stamp.end();
              else stamp.touch();
            }}
            data-track="stitch-expand"
            aria-expanded={conversation}
            aria-label={t("stitch.stitchThread")}
            data-tip={turns.length > 0 ? t("stitch.stitchThread") : undefined}
            className="relative flex size-[46px] shrink-0 items-center justify-center rounded-full text-clay hover:bg-clay-100"
          >
            <SparkleIcon size={19} />
            {turns.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 rounded-full bg-clay px-1.5 text-[10px] font-semibold tabular-nums text-clay-fg">
                {turns.length}
              </span>
            )}
          </button>
          <textarea
            ref={inputRef}
            // Empty, the box takes a collaborator's change (use-sync.ts).
            data-refresh-when-empty
            value={command}
            onChange={(e) => {
              setCommand(e.target.value);
              setActive(0);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            {...ime.props}
            onKeyDown={(e) => {
              if (searching && (e.key === "ArrowDown" || e.key === "ArrowUp") && rowCount > 0) {
                e.preventDefault();
                setActive((at) => (Math.min(at, rowCount - 1) + (e.key === "ArrowDown" ? 1 : rowCount - 1)) % rowCount);
                return;
              }
              if (!ime.isSendEnter(e)) return;
              e.preventDefault();
              // Enter on a match the arrow keys chose opens it; else it asks.
              const row = searching ? search.rows[Math.min(active, rowCount - 1) - (canEdit ? 1 : 0)] : undefined;
              if (row) openRow(row);
              else if (canEdit) void send();
            }}
            placeholder={t(!canEdit ? "stitch.search" : conversation ? "stitch.stitchFollowUp" : "stitch.stitchPlaceholder")}
            rows={1}
            aria-label={t("stitch.stitch")}
            // The box itself is the frame: no ring inside it.
            style={{ outline: "none" }}
            className="field-sizing-content max-h-40 min-h-[46px] flex-1 resize-none bg-transparent px-1 py-3 text-[15px] placeholder:text-sand-500"
          />
          <VoiceTypingButton field={inputRef} track="stitch-voice-typing" className="size-[46px]" size={17} />
          {canEdit &&
            (running ? (
              <button
                type="button"
                onClick={stop}
                data-track="stitch-stop"
                className="flex h-[46px] items-center gap-1.5 rounded-full bg-sand-100 px-5 text-[13px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
              >
                <StopIcon size={12} />
                {t("stitch.stitchStop")}
              </button>
            ) : (
              <button
                type="submit"
                data-track="stitch-send"
                disabled={!command.trim()}
                data-intent={command.trim() ? intent : undefined}
                data-tip={t("reader.sendTitle")}
                // One width for every word the button reads, so the box does
                // not move when the intent changes.
                className="flex h-[46px] w-[92px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-clay text-[13px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
              >
                {command.trim() && intent === "task" && <BoltIcon size={13} />}
                {command.trim() ? t(INTENT_LABEL[intent]) : t("stitch.stitchSend")}
              </button>
            ))}
        </form>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        data-track="stitch-expand"
        aria-label={t("stitch.stitchExpand")}
        data-tip={t("stitch.stitchTitle")}
        style={under ? { top: under.top } : undefined}
        className={
          page
            ? "absolute top-[64px] right-4 z-20 flex items-center gap-2 rounded-full bg-card px-4 py-2.5 text-[14px] font-semibold text-sand-800 shadow-float hover:bg-clay-100 hover:text-clay-800 max-md:hidden print:hidden"
            : "absolute bottom-4 left-4 z-20 flex items-center gap-2.5 rounded-[22px] bg-card px-6 py-4 text-[17px] font-semibold text-sand-800 shadow-float hover:bg-clay-100 hover:text-clay-800 print:hidden"
        }
      >
        <SparkleIcon size={page ? 15 : 19} className="text-clay" />
        {t("stitch.stitch")}
        {!page && turns.length > 0 && (
          <span className="rounded-full bg-sand-100 px-2 text-[12px] tabular-nums text-sand-700">{turns.length}</span>
        )}
      </button>
    );
  }

  return (
    <div
      data-track-surface="sidebar"
      style={under}
      className={
        page
          ? "menu-in absolute top-[64px] right-4 z-20 flex max-h-[min(calc(100%-80px),560px)] w-[400px] max-w-[calc(100%-32px)] flex-col rounded-[26px] bg-card shadow-float max-md:hidden print:hidden"
          : "menu-in absolute inset-x-4 bottom-4 z-20 mx-auto flex max-h-[min(calc(100%-32px),560px)] max-w-[760px] flex-col rounded-[26px] bg-card shadow-float md:inset-x-16 print:hidden"
      }
      role="region"
      aria-label={t("stitch.stitch")}
    >
      <div className="flex items-center gap-2 px-5 pt-3.5">
        <SparkleIcon size={15} className="shrink-0 text-clay" />
        <span className="font-display text-[16px]">{t("stitch.stitch")}</span>
        {page && turns.length > 0 && (
          <button
            onClick={() => setThreadShown((shown) => !shown)}
            data-track="stitch-thread"
            aria-pressed={threadShown}
            aria-label={t("stitch.stitchThread")}
            data-tip={t("stitch.stitchThread")}
            className={`rounded-full px-2 text-[12px] tabular-nums hover:bg-clay-100 hover:text-clay-800 ${threadShown ? "bg-clay-100 text-clay-800" : "bg-sand-100 text-sand-700"}`}
          >
            {turns.length}
          </button>
        )}
        <span className="mr-auto" />
        {turns.length > 0 && !running && threadShown && <ClearConversation onClear={kept.clear} track="stitch-clear" />}
        <button
          onClick={() => {
            setOpen(false);
            onPickingChange(false);
          }}
          data-track="stitch-collapse"
          aria-label={t("stitch.stitchCollapse")}
          data-tip={t("stitch.stitchCollapse")}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-700"
        >
          ✕
        </button>
      </div>

      {(turns.length > 0 || page) && (
        <div ref={bodyRef} className="flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pt-3">
          {(threadShown ? turns : []).map((turn, i) =>
            turn.role === "user" ? (
              <p key={i} className="ml-auto max-w-[85%] rounded-2xl bg-sand-100 px-4 py-2 text-[14px] whitespace-pre-wrap text-sand-800">
                {turn.content}
              </p>
            ) : (
              <div key={i} className="flex max-w-[92%] flex-col gap-1.5 text-[14px] text-sand-800">
                {turn.content && (
          <AnswerFold key={turn.content.slice(0, 40)}>
            <Markdown>{turn.content}</Markdown>
          </AnswerFold>
        )}
                {turn.data?.result && (
                  <ResultLine
                    result={turn.data.result}
                    onOpen={openDocument}
                    linkIds={linkIds}
                    canEdit={canEdit}
                    busyId={removalBusy}
                    onRemoval={(id, state) => void answerRemoval(i, id, state)}
                  />
                )}
              </div>
            ),
          )}
          {/* On its page, Stitch asks for the reader's word on the page. */}
          {page && !running && canEdit && <p className="text-[14px] font-semibold text-sand-800">{t("stitch.stitchPageAsk")}</p>}
          {running && (
            // Room around the card for its shadow; Stop is in the form below.
            <div className="shrink-0 px-3 pt-1 pb-6">
              <IngestProgress
                inline
                fileLabel=""
                steps={progress?.steps ?? RESUMED_STEPS}
                startedAt={progress?.startedAt}
              />
            </div>
          )}
        </div>
      )}

      {turns.length === 0 && canEdit && !page && (
        <div className="flex flex-wrap gap-1.5 px-5 pt-3">
          {SUGGESTIONS.map((key) => (
            <button
              key={key}
              onClick={() => suggest(key)}
              data-track={`stitch-suggest:${key.replace("stitch.stitchSuggest", "").toLowerCase()}`}
              className="rounded-full bg-sand-100 px-3 py-1 text-[12px] text-sand-700 hover:bg-clay-100 hover:text-clay-800"
            >
              {t(key)}
            </button>
          ))}
        </div>
      )}

      {error && <p className="px-5 pt-2 text-xs text-red-500">{error}</p>}

      {/* The scope: which documents the command reads. */}
      {canEdit && !page && (
        <div className="flex flex-wrap items-center gap-1.5 px-5 pt-3 text-[12px] text-sand-600">
          <span className="font-semibold text-sand-700">
            {picked.length === 0
              ? t("stitch.stitchScopeAll", { n: nodes.length })
              : picked.length === 1
                ? t("stitch.stitchScopePickedOne")
                : t("stitch.stitchScopePicked", { n: picked.length })}
          </span>
          {picked.map((n) => (
            <button
              key={n.id}
              onClick={() => onUnpick(n.id)}
              data-track="stitch-unpick"
              data-tip={t("stitch.stitchUnpick", { title: n.title })}
              className="flex max-w-[200px] items-center gap-1 rounded-full bg-clay-100 px-2.5 py-0.5 text-clay-800 hover:bg-clay-200"
            >
              <span className="truncate">{n.title}</span>
              <span aria-hidden>✕</span>
            </button>
          ))}
          <button
            onClick={() => onPickingChange(!picking)}
            data-track="stitch-pick"
            aria-pressed={picking}
            data-tip={t("stitch.stitchPickTitle")}
            className={`rounded-full px-2.5 py-0.5 hover:bg-clay-100 hover:text-clay-800 ${
              picking ? "bg-clay text-clay-fg hover:bg-clay-600 hover:text-clay-fg" : "bg-sand-100"
            }`}
          >
            {t(picking ? "stitch.stitchPickDone" : "stitch.stitchPick")}
          </button>
          {picked.length > 0 && (
            <button
              onClick={onClearPick}
              data-track="stitch-pick-clear"
              data-tip={t("stitch.stitchPickClearTitle")}
              className="rounded-full px-2 py-0.5 text-sand-500 hover:bg-clay-100 hover:text-clay-800"
            >
              {t("stitch.stitchPickClear")}
            </button>
          )}
        </div>
      )}


      {canEdit ? (
        <form
          className="flex items-end gap-2 p-3 pt-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={inputRef}
            // Empty, the box takes a collaborator's change (use-sync.ts).
            data-refresh-when-empty
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            {...ime.props}
            onKeyDown={(e) => {
              if (!ime.isSendEnter(e)) return;
              e.preventDefault();
              void send();
            }}
            placeholder={t(page ? "stitch.stitchPagePlaceholder" : "stitch.stitchPlaceholder")}
            rows={1}
            aria-label={t("stitch.stitch")}
            className="field-sizing-content max-h-40 min-h-[46px] flex-1 resize-none rounded-[20px] bg-sand-100 px-4 py-3 text-[15px] outline-none placeholder:text-sand-500"
          />
          <VoiceTypingButton field={inputRef} track="stitch-voice-typing" className="size-[46px]" size={17} />
          {running ? (
            <button
              type="button"
              onClick={stop}
              data-track="stitch-stop"
              className="flex h-[46px] items-center gap-1.5 rounded-full bg-sand-100 px-5 text-[13px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
            >
              <StopIcon size={12} />
              {t("stitch.stitchStop")}
            </button>
          ) : (
            <button
              type="submit"
              data-track="stitch-send"
              disabled={!command.trim()}
              data-tip={t("reader.sendTitle")}
              className="h-[46px] rounded-full bg-clay px-6 text-[13px] font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
            >
              {t("stitch.stitchSend")}
            </button>
          )}
        </form>
      ) : (
        <p className="px-5 py-3 text-xs text-sand-500">{t("stitch.stitchViewer")}</p>
      )}
    </div>
  );
}

// What one command stored — the links proposed, the page written, or
// nothing — and what was read of each document.
function ResultLine({
  result,
  onOpen,
  linkIds,
  canEdit,
  busyId,
  onRemoval,
  onUndoLinks,
  onUndoPage,
}: {
  result: StitchResult;
  onOpen: (id: string) => void;
  /** The links the graph holds; null where the box does not know them. */
  linkIds: Set<string> | null;
  canEdit: boolean;
  busyId: string | null;
  onRemoval: (id: string, state: "removed" | "kept") => void;
  /** Undo of the links, and of the page, the command made; unset where the
      row offers none (a viewer, the box on a page). */
  onUndoLinks?: (undoId: string) => void;
  onUndoPage?: (documentId: string) => void;
}) {
  const t = useT();
  const readCount = result.documents.filter((d) => d.status === "read").length;
  const ran = readCount >= 2;
  return (
    <div className="flex flex-col gap-1 text-xs text-sand-600">
      {!ran && <p className="text-red-500">{t("stitch.stitchNotEnoughRead")}</p>}
      {/* An answer stores nothing and needs no line saying so; the line is
          for a run that came back with no words at all. */}
      {ran && result.linkCount === 0 && !result.document && !result.reply.trim() && (
        <p className="text-sand-500">{t("stitch.stitchNothingStored")}</p>
      )}
      {result.linkCount > 0 && (
        <p className="flex flex-wrap items-center gap-2" data-links-made={result.undone ? "undone" : result.linkCount}>
          <span className={result.undone ? "line-through" : ""}>
            {t(result.linkCount === 1 ? "stitch.stitchLinksMade1" : "stitch.stitchLinksMadeN", { n: result.linkCount })}
          </span>
          {(result.undone || (result.undoId && onUndoLinks)) && (
            <TurnUndo undone={result.undone === true} track="stitch-undo-links" onUndo={() => onUndoLinks?.(result.undoId!)} />
          )}
        </p>
      )}
      {result.document && (
        <p className="flex items-center gap-2">
          <span>{t("stitch.stitchDocumentMade", { title: result.document.title })}</span>
          <button
            onClick={() => onOpen(result.document!.id)}
            data-track="stitch-open-document"
            data-tip={t("stitch.openGenerated")}
            className="rounded-full bg-clay px-3 py-0.5 text-[11px] font-semibold text-clay-fg hover:bg-clay-600"
          >
            {t("stitch.stitchOpenDocument")}
          </button>
          {onUndoPage && <TurnUndo undone={false} track="stitch-undo-page" onUndo={() => onUndoPage(result.document!.id)} />}
        </p>
      )}
      {result.removals && result.removals.length > 0 && (
        <ul className="flex flex-col gap-1.5" data-assistant-removals>
          {result.removals.map((r) => (
            <RemovalRow
              key={r.id}
              removal={r}
              gone={r.state === "removed" || (linkIds !== null && !linkIds.has(r.id))}
              canEdit={canEdit}
              busy={busyId !== null}
              onRemoval={onRemoval}
            />
          ))}
        </ul>
      )}
      <DocumentsRead documents={result.documents} readCount={readCount} />
    </div>
  );
}

// Undo on a turn: takes back what the turn's command did. Undone, the row
// says so.
function TurnUndo({ undone, track, onUndo }: { undone: boolean; track: string; onUndo: () => void }) {
  const t = useT();
  return undone ? (
    <span data-turn-undone className="self-start text-xs text-sand-500">
      {t("stitch.undone")}
    </span>
  ) : (
    <button
      type="button"
      onClick={onUndo}
      data-track={track}
      data-turn-undo
      className="self-start rounded-full bg-sand-100 px-3 py-0.5 text-[12px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
    >
      {t("outline.undo")}
    </button>
  );
}

// A link the assistant proposes to remove: the link, its two documents, the
// assistant's reason, and Remove and Keep. Nothing goes before Remove.
function RemovalRow({
  removal,
  gone,
  canEdit,
  busy,
  onRemoval,
}: {
  removal: StitchRemoval;
  gone: boolean;
  canEdit: boolean;
  busy: boolean;
  onRemoval: (id: string, state: "removed" | "kept") => void;
}) {
  const t = useT();
  const answered = gone || removal.state === "kept";
  return (
    <li className={`flex items-start gap-3 rounded-[16px] bg-sand-100 px-3.5 py-2.5 ${answered ? "opacity-60" : ""}`}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`text-[13px] font-semibold text-sand-800 ${gone ? "line-through" : ""}`}>{removal.label}</span>
        <span className="truncate text-sand-500">
          {removal.fromTitle} ⇄ {removal.toTitle}
        </span>
        {removal.reason && <span className="text-sand-600">{removal.reason}</span>}
      </span>
      {gone ? (
        <span className="shrink-0 py-1 text-sand-500">{t("stitch.removalRemoved")}</span>
      ) : removal.state === "kept" ? (
        <span className="shrink-0 py-1 text-sand-500">{t("stitch.removalKept")}</span>
      ) : (
        canEdit && (
          <span className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onRemoval(removal.id, "removed")}
              disabled={busy}
              data-track="assistant-removal-remove"
              className="rounded-full bg-red-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              {t("stitch.removalRemove")}
            </button>
            <button
              type="button"
              onClick={() => onRemoval(removal.id, "kept")}
              disabled={busy}
              data-track="assistant-removal-keep"
              className="rounded-full bg-card px-3 py-1 text-[12px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
            >
              {t("stitch.removalKeep")}
            </button>
          </span>
        )
      )}
    </li>
  );
}

// One row per document: what of it went to the model, or why nothing did.
function DocumentsRead({ documents, readCount }: { documents: StitchDocument[]; readCount: number }) {
  const t = useT();
  // Folded, the line says how many were read and the rows are the documents
  // that were not, each with its reason; a press on the line lists them all.
  const [all, setAll] = useState(false);
  const rows = all ? documents : documents.filter((d) => d.status === "empty");
  return (
    <div className="mt-0.5 flex flex-col gap-0.5">
      <button
        type="button"
        onClick={() => setAll((v) => !v)}
        aria-expanded={all}
        data-track="stitch-documents-read"
        className="self-start rounded text-sand-500 hover:text-clay-800"
      >
        {t("stitch.stitchDocumentsRead", { read: readCount, total: documents.length })}
      </button>
      <ul className="flex flex-col gap-0.5">
        {rows.map((d) => {
          const unread = d.status === "empty";
          return (
            <li key={d.id} className="flex min-w-0 gap-1.5">
              <span className="min-w-0 max-w-[45%] truncate text-sand-700" title={d.title}>
                {d.title}
              </span>
              <span className={`min-w-0 flex-1 ${unread ? "text-red-500" : "text-sand-500"}`}>
                {documentLine(d, t)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function documentLine(d: StitchDocument, t: ReturnType<typeof useT>): string {
  const unit = t(
    d.kind === "text"
      ? "stitch.stitchUnitText"
      : d.kind === "handwritten"
        ? "stitch.stitchUnitConverted"
        : "stitch.stitchUnitTranscript",
  );
  switch (d.status) {
    case "read":
      return t("stitch.stitchDocumentRead", { n: d.blocks, unit });
    case "empty":
      return emptyLine(d, t);
  }
}

// A stored transcription error is an English diagnostic; the known classes
// render in the UI language (lib/video/types.ts), the rest as stored.
function emptyLine(d: StitchDocument, t: ReturnType<typeof useT>): string {
  switch (d.reason) {
    case "transcriptPending":
      return t("stitch.stitchDocumentTranscriptPending");
    case "transcriptStale":
      return t("stitch.stitchDocumentTranscriptStale");
    case "transcriptFailed": {
      const key = d.detail ? transcriptErrorKey(d.detail) : null;
      return t("stitch.stitchDocumentTranscriptFailed", { detail: key ? t(key) : (d.detail ?? "") }).trim();
    }
    case "transcriptNone":
      return t("stitch.stitchDocumentTranscriptNone");
    case "conversionPending":
      return t("stitch.stitchDocumentConversionPending");
    case "conversionFailed":
      return t("stitch.stitchDocumentConversionFailed", { detail: d.detail ?? "" }).trim();
    case "conversionNone":
      return t("stitch.stitchDocumentConversionNone");
    default:
      return t("stitch.stitchDocumentNoText");
  }
}
