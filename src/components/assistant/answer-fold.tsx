"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDownIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";

// An assistant answer the reader can fold (SPEC.md §7): Less under the
// answer cuts it to a preview, the first lines with the last one fading out,
// and More shows it whole again. An answer opens whole. An answer under the
// limit shows no button. The answer's words are never changed: the cut is a
// height, kept for as long as the answer stays on screen. A caller keys the
// fold by the answer's first words, so another answer in the same place
// opens whole.
const LIMIT = 168; // px: an answer taller than this can fold, about seven lines
const PREVIEW = 76; // px: the preview's height, about three lines

export function AnswerFold({ children }: { children: React.ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [folded, setFolded] = useState(false);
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
  const cut = long && folded;
  return (
    <div className="answer-fold" data-answer-fold="" data-cut={cut ? "" : undefined}>
      <div ref={ref} className="answer-fold-text" style={cut ? { maxHeight: PREVIEW } : undefined}>
        {children}
      </div>
      {long && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const box = ref.current?.parentElement;
            setFolded(!folded);
            // Less leaves the answer's top in view.
            if (!folded && box) requestAnimationFrame(() => box.scrollIntoView({ block: "nearest" }));
          }}
          data-track={folded ? "answer-more" : "answer-less"}
          aria-expanded={!folded}
          className="answer-fold-more"
        >
          {t(folded ? "common.more" : "common.less")}
          <ChevronDownIcon size={11} className={folded ? undefined : "rotate-180"} />
        </button>
      )}
    </div>
  );
}
