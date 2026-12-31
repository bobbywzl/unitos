"use client";

import { formatTimeRange } from "@/lib/video/types";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AnnotationItem } from "@/lib/types";
import { referenceContent, type AnnotationReference } from "@/lib/annotation-reference";
import { ANNOTATION_KIND_KEY, annotationKindColor } from "@/lib/annotations/kind";
import type { TKey } from "@/lib/i18n/dictionaries";
import { markdownPreview } from "@/lib/markdown-preview";
import { useGist, useWrittenGist } from "@/lib/gist-client";
import { gistAsTitle } from "@/lib/note-title";
import { LongBody } from "@/components/long-body";
import { annotationTexts } from "@/lib/annotations/search";
import { matchLine, searchHit } from "@/lib/search-hits";
import { Highlight } from "@/components/highlight";
import { stripSimplifyMarkers } from "@/lib/sentences";
import { requestConversation } from "@/lib/assistant/open-conversation";
import { useCollab } from "@/components/collab/collab-context";
import { AuthorChip } from "@/components/collab/person-badge";
import { ReplyThread } from "@/components/collab/reply-thread";
import { ChevronDownIcon, ChevronRightIcon, ExpandIcon } from "@/components/icons";
import { AnnotationKindIcon } from "@/components/annotation-kind-icon";
import { useT } from "@/components/lang-provider";
import { Markdown } from "@/components/markdown";
import { PinButton } from "@/components/pin-button";
import { QuoteJump } from "@/components/quote-jump";
import { RegionSpot } from "@/components/region-spot";
import { setAnnotationPinned } from "@/lib/annotations/pins";
import { refreshWhenOnline } from "@/lib/offline/queue";
import { AnnotationGrip } from "@/components/outline/annotation-grip";
import { NoteId } from "@/components/outline/note-id";
import { WordLine } from "@/components/outline/word-line";
import { useCardDropOpen } from "@/components/outline/use-card-drop";
import type { CollapsedViewModel } from "@/components/use-collapsed-view";

// One annotation card (SPEC.md §6), the same in the Annotations tab and on
// the annotations full page: the note card's structure — a header row with
// the collapse chevron, the highlight's color, the id, and the kind when
// asked for; then the body; then the actions. The card's border is the
// annotation's kind color (lib/annotations/kind.ts): a comment's blue, an
// explanation's violet, a simplified rewrite's green, an analysis's teal, a
// visualization's magenta, the assistant's Unitos orange, a highlight's own hue —
// the color its mark carries in the text and its card carries over the
// article. Collapsed, the header row is the whole card: the id and the gist.
// A jump to the annotation from its mark in the text
// (dissect:open-annotation) opens a collapsed card first.

const label = "text-[11px] font-bold tracking-[0.08em] uppercase text-sand-600";
// The card is the kind box (globals.css .kind-box): the head band, then the body.
const card = "kind-box shadow-soft";

// The annotations view persists per browser and per project, like the notes
// view; the tab and the annotations full page share it.
export const ANNOTATIONS_VIEW_STORE = "unitos-annotations-view";

export function ColorDot({ color }: { color: string | null }) {
  if (color === "gold" || color === "plum") {
    return (
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: color === "gold" ? "#d9a54a" : "#a78bfa" }}
      />
    );
  }
  const bg = color === "sage" ? "bg-sage-500" : "bg-clay";
  return <span className={`size-2 shrink-0 rounded-full ${bg}`} />;
}

export { AnnotationKindIcon };

// The conversation continued from a tool's output (SPEC.md §21), under the
// output: the reader's messages as chat bubbles, the assistant's as markdown
// — the same shapes as the card beside the article. Nothing scrolls inside.
export function ToolConversation({ turns, search }: { turns: AnnotationItem["conversation"]; search?: string }) {
  const t = useT();
  if (turns.length === 0) return null;
  return (
    <div className="mt-2.5 flex flex-col gap-2 border-t border-line pt-2.5">
      <span className={label}>{t("panels.conversation")}</span>
      {turns.map((message, i) =>
        message.role === "user" ? (
          <p key={i} className="ml-6 self-end rounded-2xl bg-clay-100 px-3 py-1.5 text-[12.5px] text-clay-800">
            <Highlight text={message.content} needle={searchHit(search)} />
          </p>
        ) : (
          <div key={i} className="text-[13px]">
            <Markdown highlight={searchHit(search)}>{message.content}</Markdown>
          </div>
        ),
      )}
    </div>
  );
}

