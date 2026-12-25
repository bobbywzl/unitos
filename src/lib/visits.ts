// Visits (SPEC.md §7): what an account does between opening the app and
// leaving it, read from the click telemetry (lib/clicks.ts) and the funnel's
// page steps (lib/funnel.ts). A visit is one account's events in a row with
// no gap over VISIT_GAP_MS. The admin visits page (/admin/visits) reads four
// things from the visits:
//
//   last click   the event a visit ends on: where the account left
//   back out     a control pressed, then a close, cancel, undo, or stop
//                within BACK_OUT_MS: the account went back on it
//   stopped      an account with no event for STOPPED_DAYS, and the events
//                its last visit ended on
//   repeat       an account whose function uses are mostly one function
//
// Keep this file dependency-free but for lib/clicks.ts — the page and the
// check script both import it.

import { clickGroupOf } from "./clicks";

export const VISIT_GAP_MS = 30 * 60_000;
export const BACK_OUT_MS = 15_000;
export const STOPPED_DAYS = 7;
// An account with fewer function uses than this is left out of the repeats:
// three uses of one function say nothing yet.
export const REPEAT_MIN_USES = 10;

export type VisitEvent = {
  userId: string;
  at: number; // ms
  // A control id (lib/clicks.ts), or "page:<step>" for a page opened.
  name: string;
};

export type Visit = { userId: string; start: number; end: number; events: VisitEvent[] };

export function pageEvent(step: string): string {
  return `page:${step}`;
}

export function isPageEvent(name: string): boolean {
  return name.startsWith("page:");
}

// A control that goes back on what came before it: a close, a cancel, an
// undo, a stop, a dismiss, a reject, a discard, a back. close-link is none:
// it makes the link.
const BACK_OUT_WORDS = new Set(["close", "cancel", "undo", "stop", "dismiss", "reject", "discard", "back"]);
const NOT_BACK_OUT = new Set(["close-link", "history-add-back", "missing-add-back"]);

export function isBackOut(name: string): boolean {
  if (isPageEvent(name) || NOT_BACK_OUT.has(name)) return false;
  return name.split(/[-:]/).some((word) => BACK_OUT_WORDS.has(word));
}

/** The events as visits, each account's in time order. */
export function visitsOf(events: VisitEvent[]): Visit[] {
  const byUser = new Map<string, VisitEvent[]>();
  for (const e of events) {
    const list = byUser.get(e.userId);
    if (list) list.push(e);
    else byUser.set(e.userId, [e]);
  }
  const visits: Visit[] = [];
  for (const [userId, list] of byUser) {
    list.sort((a, b) => a.at - b.at);
    let current: Visit | null = null;
    for (const e of list) {
      if (!current || e.at - current.end > VISIT_GAP_MS) {
        current = { userId, start: e.at, end: e.at, events: [] };
        visits.push(current);
      }
      current.events.push(e);
      current.end = e.at;
    }
  }
  return visits;
}

export type LastClickRow = {
  name: string;
  ends: number; // visits that ended on it
  visits: number; // visits that held it
  accounts: number; // accounts with a visit that ended on it
};

/**
 * Where visits end. A visit still open at `now` (its last event inside the
 * gap) has not ended and is left out.
 */
export function lastClicks(visits: Visit[], now: number): { ended: number; rows: LastClickRow[] } {
  const rows = new Map<string, { ends: number; visits: number; accounts: Set<string> }>();
  const row = (name: string) => {
    let r = rows.get(name);
    if (!r) rows.set(name, (r = { ends: 0, visits: 0, accounts: new Set() }));
    return r;
  };
  let ended = 0;
  for (const v of visits) {
    if (now - v.end <= VISIT_GAP_MS) continue;
    ended += 1;
    for (const name of new Set(v.events.map((e) => e.name))) row(name).visits += 1;
    const last = row(v.events[v.events.length - 1].name);
    last.ends += 1;
    last.accounts.add(v.userId);
  }
  return {
    ended,
    rows: [...rows.entries()]
      .filter(([, r]) => r.ends > 0)
      .map(([name, r]) => ({ name, ends: r.ends, visits: r.visits, accounts: r.accounts.size }))
      .sort((a, b) => b.ends - a.ends || a.name.localeCompare(b.name)),
  };
}

