// A mention (SPEC.md §13): an annotation's or a note's text names another
// document of the project by its title — "supports the first direction in
// 'Two internal direction'". The reader who writes that wants the passage
// linked to that document, so the mention proposes the link. No model reads
// anything: the text is matched against the titles, and only a match that
// is near certain counts.
//
// A title is mentioned when
// 1. its words stand in the text in a row (two words or more, six letters
//    or more), a plural or a singular read as the same word; or
// 2. words in quotation marks are the title, the title's opening words, or
//    the title with a letter or two off.
// A title of one word counts only in quotation marks: a single word in
// running text is a word, not a title.

export type MentionDocument = { id: string; title: string };

const QUOTED = [
  /"([^"\n]{2,160})"/g,
  /“([^”\n]{2,160})”/g,
  /‘([^’\n]{2,160})’/g,
  /(?:^|[\s(])'([^'\n]{2,160})'(?=$|[\s).,;:!?])/g,
  /「([^」\n]{2,160})」/g,
  /『([^』\n]{2,160})』/g,
  /《([^》\n]{2,160})》/g,
];

/** A title's ending that is not part of its name. */
const FILE_ENDING = /\.(pdf|docx?|pptx?|xlsx?|csv|tsv|md|txt|html?)$/i;

/** One word as it is compared: a plural reads as its singular. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** The words of a text as they are compared: lowercased letters and digits,
    each ideograph a word of its own. */
export function mentionWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana})/gu, " $1 ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(stem);
}

/** Where `needle` stands in `hay` in a row; -1 when it does not. */
function rowAt(hay: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0 || needle.length > hay.length) return -1;
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** The letters two strings differ by (Levenshtein), up to `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      least = Math.min(least, row[j]);
    }
    if (least > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/** The quoted phrases of a text, as words. */
function quotedPhrases(text: string): string[][] {
  const out: string[][] = [];
  for (const pattern of QUOTED) {
    for (const match of text.matchAll(pattern)) {
      const words = mentionWords(match[1]);
      if (words.length > 0) out.push(words);
    }
  }
  return out;
}

/** Whether quoted words name the title. */
function quotedNames(quoted: readonly string[], title: readonly string[]): boolean {
  const q = quoted.join(" ");
  const t = title.join(" ");
  if (q === t) return true;
  // The title's opening words, or its words in a row: half the title at the least, two words or more.
  if (quoted.length >= 2 && quoted.length * 2 >= title.length && rowAt(title, quoted) >= 0) return true;
  // The title inside the quotation marks, with words around it.
  if (title.length >= 2 && rowAt(quoted, title) >= 0) return true;
  // A letter or two off: one letter in eight, two at the most.
  const allowed = Math.min(2, Math.floor(Math.max(q.length, t.length) / 8));
  return allowed > 0 && q.length >= 6 && distance(q, t, allowed) <= allowed;
}

/** The forms a title is mentioned by, longest first: the whole title, and
    its main part — what stands before a colon, a dash, or a bracket — when
    that is two words and eight letters or more ("Promises against actions"
    of "Promises against actions: Alphabet earnings calls"). */
function titleForms(raw: string): string[][] {
  const title = raw.trim().replace(FILE_ENDING, "");
  const whole = mentionWords(title);
  if (whole.length === 0) return [];
  const main = mentionWords(title.split(/\s*(?:[:：(（\[【|]|\s[-–—]\s)/u)[0]);
  const forms = [whole];
  if (main.length >= 2 && main.length < whole.length && main.join("").length >= 8) forms.push(main);
  return forms;
}

/** The documents a text mentions, in the order of `documents`. A title that
    is the opening of a longer mentioned title is not a mention of its own:
    "Search Market" does not count beside "Search Market Primer". */
export function mentionedDocuments(text: string, documents: readonly MentionDocument[]): string[] {
  if (!text.trim()) return [];
  const words = mentionWords(text);
  const quoted = quotedPhrases(text);
  const hits: { id: string; title: string[] }[] = [];
  for (const document of documents) {
    const forms = titleForms(document.title);
    const hit = forms.find((title) => {
      const letters = title.join("").length;
      const inRow = title.length >= 2 && letters >= 6 && rowAt(words, title) >= 0;
      return inRow || quoted.some((q) => quotedNames(q, title));
    });
    if (hit) hits.push({ id: document.id, title: hit });
  }
  return hits
    .filter((hit) => !hits.some((other) => other !== hit && other.title.length > hit.title.length && rowAt(other.title, hit.title) >= 0))
    .map((hit) => hit.id);
}
