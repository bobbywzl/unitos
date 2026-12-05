"use client";

import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/components/lang-provider";
import { useSpeech } from "@/components/voice/use-speech";
import { cleanSpoken, VOICE_CLEAN_RUN_CHARS, worthCleaning } from "@/lib/voice/clean";
import { cleansUp, voiceTypingAvailable } from "@/lib/voice/dictation";
import { glueBefore, spokenPieces, VOICE_LANGUAGES } from "@/lib/voice-typing";
import { CloseIcon } from "@/components/docs/icons";
import { keepFocus } from "@/components/docs/menu";
import { DragIcon } from "@/components/docs/insert/icons";

// Voice typing (Ctrl+Shift+S), as Google Docs does it (SPEC.md §29, typing):
// the toolbar's microphone starts listening at once, as every other
// surface's microphone does, and opens the box at the left of the page as
// its listening card; the toolbar's microphone again, or the box's, stops. What is heard goes in at the caret: written out by the voice
// model after each pause where the server has it, else by the browser's
// speech service as it is said, where "period", "comma", "new line", and
// the like type what they name. The
// listening and the words are shared with every surface's microphone
// button (lib/voice-typing.ts, components/voice/use-speech.ts). When the
// microphone turns off, the words typed since it turned on are cleaned up
// (lib/voice/clean.ts): written again without the fillers, the false
// starts, and the repeats, in the place of the words typed, as one step
// that Undo takes back.

// After the microphone turns off, the last words may still land: the
// clean-up starts once nothing has been typed for this long.
const CLEAN_AFTER_MS = 700;

/** The words typed by voice in a row, in one paragraph: where they are in
    the document, kept in place through every change, and what they are. */
type DocRun = { from: number; to: number; text: string };

const runText = (editor: Editor, run: { from: number; to: number }) =>
  run.to <= editor.state.doc.content.size ? editor.state.doc.textBetween(run.from, run.to, "\n", "\n") : "";

/** Types a heard phrase at the editor's caret. */
export function typeHeard(editor: Editor, phrase: string, english: boolean, written = false): void {
  const before = editor.state.selection.$from.nodeBefore?.text?.slice(-1) ?? "";
  let first = true;
  for (const piece of spokenPieces(phrase.trim(), english, written)) {
    if ("lineBreak" in piece) editor.chain().setHardBreak().run();
    else if ("paragraph" in piece) editor.chain().splitBlock().run();
    else editor.chain().insertContent((first ? glueBefore(before, piece.text) : "") + piece.text).run();
    first = false;
  }
}

