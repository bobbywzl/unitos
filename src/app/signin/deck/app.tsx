import type { CSSProperties, ReactNode } from "react";
import { AnnotationKindIcon } from "@/components/annotation-kind-icon";
import { PersonBadge } from "@/components/collab/person-badge";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CommentIcon,
  ContentsIcon,
  DownloadIcon,
  EditsIcon,
  ExpandIcon,
  FullscreenIcon,
  GraphIcon,
  LocateIcon,
  MicIcon,
  MoreIcon,
  NotesIcon,
  OfflineIcon,
  PinIcon,
  PlusIcon,
  QuestionIcon,
  QuoteIcon,
  ShareIcon,
  SparkleIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  TrashIcon,
  UnlinkIcon,
  VolumeIcon,
} from "@/components/icons";
import { ThinkingIndicator } from "@/components/thinking";
import type { Person } from "@/lib/person";

// The app around the tour's document, drawn with the app's own classes and
// icons: the header (n/[notebookId]/page.tsx), the reader pane's pills, the
// rail and the trays (components/reader/workspace.tsx), the AI toolbar, and
// a tool's card (components/reader/reader-interactions.tsx). Nothing here is
// a button: the tour is a picture, and only its cursor presses. When one of
// those surfaces changes its look, change it here too.

export const MAYA: Person = { id: "maya", name: "Maya", symbol: "M", color: "#7a8a5e", picture: "" };
export const DANIEL: Person = { id: "daniel", name: "Daniel", symbol: "D", color: "#3f6fbf", picture: "" };

export const PROJECT = "Transformers";
export const PAPER = "Attention Is All You Need";
export const OTHER_PAPER = "Neural Machine Translation by Jointly Learning to Align and Translate";

/** The header's height: the pane under it starts here. */
export const HEADER_H = 68;
export const TRAY_W = 320;
export const RAIL_W = 52;

/** A target the cursor is on, pressed. */
const lit = (on: boolean) => (on ? " bg-clay-100 text-clay-800" : "");

export function AppHeader({
  doc = PAPER,
  count = 5,
  person = null,
  pressed = null,
  saved = false,
}: {
  doc?: string;
  count?: number;
  /** A collaborator in the project now. */
  person?: Person | null;
  pressed?: string | null;
  saved?: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-3.5 border-b border-line px-5" style={{ height: HEADER_H }}>
      <span className="flex size-[38px] shrink-0 items-center justify-center rounded-full text-sand-700">
        <ArrowLeftIcon size={18} />
      </span>
      <span className="shrink-0 font-display text-xl">{PROJECT}</span>
      <span className="size-[5px] shrink-0 rounded-full bg-sand-400" />
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-ink py-[7px] pr-3 pl-[15px] text-[13px] leading-[19.5px] font-semibold text-paper">
          <span className="max-w-[230px] truncate">{doc}</span>
          <span className="shrink-0 rounded-full bg-paper/20 px-1.5 text-[11px] tabular-nums">{count}</span>
          <ChevronDownIcon size={13} className="shrink-0 text-sand-400" />
        </span>
        <span data-t="add" className={`flex size-8 shrink-0 items-center justify-center rounded-full shadow-soft ${pressed === "add" ? "bg-clay-100 text-clay-800" : "bg-card text-sand-700"}`}>
          <PlusIcon size={15} />
        </span>
      </span>
      <span className="mr-auto" />
      {saved && <span className="si-t-fade text-[11px] text-sand-500">Saved</span>}
      <span className="flex shrink-0 items-center gap-2">
        {person && (
          <span className="si-t-fade rounded-full ring-2 ring-paper">
            <PersonBadge person={person} size={24} />
          </span>
        )}
        <span data-t="share" className={`head-action flex${person ? " head-action-shared" : ""}${lit(pressed === "share")}`}>
          <ShareIcon size={17} />
          Share
        </span>
      </span>
      <span className="head-action flex shrink-0">
        <OfflineIcon size={17} />
        Save for offline
      </span>
    </div>
  );
}

