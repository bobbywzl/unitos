"use client";

import { createContext, useContext } from "react";
import { useCollab } from "@/components/collab/collab-context";

// The links collaborators changed while the account was away (SPEC.md §13,
// lib/history/away.ts): the link's id, then the collaborator's id. The
// graph's lists read it to draw a change bar on the link's row.
export const AwayLinksContext = createContext<Record<string, string>>({});

/** The change bar of a link's row: a thin bar in the collaborator's color
    at the row's left edge, as tall as the row; its tooltip is the
    collaborator's name. The row is `relative`. Nothing for a link no
    collaborator changed while the account was away. */
export function AwayLinkBar({ linkId }: { linkId: string }) {
  const away = useContext(AwayLinksContext);
  const { people } = useCollab();
  const person = away[linkId] ? people[away[linkId]] : undefined;
  if (!person) return null;
  return (
    <span
      data-away-link={linkId}
      data-tip={person.name}
      aria-label={person.name}
      className="absolute top-3 bottom-3 left-[3px] w-[3px] rounded-full"
      style={{ background: person.color }}
    />
  );
}
