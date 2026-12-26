"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { IMAGE_ACCEPT, isImageFile, MAX_IMAGE_BYTES, uploadImage } from "@/lib/images";
import { captureOpener, returnFocus, useEscapeLayer } from "@/lib/escape-layers";
import { captureSupported, startRecording, takeScreenshot, type Recording } from "@/lib/feedback/capture";
import {
  fileSizeLabel,
  MAX_FEEDBACK_FILE_BYTES,
  MAX_FEEDBACK_FILES,
  MAX_FEEDBACK_IMAGES,
  MAX_FEEDBACK_LINKS,
  type FeedbackCategory,
} from "@/lib/feedback/limits";
import { uploadFeedbackFile } from "@/lib/feedback/upload";
import { readAccountCookie } from "@/lib/tab-account";
import { isImeKey } from "@/lib/ime";
import { useT } from "@/components/lang-provider";
import { Presence } from "@/components/presence";

// The Feedback box (SPEC.md §18): a conversation. The reader writes, adds a
// screenshot, a screen recording, a photo, a file or a link from the +
// button, and sends; each message is saved and emailed to the operator at
// once, and the assistant replies in the box.

type Photo = { id: string; url: string; name: string };
type Attached = { id: string; name: string; size: number; recording: boolean };
type Category = FeedbackCategory;
// One message of the conversation as the box draws it.
type Turn = { role: "user" | "assistant"; text: string; photos: Photo[]; files: Attached[]; links: string[]; at: number };

// Typed words survive (CLAUDE.md rule zero 6): the form's words, photos,
// files and links stay in the browser until the server confirms the send,
// one draft per account. A failed send, a reload or a closed tab keeps them
// for the next open. The conversation stays too — the feedback's id and its
// messages — so a reload shows it again, until New or a day with no message.
type FeedbackDraft = {
  category: Category;
  message: string;
  links: string[];
  linkDraft: string;
  photos: Photo[];
  files: Attached[];
  feedbackId: string | null;
  canChat: boolean;
  turns: Turn[];
};

const CONVERSATION_MS = 24 * 60 * 60 * 1000;

const feedbackDraftKey = () => `unitos:draft:feedback:${readAccountCookie() ?? "reader"}`;

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isRecord = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object";
const photosOf = (v: unknown): Photo[] =>
  Array.isArray(v)
    ? v.filter((x): x is Photo => isRecord(x) && ["id", "url", "name"].every((k) => typeof x[k] === "string"))
    : [];
const filesOf = (v: unknown): Attached[] =>
  Array.isArray(v)
    ? v.flatMap((x) =>
        isRecord(x) && typeof x.id === "string" && typeof x.name === "string"
          ? [{ id: x.id, name: x.name, size: typeof x.size === "number" ? x.size : 0, recording: x.recording === true }]
          : [],
      )
    : [];

function readFeedbackDraft(): FeedbackDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const d: unknown = JSON.parse(localStorage.getItem(feedbackDraftKey()) ?? "null");
    if (!isRecord(d)) return null;
    const turns: Turn[] = Array.isArray(d.turns)
      ? d.turns.flatMap((x) =>
          isRecord(x) && (x.role === "user" || x.role === "assistant") && typeof x.text === "string"
            ? [
                {
                  role: x.role,
                  text: x.text,
                  photos: photosOf(x.photos),
                  files: filesOf(x.files),
                  links: strings(x.links),
                  at: typeof x.at === "number" ? x.at : 0,
                },
              ]
            : [],
        )
      : [];
    // A conversation with no message for a day gives way to a new one.
    const live = typeof d.feedbackId === "string" && turns.length > 0 && Date.now() - (turns.at(-1)?.at ?? 0) < CONVERSATION_MS;
    return {
      category: d.category === "idea" || d.category === "other" ? d.category : "bug",
      message: typeof d.message === "string" ? d.message : "",
      links: strings(d.links),
      linkDraft: typeof d.linkDraft === "string" ? d.linkDraft : "",
      photos: photosOf(d.photos),
      files: filesOf(d.files),
      feedbackId: live ? (d.feedbackId as string) : null,
      canChat: live && d.canChat === true,
      turns: live ? turns : [],
    };
  } catch {
    return null;
  }
}

