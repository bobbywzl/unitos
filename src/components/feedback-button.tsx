"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { IMAGE_ACCEPT, MAX_IMAGE_BYTES, uploadImage } from "@/lib/images";
import { captureOpener, returnFocus, useEscapeLayer } from "@/lib/escape-layers";
import { readAccountCookie } from "@/lib/tab-account";
import { isImeKey } from "@/lib/ime";
import { useT } from "@/components/lang-provider";
import { Presence } from "@/components/presence";

// Photos and links on feedback (SPEC.md §18): the same caps the route holds.
const MAX_PHOTOS = 6;
const MAX_LINKS = 10;

type Photo = { id: string; url: string; name: string };
type Category = "bug" | "idea" | "other";

// Typed words survive (CLAUDE.md rule zero 6): the form's words, photos and
// links stay in the browser until the server confirms the send, one draft
// per account. A failed send, a reload or a closed tab keeps them for the
// next open.
type FeedbackDraft = { category: Category; message: string; links: string[]; linkDraft: string; photos: Photo[] };

const feedbackDraftKey = () => `unitos:draft:feedback:${readAccountCookie() ?? "reader"}`;

function readFeedbackDraft(): FeedbackDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(feedbackDraftKey()) ?? "null");
    if (!parsed || typeof parsed !== "object") return null;
    const d = parsed as Record<string, unknown>;
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const photos = Array.isArray(d.photos)
      ? d.photos.filter(
          (x): x is Photo =>
            Boolean(x) && typeof x === "object" && ["id", "url", "name"].every((k) => typeof (x as Record<string, unknown>)[k] === "string"),
        )
      : [];
    return {
      category: d.category === "idea" || d.category === "other" ? d.category : "bug",
      message: typeof d.message === "string" ? d.message : "",
      links: strings(d.links),
      linkDraft: typeof d.linkDraft === "string" ? d.linkDraft : "",
      photos,
    };
  } catch {
    return null;
  }
}

