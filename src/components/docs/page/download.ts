import { getHTMLFromFragment, getTextBetween, getTextSerializersFromSchema, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import katex from "katex";
import { insertContext, insertT, toast } from "@/components/docs/insert/context";
import { figureImageUrl, importedOf } from "@/components/docs/insert/figure";
import { footnoteNumbers } from "@/components/docs/insert/footnotes";
import { levelsOf, styleOf, tocEntries } from "@/components/docs/insert/toc";
import { flushDocument } from "@/components/docs/layer/flush";
import { PX_PER_PT } from "@/components/docs/page/geometry";
import { listSheet, markersAsWords } from "@/components/docs/toolbar/lists";
import { namedStyleSheet } from "@/components/docs/toolbar/styles";
import { fragmentToMarkdown } from "@/components/docs/typing/markdown";
import { deriveBlocks, withoutSuggestions } from "@/lib/docs/blocks";
import { downloadWithNotes, notesPart } from "@/lib/export/notes-choice";
import type { PageSetup, RichNode } from "@/lib/docs/schema";
import { KATEX_MACROS } from "@/lib/katex";

// File > Download (SPEC.md §29). Microsoft Word comes from the server
// (/api/documents/[documentId]/export), the suggestions as tracked changes;
// the web page, Markdown, and plain text are made here from the page as
// Viewing mode shows it; PDF is the print dialog's Save as PDF. An import's
// figure object (§30) goes in the web page as the page draws it, a PDF
// figure's crop inside, and in Markdown as its pictures over its caption;
// a page start adds nothing to any of them. With notes on (the Download
// menu's choice, lib/export/notes-choice.ts) Word, the web page, Markdown,
// and plain text end with the document's annotations and the project's notes
// on it, as the server writes them (lib/export/notes.ts); PDF is the page as
// it prints, the notes on pages of their own after its last.

export type DownloadFormat = "docx" | "pdf" | "txt" | "html" | "md";

/** The document's title, as the project's list has it. */
export function documentTitle(editor: Editor): string {
  const ctx = insertContext(editor);
  return ctx?.documents.find((d) => d.id === ctx.documentId)?.title ?? insertT(editor)("docsPage.untitled");
}

/** Content as Viewing mode shows it: without its suggestions. */
function viewed(content: Fragment, schema: Schema): Fragment {
  return Fragment.fromJSON(schema, withoutSuggestions((content.toJSON() as RichNode[] | null) ?? []));
}

const viewing = (view: EditorView) => Boolean(view.dom.closest('[data-docs-mode="viewing"]'));

/** The page's clipboard props: a copy made in Viewing mode holds what it shows. */
export const viewingCopy = {
  transformCopied(slice: Slice, view: EditorView): Slice {
    if (!viewing(view)) return slice;
    const content = viewed(slice.content, view.state.schema);
    const open = Slice.maxOpen(content);
    return new Slice(content, Math.min(slice.openStart, open.openStart), Math.min(slice.openEnd, open.openEnd));
  },
  // Tiptap's own plain text reads the page, not the copy; this one runs first.
  clipboardTextSerializer(slice: Slice, view: EditorView): string {
    if (!viewing(view)) return "";
    const { schema } = view.state;
    const doc = schema.topNodeType.create(null, slice.content);
    return getTextBetween(doc, { from: 0, to: doc.content.size }, { textSerializers: getTextSerializersFromSchema(schema) });
  },
};

/** Save `blob` as `name`; the browser swaps what a file name cannot hold. */
function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The app's own images among `srcs` (an upload, a figure's crop, a
    captured chart) as data addresses, so the file shows them anywhere; a
    data address stands as it is, and an image on another site stays a link. */
async function imageData(srcs: Iterable<string>): Promise<Map<string, string>> {
  const pairs = await Promise.all(
    [...new Set(srcs)].map(async (src) => {
      if (src.startsWith("data:")) return [src, src] as const;
      if (!src.startsWith("/api/")) return null;
      const res = await fetch(src).catch(() => null);
      if (!res?.ok) return null;
      const blob = await res.blob();
      const data = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
      return [src, data] as const;
    }),
  );
  return new Map(pairs.filter((p) => p !== null));
}

/** A figure object's pictures, as the page draws them (SPEC.md §30): a PDF
    figure's crop of its page; a web figure's images with their alt text,
    else its charts' svg as data. None for a video or an embed. */
