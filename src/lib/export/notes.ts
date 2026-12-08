import type { User } from "@prisma/client";
import { ANNOTATION_KIND_KEY } from "@/lib/annotations/kind";
import { loadProjectAnnotations } from "@/lib/annotations/load";
import { stripCiteTags } from "@/lib/cite-tags";
import type { RichNode } from "@/lib/docs/schema";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { stripHtmlTags } from "@/lib/markdown-html";
import { parseNote, visibleText } from "@/lib/note-markup";
import { stripSimplifyMarkers } from "@/lib/sentences";
import type { SectionView } from "@/lib/types";

// A download with the reader's work (SPEC.md §15, Download): after the
// document, its annotations in reading order, then the project's notes on
// it, under two headings. One list for every format: Markdown, plain text,
// the web page, and Word each draw the same lines.
//
// What goes in: the annotations of the project the download was asked from
// that are anchored in the document (a resolved comment and a side chat stay
// out), and the accepted notes of that project written in the document or
// quoting it. A pending note is not the reader's yet. Replies stay in
// Unitos. Nothing is written: the download is a read.

/** One line of an annotation's or a note's text: a quote of the document, or
    the reader's (or a tool's) own words. */
export type NotesLine = { quote: boolean; text: string };

export type NotesAppendix = {
  /** The headings, in the reader's language. */
  words: { annotations: string; notes: string };
  /** In reading order. `kind`: the annotation's name (Highlight, Comment). */
  annotations: { kind: string; quote: string | null; lines: NotesLine[] }[];
  /** In the tray's order, each under its section's title. */
  notes: { section: string; lines: NotesLine[] }[];
};

const TAG = /\[(?:block|note) [^\]\n]+\]/g;
const IMAGE = /!\[([^\]\n]*)\]\([^)\n]*\)/g;
const LINK = /\[([^\]\n]+)\]\([^)\n]*\)/g;

/** Markdown as the lines a file shows: no marker, no chip, no address. A
    "> " line is a quote; a list line keeps a dash. */
