import type { Editor } from "@tiptap/core";
import { registerDocsCommands } from "@/components/docs/commands";
import { insertContext } from "@/components/docs/insert/context";
import { addPageNumbers } from "@/components/docs/page/header-footer";
import { downloadDocument, type DownloadFormat } from "@/components/docs/page/download";
import { PAGE_EVENT, drawnPageless, findPageStore as store, type EditHeaderDetail, type HeaderArea } from "@/components/docs/page/store";
import { ZOOMS } from "@/components/docs/toolbar/zoom";
import { fireDocs } from "@/components/docs/typing/events";
import type { TKey } from "@/lib/i18n/dictionaries";

// The page area's commands (SPEC.md §29): what Google Docs keeps in its File,
// View, Insert, and Format menus for the page. Search the menus lists them.

/** The next zoom step up or down Docs' list, from any zoom; Fit counts as
    the zoom it works out to. */
export function stepZoom(current: number, direction: 1 | -1): number {
  const pct = Math.round(current * 100);
  if (direction === 1) return ZOOMS.find((z) => z > pct) ?? ZOOMS[ZOOMS.length - 1];
  return [...ZOOMS].reverse().find((z) => z < pct) ?? ZOOMS[0];
}

/** The document can be edited and is in pages format (its saved setup):
    what changes the format reads these. */
const paged = (editor: Editor) => editor.isEditable && store(editor)?.get().setup.pageless === false;
const pageless = (editor: Editor) => store(editor)?.get().setup.pageless === true;
/** The same of the page as it is drawn: a document in pages drawn pageless
    on a phone shows no header, footer, or page numbers to edit until Show
    pages (page/reflow.tsx). What acts on a drawn page reads these. */
const drawnPaged = (editor: Editor) => {
  const s = store(editor);
  return editor.isEditable && s !== null && !drawnPageless(s.get());
};
const drawnAsPageless = (editor: Editor) => {
  const s = store(editor);
  return s !== null && drawnPageless(s.get());
};

/** A page that may be read pageless (page/reflow.tsx), read pageless or in
    its pages; null for every other page. */
const reflowOf = (editor: Editor): "pageless" | "pages" | null => {
  const shell = editor.view.dom.closest<HTMLElement>("[data-docs-editor]");
  const reflow = shell?.dataset.reflow;
  return reflow === "pageless" || reflow === "pages" ? reflow : null;
};

/** A PDF import's view (page/original.tsx): its own pages or its text; null
    for every other page. */
const originalOf = (editor: Editor): "on" | "off" | null => {
  const shell = editor.view.dom.closest<HTMLElement>("[data-docs-editor]");
  const original = shell?.dataset.original;
  return original === "on" || original === "off" ? original : null;
};

const editHeader = (area: HeaderArea) => (editor: Editor) => fireDocs(editor, PAGE_EVENT.editHeader, { area } satisfies EditHeaderDetail);

const TEXT_WIDTH_LABELS = {
  narrow: "docsPage.textWidthNarrow",
  medium: "docsPage.textWidthMedium",
  wide: "docsPage.textWidthWide",
  full: "docsPage.textWidthFull",
} as const;

// The page number presets: in the header or the footer, on every page or
// from the second.
const NUMBER_PRESETS: [HeaderArea, boolean, TKey][] = [
  ["header", true, "docsPage.numbersHeader"],
  ["header", false, "docsPage.numbersHeaderNotFirst"],
  ["footer", true, "docsPage.numbersFooter"],
  ["footer", false, "docsPage.numbersFooterNotFirst"],
];

// File > Download: each format with the words Google Docs finds it by.
const DOWNLOADS: [DownloadFormat, TKey, string[]][] = [
  ["docx", "docsPage.downloadDocx", ["docx", "word", "microsoft word"]],
  ["pdf", "docsPage.downloadPdf", ["pdf", "adobe"]],
  ["txt", "docsPage.downloadTxt", ["txt", "plain text"]],
  ["html", "docsPage.downloadHtml", ["html", "web page", "website"]],
  ["md", "docsPage.downloadMarkdown", ["md", "markdown", "markup"]],
];

