import { formatTime, formatTimeRange } from "@/lib/video/types";
import type {
  DigestDocument,
  DigestNote,
  DigestParts,
  DigestSource,
} from "@/lib/digest/types";

// Budgets in characters. Past a budget the rest is cut with a declared marker,
// never silently (SPEC.md §7). text pays for document text; layers pays for
// notes, annotations, and the layers on each document.
export const CORPUS_TEXT_BUDGET = 480_000;
export const CORPORA_TEXT_BUDGET = 480_000;
export const LAYERS_BUDGET = 200_000;

export type RenderBudget = { text: number; layers: number };

/** What of a document a message reads when the project is past the whole
    threshold (lib/assistant/project-reading.ts): the blocks the reading
    passes picked for it, and the gist of the document's skeleton. */
export type DocumentPick = { blockIds: Set<string>; gist: string };

export function unlimitedBudget(): RenderBudget {
  return { text: Infinity, layers: Infinity };
}
export function corpusBudget(): RenderBudget {
  return { text: CORPUS_TEXT_BUDGET, layers: LAYERS_BUDGET };
}
export function corporaBudget(): RenderBudget {
  return { text: CORPORA_TEXT_BUDGET, layers: LAYERS_BUDGET };
}

function timeRange(start: number | null, end: number | null): string | null {
  if (start == null) return null;
  return end != null ? formatTimeRange(start, end) : formatTime(start);
}

// One reference to a source: quote, time range for video anchors, document.
function sourceRef(s: DigestSource): string {
  const time = timeRange(s.startTime, s.endTime);
  const place = s.quote ? `"${s.quote}"${time ? ` at ${time}` : ""}` : (time ?? '""');
  const document = s.documentId ? `${s.documentTitle} [document ${s.documentId}]` : "a deleted document";
  return `${place} (${document})${s.orphaned ? " (orphaned)" : ""}`;
}

// A corpus-level note: id, section, kind, status, content, sources.
export function noteBlock(n: DigestNote): string {
  const marks = [
    `section: ${n.section}`,
    ...(n.kind !== "note" ? [n.kind] : []),
    ...(n.status === "PENDING" ? ["pending"] : []),
  ];
  const sources =
    n.sources.length > 0 ? n.sources.map(sourceRef).join("; ") : "none";
  return `[note ${n.id}] (${marks.join("; ")})\n${n.content}\nsources: ${sources}`;
}

// An annotation under its document: kind, anchor, status, content.
function annotationBlock(n: DigestNote): string {
  const anchor = n.sources[0];
  const time = anchor ? timeRange(anchor.startTime, anchor.endTime) : null;
  const at = anchor ? (time ? ` at ${time}` : ` on "${anchor.quote}"`) : "";
  const head = [
    `[note ${n.id}] ${n.kind}${n.color ? ` (${n.color})` : ""}${at}`,
    ...(anchor?.orphaned ? ["(orphaned)"] : []),
    ...(n.status === "PENDING" ? ["(pending)"] : []),
  ].join(" ");
  const more = n.sources.length > 1 ? `\nsources: ${n.sources.map(sourceRef).join("; ")}` : "";
  return `${head}${n.content ? `\n${n.content}` : ""}${more}`;
}

// Keep whole items until the budget runs out; declare what was cut.
function spend(items: string[], budget: RenderBudget, what: string): string[] {
  const kept: string[] = [];
  let cutCount = 0;
  for (const item of items) {
    const cost = item.length + 1;
    if (budget.layers - cost <= 0) {
      cutCount++;
      continue;
    }
    budget.layers -= cost;
    kept.push(item);
  }
  if (cutCount > 0) kept.push(`[${cutCount} more ${what} were cut for length]`);
  return kept;
}

function documentMeta(doc: DigestDocument): string {
  if (doc.video) {
    const parts = [doc.video.kind === "YOUTUBE" ? `YouTube ${doc.video.youtubeId ?? ""}`.trim() : "upload"];
    if (doc.video.duration != null) parts.push(`${Math.round(doc.video.duration)}s`);
    parts.push(`transcript ${doc.video.transcriptStatus.toLowerCase()}`);
    return ` (video: ${parts.join(", ")})`;
  }
  return doc.sourceUrl ? ` (${doc.sourceUrl})` : "";
}

