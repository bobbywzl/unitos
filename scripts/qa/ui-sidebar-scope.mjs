// The sidebar's scope switch (SPEC.md §6): This document and All on the
// Notes tab and the Annotations tab, one pick for both, This document by
// default.
// Usage: node scripts/qa/ui-sidebar-scope.mjs <notebookId> <documentA> <documentB> <outDir>
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [NB, DOC_A, DOC_B, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const db = new PrismaClient();
const blocksOf = (documentId) =>
  db.block.findMany({ where: { documentId }, orderBy: { order: "asc" }, select: { id: true, text: true } });
const [blocksA, blocksB, section, docB] = await Promise.all([
  blocksOf(DOC_A),
  blocksOf(DOC_B),
  db.section.findFirst({ where: { notebookId: NB, hidden: false }, orderBy: { order: "asc" }, select: { id: true } }),
  db.document.findUnique({ where: { id: DOC_B }, select: { title: true } }),
]);
await db.$disconnect();

const post = async (path, body) => {
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
};
const withText = (blocks) => blocks.find((b) => b.text.length > 40);
const annotate = async (documentId, blocks, comment) => {
  const block = withText(blocks);
  const body = await post("/api/annotations", {
    notebookId: NB,
    documentId,
    anchor: {
      blockId: block.id,
      startOffset: 0,
      endOffset: 20,
      quotedText: block.text.slice(0, 20),
      prefix: "",
      suffix: block.text.slice(20, 52),
    },
    comment,
  });
  return body.note?.id ?? body.noteId ?? body.id;
};
const stamp = Date.now().toString(36);
const annotationA = await annotate(DOC_A, blocksA, `Scope check A ${stamp}`);
const annotationB = await annotate(DOC_B, blocksB, `Scope check B ${stamp}`);
const note = async (content, documentId) => {
  const body = await post("/api/notes", { sectionId: section.id, content, ...(documentId ? { documentId } : {}) });
  return body.note?.id ?? body.id;
};
const noteA = await note(`Scope note A ${stamp}`, DOC_A);
const noteB = await note(`Scope note B ${stamp}`, DOC_B);
const noteProject = await note(`Scope note of the project ${stamp}`, null);

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
let failed = false;
const check = (name, got, expected) => {
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) console.log("  got ", got, "\n  want", expected);
};

for (const dark of [false, true]) {
  const context = await browser.newContext({ viewport: { width: 1430, height: 900 } });
  await context.addInitScript((d) => {
    if (d) localStorage.setItem("theme", "dark");
  }, dark);
  const page = await context.newPage();
  const tag = dark ? "-dark" : "";
  const open = async () => {
    await page.goto(`${BASE}/n/${NB}?doc=${DOC_A}`, { waitUntil: "networkidle", timeout: 120_000 });
    if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  };
  const scopeOf = () => page.locator("[data-scope]:visible").first().getAttribute("data-scope");
  const annotations = async () => {
    const all = await page.evaluate(() => [...document.querySelectorAll("[data-annotation-kind][data-annotation-id]")].map((c) => c.getAttribute("data-annotation-id")));
    return [annotationA, annotationB].filter((id) => all.includes(id));
  };
  const notes = async () => {
    const all = await page.evaluate(() =>
      [...document.querySelectorAll("[data-track-surface='tray'] [data-note-id]")].filter((c) => c.offsetParent !== null).map((c) => c.getAttribute("data-note-id")),
    );
    return [noteA, noteB, noteProject].filter((id) => all.includes(id));
  };
  const pick = (track, scope) => page.locator(`[data-track="${track}:${scope}"]:visible`).click();

  await open();
  await page.locator('[data-track="annotations"]').first().click();
  await page.locator('[data-track="annotations-scope:document"]').waitFor();
  if (!dark) {
    check("annotations: This document by default", await scopeOf(), "document");
    check("annotations: This document lists the open document's alone", await annotations(), [annotationA]);
  } else {
    await pick("annotations-scope", "document");
  }
  await page.screenshot({ path: `${OUT}/1-annotations-this-document${tag}.png` });

  await pick("annotations-scope", "project");
  await page.locator(`[data-annotation-id="${annotationB}"]`).waitFor();
  check(`annotations: All lists the other document's too${tag}`, await annotations(), [annotationA, annotationB]);
  check(
    `annotations: the other document's stand under its title${tag}`,
    await page.locator(`[data-annotation-document="${DOC_B}"] > a`).first().innerText(),
    docB.title,
  );
  await page.screenshot({ path: `${OUT}/2-annotations-all${tag}.png` });

  await page.locator('[data-track="notes"]').first().click();
  await page.locator('[data-track="notes-scope:project"]:visible').waitFor();
  check(`notes: the pick is the Annotations tab's${tag}`, await scopeOf(), "project");
  check(`notes: All lists every note${tag}`, await notes(), [noteA, noteB, noteProject]);
  await page.screenshot({ path: `${OUT}/4-notes-all${tag}.png` });
  await pick("notes-scope", "document");
  await page.waitForTimeout(400);
  check(`notes: This document lists the open document's alone${tag}`, await notes(), [noteA]);
  await page.screenshot({ path: `${OUT}/3-notes-this-document${tag}.png` });

  if (!dark) {
    // A note another document holds, asked for (a note chip in an answer):
    // the tray goes to All, so the note is there.
    await page.evaluate((noteId) => window.dispatchEvent(new CustomEvent("dissect:show-note", { detail: { noteId } })), noteB);
    await page.locator(`[data-track-surface='tray'] [data-note-id="${noteB}"]`).first().waitFor();
    check("notes: a hidden note asked for switches to All", await scopeOf(), "project");
    await pick("notes-scope", "document");
    await page.locator('[data-track="annotations"]').first().click();
    check("annotations: the pick is the Notes tab's", await annotations(), [annotationA]);
    await pick("annotations-scope", "project");
    await page.locator(`[data-annotation-id="${annotationB}"]`).waitFor();
    await open();
    await page.locator('[data-track="annotations"]').first().click();
    await page.locator(`[data-annotation-id="${annotationB}"]`).waitFor();
    check("the pick stays after a reload", await scopeOf(), "project");
    await page.locator(`[data-annotation-document="${DOC_B}"] > a`).first().click();
    await page.waitForURL((url) => url.searchParams.get("doc") === DOC_B, { timeout: 60_000 });
    await page.locator(`[data-annotation-id="${annotationB}"]`).waitFor();
    check("a document's title opens the document", new URL(page.url()).searchParams.get("doc"), DOC_B);
    check(
      "the opened document's annotations are its own cards now",
      await page.locator(`[data-annotation-document="${DOC_A}"] [data-annotation-id="${annotationA}"]`).count(),
      1,
    );
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
