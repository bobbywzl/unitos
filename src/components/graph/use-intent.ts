"use client";

import { useEffect, useState } from "react";
import { INTENT_MAX_CHARS, INTENT_MIN_CHARS, INTENTS, intentOf, ruleIntent, type Intent } from "@/lib/graph/intent";

// The intent of the words in the assistant's box in the graph (SPEC.md §22):
// Ask or Task, as the reader types. The rules answer at each key
// (lib/graph/intent.ts). Once the typing pauses, the cheapest model reads the
// same words (`POST /api/notebooks/[notebookId]/intent`) and its answer
// wins. Each text is asked once: the answers are kept while the graph is open.

/** How long the typing pauses before the model is asked. */
const PAUSE_MS = 450;
const KEPT = 200;

export function useIntent(notebookId: string, text: string, before: string, enabled: boolean): Intent {
  const words = text.replace(/\s+/g, " ").trim();
  const [answers, setAnswers] = useState<Record<string, Intent>>({});
  // The words the box last showed an intent for, and that intent.
  const [shown, setShown] = useState<{ text: string; intent: Intent } | null>(null);
  const answered = words in answers;
  useEffect(() => {
    if (!enabled || answered || words.length < INTENT_MIN_CHARS || words.length > INTENT_MAX_CHARS) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/notebooks/${notebookId}/intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: words, ...(before ? { before: before.slice(0, 2_000) } : {}) }),
        signal: controller.signal,
      })
        .then((res) => (res.ok ? (res.json() as Promise<{ intent?: unknown }>) : null))
        .then((data) => {
          const intent = INTENTS.find((i) => i === data?.intent);
          if (!intent) return;
          setAnswers((prev) => ({ ...(Object.keys(prev).length >= KEPT ? {} : prev), [words]: intent }));
        })
        .catch(() => {});
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [notebookId, words, before, enabled, answered]);

  const intent = words ? intentOf(words, answers[words], shown) : ruleIntent("").intent;
  // Kept for the next key, set while rendering: the intent shown stays while
  // the reader goes on typing the same command.
  if (words ? shown?.text !== words || shown.intent !== intent : shown !== null) {
    setShown(words ? { text: words, intent } : null);
  }
  return intent;
}
