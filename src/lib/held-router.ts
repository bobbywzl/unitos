"use client";

import { useRouter as useNextRouter } from "next/navigation";
import { useMemo } from "react";
import { BUILD } from "@/lib/build";

// A refresh in a tab that an older build drew is a full page load: Next
// loads the page again when the server's build is not the tab's. A full page
// load while a model call runs ends the call: the reader pressed Visualize,
// highlighted a line while it ran, the page loaded again, and the
// visualization never came (reader report). So while a model call runs in a
// tab a newer build has replaced, a refresh waits, and runs once when the
// last call ends. A tab on the server's build refreshes at once, as before.
//
// The tab learns of a newer build from the sync poll (collab/use-sync.ts),
// and of its model calls from modelFetch (assistant/failure.ts).

let newerBuild = false;
let calls = 0;
let held: (() => void) | null = null;

/** The server's build, as the sync poll read it. */
export function noteServerBuild(build: unknown): void {
  if (BUILD && typeof build === "string" && build && build !== BUILD) newerBuild = true;
}

/** A model call runs in this tab. */
export function modelCallRuns(): boolean {
  return calls > 0;
}

/** A model call starts. The function it answers ends it; a second call of it does nothing. */
export function beginModelCall(): () => void {
  calls += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    calls -= 1;
    if (calls > 0 || !held) return;
    const refresh = held;
    held = null;
    // After the caller's own state lands: the card with the answer is kept
    // for the load (lib/open-cards.ts) before the page goes.
    setTimeout(refresh, 0);
  };
}

/** A model call's response: the call ends when its body does. */
export function endWithBody(res: Response, end: () => void): void {
  let copy: Response;
  try {
    copy = res.clone();
  } catch {
    end();
    return;
  }
  if (!copy.body) {
    end();
    return;
  }
  copy.body
    .pipeTo(new WritableStream())
    .catch(() => undefined)
    .finally(end);
}

function refreshOrHold(refresh: () => void): void {
  if (newerBuild && calls > 0) held = refresh;
  else refresh();
}

/** next/navigation's useRouter, with the refresh that waits (above). */
export function useRouter(): ReturnType<typeof useNextRouter> {
  const router = useNextRouter();
  return useMemo(() => ({ ...router, refresh: () => refreshOrHold(router.refresh) }), [router]);
}
