import { db } from "@/lib/db";

// Key terms for voice typing (SPEC.md §6): the words a reader is likely to
// say in a project that a model hears wrong with nothing to go on — the
// titles of the project's documents ("Q2 2018" is heard as "to 2018"). They
// go to the voice typing model with each phrase (lib/video/grok.ts,
// `keyterm`), which leans toward them. No model runs here.

/** The model takes 100 key terms of 50 characters each. */
const TERMS_MAX = 100;
const TERM_MAX_CHARS = 50;
const TERM_MIN_CHARS = 3;

/** The key terms of titles: each title when it fits, else its parts (cut at
    a colon, a comma, a dash, a bar) that fit. No term twice. */
export function keytermsOf(titles: string[]): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  const take = (raw: string) => {
    const term = raw.replace(/\s+/g, " ").trim();
    const key = term.toLowerCase();
    if (term.length < TERM_MIN_CHARS || term.length > TERM_MAX_CHARS || seen.has(key)) return;
    seen.add(key);
    terms.push(term);
  };
  for (const title of titles) {
    if (terms.length >= TERMS_MAX) break;
    const whole = title.replace(/\s+/g, " ").trim();
    if (whole.length <= TERM_MAX_CHARS) take(whole);
    else for (const part of whole.split(/\s*[:,;|–—]\s*|\s+-\s+/)) take(part);
  }
  return terms.slice(0, TERMS_MAX);
}

/** The key terms of a project: its documents' titles, the newest first. */
export async function projectKeyterms(notebookId: string): Promise<string[]> {
  const rows = await db.notebookDocument.findMany({
    where: { notebookId },
    select: { document: { select: { title: true, createdAt: true } } },
  });
  rows.sort((a, b) => b.document.createdAt.getTime() - a.document.createdAt.getTime());
  return keytermsOf(rows.map((row) => row.document.title));
}
