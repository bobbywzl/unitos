import type { Nodes, Parent, PhrasingContent, Root, RootContent } from "mdast";

// HTML in markdown never draws as text (SPEC.md §7). A model sometimes
// writes a tag in place of markdown: <b>higher TAC</b>. A tag that formats
// draws as its format; every other HTML tag is dropped and its words stay.
//
// The markdown parser says what is HTML: code keeps its tags, and "a < b"
// is not a tag. Only the names of HTML elements count, so words in angle
// brackets ("Dear <name>") stay as they were written. The note style tags
// (<u>, <clay>…) are links before the parser runs (components/markdown.tsx).

/** A tag that formats, and the element it draws as. */
const FORMAT: Record<string, { type: "strong" | "emphasis" | "delete"; hName?: string }> = {
  b: { type: "strong" },
  strong: { type: "strong" },
  i: { type: "emphasis" },
  em: { type: "emphasis" },
  cite: { type: "emphasis" },
  s: { type: "delete" },
  del: { type: "delete" },
  strike: { type: "delete" },
  code: { type: "emphasis", hName: "code" },
  kbd: { type: "emphasis", hName: "code" },
  samp: { type: "emphasis", hName: "code" },
  tt: { type: "emphasis", hName: "code" },
  mark: { type: "emphasis", hName: "mark" },
  sub: { type: "emphasis", hName: "sub" },
  sup: { type: "emphasis", hName: "sup" },
  small: { type: "emphasis", hName: "small" },
};

/** Every other HTML element: the tag is dropped. */
const DROPPED = new Set(
  (
    "a abbr address article aside audio bdi bdo big blockquote body br button canvas caption center col colgroup data datalist dd " +
    "details dfn dialog div dl dt embed fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html " +
    "iframe img input ins label legend li link main map menu meta meter nav noscript object ol optgroup option output p param " +
    "picture pre progress q rp rt ruby script section select slot source span style summary table tbody td template textarea " +
    "tfoot th thead time title tr track ul var video wbr"
  ).split(" "),
);

const isHtmlName = (name: string) => name in FORMAT || DROPPED.has(name);

const ONE_TAG = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*)?\/?>$/;
const COMMENT = /<!--[\s\S]*?-->/g;
const ANY_TAG = /<\/?([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*)?\/?>/g;
const BREAK_TAG = /<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6]|blockquote|summary)\s*>/gi;
const ENTITY: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };

/** The words of raw HTML: its tags off, a line per paragraph. */
export function htmlWords(html: string): string {
  return html
    .replace(COMMENT, "")
    .replace(BREAK_TAG, "\n")
    .replace(ANY_TAG, (tag, name: string) => (isHtmlName(name.toLowerCase()) ? "" : tag))
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (entity) => ENTITY[entity] ?? entity);
}

/** A link's address in an <a> tag, when it is a web address. */
function hrefOf(attributes: string | undefined): string | null {
  const m = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes ?? "");
  const url = m?.[1] ?? m?.[2] ?? "";
  return /^https?:\/\//i.test(url) ? url : null;
}

type Open = { name: string; at: number; href: string | null };

/** A parent's inline children with the HTML among them turned to format. */
function inline(children: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  const open: Open[] = [];
  for (const child of children) {
    if (child.type !== "html") {
      if ("children" in child) (child as Parent).children = inline((child as Parent).children as PhrasingContent[]);
      out.push(child);
      continue;
    }
    if (child.value.startsWith("<!--")) continue;
    const m = ONE_TAG.exec(child.value);
    const name = m?.[2].toLowerCase() ?? "";
    if (!m || !isHtmlName(name)) {
      // Not an HTML element: the words as they were written.
      out.push({ type: "text", value: child.value });
      continue;
    }
    if (name === "br") {
      out.push({ type: "break" });
      continue;
    }
    const wraps = name in FORMAT || name === "a";
    if (!wraps) continue;
    if (m[1] !== "/") {
      open.push({ name, at: out.length, href: name === "a" ? hrefOf(m[3]) : null });
      continue;
    }
    const at = open.findLastIndex((o) => o.name === name);
    if (at === -1) continue;
    const frame = open[at];
    open.length = at;
    const inside = out.splice(frame.at);
    if (inside.length === 0) continue;
    if (name === "a") {
      if (frame.href) out.push({ type: "link", url: frame.href, children: inside } as PhrasingContent);
      else out.push(...inside);
      continue;
    }
    const format = FORMAT[name];
    out.push({
      type: format.type,
      children: inside,
      ...(format.hName ? { data: { hName: format.hName } } : {}),
    } as PhrasingContent);
  }
  return out;
}

/** The nodes whose children are inline. */
const INLINE_PARENTS = new Set(["paragraph", "heading", "tableCell", "emphasis", "strong", "delete", "link", "linkReference"]);

function walk(node: Nodes): void {
  if (!("children" in node)) return;
  const parent = node as Parent;
  if (INLINE_PARENTS.has(node.type)) {
    parent.children = inline(parent.children as PhrasingContent[]) as Parent["children"];
    return;
  }
  const out: RootContent[] = [];
  for (const child of parent.children as RootContent[]) {
    if (child.type !== "html") {
      walk(child);
      out.push(child);
      continue;
    }
    // A block of HTML: its words, a paragraph per line.
    for (const line of htmlWords(child.value).split(/\n+/)) {
      const words = line.replace(/\s+/g, " ").trim();
      if (words) out.push({ type: "paragraph", children: [{ type: "text", value: words }] });
    }
  }
  parent.children = out as Parent["children"];
}

/** The remark plugin: no HTML node leaves the tree. */
export function remarkNoHtml() {
  return (tree: Root) => walk(tree);
}

/** A line of text without its HTML tags, for a plain preview; the words in
    a code span stay. */
export function stripHtmlTags(text: string): string {
  if (!text.includes("<")) return text;
  return text
    .split(/(`[^`\n]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : htmlWords(part)))
    .join("");
}
