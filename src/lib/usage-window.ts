// The window of the admin usage page (SPEC.md §7): every figure under the
// switch is over the one window picked. No database here: the switch, a
// client component, imports this file.

export const USAGE_WINDOWS = ["today", "7", "30", "90", "all"] as const;
export type UsageWindow = (typeof USAGE_WINDOWS)[number];
export const DEFAULT_USAGE_WINDOW: UsageWindow = "30";

export function usageWindowOf(value: string | undefined): UsageWindow {
  return (USAGE_WINDOWS as readonly string[]).includes(value ?? "") ? (value as UsageWindow) : DEFAULT_USAGE_WINDOW;
}

const DAY_MS = 86_400_000;

/** The minutes the viewer's clock is behind UTC (Date.getTimezoneOffset:
    -480 in UTC+8), from the page's tz parameter; 0 when it is not one. */
export function tzOffsetOf(value: string | undefined): number {
  const n = Number(value);
  return value !== undefined && /^-?\d{1,3}$/.test(value) && Math.abs(n) <= 840 ? n : 0;
}

/** When the window starts, or null for all time. Today starts at the
    viewer's midnight; the others run back whole days from now. */
export function usageWindowStart(w: UsageWindow, now: number, tzOffsetMin: number): Date | null {
  if (w === "all") return null;
  if (w === "today") {
    const shift = tzOffsetMin * 60_000;
    return new Date(Math.floor((now - shift) / DAY_MS) * DAY_MS + shift);
  }
  return new Date(now - Number(w) * DAY_MS);
}

/** The days the window covers, for its cost per day: never more than the
    days since the first record, and 1 for Today. */
export function usageWindowDays(w: UsageWindow, allDays: number): number {
  if (w === "today") return 1;
  return w === "all" ? allDays : Math.min(Number(w), allDays);
}
