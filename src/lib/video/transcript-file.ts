import { unzipSync, strFromU8 } from "fflate";
import { getDocumentProxy } from "unpdf";
import { PDF_CMAPS } from "@/lib/pdf-runtime";

// A file dropped as a transcript (SPEC.md §11): its text, by rules alone.
// A PDF gives its text layer, line by line; a Word file its paragraphs;
// any other file is read as text (a .txt, .srt, .vtt, or .md file). The
// text then goes the pasted transcript's way (lib/video/paste.ts).

// One request's body on Vercel is 4.5 MB at most.
export const TRANSCRIPT_FILE_MAX_BYTES = 4 * 1024 * 1024;

const starts = (bytes: Uint8Array, head: number[]) => head.every((b, i) => bytes[i] === b);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decoded = (xml: string) =>
  xml.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

// A Word file's words: one line per paragraph, a line break kept.
function docxText(bytes: Uint8Array): string | null {
  let xml: string;
  try {
    const part = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" })["word/document.xml"];
    if (!part) return null;
    xml = strFromU8(part);
  } catch {
    return null;
  }
  return xml
    .split(/<\/w:p>/)
    .map((p) =>
      decoded(
        [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(br|cr|tab)\b[^>]*\/>/g)]
          .map((m) => (m[2] === undefined ? m[1] : m[2] === "tab" ? "\t" : "\n"))
          .join(""),
      ),
    )
    .join("\n");
}

// A PDF page's text, line by line, with a blank line where the page leaves
// more room between two lines than between most: a new paragraph. The text
// layer itself keeps no paragraphs, only where each run of words is drawn.
type PdfItem = { str?: string; hasEOL?: boolean; transform?: number[] };

function pageText(items: PdfItem[]): string {
  const lines: { text: string; y: number }[] = [];
  let open = "";
  let y: number | null = null;
  for (const item of items) {
    if (item.str === undefined) continue;
    if (y === null && item.str.trim() !== "" && item.transform) y = item.transform[5];
    open += item.str;
    if (item.hasEOL) {
      if (open.trim() !== "" && y !== null) lines.push({ text: open.trim(), y });
      open = "";
      y = null;
    }
  }
  if (open.trim() !== "" && y !== null) lines.push({ text: open.trim(), y });
  const steps = lines.slice(1).map((line, i) => lines[i].y - line.y).filter((d) => d > 0).sort((a, b) => a - b);
  const usual = steps.length > 0 ? steps[Math.floor(steps.length / 2)] : 0;
  return lines
    .map((line, i) => (i > 0 && usual > 0 && lines[i - 1].y - line.y > usual * 1.35 ? `\n${line.text}` : line.text))
    .join("\n");
}

/** The text of a dropped file, or why it has none. */
export async function transcriptFileText(
  bytes: Uint8Array,
): Promise<{ ok: true; text: string } | { ok: false; reason: "unreadable" | "notText" | "empty" }> {
  let text: string;
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    try {
      // pdf.js transfers (detaches) the buffer it receives: parse a copy.
      const pdf = await getDocumentProxy(new Uint8Array(bytes), PDF_CMAPS);
      try {
        const pages: string[] = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const content = await (await pdf.getPage(n)).getTextContent();
          pages.push(pageText(content.items as PdfItem[]));
        }
        text = pages.join("\n");
      } finally {
        await pdf.loadingTask.destroy();
      }
    } catch (err) {
      console.error("[transcript] file: PDF unreadable:", err);
      return { ok: false, reason: "unreadable" };
    }
  } else if (starts(bytes, [0x50, 0x4b])) {
    const words = docxText(bytes);
    if (words === null) return { ok: false, reason: "notText" };
    text = words;
  } else {
    // A NUL byte in the first kilobytes means binary, not text.
    if (bytes.subarray(0, 8192).includes(0)) return { ok: false, reason: "notText" };
    text = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  }
  text = text.replace(/\r\n?/g, "\n").replace(/\f/g, "\n");
  return text.trim() ? { ok: true, text } : { ok: false, reason: "empty" };
}
