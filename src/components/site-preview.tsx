"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLang } from "@/components/lang-provider";
import type { SitePreview } from "@/lib/site-preview";

// The site preview (SPEC.md §6): a hover on a web link shows a card with
// what the page says about itself — its picture, the site's icon and name,
// the page's title and description, the author and the date. The card is a
// link to the page too. One read per address per tab; the server keeps its
// own copy (lib/site-preview.ts). A touch screen has no hover and no card.

const OPEN_MS = 350;
const CLOSE_MS = 180;
const WIDTH = 340;
const GAP = 8;
const EDGE = 12;

const read = new Map<string, Promise<SitePreview | null>>();

function loadPreview(href: string): Promise<SitePreview | null> {
  let answer = read.get(href);
  if (!answer) {
    answer = fetch(`/api/site-preview?url=${encodeURIComponent(href)}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ preview: SitePreview | null }>) : { preview: null }))
      .then((body) => body.preview)
      .catch(() => null);
    read.set(href, answer);
  }
  return answer;
}

function hostOf(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return href;
  }
}

function dateText(iso: string | null, lang: string): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", { year: "numeric", month: "short", day: "numeric" }).format(new Date(iso));
  } catch {
    return null;
  }
}

/** A picture that leaves no hole when the site does not serve it. */
function Picture({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  // eslint-disable-next-line @next/next/no-img-element -- another site's picture, at its own address
  return <img src={src} alt="" className={className} referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setFailed(true)} />;
}

type Place = { left: number; top: number; above: boolean };

function Card({
  href,
  label,
  anchor,
  onEnter,
  onLeave,
}: {
  href: string;
  label: string;
  anchor: DOMRect;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const lang = useLang();
  const ref = useRef<HTMLAnchorElement>(null);
  const [preview, setPreview] = useState<SitePreview | null | undefined>(undefined);
  const [place, setPlace] = useState<Place | null>(null);

  useEffect(() => {
    let live = true;
    void loadPreview(href).then((p) => {
      if (live) setPreview(p);
    });
    return () => {
      live = false;
    };
  }, [href]);

  // Under the link; over it when the window has no room under.
  useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0;
    const width = Math.min(WIDTH, window.innerWidth - 2 * EDGE);
    const left = Math.max(EDGE, Math.min(anchor.left, window.innerWidth - width - EDGE));
    const under = anchor.bottom + GAP;
    const above = under + height > window.innerHeight - EDGE && anchor.top - GAP - height >= EDGE;
    setPlace({ left, top: above ? anchor.top - GAP - height : under, above });
  }, [anchor, preview]);

  const host = preview?.host ?? hostOf(href);
  const date = dateText(preview?.published ?? null, lang);
  const foot = [preview?.site ? host : null, preview?.author, date].filter(Boolean).join(" · ");
  return createPortal(
    <a
      ref={ref}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      draggable={false}
      data-site-preview=""
      data-track="site-preview-open"
      className="site-preview"
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? "visible" : "hidden" }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      {preview?.image && <Picture src={preview.image} className="site-preview-image" />}
      <span className="site-preview-body">
        <span className="site-preview-site">
          {preview?.icon && <Picture src={preview.icon} className="site-preview-icon" />}
          <span>{preview?.site ?? host}</span>
        </span>
        <span className="site-preview-title">{preview?.title ?? label}</span>
        {preview === undefined && <span className="site-preview-wait" aria-hidden="true" />}
        {preview?.description && <span className="site-preview-description">{preview.description}</span>}
        {foot && <span className="site-preview-foot">{foot}</span>}
      </span>
    </a>,
    document.body,
  );
}

/** A web link that shows its site preview on hover. */
export function SitePreviewLink({
  href,
  children,
  ...props
}: Omit<React.ComponentProps<"a">, "href"> & { href: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const timer = useRef<number | null>(null);
  const [open, setOpen] = useState<{ anchor: DOMRect; label: string } | null>(null);
  const anchor = open?.anchor ?? null;

  const wait = useCallback((ms: number, then: () => void) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(then, ms);
  }, []);
  const stay = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const close = useCallback(() => wait(CLOSE_MS, () => setOpen(null)), [wait]);

  useEffect(() => () => stay(), [stay]);

  // A scroll moves the link from under the card; Escape closes it.
  useEffect(() => {
    if (!anchor) return;
    const shut = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.target instanceof Element && e.target.closest("[data-site-preview]")) return;
      setOpen(null);
    };
    window.addEventListener("scroll", shut, true);
    window.addEventListener("keydown", shut);
    return () => {
      window.removeEventListener("scroll", shut, true);
      window.removeEventListener("keydown", shut);
    };
  }, [anchor]);

  return (
    <>
      <a
        ref={ref}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        {...props}
        onMouseEnter={(e) => {
          props.onMouseEnter?.(e);
          if (!window.matchMedia("(hover: hover)").matches) return;
          if (anchor) return stay();
          void loadPreview(href);
          wait(OPEN_MS, () => {
            const el = ref.current;
            if (!el) return;
            // A link over two lines: the line the pointer is on.
            const rects = Array.from(el.getClientRects());
            const at = rects.find((r) => e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2) ?? el.getBoundingClientRect();
            setOpen({ anchor: at, label: el.textContent?.trim() ?? "" });
          });
        }}
        onMouseLeave={(e) => {
          props.onMouseLeave?.(e);
          if (anchor) close();
          else stay();
        }}
      >
        {children}
      </a>
      {open && <Card href={href} label={open.label} anchor={open.anchor} onEnter={stay} onLeave={close} />}
    </>
  );
}