// The title the full conversation view carries, one per kind (SPEC.md §21).
export const CONVERSATION_TITLE: Record<string, TKey> = {
  assistant: "panels.assistant",
  explain: "reader.explainPlus",
  simplify: "reader.simplifyPlus",
  analyze: "reader.analyzePlus",
  visualize: "reader.visualizePlus",
};
// An annotation the reader can read as a conversation: the assistant's own,
// or a tool's output continued into one.
export function hasConversation(a: AnnotationItem) {
  return a.kind === "assistant" || a.conversation.length > 0;
}

// A group's label carries the symbol of the tool that made its cards — the
// glyph on the toolbar button and on the mark in the text — so a reader finds
// a comment or a link by the symbol they used. Highlights carry their color.
export function GroupLabel({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className={`${label} flex items-center gap-1.5`}>
      {icon}
      {children}
    </span>
  );
}

/** Whether the annotation has a mark to jump to in its document. */
export function canJumpTo(a: AnnotationItem, documentId: string | null): documentId is string {
  return Boolean(a.sourceId) && !a.orphaned && !a.resolved && documentId !== null;
}

/** Jump to the annotation's mark in the reader. From the reader itself (the
    Annotations tab) the jump takes the place of the page in the history, so
    Back leaves the document instead of walking back through the jumps; from
    the annotations full page the reader is a new page, and Back returns. */
export function jumpToAnnotation(router: ReturnType<typeof useRouter>, notebookId: string, documentId: string, sourceId: string) {
  const href = `/n/${notebookId}?doc=${documentId}&src=${sourceId}`;
  if (window.location.pathname === `/n/${notebookId}`) router.replace(href, { scroll: false });
  else router.push(href);
  // The ?src effect only re-runs when the param changes; the event covers a
  // second jump to the same annotation.
  window.dispatchEvent(new CustomEvent("dissect:flash-source", { detail: { sourceId } }));
}

/** The line a collapsed card shows until its gist arrives: the annotation's
    first words. */
export function annotationSummary(a: AnnotationItem): string {
  if (a.kind === "highlight") return a.content;
  if (a.kind === "simplify") return markdownPreview(stripSimplifyMarkers(a.content));
  return markdownPreview(a.content);
}

/** The annotation as a note carries it (lib/annotation-reference.ts): what
    its grip lifts onto a note, and what the menu's Add to a note lands —
    the quote above the row, the text, the picture, or the conversation's
    log under it. */
export function annotationReferenceOf(
  annotation: AnnotationItem,
  documentId: string,
  label: string,
  words: string,
): AnnotationReference {
  return {
    annotationId: annotation.id,
    documentId,
    sourceId: annotation.sourceId,
    kind: annotation.kind,
    label,
    words,
    ...(annotation.quotedText ? { quote: annotation.quotedText } : {}),
    ...referenceContent(annotation.kind, annotation.content, annotation.quotedText, annotation.conversation.length),
  };
}

const videoTime = "shrink-0 rounded-full bg-sand-200 px-2 text-[10.5px] leading-[18px] font-semibold tabular-nums text-sand-700";