export type RailTab = "notes" | "annotations" | null;

/** The rail at the window's right edge. */
export function Rail({ tab, pressed = null }: { tab: RailTab; pressed?: string | null }) {
  const cell = (key: string, icon: ReactNode, on = false) => (
    <span
      key={key}
      data-t={`rail-${key}`}
      className={`relative flex size-[38px] items-center justify-center rounded-full ${on ? "bg-clay-200 text-clay-800" : pressed === key ? "bg-clay-100 text-clay-800" : "text-sand-600"}`}
    >
      {icon}
    </span>
  );
  return (
    <div className="flex shrink-0 flex-col items-center gap-1.5 border-l border-line bg-sand-100 py-2.5" style={{ width: RAIL_W }}>
      {cell("tray", tab ? <ChevronRightIcon size={17} /> : <ChevronLeftIcon size={17} />)}
      {cell("assistant", <SparkleIcon size={17} />)}
      {cell("graph", <GraphIcon size={17} />)}
      {cell("notes", <NotesIcon size={17} />, tab === "notes")}
      {cell("annotations", <CommentIcon size={17} />, tab === "annotations")}
      {cell("extract", <QuoteIcon size={17} />)}
      {cell(
        "view",
        <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="3" />
        </svg>,
      )}
    </div>
  );
}

/** The app's window with a document open: the header, the reader pane, the tray, the rail. */
export function Workspace({
  header,
  tray,
  tab = null,
  pressed = null,
  children,
  over,
}: {
  header?: ReactNode;
  tray?: ReactNode;
  tab?: RailTab;
  pressed?: string | null;
  /** The reader pane. */
  children: ReactNode;
  /** Over the whole window: a dialog, a menu of the header. */
  over?: ReactNode;
}) {
  return (
    <div className="absolute inset-0 flex flex-col bg-paper">
      {header ?? <AppHeader />}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 overflow-hidden">
          {children}
          <span className="pointer-events-none absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-paper to-transparent" />
          <PaneActions />
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-paper to-transparent" />
        </div>
        {tray}
        <Rail tab={tab} pressed={pressed} />
      </div>
      {over}
    </div>
  );
}

/** Contents, Download, History, and Read aloud, over the article. */
function PaneActions() {
  return (
    <>
      <span data-document-actions="band" className="absolute top-4 left-4 flex items-center gap-1.5">
        <span className="flex items-center gap-1.5 rounded-full bg-card px-3 py-2 text-[12px] leading-[18px] font-semibold text-clay-800 shadow-float">
          <ContentsIcon size={13} />
          Contents
        </span>
        <span className="doc-actions">
          <span className="doc-action flex">
            <DownloadIcon size={17} />
          </span>
          <span className="doc-action flex">
            <EditsIcon size={17} />
          </span>
        </span>
      </span>
      <span className="absolute top-4 right-4 flex items-center gap-1.5 rounded-full bg-sand-100 px-3.5 py-1.5 text-xs font-semibold text-sand-600 shadow-soft">
        <VolumeIcon size={13} />
        Read aloud
      </span>
    </>
  );
}

/** Expand all: the tray's and the notes full page's (collapsed-view-toggle.tsx). */
export function ExpandAllIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />
    </svg>
  );
}

// ── The trays ────────────────────────────────────────────────────────────

const roundButton = "flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-sand-700 shadow-soft";

function Tray({ title, count, placeholder, children }: { title: string; count: number; placeholder: string; children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col gap-3.5 border-l border-line bg-sand-100 p-[18px] pb-4" style={{ width: TRAY_W }}>
      <div className="flex items-center gap-2.5">
        <span className="font-display text-[18px]">{title}</span>
        <span className="text-[13px] text-sand-600">{count}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 rounded-full bg-card px-4 py-2 text-[13px] text-sand-500 shadow-soft">{placeholder}</span>
        <span className={roundButton}>
          <ExpandAllIcon />
        </span>
        <span data-t="tray-full" className={roundButton}>
          <FullscreenIcon size={15} />
        </span>
      </div>
      {children}
    </div>
  );
}

