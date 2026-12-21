"use client";

import { useEffect } from "react";
import { BUILD } from "@/lib/build";
import { modelCallRuns, noteServerBuild } from "@/lib/held-router";
import { refreshFromOwnBuild } from "@/lib/own-build";

// After a deploy, the first refresh in a tab the older build drew is a full
// page load (lib/held-router.ts): the reader came back to the tab, used an
// AI tool, and the page loaded again under them (reader report). So a tab
// the reader left takes that load while they are away: hidden, it asks for
// the server's build once a minute, and loads the page again when a newer
// build answers and nothing runs in the tab. The reader comes back to a tab
// on the server's build, at the same place (lib/reading-position.ts), with
// the same cards open (lib/open-cards.ts), and its refreshes change the page
// in place. A tab the reader looks at is never loaded again from here.
//
// What the load touches: nothing stored. Typed words are flushed to their
// drafts on pagehide (use-note-draft.ts, use-note-compose.ts, kept-field.tsx,
// use-docs-save.ts), as on any load. The load waits while a write, a model
// call, a recording, or a playback runs, while a box holds the caret, and
// while a card or a dialog is open that a load would close.

const HIDDEN_CHECK_MS = 60_000;
// A tab hidden for less is one the reader glanced away from.
const MIN_HIDDEN_MS = 20_000;
// One load per server build: a tab that still holds an older build after
// the load (a cached page) must not load again and again.
const LOADED_FOR_KEY = "unitos-fresh-tab";

const UNKEPT =
  '[role="dialog"], [data-selection-popover], [data-original-card], [data-extract-card], [data-side-card="comment"], [data-side-card="link"]';

let writes = 0;
const microphones = new Set<MediaStream>();

/** Counts the tab's running writes: every request that is not a GET, to the
    end of its response. The request itself is passed on untouched. */
function countWrites(): () => void {
  const native = window.fetch;
  const counted: typeof window.fetch = (input, init) => {
    let method = "GET";
    try {
      method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    } catch {
      // Counted as a GET.
    }
    const call = native(input, init);
    if (method === "GET" || method === "HEAD") return call;
    writes += 1;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      writes -= 1;
    };
    call.then(
      (res) => {
        try {
          const copy = res.clone();
          if (!copy.body) end();
          else copy.body.pipeTo(new WritableStream()).catch(() => undefined).finally(end);
        } catch {
          end();
        }
      },
      () => end(),
    );
    return call;
  };
  window.fetch = counted;
  return () => {
    if (window.fetch === counted) window.fetch = native;
  };
}

/** Keeps every microphone the tab opens, to tell a recording that runs. */
function keepMicrophones(): () => void {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return () => undefined;
  const native = devices.getUserMedia.bind(devices);
  const kept: typeof devices.getUserMedia = async (constraints) => {
    const stream = await native(constraints);
    microphones.add(stream);
    return stream;
  };
  devices.getUserMedia = kept;
  return () => {
    if (devices.getUserMedia === kept) devices.getUserMedia = native;
  };
}

function recording(): boolean {
  for (const stream of microphones) {
    if (stream.getTracks().some((track) => track.readyState === "live")) return true;
    microphones.delete(stream);
  }
  return false;
}

/** Nothing runs in the tab that a load would end. A page that holds a
    player (a video, an embed) is never quiet: the reader may be listening. */
function quiet(): boolean {
  if (writes > 0 || modelCallRuns() || recording()) return false;
  if (!navigator.onLine) return false;
  if (window.speechSynthesis?.speaking) return false;
  // Read aloud is on (reader-interactions.tsx draws Stop while it reads or is paused).
  if (document.querySelector('[data-track="read-document-stop"], video, audio, iframe')) return false;
  // Open, and not opened again after a load (lib/open-cards.ts opens the
  // Explain, Simplify, and assistant cards again): a dialog, the AI toolbar,
  // and these cards.
  if (document.querySelector(UNKEPT)) return false;
  // The caret stands in a box: its words may not be in a draft. The page
  // editor saves on the way out (use-docs-save.ts).
  const el = document.activeElement as HTMLElement | null;
  if (el && !el.closest("[data-docs-body]") && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return false;
  return true;
}

function loadedFor(build: string): boolean {
  try {
    return sessionStorage.getItem(LOADED_FOR_KEY) === build;
  } catch {
    return true; // no storage: no load, so no loop
  }
}

export function FreshTab() {
  // A refresh in a tab an older build drew is answered by that build, so it
  // changes the page in place (lib/own-build.ts).
  useEffect(() => refreshFromOwnBuild(), []);
  useEffect(() => {
    if (!BUILD) return;
    const stopCounting = countWrites();
    const stopKeeping = keepMicrophones();
    let hiddenAt: number | null = document.hidden ? Date.now() : null;
    let checking = false;

    async function check() {
      if (checking || !document.hidden || hiddenAt === null) return;
      if (Date.now() - hiddenAt < MIN_HIDDEN_MS) return;
      checking = true;
      try {
        const res = await fetch("/api/build", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { build?: unknown };
        const build = typeof data.build === "string" ? data.build : "";
        if (!build || build === BUILD) return;
        noteServerBuild(build);
        // The reader may have come back while the server answered.
        if (!document.hidden || !quiet() || loadedFor(build)) return;
        sessionStorage.setItem(LOADED_FOR_KEY, build);
        window.location.reload();
      } catch {
        // Offline, or no storage: the next check tries again.
      } finally {
        checking = false;
      }
    }

    const onVisibility = () => {
      hiddenAt = document.hidden ? Date.now() : null;
    };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = setInterval(() => void check(), HIDDEN_CHECK_MS);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      stopKeeping();
      stopCounting();
    };
  }, []);
  return null;
}
