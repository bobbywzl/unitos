// Smells of a whole document's parse, counted with no reference: what a
// reader sees is wrong at a glance in a long filing, report, or protocol.
// The heavy set's second number beside run.mts's composite.
//
//   npx tsx scripts/parse-bench/smells.mts [--only id,id] [--show smell] [--json out.json]
//
// blank       a block with no letter, digit, or mark of its own (tabs alone)
// fusedCells  a table cell that holds three amounts or more (rows read as one)
// gridProse   a paragraph of six amounts or more, two in five of its words
// splitProse  a paragraph that ends with no stop, the next opening lowercase
// tinyTables  a table of one row, or of one column
// strayNotes  a paragraph that opens with a footnote's label twice ("1 1 …")
import { readFileSync, writeFileSync } from "node:fs";
import { parsePdf } from "@/lib/parse/pdf";
import { loadCorpus } from "./load";

const argv = process.argv.slice(2);
const value = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const only = value("--only")?.split(",");
const show = value("--show");
const AMOUNT = /^[($—–-]*\$?\(?\d[\d,]*(?:\.\d+)?\)?%?$/;
const amounts = (text: string) => text.split(/\s+/).filter((w) => AMOUNT.test(w) && /\d/.test(w)).length;

type Smells = { blocks: number; blank: number; fusedCells: number; gridProse: number; splitProse: number; tinyTables: number; strayNotes: number };

(async () => {
  const corpus = loadCorpus().entries.filter((e) => (only ? only.includes(e.id) : e.id.startsWith("heavy-")));
  const out: Record<string, Smells> = {};
  const seen = new Set<string>();
  for (const entry of corpus) {
    if (!entry.pdf || seen.has(entry.pdf)) continue;
    seen.add(entry.pdf);
    let bytes: Buffer;
    try {
      bytes = readFileSync(entry.pdf);
    } catch {
      continue;
    }
    const doc = await parsePdf(new Uint8Array(bytes) as never);
    const s: Smells = { blocks: doc.blocks.length, blank: 0, fusedCells: 0, gridProse: 0, splitProse: 0, tinyTables: 0, strayNotes: 0 };
    const hit = (smell: keyof Smells, k: number, text: string) => {
      s[smell]++;
      if (show === smell) console.log(`  ${entry.id} #${k} p${(doc.blocks[k] as { page?: number }).page}: ${JSON.stringify(text.slice(0, 160))}`);
    };
    doc.blocks.forEach((b, k) => {
      const text = b.text;
      if (b.type !== "FIGURE" && b.type !== "SEPARATOR" && !/[\p{L}\p{N}\p{S}\p{P}]/u.test(text)) hit("blank", k, text);
      if (b.type === "TABLE") {
        const rows = text.split("\n");
        const cells = rows.flatMap((r) => r.split("\t"));
        const fused = cells.filter((c) => amounts(c) >= 3 && amounts(c) * 2 >= c.trim().split(/\s+/).length);
        if (fused.length > 0) hit("fusedCells", k, fused[0]);
        if (rows.length === 1 || rows.every((r) => r.split("\t").filter((c) => c.trim()).length <= 1)) hit("tinyTables", k, text);
      }
      if (b.type === "PARAGRAPH") {
        const words = text.trim().split(/\s+/);
        const n = amounts(text);
        if (n >= 6 && n * 5 >= words.length * 2) hit("gridProse", k, text);
        if (/^(\d{1,2}|[*†‡])\s+\1\s/.test(text)) hit("strayNotes", k, text);
        const next = doc.blocks[k + 1];
        if (next?.type === "PARAGRAPH" && words.length >= 8 && /[\p{Ll},]$/u.test(text.trim()) && /^\p{Ll}/u.test(next.text.trim())) hit("splitProse", k, text.slice(-80) + " ¦ " + next.text.slice(0, 60));
      }
    });
    out[entry.id] = s;
    console.log(`${entry.id.padEnd(34)} blocks ${String(s.blocks).padStart(5)}  blank ${s.blank}  fusedCells ${s.fusedCells}  gridProse ${s.gridProse}  splitProse ${s.splitProse}  tinyTables ${s.tinyTables}  strayNotes ${s.strayNotes}`);
  }
  const total = Object.values(out).reduce((t, s) => t + s.blank + s.fusedCells + s.gridProse + s.splitProse + s.tinyTables + s.strayNotes, 0);
  console.log(`total smells: ${total}`);
  const json = value("--json");
  if (json) writeFileSync(json, JSON.stringify(out, null, 1));
})();
