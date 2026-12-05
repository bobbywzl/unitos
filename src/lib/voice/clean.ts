// The clean-up of voice typing (SPEC.md §6): when the microphone turns off,
// the words just typed by voice are written again without the fillers, the
// false starts, and the repeats, and put in the place of the words typed.
// One module for the page (the request) and the server (the check of the
// answer). The words typed stay in the box until the clean-up lands, and
// stay as they are when it fails.

/** The longest text one clean-up takes. */
export const VOICE_CLEAN_MAX_CHARS = 8_000;
/** Words typed by voice are cleaned in runs: a run this long is cleaned at
    its next sentence end while listening goes on. */
export const VOICE_CLEAN_RUN_CHARS = 1_200;

/** The text is worth a clean-up: more than a word or two. */
export function worthCleaning(text: string): boolean {
  const core = text.trim();
  return core.length >= 8 && core.length <= VOICE_CLEAN_MAX_CHARS;
}

/** The answer is a clean-up of the text: it only removes, so it is never
    much longer, and it keeps most of the words. An answer that is not (a
    summary, a reply to the text) is dropped and the words stay. */
export function cleanFits(text: string, cleaned: string): boolean {
  if (!cleaned.trim()) return false;
  if (cleaned.length > text.length * 1.15 + 12) return false;
  if (cleaned.length < text.length * 0.3) return false;
  // Every line break stays: a note's lines are the reader's own.
  return (cleaned.match(/\n/g)?.length ?? 0) === (text.trim().match(/\n/g)?.length ?? 0);
}

/** Ask the server for the clean-up of `text`. Null when there is none: the
    request failed, or the answer is the text as it was. */
export async function cleanSpoken(text: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch("/api/speech/clean", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { text?: unknown };
    const cleaned = typeof body.text === "string" ? body.text.trim() : "";
    return cleaned && cleaned !== text.trim() ? cleaned : null;
  } catch {
    return null;
  }
}