export function plainLines(markdown: string): NotesLine[] {
  const out: NotesLine[] = [];
  for (const raw of stripHtmlTags(stripCiteTags(markdown)).replace(/```/g, "").split("\n")) {
    const quote = /^\s*>\s?/.test(raw);
    const line = (quote ? raw.replace(/^\s*>\s?/, "") : raw).replace(TAG, "").replace(IMAGE, "$1").replace(LINK, "$1");
    const list = /^\s*(?:[-*+] (?:\[[ xX]\] )?|\d+[.)] )/.test(line);
    const words = visibleText(parseNote(line)).replace(/\s+/g, " ").trim();
    if (words) out.push({ quote, text: list && !quote ? `- ${words}` : words });
  }
  return out;
}

/** The document's annotations and notes in one project. Null: the account
    has no role in the project, or the project does not hold the document. */
export async function loadNotesAppendix(documentId: string, notebookId: string, user: User, t: TFunc): Promise<NotesAppendix | null> {
  const project = await loadProjectAnnotations(notebookId, user);
  if (!project) return null;
  const annotations = (project.groups.find((g) => g.documentId === documentId)?.items ?? [])
    .filter((a) => !a.resolved)
    .map((a) => {
      const text =
        a.kind === "visualize"
          ? "" // a picture: its name and its words stand for it
          : a.kind === "assistant"
            ? a.conversation.map((turn) => (turn.role === "user" ? turn.content.replace(/^/gm, "> ") : turn.content)).join("\n")
            : a.kind === "simplify"
              ? stripSimplifyMarkers(a.content)
              : a.content;
      // An assistant conversation's "> " lines are the reader's own messages,
      // not quotes of the document.
      const quote = a.quotedText?.replace(/\s+/g, " ").trim() || null;
      const lines = plainLines(text)
        .map((line) => (a.kind === "assistant" && line.quote ? { quote: false, text: `— ${line.text}` } : line))
        // A highlight's text is its own words again: the quote says them once.
        .filter((line) => line.text !== quote);
      return { kind: t(ANNOTATION_KIND_KEY[a.kind]), quote, lines };
    })
    .filter((a) => a.quote !== null || a.lines.length > 0);
  const notes: NotesAppendix["notes"] = [];
  const walk = (sections: SectionView[]) => {
    for (const section of sections) {
      for (const note of section.notes) {
        if (note.status !== "ACCEPTED") continue;
        if (note.documentId !== documentId && !note.sources.some((s) => s.documentId === documentId)) continue;
        const lines = plainLines(note.content);
        if (lines.length > 0) notes.push({ section: section.title, lines });
      }
      walk(section.children);
    }
  };
  walk(project.sections);
  return { words: { annotations: t("panes.downloadAnnotations"), notes: t("panes.downloadNotes") }, annotations, notes };
}

export function hasNotes(appendix: NotesAppendix | null): appendix is NotesAppendix {
  return appendix !== null && (appendix.annotations.length > 0 || appendix.notes.length > 0);
}

/** The notes grouped under their sections, in order. */
function bySection(notes: NotesAppendix["notes"]): { section: string; notes: NotesLine[][] }[] {
  const groups: { section: string; notes: NotesLine[][] }[] = [];
  for (const note of notes) {
    const last = groups[groups.length - 1];
    if (last && last.section === note.section) last.notes.push(note.lines);
    else groups.push({ section: note.section, notes: [note.lines] });
  }
  return groups;
}

const escapeMd = (s: string) => s.replace(/([\\`*_[\]<>#])/g, "\\$1");
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text, after the document's last line. */
export function notesText(a: NotesAppendix): string {
  const out: string[] = [];
  const line = (l: NotesLine) => (l.quote ? `"${l.text}"` : l.text);
  if (a.annotations.length > 0) {
    out.push(a.words.annotations);
    for (const item of a.annotations) out.push([`${item.kind}${item.quote ? `: "${item.quote}"` : ""}`, ...item.lines.map(line)].join("\n"));
  }
  if (a.notes.length > 0) {
    out.push(a.words.notes);
    for (const group of bySection(a.notes)) {
      out.push(group.section);
      for (const note of group.notes) out.push(note.map(line).join("\n"));
    }
  }
  return `\n* * *\n\n${out.join("\n\n")}\n`;
}

/** Markdown, after the document's last line. */
export function notesMarkdown(a: NotesAppendix): string {
  const out: string[] = ["---"];
  const line = (l: NotesLine) => (l.quote ? `> ${escapeMd(l.text)}` : l.text.startsWith("- ") ? `- ${escapeMd(l.text.slice(2))}` : escapeMd(l.text));
  // A quote line and a line of words are two blocks; list lines stay one list.
  const body = (lines: NotesLine[]) =>
    lines
      .map(line)
      .reduce<string[]>((parts, text, i) => {
        const joins = i > 0 && text.startsWith("- ") && line(lines[i - 1]).startsWith("- ");
        if (joins) parts[parts.length - 1] += `\n${text}`;
        else parts.push(text);
        return parts;
      }, [])
      .join("\n\n");
  if (a.annotations.length > 0) {
    out.push(`## ${escapeMd(a.words.annotations)}`);
    for (const item of a.annotations) {
      out.push([`**${escapeMd(item.kind)}**`, ...(item.quote ? [`> ${escapeMd(item.quote)}`] : []), ...(item.lines.length > 0 ? [body(item.lines)] : [])].join("\n\n"));
    }
  }
  if (a.notes.length > 0) {
    out.push(`## ${escapeMd(a.words.notes)}`);
    for (const group of bySection(a.notes)) {
      out.push(`### ${escapeMd(group.section)}`);
      out.push(group.notes.map(body).join("\n\n* * *\n\n"));
    }
  }
  // A blank line before the rule: a rule right under a line of words would
  // make that line a heading.
  return `\n\n${out.join("\n\n")}\n`;
}

/** The web page's last part: goes in before `</body>`. */
export function notesHtml(a: NotesAppendix): string {
  const line = (l: NotesLine) => (l.quote ? `<blockquote><p>${escapeHtml(l.text)}</p></blockquote>` : `<p>${escapeHtml(l.text)}</p>`);
  const out: string[] = ['<hr data-unitos-notes>'];
  if (a.annotations.length > 0) {
    out.push(`<h2>${escapeHtml(a.words.annotations)}</h2>`);
    for (const item of a.annotations) {
      out.push(
        `<section style="margin:0 0 14pt">${[`<p><strong>${escapeHtml(item.kind)}</strong></p>`, ...(item.quote ? [`<blockquote><p>${escapeHtml(item.quote)}</p></blockquote>`] : []), ...item.lines.map(line)].join("")}</section>`,
      );
    }
  }
  if (a.notes.length > 0) {
    out.push(`<h2>${escapeHtml(a.words.notes)}</h2>`);
    for (const group of bySection(a.notes)) {
      out.push(`<h3>${escapeHtml(group.section)}</h3>`);
      for (const note of group.notes) out.push(`<section style="margin:0 0 14pt">${note.map(line).join("")}</section>`);
    }
  }
  return out.join("\n");
}

/** `html` with the notes before its `</body>`. */
export function withNotesHtml(html: string, a: NotesAppendix): string {
  const at = html.lastIndexOf("</body>");
  const part = notesHtml(a);
  return at < 0 ? `${html}\n${part}\n` : `${html.slice(0, at)}${part}\n${html.slice(at)}`;
}

/** Word: rich text nodes after the document's last, for the same writer. */
export function notesRichNodes(a: NotesAppendix): RichNode[] {
  const text = (words: string, marks?: RichNode["marks"]): RichNode => ({ type: "text", text: words, ...(marks ? { marks } : {}) });
  const paragraph = (content: RichNode[]): RichNode => ({ type: "paragraph", content });
  const heading = (level: number, words: string): RichNode => ({ type: "heading", attrs: { level }, content: [text(words)] });
  const quote = (words: string): RichNode => ({ type: "blockquote", content: [paragraph([text(words)])] });
  const line = (l: NotesLine): RichNode => (l.quote ? quote(l.text) : paragraph([text(l.text)]));
  const out: RichNode[] = [];
  if (a.annotations.length > 0) {
    out.push(heading(1, a.words.annotations));
    for (const item of a.annotations) {
      out.push(paragraph([text(item.kind, [{ type: "bold" }])]));
      if (item.quote) out.push(quote(item.quote));
      out.push(...item.lines.map(line));
      out.push(paragraph([]));
    }
  }
  if (a.notes.length > 0) {
    out.push(heading(1, a.words.notes));
    for (const group of bySection(a.notes)) {
      out.push(heading(2, group.section));
      for (const note of group.notes) {
        out.push(...note.map(line));
        out.push(paragraph([]));
      }
    }
  }
  return out;
}
