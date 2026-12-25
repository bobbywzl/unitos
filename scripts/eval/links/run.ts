// The link loop's runner (SPEC.md §22, §25). The model and the judge are
// outside this script: an agent reads each prompt file and writes the
// answer, so a Claude session stands in for the answer pass's model (GLM
// 5.3 in production). The script builds the answer pass's own messages
// (lib/graph/stitch.ts wholeSystem, lib/prompts/stitch.ts stitchPrompt),
// reads the answer the way the route does (stitchOutputSchema,
// resolveQuote), takes the links the route would store (lib/graph/
// link-pick.ts), checks what counts, and scores the judges' answers. One
// directory per round and case: .eval/links/<round>/<case>/.
//
//   npx tsx scripts/eval/links/run.ts prepare --round r0 [--cases a,b]
//   … an agent answers prompt.md with answer.json in each case directory …
//   npx tsx scripts/eval/links/run.ts score --round r0
//   … an agent reads judge-prompt.md and writes judge.json …
//   npx tsx scripts/eval/links/run.ts report --round r0 [--baseline r0]
//   npx tsx scripts/eval/links/run.ts batches --round r0 --stage answer|judge --size 3
import "../env";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { parseJson } from "@/lib/derive/json";
import { copyOf, linkPicker, partsOfBlocks, type LinkDrop } from "@/lib/graph/link-pick";
import { commandNamesLinks, linkLines, noteLines, readingOf, resolveQuote, stitchOutputSchema, wholeSystem } from "@/lib/graph/stitch";
import { STITCH_LINKS_MAX } from "@/lib/graph/stitch-limits";
import type { LinkEndChoice } from "@/lib/types";
import { stitchPrompt } from "@/lib/prompts/stitch";
import { cjkShare, FIXTURES_DIR, parseFixture, type Fixture } from "../lib";
import { CASES, type LinkCase } from "./cases";
import { FAULTS, LINK_RUBRIC, SET_RUBRIC } from "./rubric";

const ROOT = join(process.cwd(), ".eval", "links");
const OWN_FIXTURES = join(process.cwd(), "scripts", "eval", "links", "fixtures");

const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string): string | null => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? null : (args[at + 1] ?? "");
};
const round = flag("round") ?? "r0";
const casesWanted = flag("cases")?.split(",").filter(Boolean) ?? null;
const cases = CASES.filter((c) => !casesWanted || casesWanted.includes(c.id));
const dirOf = (c: LinkCase) => join(ROOT, round, c.id);

const SYSTEM = "=====[SYSTEM]=====";
const USER = "=====[USER]=====";
const ASSISTANT = "=====[ASSISTANT]=====";

function fixture(name: string): Fixture {
  const own = join(OWN_FIXTURES, `${name}.md`);
  return parseFixture(existsSync(own) ? own : join(FIXTURES_DIR, `${name}.md`));
}

type Docs = Parameters<typeof readingOf>[0];

// A fixture as the document loadDocuments returns: a recording when its
// blocks are transcript lines, a text document otherwise.
function documentsOf(c: LinkCase): Docs {
  return c.documents.map((name) => {
    const f = fixture(name);
    const recording = f.blocks.some((b) => b.type === "TRANSCRIPT");
    return {
      id: name,
      title: f.title,
      skeleton: null,
      handwritten: false,
      importRev: null,
      pageLabels: null,
      conversionStatus: "NONE",
      conversionError: null,
      video: recording ? { mimeType: "video/mp4", transcriptStatus: "READY", transcriptError: null, transcriptStartedAt: null } : null,
      blocks: f.blocks.map((b) => ({
        id: b.id,
        type: b.type,
        text: b.text,
        startTime: b.startTime ?? null,
        endTime: b.endTime ?? null,
        cell: null,
        page: null,
      })),
    };
  }) as unknown as Docs;
}