// Document text under the text budget, cut at block boundaries, declared.
function documentText(doc: DigestDocument, budget: RenderBudget): string {
  if (!doc.text) return "(no text)";
  if (doc.text.length <= budget.text) {
    budget.text -= doc.text.length;
    return doc.text;
  }
  const segments = doc.text.split(/\n\n(?=\[block )/);
  const kept: string[] = [];
  let cutCount = 0;
  for (const segment of segments) {
    if (budget.text - segment.length <= 0) {
      cutCount++;
      continue;
    }
    budget.text -= segment.length;
    kept.push(segment);
  }
  kept.push(`[${cutCount} more blocks of this document were cut for length]`);
  return kept.join("\n\n");
}

// Only the picked blocks of a document's text, in reading order, a gap
// between two shown blocks declared, under the document's gist.
function pickedText(doc: DigestDocument, pick: DocumentPick, budget: RenderBudget): string {
  const segments = doc.text ? doc.text.split(/\n\n(?=\[block )/) : [];
  const idOf = (segment: string) => /^\[block ([^\]]+)\]/.exec(segment)?.[1] ?? null;
  const total = segments.filter((segment) => idOf(segment) !== null).length;
  const kept: string[] = [];
  let shown = 0;
  let gap = 0;
  for (const segment of segments) {
    const id = idOf(segment);
    if (id === null || !pick.blockIds.has(id) || budget.text - segment.length <= 0) {
      if (id !== null) gap++;
      continue;
    }
    if (gap > 0 && shown > 0) kept.push(`(${gap} blocks not shown)`);
    gap = 0;
    budget.text -= segment.length;
    kept.push(segment);
    shown++;
  }
  const head = [
    ...(pick.gist ? [`Gist: ${pick.gist}`] : []),
    `(${shown} of ${total} blocks shown: the blocks a first read picked for this message)`,
  ];
  return [...head, ...kept].join("\n\n");
}

// Every layer on one document: glossary, annotations, distillations,
// extractions, summaries, salience, links, edits.
export function layerItems(doc: DigestDocument): string[] {
  const items: string[] = [];
  if (doc.glossary.length > 0) {
    items.push(`Glossary: ${doc.glossary.map((t) => `${t.term} — ${t.definition}`).join("; ")}`);
  }
  if (doc.annotations.length > 0) {
    items.push("Annotations on this document:", ...doc.annotations.map(annotationBlock));
  }
  if (doc.distillations.length > 0) {
    items.push("Distillations of this document (question → the quotes that answer it):");
    for (const di of doc.distillations) {
      items.push(
        [
          `[distillation ${di.id}] Q: ${di.question}`,
          ...di.quotes.map(
            (q) =>
              `- "${q.quote}" [block ${q.blockId}]${q.orphaned ? " (orphaned)" : ""}${q.caption ? ` — ${q.caption}` : ""}`,
          ),
        ].join("\n"),
      );
    }
  }
  if (doc.extractions.length > 0) {
    items.push("Extractions of this document (origin phrase → the passages that reveal its topic):");
    for (const ex of doc.extractions) {
      items.push(
        [
          `[extraction ${ex.label}] origin "${ex.origin.quote}" [block ${ex.origin.blockId}]${ex.origin.orphaned ? " (orphaned)" : ""}`,
          ...ex.passages.map(
            (p) => `- "${p.quote}" [block ${p.blockId}]${p.orphaned ? " (orphaned)" : ""}`,
          ),
        ].join("\n"),
      );
    }
  }
  if (doc.summaries.length > 0) {
    items.push(
      "Summaries of this document:",
      ...doc.summaries.map((s) => `(${s.depth}) ${s.text}`),
    );
  }
  if (doc.formalized) {
    // The transcript already rides in full above; the article's title and
    // opening say it exists without paying for the whole rewrite.
    const opening =
      doc.formalized.markdown.length > 600
        ? `${doc.formalized.markdown.slice(0, 599)}…`
        : doc.formalized.markdown;
    items.push(`Formalized article of this transcript: "${doc.formalized.title}" — ${opening}`);
  }
  if (doc.salience.length > 0) {
    items.push(
      `Salient passages: ${doc.salience.map((q) => `"${q.quote}"${q.orphaned ? " (orphaned)" : ""}`).join("; ")}`,
    );
  }
  if (doc.links.length > 0) {
    items.push(
      "Links from this document:",
      ...doc.links.map(
        (l) =>
          `- "${l.quote}" → ${l.toQuote ? `"${l.toQuote}"` : "the document"} (${l.toTitle} [document ${l.toDocumentId}])`,
      ),
    );
  }
  if (doc.edits.length > 0) {
    items.push(
      "The reader's edits to this document (newest first):",
      ...doc.edits.map((e) => {
        const change =
          e.before || e.after
            ? `: ${e.before ? `"${e.before}"` : "(none)"} → ${e.after ? `"${e.after}"` : "(none)"}`
            : "";
        return `- ${e.kind}${e.blockId ? ` [block ${e.blockId}]` : ""}${change}`;
      }),
    );
  }
  return items;
}

// seenDocuments: documentId → corpus title that already shows its text, so the
// Corpora scope never repeats a shared document's text.
function renderDocument(
  doc: DigestDocument,
  budget: RenderBudget,
  seenDocuments: Map<string, string>,
  corpusTitle: string,
  picks?: Map<string, DocumentPick>,
): string {
  const chunks: string[] = [`## Document: ${doc.title} [document ${doc.id}]${documentMeta(doc)}`];
  const shownUnder = seenDocuments.get(doc.id);
  if (shownUnder) {
    chunks.push(`Text shown under project "${shownUnder}" above.`);
  } else {
    const pick = picks?.get(doc.id);
    chunks.push(pick ? pickedText(doc, pick, budget) : documentText(doc, budget));
    seenDocuments.set(doc.id, corpusTitle);
  }
  const layers = spend(layerItems(doc), budget, "lines of this document's notes and layers");
  if (layers.length > 0) chunks.push(layers.join("\n"));
  return chunks.join("\n\n");
}

// One corpus, rendered whole: header, sections, documents with their layers,
// notes, loose annotations. Deterministic: same parts, same text — the prompt
// prefix stays cacheable until the corpus changes.
export function renderCorpusDigest(
  parts: DigestParts,
  budget: RenderBudget = unlimitedBudget(),
  seenDocuments: Map<string, string> = new Map(),
  picks?: Map<string, DocumentPick>,
): string {
  const chunks: string[] = [
    [
      `# Project: ${parts.corpusTitle} [project ${parts.corpusId}]`,
      `Sections: ${parts.sections.join("; ") || "(none)"}`,
    ].join("\n"),
  ];
  if (parts.documents.length === 0) {
    chunks.push("(no documents attached)");
  }
  for (const doc of parts.documents) {
    chunks.push(renderDocument(doc, budget, seenDocuments, parts.corpusTitle, picks));
  }
  const notes = spend(parts.notes.map(noteBlock), budget, "notes");
  chunks.push(
    ["## Notes in this project", notes.length > 0 ? notes.join("\n\n") : "(no notes)"].join("\n\n"),
  );
  if (parts.looseAnnotations.length > 0) {
    const loose = spend(parts.looseAnnotations.map(annotationBlock), budget, "annotations");
    chunks.push(["## Annotations not anchored in an attached document", ...loose].join("\n\n"));
  }
  return chunks.join("\n\n");
}

// Every corpus, in the given order (most recently updated first), documents
// deduped across corpora.
export function renderCorporaDigest(
  all: DigestParts[],
  budget: RenderBudget = unlimitedBudget(),
): string {
  const seenDocuments = new Map<string, string>();
  const list = all.map((p) => `"${p.corpusTitle}" [project ${p.corpusId}]`).join("; ");
  return [
    [`# All projects (${all.length})`, `The projects, most recently updated first: ${list || "(none)"}`].join("\n"),
    ...all.map((parts) => renderCorpusDigest(parts, budget, seenDocuments)),
  ].join("\n\n---\n\n");
}

const SHARED_INSTRUCTIONS = [
  "Every document block starts with its id in the form [block <id>]; every note with [note <id>].",
  "When you answer from a document, cite the block tag exactly as written ([block <id>]) and quote the exact words — precise recall over paraphrase.",
  "The material is complete except where a cut is declared in [brackets]. Questions about counts, spread, or absence are answerable from it. Say plainly when the material does not answer the question.",
];

// The line a document's text, or what the reader made on it, stands under.
const documentHead = (doc: DigestDocument): string => `## Document: ${doc.title} [document ${doc.id}]${documentMeta(doc)}`;

// What the reader made in a project (the material layer,
// lib/assistant/context.ts): the sections, each document's layers, the
// notes, the loose annotations. It changes when the reader works; the
// documents' text does not, so the text is rendered apart from it.
function corpusMaterial(parts: DigestParts, budget: RenderBudget): string {
  const chunks: string[] = [`Sections: ${parts.sections.join("; ") || "(none)"}`];
  for (const doc of parts.documents) {
    const layers = spend(layerItems(doc), budget, "lines of this document's notes and layers");
    if (layers.length > 0) chunks.push([`## On document: ${doc.title} [document ${doc.id}]`, layers.join("\n")].join("\n\n"));
  }
  const notes = spend(parts.notes.map(noteBlock), budget, "notes");
  chunks.push(["## Notes in this project", notes.length > 0 ? notes.join("\n\n") : "(no notes)"].join("\n\n"));
  if (parts.looseAnnotations.length > 0) {
    const loose = spend(parts.looseAnnotations.map(annotationBlock), budget, "annotations");
    chunks.push(["## Annotations not anchored in an attached document", ...loose].join("\n\n"));
  }
  return chunks.join("\n\n");
}

/** The assistant's context at Project scope, in layers (SPEC.md §2,
    lib/assistant/context.ts): the documents, each whole, which change only
    when a document does; then what the reader made on them, which changes
    as the reader works. Deterministic: same parts, same text. */
export function corpusLayers(parts: DigestParts, budget: RenderBudget = corpusBudget()): { documents: string; material: string } {
  const documents = [
    [
      "You assist a reader working through their project: every document in full, and every note, annotation, distillation, extraction, and summary they made on it. The documents come first, each whole; what the reader made on them follows the documents.",
      ...SHARED_INSTRUCTIONS,
    ].join("\n"),
    `# Project: ${parts.corpusTitle} [project ${parts.corpusId}]`,
    // The list of the documents, before their text: with twenty documents
    // below, the model sees how many there are and what each is called
    // before it reads the first.
    ...(parts.documents.length > 1
      ? [[`The project's ${parts.documents.length} documents, in the order they follow:`, ...parts.documents.map((doc, i) => `${i + 1}. ${doc.title} [document ${doc.id}]`)].join("\n")]
      : []),
    ...(parts.documents.length === 0
      ? ["(no documents attached)"]
      : parts.documents.map((doc) => [documentHead(doc), documentText(doc, budget)].join("\n\n"))),
  ].join("\n\n");
  const material = ["# What the reader made in this project", corpusMaterial(parts, budget)].join("\n\n");
  return { documents, material };
}

// The assistant's system prefix at Corpus scope, as one text: the layers
// joined (the admin digest page, the checks).
export function corpusSystem(parts: DigestParts, budget: RenderBudget = corpusBudget()): string {
  const layers = corpusLayers(parts, budget);
  return [layers.documents, layers.material].join("\n\n");
}

/** The assistant's context at Project scope past the whole threshold
    (lib/assistant/project-reading.ts), in layers: what the reader made,
    whole, which is the same for every message until the reader works; then
    each document's gist and the blocks the reading passes picked for this
    message, which no other message shares. A document the picks do not
    name renders whole. */
export function corpusPickedLayers(
  parts: DigestParts,
  picks: Map<string, DocumentPick>,
  budget: RenderBudget = corpusBudget(),
): { material: string; picked: string } {
  const material = [
    [
      "You assist a reader working through their project: its documents, and every note, annotation, distillation, extraction, and summary they made on it.",
      "What the reader made comes first, whole: every note, and every layer on each document. The documents follow it. The project is too long to read whole for each message: each document shows its gist and the blocks a first read of every document picked for this message; a gap between two shown blocks is declared.",
      "Every document block starts with its id in the form [block <id>]; every note with [note <id>].",
      "When you answer from a document, cite the block tag exactly as written ([block <id>]) and quote the exact words — precise recall over paraphrase.",
      "A question about counts, spread, or absence in the documents' text may need blocks that are not shown: answer from what is shown and say that the rest of the text was not read for this message. Say plainly when the material does not answer the question.",
    ].join("\n"),
    `# Project: ${parts.corpusTitle} [project ${parts.corpusId}]`,
    corpusMaterial(parts, budget),
  ].join("\n\n");
  const picked = [
    "# The documents, as read for this message",
    ...(parts.documents.length === 0
      ? ["(no documents attached)"]
      : parts.documents.map((doc) => {
          const pick = picks.get(doc.id);
          return [documentHead(doc), pick ? pickedText(doc, pick, budget) : documentText(doc, budget)].join("\n\n");
        })),
  ].join("\n\n");
  return { material, picked };
}

// The picked reading as one text: the layers joined (the checks).
export function corpusPickedSystem(
  parts: DigestParts,
  picks: Map<string, DocumentPick>,
  budget: RenderBudget = corpusBudget(),
): string {
  const layers = corpusPickedLayers(parts, picks, budget);
  return [layers.material, layers.picked].join("\n\n");
}

// The assistant's system prefix at Corpora scope: instructions + every digest.
export function corporaSystem(all: DigestParts[], budget: RenderBudget = corporaBudget()): string {
  return [
    "You assist a reader across all their projects: every project follows in full — its documents, notes, annotations, distillations, extractions, and summaries.",
    "A document attached to several projects shows its text once; later projects point back to it. Its notes and layers stay with their own project.",
    ...SHARED_INSTRUCTIONS,
    "",
    renderCorporaDigest(all, budget),
  ].join("\n");
}

// One document of a project, rendered from the project's digest: the
// project header, the document with its layers, and the notes of the
// project that cite it. Deterministic like the whole: same parts, same text.
export function renderDocumentDigest(
  parts: DigestParts,
  documentId: string,
  budget: RenderBudget = unlimitedBudget(),
): string | null {
  const doc = parts.documents.find((d) => d.id === documentId);
  if (!doc) return null;
  const chunks: string[] = [
    [
      `# Project: ${parts.corpusTitle} [project ${parts.corpusId}]`,
      `Sections: ${parts.sections.join("; ") || "(none)"}`,
      `This is one document of the project. The project holds ${parts.documents.length} document${parts.documents.length === 1 ? "" : "s"}.`,
    ].join("\n"),
    renderDocument(doc, budget, new Map(), parts.corpusTitle),
  ];
  const cites = (n: DigestNote) => n.sources.some((s) => s.documentId === documentId);
  const citing = parts.notes.filter(cites);
  const notes = spend(citing.map(noteBlock), budget, "notes");
  chunks.push(
    [
      "## Notes in this project that cite this document",
      notes.length > 0 ? notes.join("\n\n") : "(no notes)",
    ].join("\n\n"),
  );
  // The reader's other notes (SPEC.md §7): the whole reader is the context,
  // so a question about this document can draw on what the reader thought
  // about the rest of the project. After the citing notes, so the cut falls
  // here first.
  const others = spend(parts.notes.filter((n) => !cites(n)).map(noteBlock), budget, "notes");
  if (others.length > 0) {
    chunks.push(["## The reader's other notes in this project", others.join("\n\n")].join("\n\n"));
  }
  return chunks.join("\n\n");
}

// The assistant's system prefix at This page scope (SPEC.md §7):
// instructions + the one document from the digest. Null = the document is
// not in the digest.
export function documentSystem(
  parts: DigestParts,
  documentId: string,
  budget: RenderBudget = corpusBudget(),
): string | null {
  const rendered = renderDocumentDigest(parts, documentId, budget);
  if (rendered === null) return null;
  return [
    "You assist a reader working through one document of their project: the document in full, and every note, annotation, distillation, extraction, and summary they made on it. All of it follows.",
    ...SHARED_INSTRUCTIONS,
    "",
    rendered,
  ].join("\n");
}

/** The open document's text is under the text budget, so it renders whole
    and the document layer (lib/assistant/context.ts) can stand for it. */
export function documentReadsWhole(parts: DigestParts, documentId: string, budget: RenderBudget = corpusBudget()): boolean {
  const doc = parts.documents.find((d) => d.id === documentId);
  return doc !== undefined && doc.text.length <= budget.text;
}

/** The material layer at This page scope (SPEC.md §2, §7): the project and
    everything the reader made on the open document, which the document
    layer shows above. Null = the document is not in the digest. The
    document's own text is never in it: a new note costs this layer again
    and never the document. */
export function documentMaterial(
  parts: DigestParts,
  documentId: string,
  budget: RenderBudget = corpusBudget(),
): string | null {
  const doc = parts.documents.find((d) => d.id === documentId);
  if (!doc) return null;
  const layers = spend(layerItems(doc), budget, "lines of this document's notes and layers");
  const chunks: string[] = [
    [
      "The document above is one document of the reader's project. The project follows, and everything the reader made on the document: every note, annotation, distillation, extraction, and summary.",
      ...SHARED_INSTRUCTIONS,
    ].join("\n"),
    [
      `# Project: ${parts.corpusTitle} [project ${parts.corpusId}]`,
      `Sections: ${parts.sections.join("; ") || "(none)"}`,
      `This is one document of the project. The project holds ${parts.documents.length} document${parts.documents.length === 1 ? "" : "s"}.`,
    ].join("\n"),
    [documentHead(doc), "Its text is above, whole.", ...(layers.length > 0 ? [layers.join("\n")] : [])].join("\n\n"),
  ];
  const cites = (n: DigestNote) => n.sources.some((s) => s.documentId === documentId);
  const notes = spend(parts.notes.filter(cites).map(noteBlock), budget, "notes");
  chunks.push(
    ["## Notes in this project that cite this document", notes.length > 0 ? notes.join("\n\n") : "(no notes)"].join("\n\n"),
  );
  // The reader's other notes, after the citing notes, so the cut falls here first.
  const others = spend(parts.notes.filter((n) => !cites(n)).map(noteBlock), budget, "notes");
  if (others.length > 0) {
    chunks.push(["## The reader's other notes in this project", others.join("\n\n")].join("\n\n"));
  }
  return chunks.join("\n\n");
}
