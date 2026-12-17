import { useSyncExternalStore } from "react";

// Below md (Tailwind's md, 48rem): a phone's layout, with the bottom bar.
const PHONE_QUERY = "(width < 48rem)";
function subscribePhone(onChange: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function readPhone() {
  return window.matchMedia(PHONE_QUERY).matches;
}

/** Whether the window draws the phone's layout. False on the server. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribePhone, readPhone, () => false);
}
