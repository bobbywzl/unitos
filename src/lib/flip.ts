import { useSyncExternalStore } from "react";

// Flip (SPEC.md §6, the phone's reader): below md the reader shows one
// screen of the document at a time, and the reader moves a screen at a time
// in place of scrolling. One pick per browser: Flip or Scroll, Flip until
// the reader picks.

const KEY = "unitos-phone-flip";
const CHANGE = "dissect:flip-change";

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true; // storage unavailable: the default
  }
}

/** Whether the phone's reader flips. False on the server. */
export function useFlip(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function setFlip(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // storage unavailable: the pick lasts until the page closes
  }
  window.dispatchEvent(new Event(CHANGE));
}

/** The top edge of the flip foot over a pane, in the window; Infinity with
    none. A card over the article ends above it. */
export function flipFootTop(pane: Element | null): number {
  const foot = pane?.parentElement?.querySelector<HTMLElement>(":scope > [data-flip-foot]");
  return foot ? foot.getBoundingClientRect().top : Infinity;
}
