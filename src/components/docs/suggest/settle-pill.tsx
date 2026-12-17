"use client";

import type { Editor } from "@tiptap/react";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { settleSuggestions } from "@/components/docs/ext/suggest";
import { CheckIcon, CloseIcon } from "@/components/docs/icons";
import { useT } from "@/components/lang-provider";

// The tick and the cross at one of the assistant's suggestions (SPEC.md
// §29): a press on the suggestion's words puts the caret in it, and the two
// buttons stand over its first line. The tick accepts it, the cross rejects
// it. The card in the margin says what the suggestion changes.

const GAP = 6;
const HEIGHT = 34;
const WIDTH = 64;
const WIDE = 320;

export function SettlePill({ editor, id }: { editor: Editor; id: string }) {
  const t = useT();
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      const el = editor.view.dom.querySelector(`[data-suggestion="${CSS.escape(id)}"]`);
      // A wrapper the layout skips has no box of its own: its first child has.
      const box = el && getComputedStyle(el).display === "contents" ? el.firstElementChild : el;
      const rect = box?.getClientRects()[0];
      if (!rect) return setAt(null);
      const top = rect.top - HEIGHT - GAP;
      // A whole line's suggestion: the buttons stand at the line's end, where
      // the line above has fewest words to cover.
      const left = rect.width > WIDE ? rect.right - WIDTH : rect.left;
      setAt({ left: Math.max(8, left), top: top < 8 ? rect.bottom + GAP : top });
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    editor.on("transaction", later);
    document.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", later);
      document.removeEventListener("scroll", later, true);
      window.removeEventListener("resize", later);
    };
  }, [editor, id]);
  if (!at) return null;
  return createPortal(
    <div
      data-selection-popover
      data-settle-pill={id}
      role="group"
      aria-label={t("docsSuggest.suggestion")}
      // The caret stays in the suggestion, so the buttons stay.
      onMouseDown={(e) => e.preventDefault()}
      className="docs-settle-pill"
      style={at}
    >
      <button
        type="button"
        onClick={() => settleSuggestions(editor, true, id)}
        data-track="suggestion-pill-accept"
        aria-label={t("docsSuggest.acceptSuggestion")}
        data-tip={t("docsSuggest.acceptSuggestion")}
      >
        <CheckIcon size={18} />
      </button>
      <button
        type="button"
        onClick={() => settleSuggestions(editor, false, id)}
        data-track="suggestion-pill-reject"
        aria-label={t("docsSuggest.rejectSuggestion")}
        data-tip={t("docsSuggest.rejectSuggestion")}
      >
        <CloseIcon size={18} />
      </button>
    </div>,
    document.body,
  );
}
