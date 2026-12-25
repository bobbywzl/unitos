"use client";

import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo } from "react";
import { KATEX_MACROS } from "@/lib/katex";

// A formula of an answer or a note, drawn with KaTeX
// (components/markdown-rich.tsx). Loaded on the first formula. A TeX KaTeX
// cannot parse shows as it was written: never invented content.
export default function MathView({ tex, display, raw }: { tex: string; display: boolean; raw: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, {
        displayMode: display,
        throwOnError: true,
        strict: "ignore",
        output: "htmlAndMathml",
        macros: { ...KATEX_MACROS },
      });
    } catch {
      return null;
    }
  }, [tex, display]);
  if (html === null) return <span>{raw}</span>;
  return <span className={display ? "md-math-display" : "md-math"} dangerouslySetInnerHTML={{ __html: html }} />;
}