function writeFeedbackDraft(draft: FeedbackDraft) {
  try {
    const empty =
      !draft.message.trim() &&
      !draft.linkDraft.trim() &&
      draft.links.length === 0 &&
      draft.photos.length === 0 &&
      draft.files.length === 0 &&
      draft.turns.length === 0;
    if (empty) localStorage.removeItem(feedbackDraftKey());
    else localStorage.setItem(feedbackDraftKey(), JSON.stringify(draft));
  } catch {
    // Storage blocked or full: the words stay in the form for this visit.
  }
}

/** A link as the user typed it, or null when it is not an absolute http(s) URL. */
function parseLink(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    return new URL(trimmed).href;
  } catch {
    return null;
  }
}

/** "0:07", "2:15". */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** "screen-recording-2026-12-21-1432". */
function recordingName(type: string): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  return `screen-recording-${stamp}.${type.includes("mp4") ? "mp4" : "webm"}`;
}

/** Opens the feedback form from elsewhere: the reader has no floating
    Feedback pill; the guide's head (guide-dialog.tsx) and the phone's More
    menu (workspace.tsx) carry Feedback. */
export const FEEDBACK_OPEN_EVENT = "unitos:feedback-open";

/** Feedback in the header of the dashboard, the notes and annotations full
    pages, and Settings, on a phone only: there the floating pill would lie
    on a card's ⋯, a row's controls, or the plan's words (FeedbackButton
    hides it). */
export function FeedbackHeaderButton() {
  const t = useT();
  return (
    <button
      onClick={() => window.dispatchEvent(new Event(FEEDBACK_OPEN_EVENT))}
      aria-label={t("works.feedback")}
      data-tip={t("works.feedback")}
      className="flex size-[38px] items-center justify-center rounded-full text-sand-600 hover:bg-clay-100 hover:text-clay-800 sm:hidden"
    >
      <FeedbackIcon />
    </button>
  );
}

function FeedbackIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M12 7v4" />
      <path d="M12 14h.01" />
    </svg>
  );
}