export function AnnotationCard({
  annotation,
  documentId,
  view,
  summary,
  menu,
  showKind = false,
  jumpNotebookId,
  notebookId = jumpNotebookId,
  search,
  children,
}: {
  annotation: AnnotationItem;
  /** The document the annotation is anchored in; null: no reference can point to it. */
  documentId: string | null;
  view: CollapsedViewModel;
  summary: string;
  /** The three-dots menu at the right of the header (annotation-menu.tsx). */
  menu?: React.ReactNode;
  /** The kind's symbol and name in the header row: the annotations full
      page, where the cards are grouped by document, not by kind. */
  showKind?: boolean;
  /** In the reader (the Annotations tab): a press on the collapsed card's
      line opens the card and jumps to its mark in the text too. */
  jumpNotebookId?: string;
  /** The project: the quote symbol in the head jumps to the anchored words. */
  notebookId?: string;
  /** The search the annotation was found by: a collapsed row shows the line
      that holds the first match, the match lit (lib/search-hits.ts). */
  search?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const router = useRouter();
  const { canEdit } = useCollab();
  // Somewhere to drop: a note of the tray, or the floating card over the
  // article (SPEC.md §6). The grip shows only then — with no note to drop on,
  // the gesture goes nowhere.
  const droppable = useCardDropOpen();
  const collapsed = view.isCollapsed(annotation.id);
  const gist = useGist(annotation.id, annotation.gist, summary, collapsed);
  const hit = searchHit(search);
  let found: string | null = null;
  if (hit && collapsed) {
    for (const text of annotationTexts(annotation)) {
      found = matchLine(text, hit, true);
      if (found) break;
    }
  }
  const collapseLabel = collapsed ? t("outline.expandAnnotation") : t("outline.collapseAnnotation");
  const { sourceId } = annotation;
  const toggle = view.toggle;
  const color = annotationKindColor(annotation.kind, annotation.color);
  useEffect(() => {
    if (!collapsed || !sourceId) return;
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<{ sourceId: string }>).detail.sourceId === sourceId) toggle(annotation.id);
    };
    window.addEventListener("dissect:open-annotation", onOpen);
    return () => window.removeEventListener("dissect:open-annotation", onOpen);
  }, [collapsed, sourceId, annotation.id, toggle]);
  // The same by the note's id: a sidebar conversation has no source, and the
  // assistant's line for the comments on its answers opens its card here.
  useEffect(() => {
    if (!collapsed) return;
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<{ noteId: string }>).detail.noteId === annotation.id) toggle(annotation.id);
    };
    window.addEventListener("dissect:open-annotation-note", onOpen);
    return () => window.removeEventListener("dissect:open-annotation-note", onOpen);
  }, [collapsed, annotation.id, toggle]);

  return (
    <div
      data-annotation-id={annotation.id}
      data-annotation-source-id={sourceId ?? undefined}
      data-annotation-kind={annotation.kind}
      // A double-click on the card jumps to its mark (SPEC.md §6), except
      // on a control or in a field, where it is that control's own.
      onDoubleClick={(e) => {
        if (!notebookId || !sourceId || !canJumpTo(annotation, documentId)) return;
        if ((e.target as HTMLElement).closest("button, a, input, textarea, select, [contenteditable='true'], [role='menu']")) return;
        jumpToAnnotation(router, notebookId, documentId, sourceId);
      }}
      className={`group/annotation ${card}`}
      style={{ "--kind": color } as React.CSSProperties}
    >
      <div className="kind-box-head">
        {droppable && documentId && (
          <div className="-ml-1 opacity-70 transition-opacity group-hover/annotation:opacity-100 focus-within:opacity-100">
            <AnnotationGrip reference={annotationReferenceOf(annotation, documentId, t(ANNOTATION_KIND_KEY[annotation.kind]), gist)} />
          </div>
        )}
        <button
          onClick={() => toggle(annotation.id)}
          data-track="annotation-collapse"
          aria-expanded={!collapsed}
          aria-label={collapseLabel}
          title={collapseLabel}
          className="-ml-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full text-sand-500 hover:bg-card hover:text-clay-800 pointer-coarse:-mx-[9px] pointer-coarse:-my-[9px] pointer-coarse:size-9"
        >
          {collapsed ? <ChevronRightIcon size={11} /> : <ChevronDownIcon size={11} />}
        </button>
        {/* The kind's symbol in its color, on every card; its name where the
            cards are not listed under their kind (the annotations full page). */}
        <span className="kind-box-name shrink-0">
          <span className="kind-box-icon">
            {annotation.kind === "highlight" ? <ColorDot color={annotation.color} /> : <AnnotationKindIcon kind={annotation.kind} size={12} />}
          </span>
          {showKind && t(ANNOTATION_KIND_KEY[annotation.kind])}
        </span>
        {/* A video annotation's time range (SPEC.md §11): a press jumps the
            video to its start. */}
        {annotation.video &&
          (notebookId && sourceId && canJumpTo(annotation, documentId) ? (
            <button
              onClick={() => jumpToAnnotation(router, notebookId, documentId, sourceId)}
              data-track="annotation-video-time"
              data-tip={t("panels.jumpToMoment")}
              className={videoTime + " hover:bg-clay-100 hover:text-clay-800"}
            >
              {formatTimeRange(annotation.video.startTime, annotation.video.endTime)}
            </button>
          ) : (
            <span className={videoTime}>{formatTimeRange(annotation.video.startTime, annotation.video.endTime)}</span>
          ))}
        {/* The id is on the open card; a collapsed row is its line. */}
        {!collapsed && <NoteId id={annotation.id} annotation />}
        {collapsed && (
          <button
            onClick={() => {
              toggle(annotation.id);
              if (jumpNotebookId && sourceId && canJumpTo(annotation, documentId)) {
                jumpToAnnotation(router, jumpNotebookId, documentId, sourceId);
              }
            }}
            data-track="annotation-collapse"
            title={
              jumpNotebookId && canJumpTo(annotation, documentId) ? t("panels.openAndJumpTitle") : t("outline.expandAnnotation")
            }
            className="min-w-0 flex-1 text-left text-[13px] leading-[18px] text-sand-800 hover:text-clay-800"
          >
            {found ? (
              <span className="block truncate">
                <Highlight text={found} needle={hit} />
              </span>
            ) : (
              <WordLine text={gist} />
            )}
          </button>
        )}
        {collapsed && annotation.figureLabel && (
          <span
            className="shrink-0 rounded-full bg-sand-200 px-2 text-[10.5px] font-semibold text-sand-600"
            data-tip={t("panels.figureLabelTitle", { label: annotation.figureLabel })}
          >
            {annotation.figureLabel}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {/* The words the annotation is anchored to: the quote symbol shows
              them and jumps to them. A highlight's words are its content. */}
          {annotation.quotedText && annotation.kind !== "highlight" && (
            <QuoteJump
              quote={annotation.quotedText}
              onJump={
                notebookId && sourceId && canJumpTo(annotation, documentId)
                  ? () => jumpToAnnotation(router, notebookId, documentId, sourceId)
                  : undefined
              }
              track="annotation-quote"
            />
          )}
          {/* The pin (SPEC.md §6): a pinned annotation stands first in its list. */}
          {!annotation.resolved && (
            <PinButton
              pinned={annotation.pinned}
              canEdit={canEdit}
              onChange={(pinned) =>
                void setAnnotationPinned(annotation.id, pinned).then(
                  () => refreshWhenOnline(router),
                  () => {},
                )
              }
              track="annotation"
              size={13}
            />
          )}
          {menu}
        </span>
      </div>
      {/* A collapsed card of a region shows the highlighted part: its words
          alone ("Image") say nothing of what was highlighted. */}
      {collapsed && annotation.spot && (
        <div className="px-2.5 py-2">
          <RegionSpot src={annotation.spot} small />
        </div>
      )}
      {!collapsed && <div className="kind-box-body">{children}</div>}
    </div>
  );
}

/** The card's body by kind: the text, the conversation continued from a
    tool's output, and, once the anchor is gone, what the annotation was
    anchored to. The anchored words themselves are the quote symbol in the
    card's head. */
export function AnnotationBody({ annotation: a, search }: { annotation: AnnotationItem; search?: string }) {
  // A long body opens on a preview with More (long-body.tsx), under its
  // gist: one line that says what the body says (SPEC.md §6), asked for once
  // the body is long. A highlight's body is its quote and takes no gist.
  const [long, setLong] = useState(false);
  const summary = annotationSummary(a);
  const written = useWrittenGist(a.id, a.gist, summary, long && a.kind !== "highlight");
  const gist = long && a.kind !== "highlight" ? gistAsTitle(written, summary) : "";
  // A gist that is the body's own first words would say them twice.
  const lead = summary.toLowerCase().startsWith(gist.toLowerCase()) ? "" : gist;
  return (
    <>
      {/* The highlighted part of the image or the page the annotation is about. */}
      {a.spot && <RegionSpot src={a.spot} className="mb-2" />}
      {lead && <p className="long-body-lead">{lead}</p>}
      <LongBody onLong={setLong}>
        <AnnotationText annotation={a} search={search} />
      </LongBody>
    </>
  );
}

function AnnotationText({ annotation: a, search }: { annotation: AnnotationItem; search?: string }) {
  const t = useT();
  const hit = searchHit(search);
  const lost =
    a.orphaned && a.quotedText && a.quotedText !== a.content ? (
      <p className="mt-2 line-clamp-2 border-l-2 border-red-300 pl-2 text-xs text-sand-500">
        {t("panels.wasAnchoredTo", { text: a.quotedText })}
      </p>
    ) : null;
  switch (a.kind) {
    case "highlight":
      return (
        <>
          {/* A highlight on a region with no comment holds no words of its
              own: its picture, above, is what it holds. */}
          {!(a.spot && a.content === a.quotedText) && (
            <p className="text-[13px]">
              <Highlight text={a.content} needle={hit} />
            </p>
          )}
          {lost}
        </>
      );
    case "comment":
      return (
        <>
          <div className="text-[13px]">
            <Markdown highlight={hit}>{a.content}</Markdown>
          </div>
          {lost}
        </>
      );
    case "simplify":
      return (
        <>
          <div className="text-[13px]">
            <Markdown highlight={hit}>{stripSimplifyMarkers(a.content)}</Markdown>
          </div>
          <ToolConversation turns={a.conversation} search={search} />
          {lost}
        </>
      );
    case "assistant":
      return (
        <>
          {/* The sidebar assistant's conversation is anchored nowhere: the badge says so. With no anchor to jump to, it leads back to the assistant. */}
          {a.sourceId === null && (
            <p className="mb-1 flex flex-wrap items-center gap-x-2 text-[11px] font-semibold text-sand-500">
              {t("assistant.historyOriginSidebar")}
              <OpenInAssistant noteId={a.id} />
            </p>
          )}
          {/* The whole conversation, nothing to scroll inside the card. */}
          <div className="text-[13px]">
            <Markdown highlight={hit}>{a.content}</Markdown>
          </div>
          {lost}
        </>
      );
    default:
      return (
        <>
          <div className="text-[13px]">
            <Markdown highlight={hit}>{a.content}</Markdown>
          </div>
          <ToolConversation turns={a.conversation} search={search} />
          {lost}
        </>
      );
  }
}

/** A sidebar conversation's way back from its card: the tray opens on the
    assistant, on this conversation (lib/assistant/open-conversation.ts). A
    viewer has no assistant, so no button. */
function OpenInAssistant({ noteId }: { noteId: string }) {
  const t = useT();
  const { canEdit } = useCollab();
  if (!canEdit) return null;
  return (
    <button
      type="button"
      onClick={() => requestConversation(noteId)}
      data-track="annotation-open-in-assistant"
      data-tip={t("assistant.openInAssistantTitle")}
      className="text-clay-700 hover:text-clay-800"
    >
      {t("assistant.openInAssistant")}
    </button>
  );
}

export function AnnotationActions({
  annotation,
  onExpand,
}: {
  annotation: AnnotationItem;
  onExpand: (id: string) => void;
}) {
  const t = useT();

  // Jump and Delete are in the header's ⋯ menu (annotation-menu.tsx), once.
  return (
    <>
    <div className="mt-2 flex items-center gap-2">
      {annotation.figureLabel && (
        <span
          className="rounded-full bg-sand-200 px-2.5 py-1 text-[11px] font-semibold text-sand-600"
          data-tip={t("panels.figureLabelTitle", { label: annotation.figureLabel })}
        >
          {annotation.figureLabel}
        </span>
      )}
      {annotation.orphaned && (
        <span className="text-[11px] font-semibold text-red-500">
          {t("panels.anchorUnresolved")}
        </span>
      )}
      <span className="ml-auto flex items-center gap-3">
        {hasConversation(annotation) && (
          <button
            onClick={() => onExpand(annotation.id)}
            data-track="annotation-expand"
            aria-label={t("reader.expandConversation")}
            data-tip={t("reader.expandConversationTitle")}
            className="text-sand-500 hover:text-clay-800"
          >
            <ExpandIcon size={12} />
          </button>
        )}
        <AuthorChip createdById={annotation.createdById} nameless />
      </span>
    </div>
    <ReplyThread target={{ noteId: annotation.id }} replies={annotation.replies} />
    </>
  );
}
