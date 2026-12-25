// Visits (lib/visits.ts): run with
//   npx tsx scripts/qa/visits-check.ts
import { backOuts, isBackOut, lastClicks, repeats, stoppedAccounts, visitsOf, type VisitEvent } from "../../src/lib/visits";

const MIN = 60_000;
const DAY = 86_400_000;
const now = 100 * DAY;
let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

const t0 = now - 20 * DAY;
const ev = (userId: string, at: number, name: string): VisitEvent => ({ userId, at, name });
const events: VisitEvent[] = [
  // a: one visit that ends on explain, then a visit that ends on a page
  ev("a", t0, "page:reader"),
  ev("a", t0 + 1 * MIN, "visualize"),
  ev("a", t0 + 1 * MIN + 5_000, "visualization-viewer-close"),
  ev("a", t0 + 3 * MIN, "explain"),
  ev("a", t0 + 2 * DAY, "page:dashboard"),
  // b: highlights over and over, one slow close that is no back out, seen today
  ...Array.from({ length: 11 }, (_, i) => ev("b", now - 10 * MIN + i * 1000, i % 2 ? "highlight:clay" : "highlight:sage")),
  ev("b", now - 9 * MIN + 60_000, "explain"),
  ev("b", now - 5 * MIN, "simplify-close"),
];

check("isBackOut close", isBackOut("visualization-viewer-close"), true);
check("isBackOut close-link", isBackOut("close-link"), false);
check("isBackOut jot:undo", isBackOut("jot:undo"), true);
check("isBackOut explain", isBackOut("explain"), false);

const visits = visitsOf(events);
check("visits", visits.map((v) => [v.userId, v.events.length]), [["a", 4], ["a", 1], ["b", 13]]);

const last = lastClicks(visits, now);
check("ended leaves the open visit out", last.ended, 2);
check("last clicks", last.rows.map((r) => [r.name, r.ends, r.visits]), [["explain", 1, 1], ["page:dashboard", 1, 1]]);

check("back outs", backOuts(visits).map((r) => [r.name, r.backs, r.uses, r.by]), [["visualize", 1, 1, "visualization-viewer-close"]]);

const seen = new Map([["a", t0 + 2 * DAY], ["b", now], ["c", now - 40 * DAY]]);
check(
  "stopped",
  stoppedAccounts(visits, seen, now).map((r) => [r.userId, r.visits, r.trail]),
  [["a", 2, ["page:dashboard"]], ["c", 0, []]],
);

check("repeats", repeats(events).map((r) => [r.userId, r.top, r.topUses, r.uses, r.functions]), [["b", "highlight", 11, 12, 2]]);

if (failed) process.exit(1);
