"use client";

import hljs from "highlight.js/lib/common";
import { useMemo } from "react";

// A code box's code in syntax colors (components/markdown-rich.tsx). Loaded
// on the first code box, so a page with no code never carries the
// highlighter. highlight.js escapes the code it colors: its output holds
// spans and the code's own characters, nothing else.
export default function HighlightedCode({ code, lang }: { code: string; lang: string }) {
  const html = useMemo(() => {
    try {
      return lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value : null;
    } catch {
      return null;
    }
  }, [code, lang]);
  if (html === null) return <code>{code}</code>;
  return <code dangerouslySetInnerHTML={{ __html: html }} />;
}