function world(c: LinkCase) {
  const reading = readingOf(documentsOf(c));
  const letterOf = new Map(reading.rendered.map((r) => [r.doc.id, r.letter]));
  const held = (c.held ?? []).map((h, i) => {
    const from = reading.blockByRef.get(`${h.from[0]}-b${h.from[1]}`);
    const to = reading.blockByRef.get(`${h.to[0]}-b${h.to[1]}`);
    if (!from || !to) throw new Error(`${c.id}: held link ${i + 1} names no block`);
    return {
      id: `held-${i + 1}`,
      recommended: h.recommended ?? false,
      reason: h.reason,
      title: null,
      quotedText: from.text,
      toQuotedText: to.text,
      fromWhole: false,
      fromDocumentId: from.documentId,
      fromBlockId: from.id,
      toDocumentId: to.documentId,
      toBlockId: to.id,
    };
  });
  // The annotations and the notes of the case, as projectLinkEnds lists
  // them: what the reader wrote first.
  const ends: LinkEndChoice[] = (c.notes ?? [])
    .map((n, i) => {
      const block = reading.blockByRef.get(`${n.on[0]}-b${n.on[1]}`);
      if (!block) throw new Error(`${c.id}: note ${i + 1} names no block`);
      if (n.quote && !block.text.includes(n.quote)) throw new Error(`${c.id}: note ${i + 1} quotes words its block does not hold`);
      return { id: `note-${i + 1}`, documentId: block.documentId, kind: n.kind, written: n.written, color: null, text: n.text, quote: n.quote ?? block.text, blockId: block.id };
    })
    .sort((a, b) => Number(b.written) - Number(a.written));
  return { reading, letterOf, held, ends };
}

// ── prepare ─────────────────────────────────────────────────────────────────
function prepare() {
  for (const c of cases) {
    const { reading, letterOf, held, ends } = world(c);
    const history = c.history ?? [];
    const namesLinks = commandNamesLinks(c.command, history);
    const user = stitchPrompt({
      profile: c.profile ?? null,
      lang: "en",
      documents: reading.documentList,
      command: c.command,
      selected: false,
      links: namesLinks ? linkLines(held, reading.blockByRef, letterOf) : [],
      notes: namesLinks ? noteLines(ends, reading.blockByRef, letterOf) : [],
    });
    const prompt = [
      SYSTEM,
      wholeSystem(reading.rendered),
      ...history.flatMap((turn) => [turn.role === "user" ? USER : ASSISTANT, turn.content]),
      USER,
      user,
    ].join("\n\n");
    const dir = dirOf(c);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "prompt.md"), prompt);
    writeFileSync(join(dir, "case.json"), JSON.stringify({ ...c, namesLinks }, null, 2));
    console.log(`${c.id}: ${prompt.length} chars`);
  }
}

// ── score ───────────────────────────────────────────────────────────────────
type Check = { name: string; ok: boolean; detail?: string };
type Kept = { from: string; fromQuote: string; to: string; toQuote: string; reason: string };
type Result = {
  id: string;
  parsed: boolean;
  asked: boolean;
  proposed: number;
  kept: Kept[];
  dropped: { from: string; to: string; why: LinkDrop | "unresolved" | "same document"; reason: string }[];
  reply: string;
  checks: Check[];
};