function writeFeedbackDraft(draft: FeedbackDraft) {
  try {
    const empty = !draft.message.trim() && !draft.linkDraft.trim() && draft.links.length === 0 && draft.photos.length === 0;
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
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  // Photos already uploaded (POST /api/images), links added, the link being
  // typed, and the one note under the form about either.
  const [photos, setPhotos] = useState<Photo[]>(kept?.photos ?? []);
  const [links, setLinks] = useState<string[]>(kept?.links ?? []);
  const [linkDraft, setLinkDraft] = useState(kept?.linkDraft ?? "");
  const [linkOpen, setLinkOpen] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Each change goes to the draft at once.
  useEffect(() => {
    writeFeedbackDraft({ category, message, links, linkDraft, photos });
  }, [category, message, links, linkDraft, photos]);
  // The control that opened the form: Escape and ✕ give the focus back to
  // it. The guide's Feedback goes with the guide; then ? (or More) takes it.
  const opener = useRef<HTMLElement | null>(null);
  const close = () => {
    setOpen(false);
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

  async function addPhotos(files: File[]) {
    setNote(null);
    const room = MAX_PHOTOS - photos.length - uploading;
    if (files.length > room) {
      setNote(t("works.feedbackPhotoLimit", { n: MAX_PHOTOS }));
      files = files.slice(0, Math.max(0, room));
    }
    for (const file of files) {
      if (file.size > MAX_IMAGE_BYTES) {
        setNote(t("works.feedbackPhotoFailed"));
        continue;
      }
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

  function addLink() {
    const link = parseLink(linkDraft);
    if (!link) {
      setNote(linkDraft.trim() ? t("works.feedbackLinkInvalid") : null);
      return;
    }
    if (links.length >= MAX_LINKS) {
      setNote(t("works.feedbackLinkLimit", { n: MAX_LINKS }));
      return;
    }
    setNote(null);
    if (!links.includes(link)) setLinks([...links, link]);
    setLinkDraft("");
  }

  function reset() {
    setMessage("");
    setPhotos([]);
    setLinks([]);
    setLinkDraft("");
    setLinkOpen(false);
    setNote(null);
  }

  // Escape closes the dialog as one layer (lib/escape-layers.ts): a card
  // under it stays open for the next Escape.
  useEscapeLayer(open, close);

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

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || state === "busy" || uploading > 0) return;
    // A link typed but not added goes too.
    const pending = parseLink(linkDraft);
    const allLinks = pending && !links.includes(pending) ? [...links, pending] : links;
    setState("busy");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          message: trimmed,
          page: pathname,
          images: photos.map((p) => p.id),
          links: allLinks,
        }),
      });
      if (!res.ok) throw new Error();
      setState("sent");
      reset();
      setTimeout(() => {
        setState("idle");
        setOpen(false);
      }, 1200);
    } catch {
      setState("error");
    }
  }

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
        } ${onOffline ? "hidden" : ""} ${onDashboard || onFullPage || onSettings ? "max-sm:hidden" : ""}`}
      >
        {t("works.feedback")}
      </button>
      <Presence show={open} exit="pop">
      {open && (
        <div
          className={`pop-in fixed bottom-16 z-30 w-80 max-w-[calc(100vw-2rem)] rounded-[28px] bg-card p-5 shadow-float print:hidden ${
            inReader ? "left-10" : "left-4"
          }`}
        >
          <form onSubmit={submit} className="space-y-2">
            <div className="flex items-center gap-1">
              {(["bug", "idea", "other"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    category === c
                      ? "bg-ink text-paper"
                      : "bg-sand-100 text-sand-600 hover:text-clay-800"
                  }`}
                >
                  {categoryLabel[c]}
                </button>
              ))}
              {/* ✕ is the panel's one close, as every box's (NAV13-15).
                  The typed words stay for the next open. */}
              <button
                type="button"
                onClick={close}
                aria-label={t("common.close")}
                data-tip={t("common.close")}
                data-track="feedback-close"
                className="-mr-1.5 ml-auto flex size-7 items-center justify-center rounded-full text-sand-500 hover:bg-clay-100 hover:text-clay-700"
              >
                ✕
              </button>
            </div>
            {/* The form opens with the caret in the message, by keys or by
                a press, so the first letters typed land there. */}
            <textarea
              autoFocus
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              // A pasted image goes in as a photo.
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
                if (files.length === 0) return;
                e.preventDefault();
                void addPhotos(files);
              }}
              placeholder={t("works.feedbackPlaceholder")}
              rows={4}
              className="w-full rounded-2xl bg-sand-100 p-3 text-sm outline-none placeholder:text-sand-500"
            />
            {/* Photos and links (SPEC.md §18): each one a chip with its ×. */}
            {(photos.length > 0 || uploading > 0) && (
              <div className="flex flex-wrap gap-1.5" data-feedback-photos>
                {photos.map((p) => (
                  <span key={p.id} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={p.name} className="size-12 rounded-lg object-cover" />
                    <button
                      type="button"
                      onClick={() => setPhotos(photos.filter((x) => x.id !== p.id))}
                      aria-label={t("works.feedbackRemovePhoto")}
                      data-tip={t("works.feedbackRemovePhoto")}
                      className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-ink text-[10px] leading-none text-paper"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {uploading > 0 && <span className="size-12 animate-pulse rounded-lg bg-sand-200" aria-hidden />}
              </div>
            )}
            {links.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" data-feedback-links>
                {links.map((link) => (
                  <li key={link} className="flex max-w-full items-center gap-1 rounded-full bg-sand-100 px-2.5 py-0.5 text-[11px] text-sand-700">
                    <span className="truncate">{link.replace(/^https?:\/\//i, "")}</span>
                    <button
                      type="button"
                      onClick={() => setLinks(links.filter((x) => x !== link))}
                      aria-label={t("works.feedbackRemoveLink")}
                      data-tip={t("works.feedbackRemoveLink")}
                      className="text-sand-500 hover:text-clay-800"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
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
                onBlur={addLink}
                placeholder={t("works.feedbackLinkPlaceholder")}
                aria-label={t("works.feedbackAddLink")}
                className="w-full rounded-full bg-sand-100 px-3 py-1.5 text-xs outline-none placeholder:text-sand-500"
              />
            )}
            <div className="flex gap-1.5">
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_ACCEPT}
                multiple
                hidden
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length > 0) void addPhotos(files);
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={photos.length + uploading >= MAX_PHOTOS}
                data-track="feedback-add-photo"
                data-tip={t("works.feedbackAddPhotoTitle")}
                className="rounded-full bg-sand-100 px-2.5 py-1 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
              >
                + {t("works.feedbackAddPhoto")}
              </button>
              <button
                type="button"
                onClick={() => setLinkOpen(true)}
                disabled={links.length >= MAX_LINKS}
                data-track="feedback-add-link"
                className="rounded-full bg-sand-100 px-2.5 py-1 text-[11px] font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40"
              >
                + {t("works.feedbackAddLink")}
              </button>
            </div>
            {note && <p className="text-xs text-red-600">{note}</p>}
            {state === "error" && (
              <p className="text-xs text-red-600">{t("works.feedbackFailed")}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                disabled={state === "busy" || uploading > 0 || !message.trim()}
                className="rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:bg-clay-600 disabled:opacity-40"
              >
                {state === "sent"
                  ? t("works.feedbackSent")
                  : state === "busy"
                    ? t("works.feedbackSending")
                    : t("works.feedbackSend")}
              </button>
            </div>
          </form>
        </div>
      )}
      </Presence>
    </>
  );
}
