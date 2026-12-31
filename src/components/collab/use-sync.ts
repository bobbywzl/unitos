"use client";

import { useEffect, useRef, useState } from "react";

import { noteServerBuild, useRouter } from "@/lib/held-router";
import type { Person } from "@/lib/person";
import { readAccountCookie } from "@/lib/tab-account";

export type SyncPresence = Person & { documentId: string | null };

// Every open tab polls on this cadence, and each poll is a few database
// round trips, so the cadence is the corpus's baseline load. The presence
// window (sync/route.ts) is 25 s; a poll well inside it keeps people present.
const POLL_MS = 8_000;
// While another person has the same document open, their words land within
// seconds (SPEC.md §29).
const SHARED_POLL_MS = 2_000;

// Typing must never be clobbered: a refresh waits while an input, textarea, or
// editable block has focus, or a text selection is open. The page editor
// takes a refresh while typing: its save merges (components/docs/use-docs-save.ts).
// So does the graph's assistant box while it is empty.
function refreshSafe(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (el?.closest("[data-docs-body]")) return true;
  // The graph's assistant box with no words typed: a collaborator's link or
  // move lands in the graph while the box has the caret.
  if (el instanceof HTMLTextAreaElement && el.dataset.refreshWhenEmpty !== undefined && el.value === "") {
    const selection = window.getSelection();
    return !selection || selection.isCollapsed;
  }
  if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) {
    return false;
  }
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) return false;
  return true;
}

/** A page's own save moved these corpora's revs ({ [notebookId]: rev }). */
export const OWN_SAVE_EVENT = "dissect:own-save";
/** A page needs the stored copy's highlights now (its marks changed). */
export const REFRESH_EVENT = "dissect:refresh-now";

// Live sync of one open corpus: poll the sync route, stamp presence, and
// refresh the page when the corpus's rev moves — that is how one reader sees
// another's changes land. Returns who else has the corpus open.
export function useNotebookSync({
  notebookId,
  documentId,
  rev,
  enabled,
  accountId,
}: {
  notebookId: string;
  documentId: string | null;
  rev: number;
  enabled: boolean;
  // The account this tab was rendered for; null = sign-in off, no check. When
  // the browser's account cookie stops matching (signed out or switched in
  // another tab), polling stops — the tab must not stamp presence or refresh
  // as someone else. The account guard shows the notice.
  accountId: string | null;
}): SyncPresence[] {
  const router = useRouter();
  const [people, setPeople] = useState<SyncPresence[]>([]);
  // The rev the page was rendered with. A server render carries the fresh
  // value back down, so a pending refresh settles here.
  const knownRev = useRef(rev);
  const refreshDue = useRef(false);
  const inFlight = useRef(false);
  const shared = documentId !== null && people.some((p) => p.documentId === documentId);

  useEffect(() => {
    knownRev.current = Math.max(knownRev.current, rev);
  }, [rev]);

  // The page's own save, when it was the only change, needs no refresh:
  // the page already shows it.
  useEffect(() => {
    const onOwn = (e: Event) => {
      const next = (e as CustomEvent<Record<string, number>>).detail?.[notebookId];
      if (next === knownRev.current + 1) knownRev.current = next;
    };
    const onRefresh = () => router.refresh();
    window.addEventListener(OWN_SAVE_EVENT, onOwn);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => {
      window.removeEventListener(OWN_SAVE_EVENT, onOwn);
      window.removeEventListener(REFRESH_EVENT, onRefresh);
    };
  }, [notebookId, router]);

  useEffect(() => {
    if (!enabled) return;

    async function poll() {
      if (inFlight.current || document.hidden) return;
      if (accountId && readAccountCookie() !== accountId) return;
      inFlight.current = true;
      try {
        const doc = documentId ? `?doc=${encodeURIComponent(documentId)}` : "";
        const res = await fetch(`/api/notebooks/${notebookId}/sync${doc}`);
        // The project is gone for this account: the owner removed them, or
        // it was deleted. The page renders again (Page not found) once no
        // typing would be cut short; the words typed stay in their drafts.
        if (res.status === 404) {
          if (refreshSafe()) router.refresh();
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as { rev: number; people: SyncPresence[]; build?: string };
        // A newer build answers: a refresh is a full page load from now on,
        // and waits for a model call that runs (lib/held-router.ts).
        noteServerBuild(data.build);
        // A new list only when someone comes, goes, or opens another
        // document: each new list renders the whole workspace.
        setPeople((old) => (JSON.stringify(old) === JSON.stringify(data.people) ? old : data.people));
        if (data.rev > knownRev.current) refreshDue.current = true;
        if (refreshDue.current && refreshSafe()) {
          refreshDue.current = false;
          knownRev.current = data.rev;
          router.refresh();
        }
      } catch {
        // Offline or a cold function: the next tick tries again.
      } finally {
        inFlight.current = false;
      }
    }

    void poll();
    const timer = setInterval(() => void poll(), shared ? SHARED_POLL_MS : POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [notebookId, documentId, enabled, accountId, router, shared]);

  return people;
}