export type TrayNote = { id: string; title: string; person?: Person; fresh?: boolean };
export type TraySection = { name: string; notes: TrayNote[] };

/** The Notes tab: the sections and their notes, collapsed. */
export function NotesTray({ sections }: { sections: TraySection[] }) {
  return (
    <Tray title="Notes" count={sections.reduce((n, s) => n + s.notes.length, 0)} placeholder="Search notes">
      <span className="flex w-full items-center justify-center gap-2 rounded-full bg-clay py-2.5 text-[14px] font-semibold text-clay-fg shadow-soft">
        <PlusIcon size={16} />
        Note
      </span>
      {sections.map((s) => (
        <div key={s.name} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
              <ChevronDownIcon size={11} className="text-sand-400" />
              {s.name}
            </span>
            <span className="text-[11px] text-sand-500">{s.notes.length}</span>
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-[12.5px] leading-[18px] font-semibold text-sand-700 shadow-soft">
              <PlusIcon size={14} />
              Note
            </span>
            <span className="inline-flex items-center rounded-full bg-clay-100 px-2.5 py-1.5 text-clay-800">
              <MicIcon size={13} />
            </span>
          </div>
          {s.notes.map((n) => (
            <div key={n.id} data-t={`note-${n.id}`} className={`flex min-h-[40px] items-center gap-1.5 rounded-2xl bg-card px-3.5 py-2 shadow-soft${n.fresh ? " si-t-rise" : ""}`}>
              <ChevronRightIcon size={11} className="text-sand-400" />
              <span className="min-w-0 flex-1 truncate pl-1 text-[13px] leading-[18px] font-semibold">{n.title}</span>
              {n.person && <PersonBadge person={n.person} size={14} />}
              <span className="text-sand-500">
                <PinIcon size={13} />
              </span>
            </div>
          ))}
        </div>
      ))}
    </Tray>
  );
}

export type CardKind = "highlight" | "simplify" | "explain" | "comment" | "visualize" | "assistant";
export const KIND_NAME: Record<CardKind, string> = {
  highlight: "Highlight",
  simplify: "Simplified",
  explain: "Explanation",
  comment: "Comment",
  visualize: "Visualization",
  assistant: "Assistant",
};
export const GOLD = "#d9a54a";
export const SAGE = "#8fa073";
export const kindVar = (kind: CardKind, hue?: string) => (kind === "highlight" ? (hue ?? GOLD) : `var(--kind-${kind})`);
const kindStyle = (color: string): CSSProperties => ({ ["--kind" as string]: color });

export function KindIcon({ kind, hue }: { kind: CardKind; hue?: string }) {
  return (
    <span className="kind-box-icon">
      {kind === "highlight" ? <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: hue ?? GOLD }} /> : <AnnotationKindIcon kind={kind} size={12} />}
    </span>
  );
}

export type TrayAnnotation = { id: string; kind: CardKind; hue?: string; text: string };