function figurePictures(editor: Editor, node: PMNode): { src: string; alt: string }[] {
  const mediaId = String(node.attrs.mediaId ?? "");
  const figures = importedOf(editor)?.figures ?? {};
  const media = Object.hasOwn(figures, mediaId) ? figures[mediaId] : null;
  if (!media?.html) {
    // The page may have sent no media for it: its crop by its own page.
    const documentId = insertContext(editor)?.documentId;
    const src = media?.src ?? (typeof node.attrs.page === "number" && documentId && mediaId ? figureImageUrl(documentId, mediaId) : null);
    return src ? [{ src, alt: "" }] : [];
  }
  const html = new DOMParser().parseFromString(media.html, "text/html");
  const images = [...html.querySelectorAll("img")].flatMap((img) => {
    const src = img.getAttribute("src");
    return src ? [{ src, alt: img.alt }] : [];
  });
  if (images.length > 0) return images;
  return [...html.querySelectorAll("svg:not(svg svg)")].map((svg) => {
    // An svg in a page needs no namespace; a file of its own does.
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const bytes = new TextEncoder().encode(svg.outerHTML);
    return { src: `data:image/svg+xml;base64,${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))}`, alt: "" };
  });
}

/** The rich text with each figure object as Markdown writes it: its
    pictures as images, then its caption as a paragraph. */
function withFigurePictures(editor: Editor, doc: PMNode): PMNode {
  const { schema } = doc.type;
  const swap = (fragment: Fragment): Fragment => {
    const out: PMNode[] = [];
    fragment.forEach((node) => {
      if (node.type.name !== "figure") {
        out.push(node.isTextblock || node.isLeaf ? node : node.copy(swap(node.content)));
        return;
      }
      for (const { src, alt } of figurePictures(editor, node)) out.push(schema.nodes.image.create({ src, alt }));
      const caption = String(node.attrs.caption ?? "").trim();
      if (caption) out.push(schema.nodes.paragraph.create(null, schema.text(caption)));
    });
    return Fragment.from(out);
  };
  return doc.copy(swap(doc.content));
}

function imageSrcs(doc: PMNode): string[] {
  const srcs: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === "image") srcs.push(String(node.attrs.src ?? ""));
  });
  return srcs;
}

/** Plain text: one line per paragraph of the paragraph index (a figure's
    line is its caption), a list line after its marker as the page draws it
    ("(a) ", "☑ "), a footnote's number or symbol as [n], and each footnote
    at the end after it. */
function plainText(doc: PMNode): string {
  const numbers = footnoteNumbers(doc);
  const cite = (id: unknown) => `[${numbers.get(String(id)) ?? ""}]`;
  const walk = (node: RichNode): RichNode => {
    if (node.type === "footnoteReference") return { type: "text", text: cite(node.attrs?.footnoteId) };
    const content = node.content?.map(walk);
    const [first, ...rest] = content ?? [];
    if (node.type === "footnote" && first) {
      return { ...node, content: [{ ...first, content: [{ type: "text", text: `${cite(node.attrs?.footnoteId)} ` }, ...(first.content ?? [])] }, ...rest] };
    }
    return { ...node, content };
  };
  return deriveBlocks(walk(markersAsWords(doc.toJSON() as RichNode)))
    .filter((b) => b.type !== "FIGURE" || b.text.trim() !== "")
    .map((b) => b.text)
    .join("\n");
}

/** Markdown, then the notes, its images at the end as data addresses, as
    Google Docs writes them. */
function markdown(doc: PMNode, images: Map<string, string>, notes: string): string {
  let md = fragmentToMarkdown(doc.content).trimEnd() + notes.trimEnd();
  const refs: string[] = [];
  for (const [src, data] of images) {
    const key = `image${refs.length + 1}`;
    md = md.replaceAll(`](${src})`, `][${key}]`);
    refs.push(`[${key}]: <${data}>`);
  }
  return [md, ...refs].join("\n\n") + "\n";
}

