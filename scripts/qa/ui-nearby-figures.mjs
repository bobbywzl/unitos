// The figures near a text selection reach the model (SPEC.md §7), in a real
// browser, on a new blank document: a paragraph, a diagram, a paragraph.
// The reader selects the first paragraph's words and asks about the diagram
// that follows; then Explain on the same words. A second document holds the
// same words with no diagram: its calls carry no picture. A PDF import with
// a diagram parsed into words: its calls carry the page.
//   The app with the mock model (scripts/qa/mock-kimi.mjs), sign-in off.
//   MOCK_ANSWERS, in this order (the mock reads a picture as [mock image]):
//     "Explain the selected passage[\s\S]*\[mock image\]" → Explained with the diagram seen.
//     "Explain the selected passage" → Explained without the diagram.
//     "What does the diagram that follows show[\s\S]*\[mock image\]" → {"reply":"The diagram is a square of four boxes joined by arrows.","actions":[]}
//     "What does the diagram that follows show" → {"reply":"The diagram is not visible to me.","actions":[]}
//   CHROME=<chrome> node scripts/qa/ui-nearby-figures.mjs <notebookId> <outDir> [<pdf>]
//   <pdf>: the Imports switch on (AppSetting imports = on).
import { chromium } from "playwright-core";
const BASE = process.env.QA_BASE ?? "http://localhost:3311", NB = process.argv[2], OUT = process.argv[3] ?? "scripts/qa/out";
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + p, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
const id = () => `d${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });

// The diagram: a picture of four boxes and their arrows.
const draw = await browser.newPage({ viewport: { width: 360, height: 200 } });
await draw.setContent(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="200" style="background:#fff;font:italic 20px Georgia">
  <text x="60" y="50">h(A)</text><text x="250" y="50">F(A)</text><text x="60" y="170">h(X)</text><text x="250" y="170">F(X)</text>
  <g stroke="#000" stroke-width="1.5" marker-end="url(#a)"><defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8z"/></marker></defs>
  <line x1="115" y1="44" x2="240" y2="44"/><line x1="115" y1="164" x2="240" y2="164"/><line x1="82" y1="60" x2="82" y2="145"/><line x1="272" y1="60" x2="272" y2="145"/></g></svg>`);
const png = await draw.screenshot();
await draw.close();
const stored = await (await fetch(`${BASE}/api/images`, { method: "POST", headers: { "content-type": "image/png" }, body: png })).json();
const src = stored.url ?? `/api/images/${stored.id}`;

const first = "The functions fit together, which gives the following commutative diagram:";
const second = "Note that f is general, as this diagram must commute for any of the morphisms between A and X.";
async function makeDocument(title, withDiagram) {
  const ids = [id(), id(), id()];
  const blank = await api("/api/documents/blank", "POST", { notebookId: NB, title });
  const rt = await api(`/api/documents/${blank.id}/rich-text`);
  await api(`/api/documents/${blank.id}/rich-text`, "PUT", {
    richText: {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: ids[0] }, content: [{ type: "text", text: first }] },
        ...(withDiagram ? [{ type: "image", attrs: { src, alt: "", blockId: ids[1] } }] : []),
        { type: "paragraph", attrs: { blockId: ids[2] }, content: [{ type: "text", text: second }] },
      ],
    },
    rev: rt.rev,
  });
  return { id: blank.id, ids };
}

async function run(doc, name, expectAsk, expectExplain) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.on("pageerror", (e) => check(`${name}: no page error`, false, e.message));
  await page.goto(`${BASE}/n/${NB}?doc=${doc.id}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector("[data-docs-body] [data-block-id]", { timeout: 120000 });
  const select = async () => {
    const box = await page.locator("[data-docs-body] [data-block-id]", { hasText: "commutative diagram" }).first().boundingBox();
    await page.mouse.click(box.x + 60, box.y + 10, { clickCount: 3 });
  };
  await select();
  await page.waitForSelector('[data-selection-popover] [data-track="assistant"]', { timeout: 15000 });
  await page.locator('[data-selection-popover] [data-track="assistant"]').first().click();
  // The box: the assistant bar in Editing, the toolbar itself in Viewing.
  await page.locator("[data-assistant-bar] textarea, [data-selection-popover] textarea").first().click();
  await page.keyboard.type("What does the diagram that follows show?");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-side-card="assistant"]', { timeout: 60000 });
  await page.getByText(expectAsk).first().waitFor({ timeout: 60000 }).catch(() => {});
  const card = await page.locator('[data-side-card="assistant"]').innerText();
  check(`${name}: the assistant's answer`, card.includes(expectAsk), card.replace(/\s+/g, " ").slice(0, 200));
  await page.screenshot({ path: `${OUT}/${name}-1-assistant.png` });
  await page.keyboard.press("Escape");

  await select();
  await page.waitForSelector('[data-selection-popover] [data-track="explain"]', { timeout: 15000 });
  await page.locator('[data-selection-popover] [data-track="explain"]').first().click();
  await page.getByText(expectExplain).first().waitFor({ timeout: 60000 }).catch(() => {});
  const explain = await page.locator('[data-side-card="explain"]').innerText().catch(() => "");
  check(`${name}: Explain's answer`, explain.includes(expectExplain), explain.replace(/\s+/g, " ").slice(0, 200));
  await page.screenshot({ path: `${OUT}/${name}-2-explain.png` });
  await page.close();
}

const withDiagram = await makeDocument("Nearby figures (QA)", true);
await run(withDiagram, "diagram", "The diagram is a square of four boxes joined by arrows.", "Explained with the diagram seen.");
const plain = await makeDocument("No figure near (QA)", false);
await run(plain, "no-diagram", "The diagram is not visible to me.", "Explained without the diagram.");
// A PDF whose diagram the import parsed into words, with no figure: the page
// the selection stands on goes to the model. The PDF holds the words
// "following commutative diagram" in a paragraph above its diagram.
if (process.argv[4]) {
  const { readFileSync } = await import("node:fs");
  const form = new FormData();
  form.append("notebookId", NB);
  form.append("file", new Blob([readFileSync(process.argv[4])], { type: "application/pdf" }), `nearby-${Date.now()}.pdf`);
  const lines = (await (await fetch(`${BASE}/api/documents`, { method: "POST", body: form })).text()).trim().split("\n");
  const made = JSON.parse(lines[lines.length - 1]);
  await run({ id: made.id }, "pdf", "The diagram is a square of four boxes joined by arrows.", "Explained with the diagram seen.");
}
await browser.close();
process.exit(failed ? 1 : 0);
