"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDownIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";

// A long note or annotation, rendered (SPEC.md §6): the card opens on a
// preview — the first lines of the body, the last one fading out — with More
// under it. More shows the body whole and Less puts the preview back. A body
// under the limit draws whole and shows no button. A search shows the body
// whole, so a match is never under the cut. The body's words are never
// changed: the cut is a height.
const LIMIT = 320; // px: a body taller than this is long
const PREVIEW = 184; // px: the preview's height, about seven lines

export function LongBody({
  children,
  whole = false,
  onLong,
  className = "",
}: {
  children: React.ReactNode;
  /** Show the body whole whatever its height: a search, an editor's view. */
  whole?: boolean;
  /** Says whether the body is long, when that changes. */
  onLong?: (long: boolean) => void;
  className?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const told = useRef(onLong);
  useEffect(() => {
    told.current = onLong;
  });
  useEffect(() => {
    told.current?.(long);
  }, [long]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setLong(el.scrollHeight > LIMIT);
    measure();
    const watch = new ResizeObserver(measure);
    for (const child of el.children) watch.observe(child);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const cut = long && !open && !whole;
  return (
    <div className={`long-body ${className}`} data-long={long ? "" : undefined} data-cut={cut ? "" : undefined}>
      <div ref={ref} className="long-body-text" style={cut ? { maxHeight: PREVIEW } : undefined}>
        {children}
      </div>
      {long && !whole && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const card = ref.current?.closest<HTMLElement>("[data-note-id], [data-annotation-id]");
            setOpen(!open);
            // Less leaves the card's top in view.
            if (open && card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "nearest" });
          }}
          data-track={open ? "long-less" : "long-more"}
          aria-expanded={open}
          className="long-body-more"
        >
          {t(open ? "common.less" : "common.more")}
          <ChevronDownIcon size={11} className={open ? "rotate-180" : undefined} />
        </button>
      )}
    </div>
  );
}