// What the page's style sheet draws that the editor's HTML leaves out.
const PAGE_CSS = `
body { margin: 72px auto; padding: 0 16px; color: #000; counter-reset: footnote footnote-text; }
p, h1, h2, h3, h4, h5, h6 { margin: 0; white-space: pre-wrap; tab-size: 48px; }
img { max-width: 100%; height: auto; }
img[data-align="center"] { display: block; margin: 0 auto; }
img[data-align="right"] { display: block; margin-left: auto; }
table { border-collapse: collapse; }
td, th { border: 1pt solid #000; padding: 5pt; vertical-align: top; text-align: left; }
[data-valign="middle"] { vertical-align: middle; }
[data-valign="bottom"] { vertical-align: bottom; }
ul[data-type="taskList"] { list-style: none; padding-left: 0; }
ul[data-type="taskList"] li { display: flex; gap: 8px; }
ul:not([data-list-style="CHECKLIST_NO_STRIKETHROUGH"]) > li[data-checked="true"] p { text-decoration: line-through; color: #666; }
[data-font-weight] { font-weight: var(--docs-weight); }
pre { padding: 8pt 10pt; background: #f1f3f4; font: 10pt/1.45 "Courier New", monospace; white-space: pre-wrap; }
blockquote { margin: 0 0 0 36pt; padding-left: 12pt; border-left: 3px solid #dadce0; }
sup[data-footnote-ref] { counter-increment: footnote; }
sup[data-footnote-ref]::after { content: counter(footnote); }
sup[data-footnote-ref][data-symbol] { counter-increment: none; }
sup[data-footnote-ref][data-symbol]::after { content: attr(data-symbol); }
[data-footnotes] { margin-top: 24pt; padding-top: 6pt; border-top: 1px solid #000; }
[data-footnotes] p { font-size: 10pt; }
[data-footnote] { counter-increment: footnote-text; }
[data-footnote] > p:first-child::before { content: counter(footnote-text) " "; }
[data-footnote][data-symbol] { counter-increment: none; }
[data-footnote][data-symbol] > p:first-child::before { content: attr(data-symbol) " "; }
[data-page-break] { break-after: page; }
.docs-figure { margin: 9pt 0; }
.docs-figure .reader-figure > figure { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: center; column-gap: 2%; row-gap: 8px; max-width: 100%; margin: 0; }
.docs-figure .reader-figure figure figure { display: flex; flex-direction: column; align-items: center; min-width: 0; margin: 0; padding: 0 1%; box-sizing: border-box; }
.docs-figure .reader-figure figure > div { display: flex; flex-direction: column; row-gap: 8px; flex-basis: 100%; box-sizing: border-box; }
.docs-figure .reader-figure :is(img, video) { max-width: 100%; height: auto; }
.docs-figure .reader-figure svg { width: 100%; max-width: 100%; height: auto; }
.docs-figure .reader-figure iframe { width: 100%; aspect-ratio: 16 / 9; border: 0; }
.docs-figure .reader-figure :is(figcaption, p) { flex-basis: 100%; margin: 0.25rem 0 0; padding: 0; font-size: 9pt; line-height: 1.45; color: #666; }
.docs-figure .docs-figure-crop img { display: block; max-height: 28rem; margin: 0 auto; object-fit: contain; }
.docs-figure .docs-figure-crop .docs-figure-caption { font-style: italic; }
`;

/** The web page: the page's HTML with the document's named styles, its
    images inside, its equations as MathML, its tables of contents drawn,
    and an import's figures as the page draws them. */
async function webPage(editor: Editor, doc: PMNode, title: string, setup: PageSetup): Promise<string> {
  const page = new DOMParser().parseFromString(getHTMLFromFragment(doc.content, editor.schema), "text/html");
  const body = page.body;
  // A page start adds no words: nothing of it goes in the file.
  for (const el of body.querySelectorAll(".docs-page-start")) el.remove();
  // A footnote with a symbol draws it before its words too.
  for (const ref of body.querySelectorAll<HTMLElement>("sup[data-footnote-ref][data-symbol]")) {
    body.querySelector(`[data-footnote="${CSS.escape(ref.dataset.footnoteRef ?? "")}"]`)?.setAttribute("data-symbol", ref.dataset.symbol ?? "");
  }
  // A figure's video plays from its own controls (the app plays it in view).
  for (const video of body.querySelectorAll("video")) video.setAttribute("controls", "");
  for (const el of body.querySelectorAll<HTMLElement>("[data-latex]")) {
    el.innerHTML = katex.renderToString(el.dataset.latex ?? "", {
      output: "mathml",
      displayMode: el.tagName === "DIV",
      throwOnError: false,
      macros: { ...KATEX_MACROS },
    });
  }
  // A heading or a bookmark is the target of the links to it.
  for (const el of body.querySelectorAll("[data-block-id], [data-bookmark]")) {
    el.id = el.getAttribute("data-block-id") ?? el.getAttribute("data-bookmark") ?? "";
  }
  for (const a of body.querySelectorAll('a[href^="#heading="], a[href^="#bookmark="]')) {
    a.setAttribute("href", `#${a.getAttribute("href")?.split("=")[1]}`);
  }
  for (const a of body.querySelectorAll('a[href^="/"]')) a.setAttribute("href", new URL(a.getAttribute("href") ?? "", location.origin).href);
  const images = await imageData([...body.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? ""));
  for (const img of body.querySelectorAll("img")) {
    const data = images.get(img.getAttribute("src") ?? "");
    if (data) img.setAttribute("src", data);
  }
  const tocs: PMNode[] = [];
  doc.descendants((node) => {
    if (node.type.name === "tableOfContents") tocs.push(node);
    return !node.isTextblock;
  });
  body.querySelectorAll("[data-toc]").forEach((el, i) => {
    if (!tocs[i]) return;
    for (const entry of tocEntries(doc, levelsOf(tocs[i]))) {
      const line = el.appendChild(page.createElement("p"));
      line.style.marginLeft = `${(entry.level - 1) * 18}pt`;
      const words = line.appendChild(page.createElement(styleOf(tocs[i]) === "links" ? "a" : "span"));
      words.textContent = entry.text;
      if (words instanceof HTMLAnchorElement) words.href = `#${entry.blockId}`;
    }
  });
  const width = `body { max-width: ${(setup.width - setup.margins.left - setup.margins.right) * PX_PER_PT}px; }`;
  page.title = title;
  const meta = page.createElement("meta");
  meta.setAttribute("charset", "utf-8");
  const css = page.createElement("style");
  css.textContent = [PAGE_CSS, listSheet("body"), width, namedStyleSheet(doc, "body", true)].join("\n");
  page.head.prepend(meta);
  page.head.append(css);
  return `<!DOCTYPE html>\n${page.documentElement.outerHTML}\n`;
}

