"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MicIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { caretAt, fieldText, isTextField, replaceRun, type Field, type Run } from "@/components/voice/field-run";
import { useSpeech } from "@/components/voice/use-speech";
import { cleanSpoken, VOICE_CLEAN_RUN_CHARS, worthCleaning } from "@/lib/voice/clean";
import { cleansUp } from "@/lib/voice/dictation";
import { glueBefore, spokenPieces, VOICE_LANGUAGES } from "@/lib/voice-typing";

const STATUS_MS = 5000;

// Voice typing beside a text box (SPEC.md §29, typing): a microphone button
// that types what is heard at the box's caret, as the page editor's
// microphone box does in a document. A click starts listening, a second
// click stops it; listening goes on through pauses. With the voice model set
// on the server, the model writes each phrase out after its pause, with its
// punctuation, in the language spoken; else the browser's speech service
// types the words as they are said, and "period", "comma", and the like type
// what they name, in English. "new line" and "new paragraph" break the line
// either way. While it listens, a small card over the button shows the words
// heard so far (or that a phrase is being written out) and the language it
// listens in; the language is one choice
// per browser, picked in the page editor's microphone box, else the app's
// language. The card takes no clicks, so a card or a menu the box sits in
// never reads a click on it as a click outside. The words go in as typing does — the box's
// own input event — so every box keeps its draft, its undo, and its save as
// for typed words.
//
// The clean-up (lib/voice/clean.ts): when the microphone turns off, the
// words typed by voice since it turned on are written again by AI without
// the fillers, the false starts, and the repeats, and put in the place of
// the words typed, as typing does, so Undo brings the words back. A press or
// a key that would send or close the box waits for the clean-up as it waits
// for the words. The words stay as typed when the clean-up fails, or when
// the reader changed them meanwhile.

// After the microphone turns off, the last words may still land: the
// clean-up starts once nothing has been typed for this long.
const CLEAN_AFTER_MS = 700;

const FIELD_SELECTOR = 'textarea, input:not([type]), input[type="text"], input[type="search"], [contenteditable]:not([contenteditable="false"])';

/** The box the button types into: the one it is given, else the nearest box
    in the button's own surroundings. */
function findField(button: HTMLElement | null, field?: RefObject<Field | null>): Field | null {
  if (field) return field.current;
  for (let el = button?.parentElement ?? null; el; el = el.parentElement) {
    const found = el.querySelector<HTMLElement>(FIELD_SELECTOR);
    if (found) return found;
  }
  return null;
}

/** The character before the caret. */
function charBefore(el: Field): string {
  if (isTextField(el)) {
    const at = el.selectionStart ?? el.value.length;
    return el.value.slice(at - 1, at);
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return "";
  const range = sel.getRangeAt(0).cloneRange();
  range.selectNodeContents(el);
  range.setEnd(sel.anchorNode!, sel.anchorOffset);
  return range.toString().slice(-1);
}

/** Types text at the caret as typing does. A browser that refuses the
    command gets the text set in place, with the input event the box listens
    for. */
function insert(el: Field, text: string): void {
  if (document.execCommand("insertText", false, text)) return;
  if (isTextField(el)) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    el.setRangeText(text, start, end, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function typeHeardInto(el: Field, phrase: string, english: boolean, written = false): void {
  if (!el.isConnected || (isTextField(el) && (el.disabled || el.readOnly))) return;
  if (document.activeElement !== el) el.focus();
  const singleLine = el instanceof HTMLInputElement;
  let first = true;
  for (const piece of spokenPieces(phrase.trim(), english, written)) {
    if ("text" in piece) {
      insert(el, (first ? glueBefore(charBefore(el), piece.text) : "") + piece.text);
    } else if (singleLine) {
      insert(el, " ");
    } else if (isTextField(el)) {
      insert(el, "lineBreak" in piece ? "\n" : "\n\n");
    } else {
      document.execCommand("lineBreak" in piece ? "insertLineBreak" : "insertParagraph");
    }
    first = false;
  }
}

// With the voice model the words of the last phrase arrive a moment after
// they were said (lib/voice/dictation.ts). A press or a key that would close
// or send the box waits for them and for their clean-up, this long at most.
const WORDS_WAIT_MS = 8000;

function wordsIn(waiting: Promise<void>): Promise<void> {
  return Promise.race([waiting, new Promise<void>((resolve) => window.setTimeout(resolve, WORDS_WAIT_MS))]);
}

// True while a held press is being played again: the listeners that hold a
// press let their own replay through.
let replaying = false;

/** A press held back until the words were in, played again where it landed. */
function replayPress(target: Element, x: number, y: number): void {
  const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0 };
  replaying = true;
  try {
    target.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1, pointerId: 1, isPrimary: true }));
    target.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
    target.dispatchEvent(new PointerEvent("pointerup", { ...init, pointerId: 1, isPrimary: true }));
    target.dispatchEvent(new MouseEvent("mouseup", init));
    target.dispatchEvent(new MouseEvent("click", { ...init, detail: 1 }));
  } finally {
    replaying = false;
  }
}