/** The Annotations tab: a row per annotation, in its kind color. */
export function AnnotationsTray({ items, open = null }: { items: TrayAnnotation[]; open?: string | null }) {
  return (
    <Tray title="Annotations" count={items.length} placeholder="Search annotations">
      <div className="flex flex-col gap-2">
        {items.map((a) => (
          <div key={a.id} data-t={`row-${a.id}`} className="kind-box shadow-soft" style={kindStyle(kindVar(a.kind, a.hue))}>
            <div className="kind-box-head">
              <span className="flex size-[18px] shrink-0 items-center justify-center text-sand-500">
                <ChevronRightIcon size={11} />
              </span>
              <span className="kind-box-name shrink-0">
                <KindIcon kind={a.kind} hue={a.hue} />
                {KIND_NAME[a.kind]}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-sand-800">{a.text}</span>
              {a.kind !== "highlight" && (
                <span data-t={`jump-${a.id}`} className="kind-box-quote" style={open === a.id ? { background: "color-mix(in srgb, var(--kind) 28%, var(--card))" } : undefined}>
                  <LocateIcon size={13} />
                </span>
              )}
              <span className="text-sand-500">
                <PinIcon size={13} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </Tray>
  );
}

// ── The AI toolbar ───────────────────────────────────────────────────────

export type ToolKey = "add" | "assistant" | "explain" | "simplify" | "visualize" | "comment" | "link";
const COLORS = ["var(--clay-400)", "var(--sage-500)", GOLD, "#a78bfa"];

/** The toolbar that opens on a selection. under: what a pressed row unfolds. */
export function Toolbar({
  top,
  left,
  pressed = null,
  under,
  only = false,
}: {
  top: number;
  left: number;
  pressed?: string | null;
  under?: { row: ToolKey; node: ReactNode };
  /** The picker of Add to notes is open: it stands alone under its button. */
  only?: boolean;
}) {
  const row = (key: ToolKey, icon: ReactNode, name: string, strong = false) => (
    <span key={key} className="contents">
      <span
        data-t={`tool-${key}`}
        className={`flex w-full items-center gap-1.5 rounded-full px-2.5 py-[5px] text-[12px] leading-[18px] ${
          pressed === key || under?.row === key ? "bg-clay-100 text-clay-800" : strong ? "text-clay-700" : "text-sand-800"
        }${strong ? " font-semibold" : ""}`}
      >
        {icon}
        {name}
      </span>
      {under?.row === key && under.node}
    </span>
  );
  return (
    <div className="pop-in absolute z-[41] flex w-[176px] flex-col gap-0.5 rounded-2xl bg-card p-1.5 shadow-float" style={{ top, left }}>
      <div className="flex items-center justify-around rounded-full px-1.5 py-1">
        {COLORS.map((c) => (
          <span key={c} data-t={c === GOLD ? "color-gold" : undefined} className="size-5 rounded-full" style={{ background: c, transform: c === GOLD && pressed === "gold" ? "scale(1.15)" : undefined }} />
        ))}
        <span className="flex size-6 items-center justify-center text-sand-700">
          <VolumeIcon size={13} />
        </span>
      </div>
      <div className="flex w-full items-stretch gap-px">
        <span data-t="tool-add" className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-l-full bg-clay px-2.5 py-[5px] text-[12px] leading-[18px] font-semibold text-clay-fg${pressed === "add" ? " brightness-110" : ""}`}>
          <NotesIcon size={12} />
          Add to notes
        </span>
        <span className="flex w-7 items-center justify-center rounded-r-full bg-clay text-clay-fg">
          <ChevronDownIcon size={12} className={only ? "rotate-180" : ""} />
        </span>
      </div>
      {under?.row === "add" && under.node}
      {!only && (
        <>
          {row("assistant", <SparkleIcon size={12} />, "Assistant", true)}
          {row("explain", <QuestionIcon size={12} />, "Explain")}
          {row("simplify", <AnnotationKindIcon kind="simplify" size={12} />, "Simplify")}
          {row("visualize", <AnnotationKindIcon kind="visualize" size={12} />, "Visualize")}
          {row("comment", <CommentIcon size={12} />, "Comment")}
          {row("link", <UnlinkIcon size={12} />, "Link across texts")}
        </>
      )}
    </div>
  );
}

/** The box Assistant and Comment unfold in the toolbar. */
export function ToolbarBox({ text, placeholder, action, mic = 7 }: { text: string; placeholder: string; action: string; mic?: 7 | 8 }) {
  return (
    <span className="si-t-fade flex flex-col gap-1.5 p-1">
      <span data-t="tool-box" className="min-h-[52px] w-full rounded-xl bg-sand-100 p-2 text-[12px] leading-[18px] outline-2 outline-clay">
        {text ? <span className="si-t-caret">{text}</span> : <span className="text-sand-500">{placeholder}</span>}
      </span>
      <span className="flex items-center justify-end gap-1.5">
        <span className={`flex items-center justify-center text-sand-600 ${mic === 7 ? "size-7" : "size-8"}`}>
          <MicIcon size={13} />
        </span>
        <span data-t="tool-send" className={`rounded-full bg-clay px-3 py-1 text-[11px] leading-[16.5px] font-semibold text-clay-fg${text ? "" : " opacity-40"}`}>
          {action}
        </span>
      </span>
    </span>
  );
}

// ── A tool's card ────────────────────────────────────────────────────────

const prose = "prose prose-sm ai-prose max-w-none prose-p:my-1.5 prose-ul:my-1.5";

/** The card a tool opens beside the article, in its kind color. */
export function ToolCard({ kind, busy, top, right = 8, children }: { kind: "simplify" | "explain" | "visualize"; busy: string | null; top: number; right?: number; children: ReactNode }) {
  return (
    <div className="kind-card bubble-in absolute z-40 flex w-[260px] flex-col rounded-[20px] border bg-card p-4 shadow-float" style={{ ...kindStyle(kindVar(kind)), top, right }}>
      <CardHead kind={kind} name={busy ?? KIND_NAME[kind]} expand={!busy && kind !== "visualize"}>
        {busy && <span className="mr-0.5 rounded-full border border-line px-2 py-0.5 text-[11px] leading-[16.5px] font-semibold text-sand-700">Stop</span>}
      </CardHead>
      {busy ? (
        <ThinkingIndicator label="Thinking" className="py-1 text-[12.5px]" />
      ) : (
        <>
          <div className={prose}>{children}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Thumbs />
            {kind !== "visualize" && <SaveAsNote />}
            <span className={`rounded-full border border-line px-1.5 py-0.5 text-[11px] leading-[16.5px] font-semibold text-sand-700${kind === "visualize" ? " ml-auto" : ""}`}>Continue</span>
            <DeletePill />
            {kind !== "visualize" ? null : <MoreIcon size={13} className="text-sand-500" />}
          </div>
        </>
      )}
    </div>
  );
}

export function CardHead({ kind, name, expand = false, children }: { kind: CardKind; name?: string; expand?: boolean; children?: ReactNode }) {
  return (
    <div className="kind-card-head flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] uppercase" style={{ color: kindVar(kind) }}>
        <KindIcon kind={kind} />
        {name ?? KIND_NAME[kind]}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-sand-500">
        {children}
        {expand && (
          <span className="flex size-6 items-center justify-center">
            <ExpandIcon size={13} />
          </span>
        )}
        <span data-t="card-close" className="flex size-6 items-center justify-center rounded-full text-xs">
          ✕
        </span>
      </span>
    </div>
  );
}

function Thumbs() {
  return (
    <span className="flex items-center gap-2 text-sand-500">
      <ThumbsUpIcon size={13} />
      <ThumbsDownIcon size={13} />
    </span>
  );
}
function SaveAsNote() {
  return (
    <span className="ml-auto flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-[11.5px] leading-[17px] font-semibold text-sand-700">
      <NotesIcon size={12} />
      Save as note
    </span>
  );
}
function DeletePill() {
  return (
    <span className="flex items-center gap-1 rounded-full border border-red-200 px-2.5 py-1 text-[11.5px] leading-[17px] font-semibold text-red-600">
      <TrashIcon size={13} />
      Delete
    </span>
  );
}

/** The assistant's card: the question, the answer, and the box for the next message. */
export function AssistantCard({ question, answer, top }: { question: string; answer: string | null; top: number }) {
  return (
    <div className="kind-card kind-card-flush bubble-in absolute right-2 z-40 flex w-[260px] flex-col overflow-hidden rounded-[20px] border bg-card shadow-float" style={{ ...kindStyle(kindVar("assistant")), top }}>
      <CardHead kind="assistant" expand />
      <div className="flex flex-col gap-2 px-4 py-2">
        <p className="ml-6 self-end rounded-2xl bg-clay-100 px-3 py-1.5 text-[12.5px] text-clay-800">{question}</p>
        {answer === null ? (
          <ThinkingIndicator label="Thinking" className="py-0.5 text-[12px]" />
        ) : (
          <div className="si-t-fade text-[13px]">
            <div className={prose}>
              <p>{answer}</p>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Thumbs />
              <SaveAsNote />
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1.5 px-3 pb-3">
        <span className="min-h-8 w-full rounded-xl bg-sand-100 px-3 py-1.5 text-[12.5px] text-sand-500">Message the assistant…</span>
        <span className="flex size-8 items-center justify-center text-sand-600">
          <MicIcon size={14} />
        </span>
        <span className="rounded-full bg-clay px-3 py-1.5 text-[11px] font-semibold text-clay-fg opacity-40">Send</span>
        <DeletePill />
      </div>
    </div>
  );
}

/** Self-attention, drawn the way Visualize draws a passage: the words of one
    sentence, and how much "it" looks at each. */
export function AttentionPicture() {
  const words = [
    { w: "The", x: 24, k: 0.15 },
    { w: "animal", x: 62, k: 1 },
    { w: "was", x: 103, k: 0.2 },
    { w: "tired,", x: 138, k: 0.45 },
    { w: "so", x: 170, k: 0.15 },
    { w: "it", x: 194, k: 0 },
    { w: "slept", x: 221, k: 0.3 },
  ];
  const from = 194;
  return (
    <svg viewBox="0 0 248 150" className="block h-auto w-full rounded-xl bg-card" role="presentation">
      {words
        .filter((w) => w.k > 0)
        .map((w) => {
          const lift = 100 - Math.min(74, 16 + Math.abs(from - w.x) * 0.5);
          return <path key={w.w} d={`M ${from} 100 Q ${(from + w.x) / 2} ${2 * lift - 100} ${w.x} 100`} fill="none" stroke="var(--kind-visualize)" strokeLinecap="round" strokeWidth={1 + w.k * 3.2} opacity={0.25 + w.k * 0.75} />;
        })}
      {words.map((w) => (
        <g key={w.w}>
          <circle cx={w.x} cy="100" r={w.x === from ? 5.5 : 3.6} fill="var(--kind-visualize)" opacity={w.x === from ? 1 : 0.35 + w.k * 0.65} />
          <text x={w.x} y="122" textAnchor="middle" fontSize="10.5" fontWeight={w.x === from || w.k === 1 ? 700 : 500} fill="var(--ink)">
            {w.w}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** A visualization opened large (components/reader/visualization-viewer.tsx). */
export function PictureViewer({ caption }: { caption: string }) {
  return (
    <div className="graph-overlay-in absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-paper/95 p-6 backdrop-blur-sm">
      <span data-t="viewer-close" className="absolute top-4 right-4 flex size-9 items-center justify-center rounded-full text-sand-500">
        ✕
      </span>
      <div className="w-[760px] rounded-2xl bg-card shadow-float">
        <AttentionPicture />
      </div>
      <p className="text-center text-[15px] leading-relaxed text-sand-800">{caption}</p>
    </div>
  );
}

/** The Back pill of a page that stands on its own. */
export function BackPill({ children = "Back" }: { children?: ReactNode }) {
  return (
    <span className="flex items-center gap-2 rounded-full bg-sand-100 py-[7px] pr-4 pl-3 text-[13px] leading-[19.5px] text-sand-700 shadow-soft">
      <ArrowLeftIcon size={15} />
      {children}
    </span>
  );
}
