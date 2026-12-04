"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import type { AnnotationSectionsState, AnnotationSectionView } from "@/lib/annotations/sections";

// The account's annotation sections in the browser (SPEC.md §6): one copy
// for every surface — the cards' plus, the Annotations tab, the annotations
// full page, the color label. Read once per page; every change shows at once
// and is put back if the server refuses it.

const EMPTY: AnnotationSectionsState = { sections: [], items: {} };
let state: AnnotationSectionsState = EMPTY;
let loading: Promise<void> | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function set(next: AnnotationSectionsState) {
  state = next;
  for (const l of listeners) l();
}

function load(): Promise<void> {
  loading ??= fetch("/api/annotation-sections")
    .then((res) => (res.ok ? (res.json() as Promise<AnnotationSectionsState>) : null))
    .then((data) => {
      if (data) set(data);
      loaded = true;
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}

export function useAnnotationSections(): AnnotationSectionsState {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => EMPTY,
  );
}

/** The sections once they are read: for a question asked after an action. */
export async function annotationSectionsNow(): Promise<AnnotationSectionsState> {
  if (!loaded) await load();
  return state;
}

/** Place an annotation in a section; null takes it out. */
export async function placeAnnotation(noteId: string, sectionId: string | null) {
  const before = state;
  const items = { ...state.items };
  if (sectionId) items[noteId] = sectionId;
  else delete items[noteId];
  set({ ...state, items });
  try {
    await api("/api/annotation-sections/items", "POST", { noteId, sectionId });
  } catch (err) {
    set(before);
    throw err;
  }
}

/** A new section, with the annotation it starts with. A color makes the
    color's label, or renames it. */
export async function createAnnotationSection(input: {
  title: string;
  kind?: string | null;
  color?: string | null;
  noteId?: string | null;
}): Promise<AnnotationSectionView> {
  const made = await api<AnnotationSectionView>("/api/annotation-sections", "POST", input);
  const section = { id: made.id, title: made.title, kind: made.kind, color: made.color };
  const sections = state.sections.some((s) => s.id === section.id)
    ? state.sections.map((s) => (s.id === section.id ? section : s))
    : [...state.sections, section];
  const items = input.noteId && !input.color ? { ...state.items, [input.noteId]: section.id } : state.items;
  set({ sections, items });
  return section;
}

export async function renameAnnotationSection(id: string, title: string) {
  const before = state;
  set({ ...state, sections: state.sections.map((s) => (s.id === id ? { ...s, title } : s)) });
  try {
    await api(`/api/annotation-sections/${id}`, "PATCH", { title });
  } catch (err) {
    set(before);
    throw err;
  }
}

/** Delete a section. Its annotations stay, and list where they listed before. */
export async function deleteAnnotationSection(id: string) {
  const before = state;
  set({
    sections: state.sections.filter((s) => s.id !== id),
    items: Object.fromEntries(Object.entries(state.items).filter(([, sectionId]) => sectionId !== id)),
  });
  try {
    await api(`/api/annotation-sections/${id}`, "DELETE");
  } catch (err) {
    set(before);
    throw err;
  }
}