function score() {
  for (const c of cases) {
    const dir = dirOf(c);
    const answerPath = ["answer.json", "answer.md"].map((f) => join(dir, f)).find(existsSync);
    if (!answerPath) {
      console.log(`${c.id}: no answer`);
      continue;
    }
    const { reading, held, ends } = world(c);
    const { blockByRef } = reading;
    const endByAlias = new Map(ends.map((e, i) => [`N${i + 1}`, e]));
    const namesLinks = commandNamesLinks(c.command, c.history ?? []);
    const data = parseJson(stitchOutputSchema, readFileSync(answerPath, "utf8"));
    const checks: Check[] = [{ name: "the answer reads as the JSON asked for", ok: data !== null }];
    const result: Result = { id: c.id, parsed: data !== null, asked: false, proposed: 0, kept: [], dropped: [], reply: data?.reply ?? "", checks };
    if (data) {
      result.asked = data.asked.links;
      const proposed = data.asked.links && namesLinks ? data.links : [];
      result.proposed = proposed.length;
      const picker = linkPicker({
        partOf: partsOfBlocks(reading.rendered.map((r) => r.blocks)),
        held: held.map((h) => ({ fromBlockId: h.fromBlockId, toBlockId: h.toBlockId })),
        documents: reading.read.length,
      });
      const alias = (id: string) => blockByRef.get(id)?.alias ?? id;
      let notVerbatim = 0;
      let readerEnds = 0;
      let aiEnds = 0;
      let longQuotes = 0;
      const noteOf = (ref: string | null | undefined) =>
        ref ? (endByAlias.get(ref.trim().replace(/^\[?note\s+/i, "").replace(/\]$/, "").toUpperCase()) ?? null) : null;
      for (const link of proposed) {
        const fromNote = noteOf(link.fromNoteId);
        const toNote = noteOf(link.toNoteId);
        // An end on an annotation or a note stands on that one's own quote,
        // as the route's noteAnchor does.
        const end = (note: LinkEndChoice | null, blockId: string | null | undefined, quote: string | undefined) =>
          note ? (note.blockId ? resolveQuote(blockByRef, note.blockId, note.quote ?? undefined) : null) : blockId ? resolveQuote(blockByRef, blockId, quote) : null;
        const from = end(fromNote, link.fromBlockId, link.fromQuote);
        const to = end(toNote, link.toBlockId, link.toQuote);
        const name = (note: LinkEndChoice | null, blockId: string | null | undefined, ref: string | null | undefined) =>
          note ? `note N${ends.indexOf(note) + 1} (${note.written ? "reader" : "AI"})` : (blockId ?? ref ?? "?");
        const said = { from: name(fromNote, link.fromBlockId, link.fromNoteId), to: name(toNote, link.toBlockId, link.toNoteId), reason: link.reason };
        if (!from || !to || (link.fromNoteId && !fromNote) || (link.toNoteId && !toNote)) {
          result.dropped.push({ ...said, why: "unresolved" });
          continue;
        }
        if (from.documentId === to.documentId) {
          result.dropped.push({ ...said, why: "same document" });
          continue;
        }
        for (const [quote, resolved] of [
          [fromNote ? undefined : link.fromQuote, from],
          [toNote ? undefined : link.toQuote, to],
        ] as const) {
          if (quote?.trim() && resolved.quotedText.trim() !== quote.trim() && resolved.quotedText.length > quote.length * 1.5) notVerbatim++;
          if (quote?.trim() && resolved.quotedText.length > 300) longQuotes++;
        }
        const why = picker.take({
          from,
          to,
          fromDocumentId: from.documentId,
          toDocumentId: to.documentId,
          fromNote: fromNote && { id: fromNote.id, written: fromNote.written },
          toNote: toNote && { id: toNote.id, written: toNote.written },
        });
        const shown = (note: LinkEndChoice | null, blockId: string) => (note ? `note N${ends.indexOf(note) + 1} (${note.written ? "reader" : "AI"}) on ${alias(blockId)}` : alias(blockId));
        const text = (note: LinkEndChoice | null, quoted: string) => (note ? `${note.text} [on the words: ${quoted}]` : quoted);
        if (why) result.dropped.push({ from: shown(fromNote, from.blockId), to: shown(toNote, to.blockId), why, reason: link.reason });
        else {
          result.kept.push({ from: shown(fromNote, from.blockId), fromQuote: text(fromNote, from.quotedText), to: shown(toNote, to.blockId), toQuote: text(toNote, to.quotedText), reason: link.reason.trim() });
          if ([fromNote, toNote].some((n) => n?.written)) readerEnds++;
          if ([fromNote, toNote].some((n) => n && !n.written)) aiEnds++;
        }
      }
      const most = Math.min(c.most ?? STITCH_LINKS_MAX, STITCH_LINKS_MAX);
      const wantsChinese = cjkShare(c.command) > 0.3;
      const copies = result.dropped.filter((d) => d.why === "copy").length;
      const repeats = result.dropped.filter((d) => d.why === "held").length;
      checks.push(
        { name: "asked.links follows the command", ok: data.asked.links === (c.least > 0 || namesLinks), detail: `asked.links ${data.asked.links}` },
        { name: "no page and no removal nobody asked for", ok: !data.asked.page && !data.asked.remove && data.document === null && data.removeLinks.length === 0 },
        { name: `the model proposed ${STITCH_LINKS_MAX} links at most`, ok: proposed.length <= STITCH_LINKS_MAX, detail: `${proposed.length} proposed` },
        { name: `${c.least} to ${most} links kept`, ok: result.kept.length >= c.least && result.kept.length <= most, detail: `${result.kept.length} kept` },
        { name: "no proposed link is a copy", ok: copies === 0, detail: `${copies} copies` },
        { name: "no proposed link repeats a link the project holds", ok: repeats === 0, detail: `${repeats} repeats` },
        { name: "every proposed link is kept", ok: result.dropped.length === 0, detail: result.dropped.map((d) => d.why).join(", ") },
        { name: "every quote is copied from its block", ok: notVerbatim === 0, detail: `${notVerbatim} not verbatim` },
        { name: "every passage is 300 characters at most", ok: longQuotes === 0, detail: `${longQuotes} longer` },
        { name: "every reason is one sentence of 300 characters at most", ok: result.kept.every((k) => k.reason.length <= 300), detail: `${Math.max(0, ...result.kept.map((k) => k.reason.length))} longest` },
        { name: "the reasons are in the command's language", ok: result.kept.every((k) => cjkShare(k.reason) > 0.3 === wantsChinese) },
        { name: "no kept link joins two copies", ok: result.kept.every((k) => !copyOf(k.fromQuote, k.toQuote)) },
        ...(ends.length > 0
          ? [{ name: "more links end on the reader's words than on a tool's output", ok: readerEnds > aiEnds, detail: `${readerEnds} reader, ${aiEnds} AI` }]
          : []),
      );
    }
    writeFileSync(join(dir, "result.json"), JSON.stringify(result, null, 2));
    writeFileSync(join(dir, "judge-prompt.md"), judgePrompt(c, result));
    const failed = checks.filter((k) => !k.ok);
    console.log(`${c.id}: ${result.kept.length} kept of ${result.proposed}${failed.length > 0 ? `, FAILED: ${failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`).join("; ")}` : ""}`);
  }
}

function judgePrompt(c: LinkCase, result: Result): string {
  const { reading, letterOf, held, ends } = world(c);
  const rubric = (list: { key: string; ask: string }[]) => list.map((k) => `- ${k.key}: ${k.ask}`).join("\n");
  const kept =
    result.kept.length === 0
      ? "(no link)"
      : result.kept
          .map((k, i) => [`Link ${i + 1}: ${k.from} to ${k.to}`, `  from ${k.from}: "${k.fromQuote}"`, `  to ${k.to}: "${k.toQuote}"`, `  reason: ${k.reason}`].join("\n"))
          .join("\n\n");
  return [
    "You judge the links an assistant recommended between the documents of a reader's project. The reader sees each link as a row to accept or dismiss: a title, the two passages, and the reason. The reader wants few links, each one worth opening: on what the command asks, joining two passages that share one specific idea, telling the reader something, and of the kind a reader would have missed alone. A copy of the same text in two places is never a link.",
    "",
    "The documents, as the assistant read them:",
    "<<<",
    wholeSystem(reading.rendered),
    ">>>",
    "",
    ...(c.profile ? [`The reader: ${[c.profile.background, c.profile.purpose].filter(Boolean).join(" ")}`, ""] : []),
    ...((c.history ?? []).length > 0 ? ["The conversation before the command:", ...(c.history ?? []).map((t) => `${t.role}: ${t.content}`), ""] : []),
    ...(held.length > 0 ? ["The links the project already holds:", ...linkLines(held, reading.blockByRef, letterOf), ""] : []),
    ...(ends.length > 0
      ? [
          "The annotations and notes on the documents, (reader) for words the reader wrote and (AI) for a tool's output. The reader's own words count for far more than a tool's output: a link that ends on an (AI) line where the passage itself or a (reader) line carries the idea is a fault.",
          ...noteLines(ends, reading.blockByRef, letterOf),
          "",
        ]
      : []),
    "The reader's command:",
    c.command,
    "",
    "The assistant's reply (a [block <alias>] tag in it draws as a chip the reader can open; it is not a flaw):",
    result.reply || "(empty)",
    "",
    `The links recommended (${result.kept.length}):`,
    kept,
    "",
    "What a good set of links holds for this case (for you alone; the assistant did not see it):",
    c.good,
    "",
    "Score every link on each of these, 1 to 5. Read the two passages in the documents above before you score, not the reason alone:",
    rubric(LINK_RUBRIC),
    `For every link also name its fault, one of: ${FAULTS.join(", ")}. obvious: any reader would make it at once. loose: a shared topic or word, no shared idea. duplicate: the same point as an earlier link, or as a link the project already holds. wrong: the reason says something the passages do not.`,
    "",
    "Then score the set, 1 to 5:",
    rubric(SET_RUBRIC),
    "",
    "Be strict and concrete. 5 is rare. 3 is acceptable. A visible flaw caps a criterion at 3.",
    "missed: up to three connections on the command that are stronger than the weakest link recommended and are not in the set, each as the two block aliases and one sentence. Empty when the set left nothing stronger out.",
    "worst: the weakest thing about the set, with the link's number. fix: one sentence on the rule that would have prevented it, as a rule for any set of documents, never for these documents.",
    "",
    'Return ONLY JSON: {"links": [{"n": 1, "relevant": 4, "tight": 4, "informative": 3, "overlooked": 2, "fault": "obvious", "note": "…"}], "set": {"distinct": 4, "spread": 3, "count": 4, "reply": 4}, "missed": [{"from": "A5", "to": "C7", "why": "…"}], "overall": 3, "worst": "…", "fix": "…"}',
  ].join("\n");
}

// ── report ──────────────────────────────────────────────────────────────────
const judgeSchema = z.object({
  links: z
    .array(
      z.object({
        n: z.number(),
        relevant: z.number(),
        tight: z.number(),
        informative: z.number(),
        overlooked: z.number(),
        fault: z.string().default("none"),
        note: z.string().default(""),
      }),
    )
    .default([]),
  set: z.object({ distinct: z.number(), spread: z.number(), count: z.number(), reply: z.number() }),
  missed: z.array(z.object({ from: z.string(), to: z.string(), why: z.string() })).default([]),
  overall: z.number(),
  worst: z.string().default(""),
  fix: z.string().default(""),
});

type Row = {
  id: string;
  kept: number;
  failed: string[];
  relevant: number | null;
  tight: number | null;
  informative: number | null;
  overlooked: number | null;
  set: number;
  overall: number;
  score: number;
  weak: number;
  faults: string[];
  missed: number;
  worst: string;
  fix: string;
};

const mean = (list: number[]) => (list.length === 0 ? null : list.reduce((a, b) => a + b, 0) / list.length);
const show = (n: number | null) => (n === null ? "–" : n.toFixed(1));

function rowsOf(name: string): Row[] {
  const rows: Row[] = [];
  for (const c of CASES) {
    const dir = join(ROOT, name, c.id);
    if (!existsSync(join(dir, "result.json")) || !existsSync(join(dir, "judge.json"))) continue;
    const result = JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as Result;
    const judge = parseJson(judgeSchema, readFileSync(join(dir, "judge.json"), "utf8"));
    if (!judge) {
      console.log(`${c.id}: judge.json does not read`);
      continue;
    }
    const per = (key: "relevant" | "tight" | "informative" | "overlooked") => mean(judge.links.map((l) => l[key]));
    const set = mean(Object.values(judge.set)) ?? 0;
    const link = mean(judge.links.flatMap((l) => [l.relevant, l.tight, l.informative, l.overlooked]));
    // A case that should have links and has none scores 1 on its links; a
    // case that should have none is scored on its set alone.
    const links = link ?? (c.least > 0 ? 1 : null);
    rows.push({
      id: c.id,
      kept: result.kept.length,
      failed: result.checks.filter((k) => !k.ok).map((k) => `${k.name}${k.detail ? ` (${k.detail})` : ""}`),
      relevant: per("relevant"),
      tight: per("tight"),
      informative: per("informative"),
      overlooked: per("overlooked"),
      set,
      overall: judge.overall,
      score: links === null ? set : (links * 2 + set) / 3,
      weak: judge.links.filter((l) => Math.min(l.relevant, l.tight, l.informative, l.overlooked) <= 2).length,
      faults: judge.links.filter((l) => l.fault !== "none").map((l) => `${l.n}: ${l.fault}`),
      missed: judge.missed.length,
      worst: judge.worst,
      fix: judge.fix,
    });
  }
  return rows;
}

function report() {
  const rows = rowsOf(round);
  const baselineName = flag("baseline");
  const before = baselineName ? new Map(rowsOf(baselineName).map((r) => [r.id, r])) : null;
  const total = (list: Row[], key: (r: Row) => number | null) => show(mean(list.flatMap((r) => (key(r) === null ? [] : [key(r) as number]))));
  const lines = [
    `# Link loop, round ${round}${baselineName ? ` against ${baselineName}` : ""}`,
    "",
    "| case | links | weak | relevant | tight | informative | overlooked | set | overall | score |" + (before ? " before |" : ""),
    "|---|---|---|---|---|---|---|---|---|---|" + (before ? "---|" : ""),
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.kept} | ${r.weak} | ${show(r.relevant)} | ${show(r.tight)} | ${show(r.informative)} | ${show(r.overlooked)} | ${show(r.set)} | ${r.overall} | ${show(r.score)} |` +
        (before ? ` ${show(before.get(r.id)?.score ?? null)} |` : ""),
    ),
    `| **all** | ${rows.reduce((n, r) => n + r.kept, 0)} | ${rows.reduce((n, r) => n + r.weak, 0)} | ${total(rows, (r) => r.relevant)} | ${total(rows, (r) => r.tight)} | ${total(rows, (r) => r.informative)} | ${total(rows, (r) => r.overlooked)} | ${total(rows, (r) => r.set)} | ${total(rows, (r) => r.overall)} | ${total(rows, (r) => r.score)} |` +
      (before ? ` ${total([...before.values()].filter((b) => rows.some((r) => r.id === b.id)), (r) => r.score)} |` : ""),
    "",
    "## Checks that failed",
    "",
    ...(rows.some((r) => r.failed.length > 0) ? rows.flatMap((r) => r.failed.map((f) => `- ${r.id}: ${f}`)) : ["None."]),
    "",
    "## Every case, weakest first",
    "",
    ...[...rows]
      .sort((a, b) => a.score - b.score)
      .flatMap((r) => [
        `### ${r.id} (${show(r.score)})`,
        ...(r.faults.length > 0 ? [`Faults: ${r.faults.join("; ")}.`] : []),
        ...(r.missed > 0 ? [`Missed: ${r.missed}.`] : []),
        `Worst: ${r.worst}`,
        `Fix: ${r.fix}`,
        "",
      ]),
  ];
  const out = join(ROOT, round, "report.md");
  writeFileSync(out, lines.join("\n"));
  console.log(lines.join("\n"));
}

// ── batches ─────────────────────────────────────────────────────────────────
function batches() {
  const stage = flag("stage") ?? "answer";
  const size = Number(flag("size") ?? 3);
  const pending = cases
    .map(dirOf)
    .filter((dir) =>
      stage === "answer"
        ? existsSync(join(dir, "prompt.md")) && !existsSync(join(dir, "answer.json")) && !existsSync(join(dir, "answer.md"))
        : existsSync(join(dir, "judge-prompt.md")) && !existsSync(join(dir, "judge.json")),
    );
  for (let i = 0; i < pending.length; i += size) console.log(pending.slice(i, i + size).join(" "));
  if (pending.length === 0) console.log(`nothing pending for ${stage}`);
}

if (command === "prepare") prepare();
else if (command === "score") score();
else if (command === "report") report();
else if (command === "batches") batches();
else {
  console.log("usage: run.ts prepare|score|report|batches --round rN");
  if (!existsSync(ROOT)) console.log("no round yet");
  else console.log(`rounds: ${readdirSync(ROOT).join(", ")}`);
}
