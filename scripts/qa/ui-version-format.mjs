// Version history draws a version as the page editor draws the page
// (SPEC.md §29): a blank line as tall as a line, headings, lists, indents,
// and an import's table header cells.
// Run: node scripts/qa/seed-away.mjs, turn the Imports switch on, then
//   NODE_PATH=<playwright's node_modules> node scripts/qa/ui-version-format.mjs <outDir>
// (app on :3111 with sign-in on: GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock SESSION_SECRET=x)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [SHOT = "/tmp/version-format"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:3111";
const PROJECT = "qa-away-project";
mkdirSync(SHOT, { recursive: true });
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
await ctx.addCookies([
  { name: "dissect-session", value: "qa-away-bobby-session", url: BASE },
  { name: "dissect-account", value: "qa-away-bobby", url: BASE },
]);
const page = await ctx.newPage();
page.on("pageerror", (e) => check(false, `page error: ${e.message}`));
const open = async (doc) => {
  await page.goto(`${BASE}/n/${PROJECT}?doc=${doc}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForTimeout(1500);
};
// Each text block and table of a page: where it stands under the first
// block, how tall it is, and how it is drawn.
const drawn = (sel) =>
  page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return null;
    const first = root.firstElementChild.getBoundingClientRect();
    return [...root.querySelectorAll("h1,h2,h3,p,li,blockquote,th,td,pre")].map((el) => {
      const c = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        words: (el.textContent ?? "").slice(0, 24),
        top: Math.round(r.top - first.top),
        left: Math.round(r.left - first.left),
        height: Math.round(r.height),
        look: [c.fontFamily, c.fontSize, c.fontWeight, c.lineHeight, c.textAlign, c.marginLeft, c.listStyleType, c.backgroundColor, c.color].join("|"),
      };
    });
  }, sel);
const same = (a, b, keys) => {
  if (!a || !b || a.length !== b.length) return `count ${a?.length} / ${b?.length}`;
  for (let i = 0; i < a.length; i++) for (const k of keys) if (a[i][k] !== b[i][k]) return `${a[i].tag} "${a[i].words}" ${k}: ${a[i][k]} / ${b[i][k]}`;
  return "";
};
const openVersions = async () => {
  await page.locator(".docs-versions-open, [data-track='docs-versions']").first().click();
  await page.locator(".docs-versions-page .docs-prose > *").first().waitFor();
  await page.waitForTimeout(800);
};

// A blank document: headings, blank lines, indents, lists, spaces.
await open("qa-away-doc");
const made = await page.evaluate(async (notebookId) => {
  const res = await fetch("/api/documents/blank", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notebookId, title: "Format (QA)" }) });
  return res.json();
}, PROJECT);
await open(made.id);
await page.locator(".ProseMirror").first().click();
const k = page.keyboard;
await k.press("Control+Alt+1");
await k.insertText("Heading one");
await k.press("Enter");
await k.insertText("A paragraph long enough to wrap around the page, so the line spacing shows, with more words and more words and more words and more words.");
await k.press("Enter");
await k.press("Enter");
await k.insertText("A paragraph after one blank line.");
await k.press("Enter");
await k.press("Enter");
await k.press("Enter");
await k.insertText("A paragraph after two blank lines.");
await k.press("Enter");
await k.press("Control+Alt+2");
await k.insertText("Heading two");
await k.press("Enter");
await k.press("Tab");
await k.insertText("A first line that starts with a tab.");
await k.press("Enter");
await k.press("Control+]");
await k.insertText("An indented paragraph.");
await k.press("Enter");
await k.press("Control+[");
await k.press("Control+Shift+e");
await k.insertText("A centered paragraph.");
await k.press("Enter");
await k.press("Control+Shift+l");
await k.press("Control+Shift+8");
await k.insertText("Bullet one");
await k.press("Enter");
await k.press("Tab");
await k.insertText("Bullet nested");
await k.press("Enter");
await k.press("Enter");
await k.press("Enter");
await k.insertText("Words   with   three   spaces   between.");
await k.press("Enter");
await k.insertText("The last paragraph.");
await page.waitForTimeout(4500);
const editor = await drawn(".docs-prose.ProseMirror");
check(editor.filter((b) => b.tag === "P" && !b.words).length === 3, "the page has three blank lines");
await page.screenshot({ path: `${SHOT}/1-page.png` });
await openVersions();
const version = await drawn(".docs-versions-page .docs-prose");
check(version.filter((b) => b.tag === "P" && !b.words).every((b) => b.height > 10), "a blank line of a version is as tall as a line");
check(same(editor, version, ["tag", "top", "left", "height", "look"]) === "", `a version stands as the page stands ${same(editor, version, ["tag", "top", "left", "height", "look"])}`);
await page.screenshot({ path: `${SHOT}/2-version.png` });

// An import with a table: the header cells and the table's width.
const file = `# Earnings call (QA)\n\nA line of the call.\n\n## Segments\n\n| Segment | Revenue |\n| --- | --- |\n| Google | 32.5 |\n| Other Bets | 0.1 |\n\n> A quoted remark.\n\n- One\n  - Two\n`;
const added = await page.evaluate(
  async ([notebookId, text]) => {
    const form = new FormData();
    form.set("file", new File([text], `format-qa-${Date.now()}.md`, { type: "text/markdown" }));
    form.set("notebookId", notebookId);
    const res = await fetch("/api/documents", { method: "POST", body: form });
    const lines = (await res.text()).trim().split("\n");
    return JSON.parse(lines[lines.length - 1]);
  },
  [PROJECT, file + `\nRun ${Date.now()}.\n`],
);
check(!!added.id, "an import");
await open(added.id);
const importEditor = await drawn(".docs-prose.ProseMirror");
const tableShare = (sel) =>
  page.evaluate((sel) => {
    const root = document.querySelector(sel);
    return Math.round((100 * root.querySelector("table").getBoundingClientRect().width) / root.getBoundingClientRect().width);
  }, sel);
const editorShare = await tableShare(".docs-prose.ProseMirror");
await openVersions();
const importVersion = await drawn(".docs-versions-page .docs-prose");
check(same(importEditor, importVersion, ["tag", "look"]) === "", `an import's version is drawn as the page ${same(importEditor, importVersion, ["tag", "look"])}`);
check((await tableShare(".docs-versions-page .docs-prose")) === editorShare, "a version's table is as wide in its column as the page's");
await page.screenshot({ path: `${SHOT}/3-import-version.png` });

await browser.close();
console.log(failed ? `${failed} checks failed` : "all checks passed");
process.exit(failed ? 1 : 0);
