"use client";

import { useSyncExternalStore } from "react";

// Whether the graph draws recommended links (SPEC.md §13): the dotted
// curves and their counts. One choice per browser, shown until the reader
// hides them. Hiding removes no link: the Recommended links list and the
// links panel still hold them.

const KEY = "unitos-graph-recommended";
const EVENT = "unitos:graph-recommended";

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "hidden";
  } catch {
    return true;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Whether the graph draws recommended links. True until a choice. */
export function useRecommendedShown(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

export function setRecommendedShown(shown: boolean): void {
  try {
    if (shown) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, "hidden");
  } catch {
    // Storage refused: the choice lasts as long as nothing reads it again.
  }
  window.dispatchEvent(new Event(EVENT));
}