/** Download the document in `format`, named by its title. */
export async function downloadDocument(editor: Editor, format: DownloadFormat | "print"): Promise<void> {
  const ctx = insertContext(editor);
  if (!ctx) return;
  const withNotes = downloadWithNotes();
  // Print and PDF are one print dialog; PDF says which printer to pick.
  if (format === "pdf" || format === "print") {
    if (format === "pdf") toast(ctx.t("docsPage.choosePdf"), editor);
    // The notes print on pages of their own after the document's last
    // (.docs-print-notes, css/page.css): on the page for the print only.
    const notes = withNotes ? await notesPart(ctx.documentId, ctx.notebookId, "html") : "";
    const sheet = editor.view.dom.closest(".docs-page");
    let part: HTMLElement | null = null;
    if (notes && sheet) {
      part = document.createElement("div");
      part.className = "docs-print-notes";
      part.setAttribute("aria-hidden", "true");
      // The server escaped every word of it (lib/export/notes.ts notesHtml).
      part.innerHTML = notes;
      sheet.after(part);
      const drop = () => part?.remove();
      window.addEventListener("afterprint", drop, { once: true });
      // A browser that fires no afterprint: the part goes anyway.
      window.setTimeout(drop, 10 * 60_000);
    }
    // The toast shows before the print dialog takes the page.
    window.setTimeout(() => window.print(), format === "pdf" ? 300 : 0);
    return;
  }
  const title = documentTitle(editor);
  try {
    if (format === "docx") {
      // The server reads the stored copy: the typing waiting to save goes first.
      await flushDocument(ctx.documentId);
      const res = await fetch(`/api/documents/${ctx.documentId}/export?format=docx${withNotes ? `&notes=${encodeURIComponent(ctx.notebookId)}` : ""}`);
      if (res.ok) save(await res.blob(), `${title}.docx`);
      else toast(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? ctx.t("common.requestFailed"), editor);
      return;
    }
    const doc = editor.state.doc.copy(viewed(editor.state.doc.content, editor.schema));
    const notes = withNotes ? await notesPart(ctx.documentId, ctx.notebookId, format) : "";
    if (format === "txt") {
      save(new Blob([plainText(doc) + (notes ? `\n${notes}` : "")], { type: "text/plain;charset=utf-8" }), `${title}.txt`);
      return;
    }
    if (format === "md") {
      const md = withFigurePictures(editor, doc);
      save(new Blob([markdown(md, await imageData(imageSrcs(md)), notes)], { type: "text/markdown;charset=utf-8" }), `${title}.md`);
    } else {
      const page = await webPage(editor, doc, title, ctx.pageSetup);
      const at = page.lastIndexOf("</body>");
      save(new Blob([notes && at >= 0 ? `${page.slice(0, at)}${notes}\n${page.slice(at)}` : page], { type: "text/html;charset=utf-8" }), `${title}.html`);
    }
  } catch {
    toast(ctx.t("common.requestFailed"), editor);
  }
}