/** Hold a press that began outside the box while words are on their way:
    nothing sees it now, and it is played again, whole, once the words are
    typed, so a Send or a Done acts on the box with every word in it. */
function holdPress(e: PointerEvent, waiting: Promise<void>): void {
  const target = e.target instanceof Element ? e.target : null;
  const { clientX, clientY } = e;
  e.preventDefault();
  e.stopImmediatePropagation();
  const swallow = (held: Event) => {
    if (replaying) return;
    held.preventDefault();
    held.stopImmediatePropagation();
  };
  const HELD = ["mousedown", "mouseup", "click"] as const;
  for (const type of HELD) document.addEventListener(type, swallow, true);
  // The press itself ends first: its click is swallowed with the rest.
  const lifted = new Promise<void>((resolve) => {
    const onUp = (up: Event) => {
      if (replaying) return;
      swallow(up);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
      window.setTimeout(resolve, 0);
    };
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onUp, true);
  });
  void Promise.all([wordsIn(waiting), lifted]).then(() => {
    for (const type of HELD) document.removeEventListener(type, swallow, true);
    if (target?.isConnected) replayPress(target, clientX, clientY);
  });
}

export function VoiceTypingButton({
  field,
  size = 13,
  className = "",
  track = "voice-typing",
}: {
  /** The box to type into; without it, the nearest box to the button. */
  field?: RefObject<Field | null>;
  size?: number;
  className?: string;
  track?: string;
}) {
  const t = useT();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const targetRef = useRef<Field | null>(null);
  // The clean-up: the run being typed, the runs being cleaned, and whether
  // any words wait for a clean-up (`unclean`).
  const runRef = useRef<Run | null>(null);
  const cleaningRef = useRef<Map<Run, Promise<void>>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const quietRef = useRef(true);
  const [unclean, setUnclean] = useState(false);
  const hasUnclean = () =>
    cleaningRef.current.size > 0 || (runRef.current !== null && worthCleaning(runRef.current.text));

  /** End the run being typed and clean it up: its words are replaced when
      the answer comes. */
  const finishRun = () => {
    const run = runRef.current;
    runRef.current = null;
    if (run && worthCleaning(run.text)) {
      const lead = /^\s*/.exec(run.text)?.[0] ?? "";
      const trail = /\s*$/.exec(run.text)?.[0] ?? "";
      abortRef.current ??= new AbortController();
      const job = cleanSpoken(run.text.trim(), abortRef.current.signal).then((cleaned) => {
        cleaningRef.current.delete(run);
        const done = cleaned === null ? null : replaceRun(run, lead + cleaned + trail);
        if (done) {
          // The runs after it in the same box moved with the text.
          for (const other of [runRef.current, ...cleaningRef.current.keys()]) {
            if (other && other.el === run.el && other.start >= done.end) other.start += done.delta;
          }
        }
        setUnclean(hasUnclean());
      });
      cleaningRef.current.set(run, job);
    }
    setUnclean(hasUnclean());
  };
  const finishRunRef = useRef(finishRun);
  useEffect(() => {
    finishRunRef.current = finishRun;
  });

  /** The microphone is off and no words are on their way: the run is
      cleaned up once nothing more has been typed for a moment. */
  const finishWhenQuiet = () => {
    if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
    finishTimerRef.current = null;
    if (!quietRef.current || !runRef.current) return;
    finishTimerRef.current = window.setTimeout(() => {
      finishTimerRef.current = null;
      finishRunRef.current();
    }, CLEAN_AFTER_MS);
  };

  const speech = useSpeech((phrase, english, written) => {
    const el = targetRef.current;
    if (!el) return;
    if (!cleansUp()) {
      typeHeardInto(el, phrase, english, written);
      return;
    }
    // The phrase joins the run when it is typed where the run ends.
    if (el.isConnected && document.activeElement !== el) el.focus();
    const at = caretAt(el);
    let run = runRef.current;
    if (run && (run.el !== el || at !== run.start + run.text.length || fieldText(el).slice(run.start, at) !== run.text)) {
      finishRun();
      run = null;
    }
    // A line break in a rich text box adds no character to its text: the
    // run ends before a phrase that breaks the line.
    const breaks =
      !isTextField(el) && spokenPieces(phrase.trim(), english, written).some((piece) => !("text" in piece));
    typeHeardInto(el, phrase, english, written);
    const now = caretAt(el);
    if (breaks || at === null || now === null || now < at) {
      finishRun();
      return;
    }
    const start = run ? run.start : at;
    run = { el, start, text: fieldText(el).slice(start, now) };
    runRef.current = run;
    if (run.text.length >= VOICE_CLEAN_RUN_CHARS && /[.!?。！？]\s*$/.test(run.text)) finishRun();
    else setUnclean(hasUnclean());
    finishWhenQuiet();
  });
  const { listening, status, interim, pending } = speech;
  const [rect, setRect] = useState<{ left: number; width: number; top: number; bottom: number } | null>(null);
  const cleaning = unclean && !listening && !pending;
  const showCard = listening || pending || cleaning || status !== "";

  useEffect(() => {
    quietRef.current = !listening && !pending;
    finishWhenQuiet();
  }, [listening, pending]);

  // The surface closed: no clean-up lands.
  useEffect(
    () => () => {
      if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
      abortRef.current?.abort();
    },
    [],
  );

  // The card sits over the button while it shows, and follows it on scroll.
  // A box above the button (the toolbar's assistant box) keeps its words in
  // view: the card sits over the box and the button both (TOOL13-13).
  useEffect(() => {
    if (!showCard) return;
    const place = () => {
      const button = buttonRef.current?.getBoundingClientRect();
      if (!button) return setRect(null);
      const box = targetRef.current?.isConnected ? targetRef.current.getBoundingClientRect() : null;
      const top = box && box.bottom <= button.top + 4 && button.top - box.top < 240 ? box.top : button.top;
      setRect({ left: button.left, width: button.width, top, bottom: button.bottom });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [showCard]);

  // Trouble shows for a moment, then the card goes.
  const { setStatus } = speech;
  useEffect(() => {
    if (listening || !status) return;
    const timer = window.setTimeout(() => setStatus(""), STATUS_MS);
    return () => window.clearTimeout(timer);
  }, [listening, status, setStatus]);

  // The words still being heard are typed before the box can close or send
  // (NOTE12-11, TOOL13-01): a press outside the box and the button (Done, ✕, a
  // click away), Escape, and Enter in the box type them at the caret first.
  // Escape and Enter in a text field wait a frame, for the box to take the
  // words, then go on to do what they do: Enter sends the whole box, or types
  // its new line where Enter does not send. In a rich text box Enter goes on at
  // once: the box reads its own text, with the words already in.
  const { flush: flushWords } = speech;
  // The words typed, then their clean-up: the promise ends when both are in
  // the box. Nothing on its way and nothing to clean: no promise.
  const flush = (): Promise<void> | undefined => {
    const words = flushWords();
    if (!words && !hasUnclean()) return undefined;
    return (words ?? Promise.resolve()).then(async () => {
      finishRunRef.current();
      await Promise.all([...cleaningRef.current.values()]);
    });
  };
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  // With the voice model the words are not here yet (`pending`): the press
  // or the key is held until they are typed, then played again (holdPress),
  // and the same holds for a moment after the microphone is turned off.
  useEffect(() => {
    if (!listening && !pending && !unclean) return;
    const flush = () => flushRef.current();
    const onDown = (e: PointerEvent) => {
      if (replaying) return;
      const target = e.target instanceof Node ? e.target : null;
      if (target && (buttonRef.current?.contains(target) || targetRef.current?.contains(target))) return;
      const heard = speech.interim.trim();
      const waiting = flush();
      if (waiting) {
        holdPress(e, waiting);
        return;
      }
      // The words typed can move what was pressed (Done drops a line), and
      // the click then lands beside it: it is clicked once the words are in.
      const pressed = heard && target instanceof Element ? target.closest<HTMLElement>("button, a, [role=button]") : null;
      if (!pressed) return;
      let landed = false;
      const onClick = (c: MouseEvent) => {
        if (c.target instanceof Node && pressed.contains(c.target)) landed = true;
      };
      const onUp = () => {
        document.removeEventListener("pointerup", onUp, true);
        window.setTimeout(() => {
          document.removeEventListener("click", onClick, true);
          if (!landed && pressed.isConnected) pressed.click();
        }, 0);
      };
      document.addEventListener("click", onClick, true);
      document.addEventListener("pointerup", onUp, true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted || (!speech.interim.trim() && !pending && !unclean)) return;
      const target = e.target;
      // The key goes on once the words are in: after a frame for the
      // browser's speech service, which has them now, and when the model's
      // answer has come.
      const then = (waiting: Promise<void> | undefined, go: () => void) => {
        if (waiting) void wordsIn(waiting).then(go);
        else requestAnimationFrame(go);
      };
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        then(flush(), () => {
          if (target instanceof Node && target.isConnected) {
            target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
          }
        });
        return;
      }
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      const field = targetRef.current;
      if (!field || !(target instanceof Node) || !field.contains(target)) return;
      if (!isTextField(field)) {
        const waiting = flush();
        if (!waiting) return;
        // A rich text box, the words still on their way: Enter waits for
        // them, then goes to the box's own key handler, and types its
        // paragraph break where no handler takes it.
        e.preventDefault();
        e.stopImmediatePropagation();
        const { ctrlKey, metaKey, altKey } = e;
        void wordsIn(waiting).then(() => {
          if (!field.isConnected) return;
          const again = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", ctrlKey, metaKey, altKey, bubbles: true, cancelable: true });
          if (!field.dispatchEvent(again) || ctrlKey || metaKey || altKey) return;
          if (document.activeElement !== field) field.focus();
          document.execCommand("insertParagraph");
        });
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      const waiting = flush();
      const { ctrlKey, metaKey, altKey } = e;
      then(waiting, () => {
        if (!field.isConnected) return;
        const again = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", ctrlKey, metaKey, altKey, bubbles: true, cancelable: true });
        // No handler took the key: it does what a key press does there.
        if (!field.dispatchEvent(again) || ctrlKey || metaKey || altKey) return;
        if (document.activeElement !== field) field.focus();
        if (field instanceof HTMLTextAreaElement) insert(field, "\n");
        else field.form?.requestSubmit();
      });
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [listening, pending, unclean, speech.interim]);

  // The box left the page (a card closed, a message sent and the box went):
  // the microphone turns off.
  useEffect(() => {
    if (!listening) return;
    const timer = window.setInterval(() => {
      if (targetRef.current && !targetRef.current.isConnected) speech.stop();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [listening, speech]);

  function toggle() {
    if (listening) {
      speech.stop();
      return;
    }
    const el = findField(buttonRef.current, field);
    if (!el) return;
    if (runRef.current && runRef.current.el !== el) finishRun();
    targetRef.current = el;
    if (speech.start()) el.focus();
  }

  const message =
    status === "unsupported"
      ? t("docsTyping.voiceUnsupported")
      : status === "blocked"
        ? t("docsTyping.voiceBlocked")
        : status === "trouble"
          ? t("docsTyping.voiceTrouble")
          : interim || (pending ? t("docsTyping.writing") : cleaning ? t("docsTyping.cleaning") : t("docsTyping.listening"));
  const label = listening ? t("docsTyping.clickToStop") : t("docsTyping.clickToSpeak");

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
        data-track={track}
        aria-pressed={listening}
        aria-label={`${t("docsTyping.voiceTyping")}: ${label}`}
        data-tip={`${t("docsTyping.voiceTyping")}: ${label}`}
        className={`flex shrink-0 items-center justify-center rounded-full ${
          listening ? "voice-typing-on bg-red-500 text-white" : "text-sand-600 hover:bg-clay-100 hover:text-clay-800"
        } ${className || "size-7"}`}
      >
        <MicIcon size={size} />
      </button>
      {showCard &&
        rect &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed z-[80] flex w-60 flex-col gap-1 rounded-xl border border-line bg-card p-2.5 text-[12px] text-ink shadow-float"
            style={{
              left: Math.max(8, Math.min(rect.left + rect.width / 2 - 120, window.innerWidth - 248)),
              top: rect.top > 120 ? rect.top - 8 : rect.bottom + 8,
              transform: rect.top > 120 ? "translateY(-100%)" : undefined,
            }}
          >
            <p className={`line-clamp-3 ${status ? "text-red-600" : interim ? "text-ink" : "text-sand-600"}`}>{message}</p>
            <p className="text-[11px] text-sand-500">
              {VOICE_LANGUAGES.find((l) => l.code === speech.language)?.name ?? speech.language}
            </p>
          </div>,
          document.body,
        )}
    </>
  );
}
