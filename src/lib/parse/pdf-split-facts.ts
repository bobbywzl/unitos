import { PDF_CMAPS } from "@/lib/pdf-runtime";
import { getDocumentProxy } from "unpdf";
import type { OutlineEntry, PageFacts } from "@/lib/pdf-split";

// What the split (lib/pdf-split.ts, SPEC.md §15) reads of a PDF: each
// page's size, the look of its text, the words in its margins, and the
// PDF's own outline. pdf.js reads the text layer; nothing is drawn and no
// model runs.

type TextItem = { str: string; transform: number[]; width: number; height: number; fontName: string };

/** The share of the page's height that is a margin, top and bottom. */
const MARGIN = 0.09;

function cells(items: TextItem[]): string[] {
  // Runs on one baseline are one line; a wide gap in a line parts two cells
  // (a page number at the center, a document id at the left).
  const sorted = [...items].sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const out: string[] = [];
  let line: TextItem | null = null;
  let end = 0;
  for (const item of sorted) {
    const x = item.transform[4];
    const sameLine = line !== null && Math.abs(line.transform[5] - item.transform[5]) < 2;
    if (sameLine && x - end < Math.max(item.height, 6) * 1.5) out[out.length - 1] += x - end > 1 ? ` ${item.str}` : item.str;
    else out.push(item.str);
    line = item;
    end = x + item.width;
  }
  return out.map((words) => words.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** A margin's words that are a page number: "7", "Page 7", "7 of 35",
    "7 / 35", "- 7 -". */
const PAGE_NUMBER = /^[-–—\s]*(?:page\s+)?(\d{1,4})(?:\s*(?:of|\/)\s*\d{1,4})?[-–—\s]*$/i;

type OutlineNode = { items?: OutlineNode[] };
function countInside(items: OutlineNode[] | undefined): number {
  return (items ?? []).reduce((n, item) => n + 1 + countInside(item.items), 0);
}

/** A margin's words as a Roman numeral ("iv", "xii"), or null. */
function romanNumber(words: string): number | null {
  if (!/^[ivxlc]{1,8}$/i.test(words)) return null;
  const value: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  const digits = [...words.toLowerCase()].map((letter) => value[letter]);
  return digits.reduce((sum, digit, k) => sum + (digit < (digits[k + 1] ?? 0) ? -digit : digit), 0);
}

/** The page's three largest lines, the largest first. */
function headlinesOf(items: TextItem[]): string[] {
  const lines = new Map<string, TextItem[]>();
  for (const item of items) {
    if (item.str.trim().length < 2) continue;
    const key = `${Math.round(item.height * 2)}|${Math.round(item.transform[5] / 2)}`;
    lines.set(key, [...(lines.get(key) ?? []), item]);
  }
  return [...lines.values()]
    .sort((a, b) => b[0].height - a[0].height || b[0].transform[5] - a[0].transform[5])
    .slice(0, 3)
    .map((line) =>
      line
        .sort((a, b) => a.transform[4] - b.transform[4])
        .map((item) => item.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    );
}

export async function readSplitFacts(data: Uint8Array): Promise<{ pages: PageFacts[]; outline: OutlineEntry[] }> {
  const pdf = await getDocumentProxy(new Uint8Array(data), { ...PDF_CMAPS });
  try {
    const pages: PageFacts[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const styles = content.styles as Record<string, { fontFamily?: string } | undefined>;
      const items = (content.items as TextItem[]).filter((item) => typeof item.str === "string" && item.str.trim() !== "");
      const looks = new Map<string, number>();
      let chars = 0;
      for (const item of items) {
        const look = `${styles[item.fontName]?.fontFamily ?? ""}|${Math.round(item.height * 2) / 2}`;
        looks.set(look, (looks.get(look) ?? 0) + item.str.length);
        chars += item.str.length;
      }
      const look = [...looks].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      const inMargin = cells(items.filter((item) => item.transform[5] > height * (1 - MARGIN) || item.transform[5] < height * MARGIN));
      const number = inMargin.map((words) => PAGE_NUMBER.exec(words)?.[1]).find((digits) => digits !== undefined);
      const roman = inMargin.map((words) => romanNumber(words)).find((value) => value !== null);
      pages.push({
        width,
        height,
        chars,
        look,
        margins: inMargin.map((words) => words.toLowerCase().replace(/\d+/g, "#")),
        number: number === undefined ? null : Number(number),
        roman: roman ?? null,
        headlines: headlinesOf(items),
      });
      page.cleanup();
    }
    const outline: OutlineEntry[] = [];
    for (const entry of (await pdf.getOutline().catch(() => null)) ?? []) {
      try {
        const dest = typeof entry.dest === "string" ? await pdf.getDestination(entry.dest) : entry.dest;
        const ref = dest?.[0];
        const inside = countInside(entry.items);
        if (ref && typeof ref === "object") outline.push({ title: entry.title, page: (await pdf.getPageIndex(ref)) + 1, inside });
        else if (typeof ref === "number") outline.push({ title: entry.title, page: ref + 1, inside });
      } catch {
        // An entry that points nowhere names no page.
      }
    }
    return { pages, outline };
  } finally {
    await pdf.cleanup().catch(() => {});
  }
}
