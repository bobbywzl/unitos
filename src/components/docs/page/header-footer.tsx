"use client";

import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { FontSize, TextStyle } from "@tiptap/extension-text-style";
import { DocsColor } from "@/components/docs/typing/color-marks";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLang, useT } from "@/components/lang-provider";
import { DocsFontFamily, fontStack } from "@/components/docs/fonts";
import { DropDownIcon } from "@/components/docs/icons";
import { DropdownPanel, MenuItem } from "@/components/docs/menu";
import { ToolbarDialog } from "@/components/docs/toolbar/dialog";
import { DEFAULT_HF_MARGIN_PT, formatLength, lengthUnitFor, parseLength, type PageFrame } from "@/components/docs/page/geometry";
import { PAGE_EVENT, drawnPageless, usePageState, type HeaderArea, type PageStore } from "@/components/docs/page/store";
import type { PageSetup, RichNode } from "@/lib/docs/schema";

// Headers, footers, and page numbers (SPEC.md §29), Google Docs': the header
// starts 0.5 in below the page's top edge and the footer ends 0.5 in above
// its bottom; a header taller than the top margin pushes the text down. A
// double-click in a page's top or bottom margin edits the header or the
// footer in place, with Docs' bar at its inner edge: the label, Different
// first page, Different odd & even, and Options (Header format, Page
// numbers, Remove header).
// Escape or a press in the text leaves. The header and footer are the page
// setup's rich text; a page number field draws each page's number.

type Slot = "header" | "footer" | "firstHeader" | "firstFooter" | "evenHeader" | "evenFooter";

/** Which of the setup's headers or footers page `page` (from 0) shows: the
    first page's own, then the even pages' own, then the one of every page.
    A page is even by its number, as in Word: numbering from 2 makes the
    first page even. */
export function slotFor(setup: PageSetup, area: HeaderArea, page: number): Slot {
  if (setup.differentFirst && page === 0) return area === "header" ? "firstHeader" : "firstFooter";
  if (setup.differentOddEven && ((setup.pageNumberStart ?? 1) + page) % 2 === 0) return area === "header" ? "evenHeader" : "evenFooter";
  return area;
}

export function hasText(doc: RichNode | null | undefined): boolean {
  if (!doc) return false;
  const walk = (n: RichNode): boolean =>
    (n.type === "text" && !!n.text?.trim()) || n.type === "pageNumber" || n.type === "pageCount" || (n.content ?? []).some(walk);
  return walk(doc);
}

type FieldContext = { page: number; pages: number; start: number };

function markStyle(attrs: Record<string, unknown> | undefined): CSSProperties {
  const style: CSSProperties = {};
  if (typeof attrs?.color === "string") style.color = attrs.color;
  if (typeof attrs?.fontSize === "string") style.fontSize = attrs.fontSize;
  if (typeof attrs?.fontFamily === "string") style.fontFamily = fontStack(attrs.fontFamily);
  return style;
}

function inline(node: RichNode, key: number, ctx: FieldContext): ReactNode {
  if (node.type === "hardBreak") return <br key={key} />;
  if (node.type === "pageNumber" || node.type === "pageCount") {
    return (
      <span key={key} className="docs-hf-field">
        {node.type === "pageNumber" ? ctx.start + ctx.page : ctx.pages}
      </span>
    );
  }
  if (node.type !== "text") return (node.content ?? []).map((c, i) => inline(c, i, ctx));
  let out: ReactNode = node.text ?? "";
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") out = <strong>{out}</strong>;
    else if (mark.type === "italic") out = <em>{out}</em>;
    else if (mark.type === "underline") out = <u>{out}</u>;
    else if (mark.type === "strike") out = <s>{out}</s>;
    else if (mark.type === "subscript") out = <sub>{out}</sub>;
    else if (mark.type === "superscript") out = <sup>{out}</sup>;
    else if (mark.type === "textStyle") out = <span style={markStyle(mark.attrs)}>{out}</span>;
  }
  return <span key={key}>{out}</span>;
}

