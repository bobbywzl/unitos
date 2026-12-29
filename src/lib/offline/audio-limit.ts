import type { Tier } from "@prisma/client";

// Offline audio (SPEC.md §17): how many documents an account may save audio
// for in a month, by tier. Audio costs by its length (about $0.81 an hour on
// the Grok voice, $1.08 on Gemini 4 Live), so a document's audio is cut off
// at 90 minutes: the limit's cost is at most 3 hours a month on Unitos
// Premium and 10.5 hours on Unitos Ultra. No server imports: the browser
// reads the same numbers.

/** The documents an account may save audio for in a month. */
export const OFFLINE_AUDIO_DOCUMENTS: Record<Tier, number> = { PREMIUM: 2, ULTRA: 7 };

/** A voice reads about 900 characters a minute. */
const CHARS_PER_MINUTE = 900;
/** A document's audio is cut off here: 90 minutes. */
export const OFFLINE_AUDIO_MAX_CHARS = 90 * CHARS_PER_MINUTE;

/** A document's audio may be made this many times in a month (a second
    device, a copy removed and saved again) without counting again. */
export const OFFLINE_AUDIO_MAKES = 3;

/** The month a save counts in: "2026-12", UTC. */
export function audioMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}
