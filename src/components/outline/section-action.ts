import { TOUCH_HIT } from "@/components/outline/touch-hit";

// A section's actions — "+ note" and Command — as pills that stay visible
// (SPEC.md §6), the same in the notes tray and on the notes full page.
export const SECTION_ACTION = `inline-flex shrink-0 items-center gap-1 rounded-full bg-clay-100 px-2.5 py-1 text-[11px] font-semibold text-clay-800 hover:bg-clay-200 ${TOUCH_HIT}`;

// A section's + Note is a quiet pill: white, with a plus. The tray's big
// + Note is the one filled button (notes-tray.tsx), so the two never read as
// the same control (SPEC.md §6).
export const SECTION_ADD_NOTE =
  "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-[12.5px] font-semibold text-sand-700 shadow-soft transition-colors hover:bg-clay-100 hover:text-clay-800";