// One line icon per function of the + menu: no two share a picture.
function Glyph({ name }: { name: "screenshot" | "record" | "photo" | "file" | "link" | "plus" | "send" }) {
  const paths: Record<typeof name, React.ReactNode> = {
    screenshot: (
      <>
        <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    record: (
      <>
        <rect x="3" y="5" width="18" height="12" rx="2" />
        <path d="M8 21h8M12 17v4" />
        <circle cx="12" cy="11" r="2.5" fill="currentColor" stroke="none" />
      </>
    ),
    photo: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="1.5" />
        <path d="m21 16-5-5L5 20" />
      </>
    ),
    file: (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
      </>
    ),
    link: (
      <>
        <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
        <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    send: <path d="M12 19V5M6 11l6-6 6 6" />,
  };
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

/** The photos, files and links of one message or of the draft; `onRemove`
    draws a × on each. */
function AttachedRow({
  photos,
  files,
  links,
  uploading,
  onRemovePhoto,
  onRemoveFile,
  onRemoveLink,
  t,
}: {
  photos: Photo[];
  files: Attached[];
  links: string[];
  uploading?: number;
  onRemovePhoto?: (id: string) => void;
  onRemoveFile?: (id: string) => void;
  onRemoveLink?: (link: string) => void;
  t: ReturnType<typeof useT>;
}) {
  if (photos.length + files.length + links.length + (uploading ?? 0) === 0) return null;
  const remove = "absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-xs leading-none text-paper";
  return (
    <div className="flex flex-wrap gap-2" data-feedback-attached>
      {photos.map((p) => (
        <span key={p.id} className="relative">
          <a href={p.url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt={p.name} className="size-16 rounded-xl border border-line object-cover" />
          </a>
          {onRemovePhoto && (
            <button type="button" onClick={() => onRemovePhoto(p.id)} aria-label={t("works.feedbackRemovePhoto")} data-tip={t("works.feedbackRemove")} className={remove}>
              ×
            </button>
          )}
        </span>
      ))}
      {files.map((f) => (
        <span key={f.id} className="relative flex h-16 max-w-52 items-center gap-2 rounded-xl border border-line bg-card px-3 text-ink" data-feedback-file={f.recording ? "recording" : "file"}>
          <span className="text-sand-600">
            <Glyph name={f.recording ? "record" : "file"} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold">{f.recording ? t("works.feedbackRecordingName") : f.name}</span>
            <span className="block text-[11px] text-sand-600">{fileSizeLabel(f.size)}</span>
          </span>
          {onRemoveFile && (
            <button type="button" onClick={() => onRemoveFile(f.id)} aria-label={t("works.feedbackRemoveFile")} data-tip={t("works.feedbackRemove")} className={remove}>
              ×
            </button>
          )}
        </span>
      ))}
      {(uploading ?? 0) > 0 && <span className="size-16 animate-pulse rounded-xl bg-sand-200" aria-label={t("works.feedbackUploading")} />}
      {links.map((link) => (
        <span key={link} className="flex h-8 max-w-full items-center gap-1.5 self-center rounded-full border border-line bg-card px-3 text-xs text-ink">
          <a href={link} target="_blank" rel="noreferrer" className="truncate hover:underline">
            {link.replace(/^https?:\/\//i, "")}
          </a>
          {onRemoveLink && (
            <button type="button" onClick={() => onRemoveLink(link)} aria-label={t("works.feedbackRemoveLink")} data-tip={t("works.feedbackRemove")} className="text-sand-500 hover:text-clay-800">
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

// Floating feedback button, mounted app-wide (release-edu pattern).
export function FeedbackButton() {
  const pathname = usePathname();
  const t = useT();
  // The reader (/n/<project>): its tray and rail fill the right edge.
  const inReader = /^\/n\/[^/]+\/?$/.test(pathname ?? "");
  // The dashboard on a phone: the pill would lie on the first card's ⋯;
  // Feedback is a button in the header there (FeedbackHeaderButton).
  const onDashboard = pathname === "/";
  // The notes and annotations full pages on a phone: the pill lay on a
  // pending note's Accept and the rows' pencils (EDGE13-02); there Feedback
  // is a button in the page's header (FeedbackHeaderButton).
  const onFullPage = /^\/n\/[^/]+\/(notes|annotations)\/?$/.test(pathname ?? "");
  // Settings on a phone: the pill lay on the plan's words; Feedback is a
  // button in its header.
  const onSettings = pathname === "/settings" || pathname === "/settings/more";
  // The offline page: Feedback cannot send without a network, and the pill
  // lay on a card's row.
  const onOffline = pathname === "/offline";
  const [open, setOpen] = useState(false);
  // The draft kept from an earlier visit. The form is not drawn on the
  // server, so reading the browser's storage here changes no first paint.
  const [kept] = useState(readFeedbackDraft);
  const [category, setCategory] = useState<Category>(kept?.category ?? "bug");
  const [message, setMessage] = useState(kept?.message ?? "");
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  // Photos and files already uploaded, links added, the link being typed,
  // and the one note under the form about any of them.
  const [photos, setPhotos] = useState<Photo[]>(kept?.photos ?? []);
  const [files, setFiles] = useState<Attached[]>(kept?.files ?? []);
  const [links, setLinks] = useState<string[]>(kept?.links ?? []);
  const [linkDraft, setLinkDraft] = useState(kept?.linkDraft ?? "");
  const [linkOpen, setLinkOpen] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  // The conversation: the feedback's id once the first message is sent,
  // whether this account can add to it, and its messages.
  const [feedbackId, setFeedbackId] = useState<string | null>(kept?.feedbackId ?? null);
  const [canChat, setCanChat] = useState(kept?.canChat ?? false);
  const [turns, setTurns] = useState<Turn[]>(kept?.turns ?? []);
  const [replying, setReplying] = useState(false);
  // The + menu, and the capture in flight: "screenshot" while the browser
  // asks what to share, a number of seconds while a recording runs. The box
  // is off the screen for both, so it is in neither picture.
  const [menuOpen, setMenuOpen] = useState(false);
  const [capture, setCapture] = useState<"screenshot" | "asking" | number | null>(null);
  const recording = useRef<Recording | null>(null);
  // Read while the box is open: the box is never in the server's render.
  const canCapture = open && captureSupported();
  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // Each change goes to the draft at once.
  useEffect(() => {
    writeFeedbackDraft({ category, message, links, linkDraft, photos, files, feedbackId, canChat, turns });
  }, [category, message, links, linkDraft, photos, files, feedbackId, canChat, turns]);
  // The newest message stays in view.
  useEffect(() => {
    if (open) threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [open, turns.length, replying]);
  // The control that opened the form: Escape and ✕ give the focus back to
  // it. The guide's Feedback goes with the guide; then ? (or More) takes it.
  const opener = useRef<HTMLElement | null>(null);
  const close = () => {
    setOpen(false);
    setMenuOpen(false);
    const back = opener.current?.isConnected
      ? opener.current
      : document.querySelector<HTMLElement>('[data-track="guide"], nav [data-track="more"]');
    returnFocus(back);
  };
  useEffect(() => {
    const onOpen = () => {
      opener.current = captureOpener();
      setOpen(true);
    };
    window.addEventListener(FEEDBACK_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(FEEDBACK_OPEN_EVENT, onOpen);
  }, []);

  async function addPhotos(picked: (File | Blob)[], name?: string) {
    setNote(null);
    const room = MAX_FEEDBACK_IMAGES - photos.length - uploading;
    if (picked.length > room) {
      setNote(t("works.feedbackPhotoLimit", { n: MAX_FEEDBACK_IMAGES }));
      picked = picked.slice(0, Math.max(0, room));
    }
    for (const blob of picked) {
      if (blob.size > MAX_IMAGE_BYTES) {
        setNote(t("works.feedbackPhotoFailed"));
        continue;
      }
      const file = blob instanceof File ? blob : new File([blob], name ?? "screenshot.png", { type: blob.type });
      setUploading((n) => n + 1);
      try {
        // In chunks above 4 MB, the request cap (lib/images.ts).
        const image = await uploadImage(file);
        setPhotos((prev) => [...prev, { id: image.id, url: image.url, name: file.name }]);
      } catch {
        setNote(t("works.feedbackPhotoFailed"));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function addFiles(picked: { blob: Blob; name: string; recording: boolean }[]) {
    setNote(null);
    const room = MAX_FEEDBACK_FILES - files.length - uploading;
    if (picked.length > room) {
      setNote(t("works.feedbackFileLimit", { n: MAX_FEEDBACK_FILES }));
      picked = picked.slice(0, Math.max(0, room));
    }
    for (const { blob, name, recording: isRecording } of picked) {
      if (blob.size > MAX_FEEDBACK_FILE_BYTES) {
        setNote(t("works.feedbackFileTooLarge"));
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const stored = await uploadFeedbackFile(blob, name);
        setFiles((prev) => [...prev, { id: stored.id, name: stored.name, size: stored.size, recording: isRecording }]);
      } catch {
        setNote(t("works.feedbackFileFailed"));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  // A picture goes in as a photo, anything else as a file.
  function addAny(picked: File[]) {
    const pictures = picked.filter((f) => isImageFile(f));
    const others = picked.filter((f) => !isImageFile(f));
    if (pictures.length > 0) void addPhotos(pictures);
    if (others.length > 0) void addFiles(others.map((f) => ({ blob: f, name: f.name, recording: false })));
  }

  async function screenshot() {
    setMenuOpen(false);
    setNote(null);
    setCapture("screenshot");
    const blob = await takeScreenshot();
    setCapture(null);
    if (blob) void addPhotos([blob], `screenshot.${blob.type === "image/jpeg" ? "jpg" : "png"}`);
  }

  async function record() {
    setMenuOpen(false);
    setNote(null);
    setCapture("asking");
    const started = await startRecording();
    if (!started) return setCapture(null);
    recording.current = started;
    setCapture(0);
    const tick = setInterval(() => setCapture((s) => (typeof s === "number" ? s + 1 : s)), 1000);
    const result = await started.done;
    clearInterval(tick);
    recording.current = null;
    setCapture(null);
    // The recording lands in the open box, whatever page the reader is on now.
    setOpen(true);
    if (!result) return setNote(t("works.feedbackCaptureFailed"));
    void addFiles([{ blob: result.blob, name: recordingName(result.blob.type), recording: true }]);
  }

  function addLink() {
    const link = parseLink(linkDraft);
    if (!link) {
      setNote(linkDraft.trim() ? t("works.feedbackLinkInvalid") : null);
      return;
    }
    if (links.length >= MAX_FEEDBACK_LINKS) {
      setNote(t("works.feedbackLinkLimit", { n: MAX_FEEDBACK_LINKS }));
      return;
    }
    setNote(null);
    if (!links.includes(link)) setLinks([...links, link]);
    setLinkDraft("");
    setLinkOpen(false);
  }

  function resetDraft() {
    setMessage("");
    setPhotos([]);
    setFiles([]);
    setLinks([]);
    setLinkDraft("");
    setLinkOpen(false);
    setNote(null);
  }

  // New: the conversation leaves the box; it stays in the inbox.
  function startNew() {
    setFeedbackId(null);
    setCanChat(false);
    setTurns([]);
    setState("idle");
  }

  // Escape closes the dialog as one layer (lib/escape-layers.ts): a card
  // under it stays open for the next Escape.
  useEscapeLayer(open && capture === null, close);
  // The + menu is a layer over the box: Escape and a press outside it close
  // the menu alone.
  useEscapeLayer(menuOpen, () => setMenuOpen(false));
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest('[data-feedback-menu], [data-track="feedback-add"]')) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menuOpen]);

  if (pathname.startsWith("/admin")) return null;
  // The phone page (SPEC.md §33): its note box and its tab bar fill the
  // foot of the screen, where the pill would lie on them.
  if (pathname === "/phone") return null;

  // Wire values stay "bug" | "idea" | "other"; only the chip label translates.
  const categoryLabel = {
    bug: t("works.feedbackBug"),
    idea: t("works.feedbackIdea"),
    other: t("works.feedbackOther"),
  } as const;

  const hasAttachment = photos.length > 0 || files.length > 0;
  const canSend = state !== "busy" && uploading === 0 && (message.trim() !== "" || hasAttachment);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    const trimmed = message.trim();
    // A link typed but not added goes too.
    const pending = parseLink(linkDraft);
    const allLinks = pending && !links.includes(pending) ? [...links, pending] : links;
    const carried = { message: trimmed, images: photos.map((p) => p.id), files: files.map((f) => f.id), links: allLinks };
    const post = (url: string, body: object) =>
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setState("busy");
    try {
      let id = feedbackId;
      let chat = canChat;
      // A later message of the conversation; a feedback that is gone (404)
      // gives way to a new one, so the words still arrive.
      let res = id && chat ? await post(`/api/feedback/${id}/messages`, carried) : null;
      if (!res || res.status === 404) {
        res = await post("/api/feedback", { category, page: pathname, ...carried });
        if (!res.ok) throw new Error();
        const made = (await res.json()) as { id?: string; conversation?: boolean };
        id = made.id ?? null;
        chat = Boolean(made.id && made.conversation);
        setFeedbackId(id);
        setCanChat(chat);
      } else if (!res.ok) throw new Error();
      setTurns((prev) => [...prev, { role: "user", text: trimmed, photos, files, links: allLinks, at: Date.now() }]);
      setState("idle");
      resetDraft();
      // The assistant's reply. No reply changes nothing: the message is sent.
      if (id && chat) {
        setReplying(true);
        try {
          const answer = await fetch(`/api/feedback/${id}/reply`, { method: "POST" });
          const { reply } = (answer.ok ? await answer.json() : {}) as { reply?: string | null };
          if (reply) setTurns((prev) => [...prev, { role: "assistant", text: reply, photos: [], files: [], links: [], at: Date.now() }]);
        } catch {
          // The message is sent; the box shows Sent alone.
        } finally {
          setReplying(false);
        }
      }
    } catch {
      setState("error");
    }
  }

  const started = turns.length > 0;
  const lastUser = turns.findLastIndex((turn) => turn.role === "user");
  const round = "flex size-10 shrink-0 items-center justify-center rounded-full";
  const menuRow = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-ink hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";
  const tablet = "flex flex-1 items-center justify-center gap-2 rounded-2xl bg-sand-200 px-4 py-3.5 text-sm font-semibold text-ink hover:bg-clay-100 hover:text-clay-800";

  return (
    <>
      {/* Feedback stands at the bottom left of every page, always in view
          (SPEC.md §18): a pill, above the mobile bottom bar. In the reader
          it is a tab on the window's left edge at md and up, above the hint
          line at the pane's foot: 24px wide, so it lies in the pane's
          margin and on no word of the article, even with the column at the
          pane's left edge (a floating note). Its paddings read crosswise:
          in a vertical writing mode px runs down the tab. Below md the
          reader's bottom bar has Feedback in More (FEEDBACK_OPEN_EVENT),
          and the guide's head has it too. On a phone's dashboard, full
          pages, and Settings it is a button in the header. */}
      <button
        onClick={(e) => {
          if (open) return close();
          opener.current = e.currentTarget;
          setOpen(true);
        }}
        data-feedback-button=""
        data-track="feedback-open"
        className={`fixed z-20 bg-card text-sand-700 shadow-lift hover:bg-clay-100 hover:text-clay-800 print:hidden ${
          inReader
            ? "bottom-14 left-0 rounded-r-xl px-3 py-1 text-xs leading-4 font-semibold [writing-mode:vertical-rl] max-md:hidden"
            : "bottom-[calc(64px+env(safe-area-inset-bottom))] left-4 rounded-full px-4 py-2 text-sm md:bottom-6"
        } ${onOffline || capture !== null ? "hidden" : ""} ${onDashboard || onFullPage || onSettings ? "max-sm:hidden" : ""}`}
      >
        {t("works.feedback")}
      </button>
      {/* A recording in flight: the box is away, and this pill counts the
          seconds and stops the recording. */}
      {typeof capture === "number" && (
        <div
          className="fixed bottom-6 left-4 z-30 flex items-center gap-3 rounded-full bg-ink py-2 pr-2 pl-4 text-paper shadow-float print:hidden"
          data-feedback-recording
          role="status"
        >
          <span className="size-2.5 animate-pulse rounded-full bg-red-500" aria-hidden />
          <span className="text-sm font-semibold tabular-nums">{clock(capture)}</span>
          <button
            type="button"
            onClick={() => recording.current?.stop()}
            data-track="feedback-record-stop"
            className="rounded-full bg-paper px-4 py-1.5 text-sm font-semibold text-ink hover:bg-clay-100"
          >
            {t("works.feedbackStop")}
          </button>
        </div>
      )}
      <Presence show={open && capture === null} exit="pop">
      {open && capture === null && (
        <div
          role="dialog"
          aria-label={t("works.feedback")}
          data-feedback-box
          className={`pop-in fixed bottom-16 z-30 flex max-h-[min(640px,calc(100dvh-5.5rem))] w-[400px] max-w-[calc(100vw-2rem)] flex-col rounded-[28px] bg-card shadow-float print:hidden ${
            inReader ? "left-10 max-md:left-4" : "left-4"
          }`}
          // A file dropped on the box is attached.
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            const dropped = Array.from(e.dataTransfer.files);
            if (dropped.length === 0) return;
            e.preventDefault();
            addAny(dropped);
          }}
        >
          <header className="flex items-center gap-2 px-5 pt-4 pb-2">
            <span className="font-display text-[20px]">{t("works.feedback")}</span>
            {started && (
              <button
                type="button"
                onClick={startNew}
                data-track="feedback-new"
                className="ml-auto rounded-full bg-sand-200 px-4 py-1.5 text-sm font-semibold text-ink hover:bg-clay-100 hover:text-clay-800"
              >
                {t("works.feedbackNew")}
              </button>
            )}
            {/* ✕ is the panel's one close, as every box's (NAV13-15).
                The typed words stay for the next open. */}
            <button
              type="button"
              onClick={close}
              aria-label={t("common.close")}
              data-tip={t("common.close")}
              data-track="feedback-close"
              className={`${round} -mr-2 text-sand-500 hover:bg-clay-100 hover:text-clay-700 ${started ? "" : "ml-auto"}`}
            >
              ✕
            </button>
          </header>

          <div ref={threadRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-3">
            {!started && (
              <>
                <div>
                  <p className="text-[17px] font-semibold text-ink">{t("works.feedbackHello")}</p>
                  <p className="mt-0.5 text-sm text-sand-600">{t("works.feedbackHelloBody")}</p>
                </div>
                <div className="flex gap-2" role="radiogroup" aria-label={t("works.feedback")}>
                  {(["bug", "idea", "other"] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={category === c}
                      onClick={() => setCategory(c)}
                      data-track={`feedback-category-${c}`}
                      className={`flex-1 rounded-full px-4 py-2.5 text-sm font-semibold ${
                        category === c ? "bg-ink text-paper" : "bg-sand-200 text-ink hover:bg-clay-100 hover:text-clay-800"
                      }`}
                    >
                      {categoryLabel[c]}
                    </button>
                  ))}
                </div>
                {canCapture && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void screenshot()} data-track="feedback-screenshot" className={tablet}>
                      <Glyph name="screenshot" />
                      {t("works.feedbackScreenshot")}
                    </button>
                    <button type="button" onClick={() => void record()} data-track="feedback-record" className={tablet}>
                      <Glyph name="record" />
                      {t("works.feedbackRecord")}
                    </button>
                  </div>
                )}
              </>
            )}
            {turns.map((turn, i) =>
              turn.role === "user" ? (
                <div key={i} className="flex flex-col items-end gap-1.5" data-feedback-turn="user">
                  {turn.text && (
                    <p className="max-w-[85%] rounded-[20px] rounded-br-md bg-clay px-4 py-2.5 text-sm whitespace-pre-wrap text-clay-fg">{turn.text}</p>
                  )}
                  <AttachedRow photos={turn.photos} files={turn.files} links={turn.links} t={t} />
                  {i === lastUser && <span className="text-[11px] text-sand-600">{t("works.feedbackSent")}</span>}
                </div>
              ) : (
                <div key={i} className="flex flex-col items-start gap-1" data-feedback-turn="assistant">
                  <span className="text-[11px] font-semibold text-sand-600">{t("works.feedbackAssistant")}</span>
                  <p className="max-w-[85%] rounded-[20px] rounded-bl-md bg-sand-200 px-4 py-2.5 text-sm whitespace-pre-wrap text-ink">{turn.text}</p>
                </div>
              ),
            )}
            {replying && (
              <div className="flex flex-col items-start gap-1" data-feedback-replying role="status" aria-label={t("works.feedbackWriting")}>
                <span className="text-[11px] font-semibold text-sand-600">{t("works.feedbackAssistant")}</span>
                <span className="flex gap-1 rounded-[20px] rounded-bl-md bg-sand-200 px-4 py-3.5">
                  {[0, 1, 2].map((dot) => (
                    <span key={dot} className="size-1.5 animate-pulse rounded-full bg-sand-500" style={{ animationDelay: `${dot * 200}ms` }} />
                  ))}
                </span>
              </div>
            )}
          </div>

          <form onSubmit={submit} className="relative space-y-2 px-4 pb-4">
            {note && <p className="px-1 text-xs text-red-600">{note}</p>}
            {state === "error" && <p className="px-1 text-xs text-red-600">{t("works.feedbackFailed")}</p>}
            {/* The message box: what is attached, the words, then + and Send. */}
            <div className="space-y-2 rounded-3xl bg-sand-200 p-2.5 ring-clay/50 focus-within:ring-2">
              <AttachedRow
                photos={photos}
                files={files}
                links={links}
                uploading={uploading}
                onRemovePhoto={(id) => setPhotos(photos.filter((x) => x.id !== id))}
                onRemoveFile={(id) => setFiles(files.filter((x) => x.id !== id))}
                onRemoveLink={(link) => setLinks(links.filter((x) => x !== link))}
                t={t}
              />
              {linkOpen && (
                <input
                  autoFocus
                  type="url"
                  value={linkDraft}
                  onChange={(e) => setLinkDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeKey(e)) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addLink();
                    }
                  }}
                  onBlur={() => {
                    addLink();
                    if (!linkDraft.trim()) setLinkOpen(false);
                  }}
                  placeholder={t("works.feedbackLinkPlaceholder")}
                  aria-label={t("works.feedbackLink")}
                  className="w-full rounded-full bg-card px-4 py-2 text-sm outline-none! placeholder:text-sand-500"
                />
              )}
              {/* The form opens with the caret in the message, by keys or by
                  a press, so the first letters typed land there. */}
              <textarea
                autoFocus
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                // Enter sends, Shift+Enter starts a line.
                onKeyDown={(e) => {
                  if (isImeKey(e) || e.key !== "Enter" || e.shiftKey) return;
                  e.preventDefault();
                  void submit();
                }}
                // A pasted picture goes in as a photo, a pasted file as a file.
                onPaste={(e) => {
                  const pasted = Array.from(e.clipboardData.files);
                  if (pasted.length === 0) return;
                  e.preventDefault();
                  addAny(pasted);
                }}
                placeholder={started ? t("works.feedbackReplyPlaceholder") : t("works.feedbackPlaceholder")}
                rows={started ? 1 : 3}
                className="block w-full resize-none bg-transparent px-2 pt-1 text-sm outline-none! placeholder:text-sand-500"
              />
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label={t("works.feedbackAdd")}
                  aria-expanded={menuOpen}
                  data-tip={t("works.feedbackAdd")}
                  data-track="feedback-add"
                  className={`${round} bg-card text-ink shadow-soft hover:bg-clay-100 hover:text-clay-800`}
                >
                  <Glyph name="plus" />
                </button>
                <button
                  type="submit"
                  disabled={!canSend}
                  aria-label={t("works.feedbackSend")}
                  data-tip={t("works.feedbackSend")}
                  data-track="feedback-send"
                  className={`${round} bg-clay text-clay-fg hover:bg-clay-600 disabled:opacity-40`}
                >
                  <Glyph name="send" />
                </button>
              </div>
            </div>
            <input
              ref={photoRef}
              type="file"
              accept={IMAGE_ACCEPT}
              multiple
              hidden
              data-feedback-photo-input
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (picked.length > 0) addAny(picked);
              }}
            />
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              data-feedback-file-input
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (picked.length > 0) addAny(picked);
              }}
            />
            {/* The + menu: every way to add to the message. */}
            {menuOpen && (
              <div className="menu-in absolute bottom-[72px] left-4 z-10 w-56 rounded-2xl bg-card p-1.5 shadow-float" role="menu" data-feedback-menu>
                {canCapture && (
                  <>
                    <button type="button" role="menuitem" onClick={() => void screenshot()} data-track="feedback-screenshot" className={menuRow}>
                      <Glyph name="screenshot" />
                      {t("works.feedbackScreenshot")}
                    </button>
                    <button type="button" role="menuitem" onClick={() => void record()} data-track="feedback-record" className={menuRow}>
                      <Glyph name="record" />
                      {t("works.feedbackRecord")}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={photos.length + uploading >= MAX_FEEDBACK_IMAGES}
                  onClick={() => {
                    setMenuOpen(false);
                    photoRef.current?.click();
                  }}
                  data-track="feedback-add-photo"
                  className={menuRow}
                >
                  <Glyph name="photo" />
                  {t("works.feedbackPhoto")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={files.length + uploading >= MAX_FEEDBACK_FILES}
                  onClick={() => {
                    setMenuOpen(false);
                    fileRef.current?.click();
                  }}
                  data-track="feedback-add-file"
                  className={menuRow}
                >
                  <Glyph name="file" />
                  {t("works.feedbackFile")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={links.length >= MAX_FEEDBACK_LINKS}
                  onClick={() => {
                    setMenuOpen(false);
                    setLinkOpen(true);
                  }}
                  data-track="feedback-add-link"
                  className={menuRow}
                >
                  <Glyph name="link" />
                  {t("works.feedbackLink")}
                </button>
              </div>
            )}
          </form>
        </div>
      )}
      </Presence>
    </>
  );
}
