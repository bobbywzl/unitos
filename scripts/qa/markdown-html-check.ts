// HTML in markdown draws as format or is dropped; code and words in angle
// brackets stay (lib/markdown-html.ts).
// Run: npx tsx --tsconfig tsconfig.json scripts/qa/markdown-html-check.ts
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { remarkNoHtml, stripHtmlTags } from "@/lib/markdown-html";

let failed = 0;
function check(name: string, got: string, want: string) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got:  ${got}\n     want: ${want}`}`);
}

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkNoHtml).use(remarkRehype);
type Hast = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Hast[] };
function toHtml(node: Hast): string {
  if (node.type === "text") return node.value ?? "";
  const inside = (node.children ?? []).map(toHtml).join("");
  if (node.type !== "element") return inside;
  const href = typeof node.properties?.href === "string" ? ` href="${node.properties.href}"` : "";
  return node.tagName === "br" ? "<br>" : `<${node.tagName}${href}>${inside}</${node.tagName}>`;
}
const draw = (markdown: string) => toHtml(processor.runSync(processor.parse(markdown)) as Hast).replace(/\n/g, "");

check("bold", draw("Programmatic carries a <b>higher TAC</b> (cost)."), "<p>Programmatic carries a <strong>higher TAC</strong> (cost).</p>");
check("nested", draw("<i>a <strong>b</strong></i> c"), "<p><em>a <strong>b</strong></em> c</p>");
check("in a list", draw("- one <em>two</em>\n- <code>x</code>"), "<ul><li>one <em>two</em></li><li><code>x</code></li></ul>");
check("sup and mark", draw("x<sup>2</sup> <mark>key</mark>"), "<p>x<sup>2</sup> <mark>key</mark></p>");
check("span dropped", draw('a <span style="color:red">red</span> word'), "<p>a red word</p>");
check("br", draw("one<br>two<br/>three"), "<p>one<br>two<br>three</p>");
check("link", draw('see <a href="https://a.com/x">the page</a> and <a href="javascript:x">this</a>'), '<p>see <a href="https://a.com/x">the page</a> and this</p>');
check("unclosed", draw("an <b>open tag"), "<p>an open tag</p>");
check("stray close", draw("a stray</b> tag"), "<p>a stray tag</p>");
check("comment", draw("a <!-- hidden --> b"), "<p>a  b</p>");
check("block", draw("<div>\n<p>First <b>line</b>.</p>\n<p>Second &amp; last.</p>\n</div>"), "<p>First line.</p><p>Second & last.</p>");
check("block between text", draw("Before.\n\n<details><summary>More</summary>Inside</details>\n\nAfter."), "<p>Before.</p><p>More</p><p>Inside</p><p>After.</p>");
check("code span stays", draw("use `<b>bold</b>` here"), "<p>use <code><b>bold</b></code> here</p>");
check("code fence stays", draw("```html\n<div>x</div>\n```"), '<pre><code><div>x</div></code></pre>');
check("words in angle brackets stay", draw("Dear <name>, a < b and c > d"), "<p>Dear <name>, a < b and c > d</p>");
check("markdown untouched", draw("**a** *b* [c](https://c.com)"), '<p><strong>a</strong> <em>b</em> <a href="https://c.com">c</a></p>');
check("preview line", stripHtmlTags("a <b>bold</b> word, `<i>code</i>`, <name>"), "a bold word, `<i>code</i>`, <name>");

process.exit(failed ? 1 : 0);