/** A header's or a footer's rich text, drawn for one page. */
export function HeaderFooterText({ doc, ctx }: { doc: RichNode; ctx: FieldContext }) {
  return (
    <>
      {(doc.content ?? []).map((block, i) => {
        const align = block.attrs?.textAlign;
        const content = block.content ?? [];
        return (
          <p key={i} style={typeof align === "string" ? { textAlign: align as CSSProperties["textAlign"] } : undefined}>
            {content.length > 0 ? content.map((c, j) => inline(c, j, ctx)) : <br />}
          </p>
        );
      })}
    </>
  );
}

/** The page number and page count fields in the header editor: each draws
    the number of the page being edited. */
function fieldNode(name: "pageNumber" | "pageCount") {
  const attr = name === "pageNumber" ? "data-page-number" : "data-page-count";
  return Node.create<{ value: () => string }>({
    name,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addOptions() {
      return { value: () => "1" };
    },
    parseHTML() {
      return [{ tag: `span[${attr}]` }];
    },
    renderHTML({ HTMLAttributes }) {
      return ["span", mergeAttributes(HTMLAttributes, { [attr]: "", class: "docs-hf-field" })];
    },
    addNodeView() {
      return () => {
        const dom = document.createElement("span");
        dom.className = "docs-hf-field";
        dom.contentEditable = "false";
        dom.textContent = this.options.value();
        return { dom };
      };
    },
  });
}

const EMPTY_DOC: RichNode = { type: "doc", content: [{ type: "paragraph" }] };

/** The header or footer being edited, in place on its page. */
function HeaderEditor({
  doc,
  ctx,
  onChange,
  onExit,
  onEditor,
}: {
  doc: RichNode;
  ctx: FieldContext;
  onChange: (doc: RichNode) => void;
  onExit: () => void;
  onEditor: (editor: Editor | null) => void;
}) {
  const changeRef = useRef(onChange);
  const exitRef = useRef(onExit);
  useEffect(() => {
    changeRef.current = onChange;
    exitRef.current = onExit;
  }, [onChange, onExit]);
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: false,
          blockquote: false,
          bulletList: false,
          orderedList: false,
          listItem: false,
          listKeymap: false,
          codeBlock: false,
          code: false,
          horizontalRule: false,
          dropcursor: false,
          gapcursor: false,
          trailingNode: false,
          link: false,
        }),
        TextStyle,
        DocsColor,
        FontSize,
        DocsFontFamily,
        Subscript,
        Superscript,
        TextAlign.configure({ types: ["paragraph"], alignments: ["left", "center", "right", "justify"] }),
        fieldNode("pageNumber").configure({ value: () => String(ctx.start + ctx.page) }),
        fieldNode("pageCount").configure({ value: () => String(ctx.pages) }),
      ],
      content: doc as JSONContent,
      immediatelyRender: false,
      // ProseMirror's styles come with the page's (css/prosemirror.css).
      injectCSS: false,
      editorProps: {
        attributes: { class: "docs-hf-prose", spellcheck: "true" },
        handleKeyDown: (_view, event) => {
          if (event.key === "Escape") {
            exitRef.current();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: e }) => changeRef.current(e.getJSON() as RichNode),
    },
    [],
  );
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.commands.focus("end");
    onEditor(editor);
    // Page count (Search the menus) goes in at the caret: the command's
    // event comes up from the page editor's text.
    const shell = editor.view.dom.closest("[data-docs-editor]");
    const insert = () => editor.chain().focus().insertContent({ type: "pageCount" }).run();
    shell?.addEventListener(PAGE_EVENT.pageCount, insert);
    return () => {
      onEditor(null);
      shell?.removeEventListener(PAGE_EVENT.pageCount, insert);
    };
  }, [editor, onEditor]);
  return <EditorContent editor={editor} />;
}