registerDocsCommands([
  {
    id: "page:setup",
    label: "docsPage.pageSetup",
    menu: "file",
    keywords: ["margins", "paper", "orientation", "landscape", "portrait", "page color", "A4", "letter"],
    run: (editor) => store(editor)?.set({ dialog: "setup" }),
    enabled: (editor) => editor.isEditable,
  },
  {
    id: "page:ruler",
    label: "docsPage.showRuler",
    menu: "view",
    keywords: ["ruler", "indent", "margins"],
    run: (editor) => {
      const s = store(editor);
      if (s) s.set({ showRuler: !s.get().showRuler });
    },
  },
  {
    id: "page:print-layout",
    label: "docsPage.showPrintLayout",
    menu: "view",
    keywords: ["print layout", "page breaks", "pages", "pagination"],
    run: (editor) => {
      const s = store(editor);
      if (s) s.set({ printLayout: !s.get().printLayout });
    },
    enabled: (editor) => !drawnAsPageless(editor),
  },
  {
    // Google Docs' View > Full screen: the title row, the toolbar, and the
    // rulers hide; Esc brings them back.
    id: "page:full-screen",
    label: "docsPage.fullScreen",
    menu: "view",
    keywords: ["full screen", "fullscreen", "distraction free", "focus", "hide toolbar", "全屏"],
    run: (editor) => fireDocs(editor, PAGE_EVENT.fullScreen),
  },
  {
    id: "page:outline",
    label: "docsPage.showOutline",
    menu: "view",
    keywords: ["outline", "contents", "headings", "tabs", "navigation", "大纲"],
    run: (editor) => {
      const s = store(editor);
      if (s) s.set({ outlineOpen: !s.get().outlineOpen });
    },
  },
  {
    id: "page:pageless",
    label: "docsPage.switchToPageless",
    menu: "format",
    keywords: ["pageless", "pages", "format"],
    run: (editor) => {
      const s = store(editor);
      if (s) void s.saveSetup({ ...s.get().setup, pageless: true });
    },
    enabled: paged,
  },
  {
    id: "page:pages",
    label: "docsPage.switchToPages",
    menu: "format",
    keywords: ["pageless", "pages", "format"],
    run: (editor) => {
      const s = store(editor);
      if (s) void s.saveSetup({ ...s.get().setup, pageless: false });
    },
    enabled: (editor) => editor.isEditable && pageless(editor),
  },
  {
    // A PDF import in Viewing, or any document in pages on a phone: its
    // words wrapped to the pane, a view of this browser that the document
    // never stores (page/reflow.tsx).
    id: "page:read-pageless",
    label: "docsPage.readPageless",
    menu: "view",
    keywords: ["pageless", "reflow", "wrap", "small pages", "phone"],
    run: (editor) => fireDocs(editor, PAGE_EVENT.reflow, true),
    enabled: (editor) => reflowOf(editor) === "pages",
  },
  {
    id: "page:show-pages",
    label: "docsPage.showPages",
    menu: "view",
    keywords: ["pages", "pageless", "reflow"],
    run: (editor) => fireDocs(editor, PAGE_EVENT.reflow, false),
    enabled: (editor) => reflowOf(editor) === "pageless",
  },
  {
    // A PDF import: the PDF's own pages in place of the text, a view of
    // this browser tab that the document never stores (page/original.tsx).
    id: "page:view-original",
    label: "docsPage.viewOriginal",
    menu: "view",
    keywords: ["original", "pdf", "pages", "layout", "source"],
    run: (editor) => fireDocs(editor, PAGE_EVENT.original, true),
    enabled: (editor) => originalOf(editor) === "off",
  },
  {
    id: "page:view-text",
    label: "docsPage.viewText",
    menu: "view",
    keywords: ["text", "original", "pdf", "editable"],
    run: (editor) => fireDocs(editor, PAGE_EVENT.original, false),
    enabled: (editor) => originalOf(editor) === "on",
  },
  ...(["narrow", "medium", "wide", "full"] as const).map((width) => ({
    id: `page:text-width-${width}`,
    label: TEXT_WIDTH_LABELS[width],
    menu: "view" as const,
    keywords: ["pageless", "text width"],
    run: (editor: Editor) => store(editor)?.set({ textWidth: width }),
    enabled: drawnAsPageless,
  })),
  {
    id: "page:header",
    label: "docsPage.header",
    menu: "insert",
    keywords: ["header", "headers & footers", "add a header", "page elements"],
    shortcut: "Mod+Alt+O H",
    run: editHeader("header"),
    enabled: drawnPaged,
  },
  {
    id: "page:footer",
    label: "docsPage.footer",
    menu: "insert",
    keywords: ["footer", "headers & footers", "add a footer", "page elements"],
    shortcut: "Mod+Alt+O F",
    run: editHeader("footer"),
    enabled: drawnPaged,
  },
  {
    id: "page:page-numbers",
    label: "docsPage.pageNumbers",
    menu: "insert",
    keywords: ["page number", "numbering", "page elements"],
    run: (editor) => store(editor)?.set({ dialog: "pageNumbers" }),
    enabled: drawnPaged,
  },
  {
    id: "page:page-count",
    label: "docsPage.pageCount",
    menu: "insert",
    keywords: ["page count", "total pages", "page elements"],
    run: (editor) => fireDocs(editor, PAGE_EVENT.pageCount),
    enabled: (editor) => store(editor)?.get().editing != null,
  },
  {
    // Insert > Watermark: words or an image behind the text of every page
    // (page/watermark-dialog.tsx).
    id: "page:watermark",
    label: "docsPage.watermark",
    menu: "insert",
    keywords: ["watermark", "draft", "confidential", "stamp", "background text", "background image", "page elements", "水印"],
    run: (editor) => store(editor)?.set({ dialog: "watermark" }),
    enabled: drawnPaged,
  },
  ...NUMBER_PRESETS.map(([area, onFirst, label]) => ({
    id: `page:numbers-${area}-${onFirst ? "all" : "not-first"}`,
    label,
    menu: "insert" as const,
    keywords: ["page number", "page elements", "numbering"],
    run: (editor: Editor) => {
      const s = store(editor);
      if (s) void s.saveSetup(addPageNumbers(s.get().setup, area, onFirst));
    },
    enabled: drawnPaged,
  })),
  {
    id: "page:zoom-in",
    label: "docsPage.zoomIn",
    menu: "view",
    shortcut: "Mod+=",
    run: (editor) => {
      const s = store(editor);
      if (s) s.zoomTo(stepZoom(s.get().scale, 1));
    },
  },
  {
    id: "page:zoom-out",
    label: "docsPage.zoomOut",
    menu: "view",
    shortcut: "Mod+-",
    run: (editor) => {
      const s = store(editor);
      if (s) s.zoomTo(stepZoom(s.get().scale, -1));
    },
  },
  ...DOWNLOADS.map(([format, label, words]) => ({
    id: `page:download-${format}`,
    label,
    menu: "file" as const,
    keywords: ["download", "export", ...words],
    run: (editor: Editor) => void downloadDocument(editor, format),
  })),
  {
    id: "page:make-copy",
    label: "docsPage.makeCopy",
    menu: "file",
    keywords: ["copy", "duplicate"],
    run: (editor) => store(editor)?.set({ dialog: "copy" }),
    // In any mode, and on an import that may not be edited: the copy is the
    // reader's own document (SPEC.md §29).
    enabled: (editor) => insertContext(editor)?.projectEditor === true,
  },
  {
    // File > Details: where the document sits, its owner, when it was
    // modified and made (page/details-dialog.tsx). A viewer may read them.
    id: "page:details",
    label: "docsPage.details",
    menu: "file",
    keywords: ["details", "document details", "info", "information", "owner", "location", "created", "modified", "详细信息"],
    run: (editor) => store(editor)?.set({ dialog: "details" }),
  },
  {
    // Tools > Compare documents: a copy with another document's differences
    // as suggestions (page/compare-dialog.tsx), made as Make a copy is.
    id: "page:compare",
    label: "docsPage.compareDocuments",
    menu: "tools",
    keywords: ["compare", "comparison", "difference", "diff", "versions", "比较", "对比"],
    run: (editor) => store(editor)?.set({ dialog: "compare" }),
    enabled: (editor) => insertContext(editor)?.projectEditor === true,
  },
  {
    // Tools > Translate document: a translated copy, made as Make a copy
    // is, through the Translate bar's service (page/translate-dialog.tsx).
    id: "page:translate",
    label: "docsPage.translateDocument",
    menu: "tools",
    keywords: ["translate", "translation", "translated copy", "language", "chinese", "english", "翻译"],
    run: (editor) => store(editor)?.set({ dialog: "translate" }),
    enabled: (editor) => insertContext(editor)?.projectEditor === true,
  },
  {
    // Tools > Line numbers: each line numbered in the left margin
    // (page/line-numbers.tsx); pages format only, as in Google Docs.
    id: "page:line-numbers",
    label: "docsPage.lineNumbers",
    menu: "tools",
    keywords: ["line numbers", "line numbering", "number lines", "suppress line numbers", "行号"],
    run: (editor) => store(editor)?.set({ dialog: "lineNumbers" }),
    enabled: drawnPaged,
  },
]);