export type BackOutRow = {
  name: string;
  backs: number; // uses followed by a back out within BACK_OUT_MS
  uses: number;
  accounts: number; // accounts that backed out of it
  by: string; // the back-out control pressed most after it
};

/** The controls accounts go back on: pressed, then backed out of at once. */
export function backOuts(visits: Visit[]): BackOutRow[] {
  const rows = new Map<string, { backs: number; uses: number; accounts: Set<string>; by: Map<string, number> }>();
  for (const v of visits) {
    for (let i = 0; i < v.events.length; i++) {
      const e = v.events[i];
      if (isPageEvent(e.name) || isBackOut(e.name)) continue;
      let r = rows.get(e.name);
      if (!r) rows.set(e.name, (r = { backs: 0, uses: 0, accounts: new Set(), by: new Map() }));
      r.uses += 1;
      const next = v.events[i + 1];
      if (next && isBackOut(next.name) && next.at - e.at <= BACK_OUT_MS) {
        r.backs += 1;
        r.accounts.add(v.userId);
        r.by.set(next.name, (r.by.get(next.name) ?? 0) + 1);
      }
    }
  }
  return [...rows.entries()]
    .filter(([, r]) => r.backs > 0)
    .map(([name, r]) => ({
      name,
      backs: r.backs,
      uses: r.uses,
      accounts: r.accounts.size,
      by: [...r.by.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
    }))
    .sort((a, b) => b.backs - a.backs || b.backs / b.uses - a.backs / a.uses || a.name.localeCompare(b.name));
}

export type StoppedRow = {
  userId: string;
  lastAt: number;
  visits: number; // in the window
  trail: string[]; // the last events of the last visit, oldest first
};

/**
 * The accounts with no event for STOPPED_DAYS. `seen` is each account's last
 * sign of life from outside the events (User.lastSeenAt); the later of the
 * two counts. An account with no event in the window has an empty trail.
 */
export function stoppedAccounts(visits: Visit[], seen: Map<string, number>, now: number): StoppedRow[] {
  const byUser = new Map<string, Visit[]>();
  for (const v of visits) {
    const list = byUser.get(v.userId);
    if (list) list.push(v);
    else byUser.set(v.userId, [v]);
  }
  const rows: StoppedRow[] = [];
  for (const userId of new Set([...seen.keys(), ...byUser.keys()])) {
    const list = byUser.get(userId) ?? [];
    const lastVisit = list.reduce<Visit | null>((a, v) => (!a || v.end > a.end ? v : a), null);
    const lastAt = Math.max(seen.get(userId) ?? 0, lastVisit?.end ?? 0);
    if (now - lastAt < STOPPED_DAYS * 86_400_000) continue;
    rows.push({
      userId,
      lastAt,
      visits: list.length,
      trail: lastVisit ? lastVisit.events.slice(-4).map((e) => e.name) : [],
    });
  }
  return rows.sort((a, b) => b.lastAt - a.lastAt);
}

export type RepeatRow = {
  userId: string;
  uses: number; // function uses
  top: string; // the function used most
  topUses: number;
  functions: number; // different functions used
};

// A function as the repeats count it: the control without its type, so
// highlight:clay and highlight:sage are one function.
function functionOf(name: string): string | null {
  if (isPageEvent(name) || isBackOut(name) || !clickGroupOf(name)) return null;
  const colon = name.indexOf(":");
  return colon > 0 ? name.slice(0, colon) : name;
}

/** Per account: how much of its function use is one function. */
export function repeats(events: VisitEvent[]): RepeatRow[] {
  const byUser = new Map<string, Map<string, number>>();
  for (const e of events) {
    const fn = functionOf(e.name);
    if (!fn) continue;
    let counts = byUser.get(e.userId);
    if (!counts) byUser.set(e.userId, (counts = new Map()));
    counts.set(fn, (counts.get(fn) ?? 0) + 1);
  }
  const rows: RepeatRow[] = [];
  for (const [userId, counts] of byUser) {
    const uses = [...counts.values()].reduce((a, n) => a + n, 0);
    if (uses < REPEAT_MIN_USES) continue;
    const [top, topUses] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    rows.push({ userId, uses, top, topUses, functions: counts.size });
  }
  return rows.sort((a, b) => b.topUses / b.uses - a.topUses / a.uses || b.uses - a.uses);
}