/** Put a right-aligned page number in a header or footer, once. */
function withPageNumber(doc: RichNode | null | undefined): RichNode {
  const base = doc && (doc.content?.length ?? 0) > 0 ? doc : EMPTY_DOC;
  const has = (n: RichNode): boolean => n.type === "pageNumber" || (n.content ?? []).some(has);
  if (has(base)) return base;
  const blocks = (base.content ?? []).filter((b) => (b.content?.length ?? 0) > 0);
  return { type: "doc", content: [...blocks, { type: "paragraph", attrs: { textAlign: "right" }, content: [{ type: "pageNumber" }] }] };
}

/** Headers and footers as they sit on the page, and the one being edited. */
export function HeaderFooterLayer({
  store,
  frame,
  pages,
  area: bodyArea,
  onEditor,
}: {
  store: PageStore;
  frame: PageFrame;
  pages: number;
  /** Page i's text top and bottom, px from the page's top. */
  area: (page: number) => { top: number; bottom: number };
  /** The editor of the header or footer being edited, for the toolbar. */
  onEditor: (editor: Editor | null) => void;
}) {
  const t = useT();
  // The saved setup: its Options save from it. No header is edited on a
  // page drawn pageless.
  const setup = usePageState(store, (s) => s.setup);
  const pageless = usePageState(store, drawnPageless);
  const editing = usePageState(store, (s) => s.editing);
  const [menuOpen, setMenuOpen] = useState(false);
  const optionsRef = useRef<HTMLButtonElement>(null);
  // The edited header's or footer's height, so the bar never covers it.
  const editRef = useRef<HTMLDivElement>(null);
  const [textHeight, setTextHeight] = useState(20);
  useEffect(() => {
    const el = editRef.current;
    if (!el) return;
    const measure = () => setTextHeight(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [editing]);

  if (!editing || pageless) return null;
  const { area, page } = editing;
  const slot = slotFor(setup, area, page);
  const doc = setup[slot] ?? EMPTY_DOC;
  const start = setup.pageNumberStart ?? 1;
  const ctx = { page, pages, start };
  const top = page * frame.pitch;
  const odd = setup.differentOddEven === true;
  const label = t(
    slot === "firstHeader"
      ? "docsPage.firstPageHeader"
      : slot === "firstFooter"
        ? "docsPage.firstPageFooter"
        : slot === "evenHeader"
          ? "docsPage.evenPageHeader"
          : slot === "evenFooter"
            ? "docsPage.evenPageFooter"
            : area === "header"
              ? odd
                ? "docsPage.oddPageHeader"
                : "docsPage.header"
              : odd
                ? "docsPage.oddPageFooter"
                : "docsPage.footer",
  );

  // Escape leaves: the text takes the keys again, as in Google Docs.
  const exit = () => {
    editRef.current?.closest("[data-docs-editor]")?.querySelector<HTMLElement>("[data-docs-body]")?.focus();
    store.set({ editing: null });
  };
  // Typing saves after a pause, as the text does.
  const change = (next: RichNode) => store.editSetup({ ...store.get().setup, [slot]: next });
  // An Options item leaves the header or footer; a changed setup saves.
  const choose = ({ setup: next, ...patch }: Parameters<PageStore["set"]>[0]) => () => {
    setMenuOpen(false);
    store.set({ ...patch, editing: null });
    if (next) void store.saveSetup(next);
  };
  const barHeight = 28;
  const textStyle: CSSProperties =
    area === "header"
      ? { top: top + frame.headerMargin, left: frame.left, right: frame.right }
      : { top: top + frame.height - frame.footerMargin, left: frame.left, right: frame.right, transform: "translateY(-100%)" };
  // The bar sits at the inner edge of the area: under the header, over the
  // footer, never over their text.
  const barTop =
    area === "header"
      ? top + Math.max(bodyArea(page).top - barHeight, frame.headerMargin + textHeight)
      : top + Math.min(bodyArea(page).bottom, frame.height - frame.footerMargin - textHeight - barHeight);

  return (
    <div className="docs-hf-layer" data-docs-hf data-edit-control>
      <div ref={editRef} className="docs-hf-edit" style={textStyle}>
        <HeaderEditor key={`${slot}-${page}`} doc={doc} ctx={ctx} onChange={change} onExit={exit} onEditor={onEditor} />
      </div>
      <div className="docs-hf-bar" style={{ top: barTop, height: barHeight }}>
        <span className="docs-hf-label">{label}</span>
        <label className="docs-hf-check">
          <input
            type="checkbox"
            checked={setup.differentFirst === true}
            onChange={(e) => store.editSetup({ ...store.get().setup, differentFirst: e.target.checked })}
          />
          {t("docsPage.differentFirstPage")}
        </label>
        <label className="docs-hf-check">
          <input
            type="checkbox"
            checked={odd}
            data-track="docs:hf:odd-even"
            onChange={(e) => store.editSetup({ ...store.get().setup, differentOddEven: e.target.checked })}
          />
          {t("docsPage.differentOddEven")}
        </label>
        <button
          ref={optionsRef}
          type="button"
          className="docs-hf-options"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMenuOpen((o) => !o)}
        >
          {t("docsPage.options")}
          <DropDownIcon size={18} />
        </button>
        <DropdownPanel open={menuOpen} anchorRef={optionsRef} onClose={() => setMenuOpen(false)} placement="below-right">
          <MenuItem onSelect={choose({ dialog: "headerFormat" })}>
            {t(area === "header" ? "docsPage.headerFormat" : "docsPage.footerFormat")}
          </MenuItem>
          <MenuItem onSelect={choose({ dialog: "pageNumbers" })}>{t("docsPage.pageNumbers")}</MenuItem>
          <MenuItem onSelect={choose({ setup: { ...setup, [slot]: null } })}>
            {t(area === "header" ? "docsPage.removeHeader" : "docsPage.removeFooter")}
          </MenuItem>
        </DropdownPanel>
      </div>
    </div>
  );
}

/** Put page numbers in the header or the footer, on the first page or not. */
export function addPageNumbers(setup: PageSetup, area: HeaderArea, onFirst: boolean): PageSetup {
  const next: PageSetup = { ...setup, [area]: withPageNumber(setup[area]) };
  if (!onFirst) next.differentFirst = true;
  else if (next.differentFirst) {
    const first = area === "header" ? "firstHeader" : "firstFooter";
    next[first] = withPageNumber(setup[first]);
  }
  // The even pages number too.
  if (next.differentOddEven) {
    const even = area === "header" ? "evenHeader" : "evenFooter";
    next[even] = withPageNumber(setup[even]);
  }
  return next;
}

/** Page numbers: in the header or the footer, on the first page or not, and
    the first page's number. */
export function PageNumbersDialog({ store, onClose }: { store: PageStore; onClose: () => void }) {
  const t = useT();
  const setup = usePageState(store, (s) => s.setup);
  const [area, setArea] = useState<HeaderArea>(hasText(setup.header) && !hasText(setup.footer) ? "header" : "footer");
  const [onFirst, setOnFirst] = useState(!setup.differentFirst);
  const [startAt, setStartAt] = useState(String(setup.pageNumberStart ?? 1));

  const apply = () => {
    const n = Math.round(Number(startAt));
    const next = addPageNumbers(setup, area, onFirst);
    next.pageNumberStart = Number.isFinite(n) ? Math.max(0, Math.min(999, n)) : 1;
    void store.saveSetup(next);
    onClose();
  };

  return (
    <ToolbarDialog
      title={t("docsPage.pageNumbers")}
      onClose={onClose}
      className="docs-small-dialog"
      closeButton={false}
      submit={{ label: t("docs.apply"), run: apply }}
    >
      <div className="docs-setup-body">
        <fieldset className="docs-setup-group">
          <legend className="docs-setup-label">{t("docsPage.position")}</legend>
          <div className="docs-setup-radios">
            {(["header", "footer"] as const).map((a) => (
              <label key={a} className="docs-setup-radio">
                <input type="radio" name="docs-number-area" checked={area === a} onChange={() => setArea(a)} />
                {t(a === "header" ? "docsPage.header" : "docsPage.footer")}
              </label>
            ))}
          </div>
          <label className="docs-setup-radio">
            <input type="checkbox" checked={onFirst} onChange={(e) => setOnFirst(e.target.checked)} />
            {t("docsPage.showOnFirstPage")}
          </label>
        </fieldset>
        <fieldset className="docs-setup-group">
          <legend className="docs-setup-label">{t("docsPage.numbering")}</legend>
          <label className="docs-setup-margin">
            <span>{t("docsPage.startAt")}</span>
            <input
              className="docs-field docs-setup-short"
              type="number"
              min={0}
              max={999}
              value={startAt}
              onChange={(e) => setStartAt(e.target.value.slice(0, 3))}
            />
          </label>
        </fieldset>
      </div>
    </ToolbarDialog>
  );
}

/** Headers & footers: their margins, Different first page, and Different odd & even. */
export function HeaderFormatDialog({ store, onClose }: { store: PageStore; onClose: () => void }) {
  const t = useT();
  const unit = lengthUnitFor(useLang());
  const setup = usePageState(store, (s) => s.setup);
  const [header, setHeader] = useState(formatLength(setup.headerMargin ?? DEFAULT_HF_MARGIN_PT, unit));
  const [footer, setFooter] = useState(formatLength(setup.footerMargin ?? DEFAULT_HF_MARGIN_PT, unit));
  const [first, setFirst] = useState(setup.differentFirst === true);
  const [oddEven, setOddEven] = useState(setup.differentOddEven === true);
  const apply = () => {
    const pt = (v: string) => Math.min(700, parseLength(v, unit) ?? DEFAULT_HF_MARGIN_PT);
    void store.saveSetup({ ...setup, headerMargin: pt(header), footerMargin: pt(footer), differentFirst: first, differentOddEven: oddEven });
    onClose();
  };
  return (
    <ToolbarDialog
      title={t("docsPage.headersFooters")}
      onClose={onClose}
      className="docs-small-dialog"
      closeButton={false}
      submit={{ label: t("docs.apply"), run: apply }}
    >
      <div className="docs-setup-body">
        <fieldset className="docs-setup-group">
          <legend className="docs-setup-label">
            {t(unit === "in" ? "docsPage.marginsInches" : "docsPage.marginsCentimeters")}
          </legend>
          <div className="docs-setup-margins">
            <label className="docs-setup-margin">
              <span>{t("docsPage.header")}</span>
              <input className="docs-field" inputMode="decimal" value={header} onChange={(e) => setHeader(e.target.value.slice(0, 8))} />
            </label>
            <label className="docs-setup-margin">
              <span>{t("docsPage.footer")}</span>
              <input className="docs-field" inputMode="decimal" value={footer} onChange={(e) => setFooter(e.target.value.slice(0, 8))} />
            </label>
          </div>
        </fieldset>
        <fieldset className="docs-setup-group">
          <legend className="docs-setup-label">{t("docsPage.layout")}</legend>
          <label className="docs-setup-radio">
            <input type="checkbox" checked={first} onChange={(e) => setFirst(e.target.checked)} />
            {t("docsPage.differentFirstPage")}
          </label>
          <label className="docs-setup-radio">
            <input type="checkbox" checked={oddEven} data-track="docs:hf-format:odd-even" onChange={(e) => setOddEven(e.target.checked)} />
            {t("docsPage.differentOddEven")}
          </label>
        </fieldset>
      </div>
    </ToolbarDialog>
  );
}
