"use client";

import { useSyncExternalStore } from "react";

// Whether Stitch links draw (lib/links/stitch-link.ts) in a document's
// text. The graph always draws them, as recommended links. One choice per browser, shown until the reader
// hides them. Hiding removes no link: the links stay listed in the
// Annotations tab, and a generated document keeps its own marks, which are
// how its quotes open where they came from.

const KEY = "unitos-stitch-links";
const EVENT = "unitos:stitch-links";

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

/** Whether Stitch links draw. True on the server and until a choice. */
export function useStitchLinksShown(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

export function setStitchLinksShown(shown: boolean): void {
  try {
    if (shown) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, "hidden");
  } catch {
    // Storage refused: the choice lasts as long as nothing reads it again.
  }
  window.dispatchEvent(new Event(EVENT));
}