export function VoiceTyping({ editor, open, onClose }: { editor: Editor; open: boolean; onClose: () => void }) {
  const t = useT();
  const runRef = useRef<DocRun | null>(null);
  const cleaningRef = useRef<Set<DocRun>>(new Set());
  const abortRef = useRef<AbortController | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const quietRef = useRef(true);
  const [cleaning, setCleaning] = useState(false);

  /** End the run being typed and clean it up: its words are replaced when
      the answer comes, when they are still in the document as typed. */
  const finishRun = () => {
    const run = runRef.current;
    runRef.current = null;
    if (!run || !worthCleaning(run.text)) return;
    const lead = /^\s*/.exec(run.text)?.[0] ?? "";
    const trail = /\s*$/.exec(run.text)?.[0] ?? "";
    abortRef.current ??= new AbortController();
    cleaningRef.current.add(run);
    setCleaning(true);
    void cleanSpoken(run.text.trim(), abortRef.current.signal).then((cleaned) => {
      cleaningRef.current.delete(run);
      setCleaning(cleaningRef.current.size > 0);
      if (cleaned === null || editor.isDestroyed || !editor.isEditable) return;
      const { doc } = editor.state;
      if (run.from >= run.to || run.to > doc.content.size || runText(editor, run) !== run.text) return;
      if (!doc.resolve(run.from).sameParent(doc.resolve(run.to))) return;
      editor.view.dispatch(editor.state.tr.insertText(lead + cleaned + trail, run.from, run.to));
    });
  };
  const finishRunRef = useRef(finishRun);
  useEffect(() => {
    finishRunRef.current = finishRun;
  });

  const finishWhenQuiet = () => {
    if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
    finishTimerRef.current = null;
    if (!quietRef.current || !runRef.current) return;
    finishTimerRef.current = window.setTimeout(() => {
      finishTimerRef.current = null;
      finishRunRef.current();
    }, CLEAN_AFTER_MS);
  };

  // Every run keeps its place through the changes made around it.
  useEffect(() => {
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean; mapping: { map: (pos: number, assoc?: number) => number } } }) => {
      if (!transaction.docChanged) return;
      for (const run of [runRef.current, ...cleaningRef.current]) {
        if (!run) continue;
        run.from = transaction.mapping.map(run.from, 1);
        run.to = Math.max(run.from, transaction.mapping.map(run.to, -1));
      }
    };
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
    };
  }, [editor]);

  const speech = useSpeech((phrase, english, written) => {
    if (!cleansUp()) {
      typeHeard(editor, phrase, english, written);
      return;
    }
    // The phrase joins the run when it is typed where the run ends.
    const at = editor.state.selection.from;
    let run = runRef.current;
    if (run && (at !== run.to || runText(editor, run) !== run.text)) {
      finishRun();
      run = null;
    }
    const breaks = spokenPieces(phrase.trim(), english, written).some((piece) => !("text" in piece));
    // A new run starts at the caret; the transaction listener must not move
    // its start with the words typed there, so the run is made after them.
    typeHeard(editor, phrase, english, written);
    const now = editor.state.selection.from;
    if (breaks || now < at) {
      // A run stays in one paragraph: it ends before a phrase that breaks the line.
      finishRun();
      return;
    }
    const from = run ? run.from : at;
    run = { from, to: now, text: runText(editor, { from, to: now }) };
    runRef.current = run;
    if (run.text.length >= VOICE_CLEAN_RUN_CHARS && /[.!?。！？]\s*$/.test(run.text)) finishRun();
    finishWhenQuiet();
  });
  const { listening, status, setStatus, interim, pending, language, stop } = speech;

  useEffect(() => {
    quietRef.current = !listening && !pending;
    finishWhenQuiet();
  }, [listening, pending]);

  // The box closed for good: no clean-up lands.
  useEffect(
    () => () => {
      if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
      abortRef.current?.abort();
    },
    [],
  );
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const start = () => {
    if (speech.start()) editor.commands.focus();
  };
  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  });

  // The box opens at the left of the page, near its top, and listening
  // starts with it: the press that opened it is the press that starts.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const page = editor.view.dom.closest<HTMLElement>("[data-docs-page]");
      const rect = page?.getBoundingClientRect();
      setPos({ left: Math.max(12, (rect?.left ?? 80) - 150), top: Math.max(80, (rect?.top ?? 120) + 24) });
      if (!voiceTypingAvailable()) setStatus("unsupported");
      else startRef.current();
    });
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [open, editor, stop, setStatus]);

  const drag = (e: React.PointerEvent) => {
    if (!pos) return;
    const startX = e.clientX - pos.left;
    const startY = e.clientY - pos.top;
    const move = (ev: PointerEvent) => setPos({ left: ev.clientX - startX, top: ev.clientY - startY });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (!open || typeof document === "undefined") return null;
  const message =
    status === "unsupported"
      ? t("docsTyping.voiceUnsupported")
      : status === "blocked"
        ? t("docsTyping.voiceBlocked")
        : status === "trouble"
          ? t("docsTyping.voiceTrouble")
          : pending
            ? t("docsTyping.writing")
            : listening
              ? interim || t("docsTyping.listening")
              : cleaning
                ? t("docsTyping.cleaning")
                : "";
  return createPortal(
    <div
      className="docs-voice"
      role="dialog"
      aria-label={t("docsTyping.voiceTyping")}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
      data-edit-control
      data-docs-typing
      onMouseUp={(e) => e.stopPropagation()}
    >
      <div className="docs-voice-head" onPointerDown={drag}>
        <DragIcon size={18} />
        <button
          type="button"
          className="docs-icon-btn"
          aria-label={t("docs.close")}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={keepFocus}
          onClick={() => {
            stop();
            onClose();
          }}
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <select
        className="docs-voice-lang"
        aria-label={t("docsTyping.voiceLanguage")}
        value={language}
        onChange={(e) => speech.setLanguage(e.target.value)}
      >
        {VOICE_LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={`docs-voice-mic${listening ? " docs-voice-on" : ""}`}
        aria-pressed={listening}
        aria-label={listening ? t("docsTyping.clickToStop") : t("docsTyping.clickToSpeak")}
        data-tip={listening ? t("docsTyping.clickToStop") : t("docsTyping.clickToSpeak")}
        onMouseDown={keepFocus}
        onClick={() => (listening ? stop() : start())}
        disabled={status === "unsupported"}
      >
        <svg width={40} height={40} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">
          <path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" />
        </svg>
      </button>
      {message && (
        <p className="docs-voice-status" aria-live="polite">
          {message}
        </p>
      )}
    </div>,
    document.body,
  );
}
