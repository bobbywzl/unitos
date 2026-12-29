"use client";

import { useCallback, useSyncExternalStore } from "react";

// The sidebar's scope (SPEC.md §6): what the Notes tab and the Annotations
// tab list while a document is open. This document (the default): the open
// document's notes and annotations alone. All: the project's. One pick for
// both tabs, kept per browser. The key is the Notes tab's older one, so a
// pick made in its view menu stands.

export type SidebarScope = "document" | "project";

const SCOPE_STORE = "unitos-notes-scope";
const CHANGE_EVENT = "unitos:sidebar-scope";

function read(): string | null {
  try {
    return window.localStorage.getItem(SCOPE_STORE);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useSidebarScope(): [SidebarScope, (s: SidebarScope) => void] {
  const stored = useSyncExternalStore(subscribe, read, () => null);
  const scope: SidebarScope = stored === "project" ? "project" : "document";
  const choose = useCallback((s: SidebarScope) => {
    try {
      window.localStorage.setItem(SCOPE_STORE, s);
    } catch {
      // Storage blocked: the default stands.
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [scope, choose];
}
