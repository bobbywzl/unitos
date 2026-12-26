// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// attachment tiles in the assistant's composer and thread (SPEC.md §7).
// Makes its own PDF, image, and text file. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> SHOT_DIR=<dir> node scripts/qa/ui-attachment-tiles.mjs
// MOCK_ANSWERS: one answer that holds "revenue mix". A fresh project per run.
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";
const FILES = join(tmpdir(), "unitos-attachment-tiles");
mkdirSync(FILES, { recursive: true });
const results = []; const check = (n, ok, d = "") => results.push(`${ok ? "PASS" : "FAIL"} ${n}${d ? " — " + d : ""}`);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
// fixtures
{
  const p = await browser.newPage();
  await p.setContent(`<body style="font-family:Georgia;padding:60px"><div style="background:#1a4b8c;color:#fff;padding:40px;font-size:38px;font-weight:bold">Alphabet Inc.<br>Due Diligence Dossier</div><h2>1. Revenue mix</h2><p style="font-size:18px;line-height:1.6">${"Google-owned surfaces such as Search and YouTube account for most of revenue. ".repeat(14)}</p><h2>2. Risks</h2><p style="font-size:18px">${"Regulation, competition, and capital spending. ".repeat(10)}</p></body>`);
  await p.pdf({ path: `${FILES}/alphabet_due_diligence_dossier.pdf`, format: "Letter" });
  await p.setContent(`<body style="margin:0"><div style="width:900px;height:600px;background:linear-gradient(135deg,#f6c177,#c4623f);display:flex;align-items:center;justify-content:center;font:bold 64px sans-serif;color:#fff">Q2 2018 chart</div></body>`);
  await p.setViewportSize({ width: 900, height: 600 });
  await p.screenshot({ path: `${FILES}/chart.png` });
  await p.close();
  writeFileSync(`${FILES}/earnings_call_notes.md`, "# Notes\n\nSundar on commerce partnerships.\n");
}
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const tray = page.locator('[data-track-surface="tray"]');
const box = tray.locator("[data-assistant-box] textarea");
const dark = (on) => page.evaluate((v) => document.documentElement.classList.toggle("dark", v), on);
const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOT}/${name}.png` }); await dark(true); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOT}/${name}-dark.png` }); await dark(false); };
try {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();
  await tray.locator('input[type="file"]').first().setInputFiles([`${FILES}/alphabet_due_diligence_dossier.pdf`, `${FILES}/chart.png`, `${FILES}/earnings_call_notes.md`]);
  const tiles = tray.locator("[data-assistant-box] [data-attachment-tile]");
  await page.waitForFunction(() => document.querySelectorAll('[data-assistant-box] [data-attachment-tile]').length === 3 && !document.querySelector('[data-attachment-tile="pending"]'), null, { timeout: 60000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-attachment-tile] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });
  check("three tiles in the composer", (await tiles.count()) === 3);
  const pdfImg = tray.locator('[data-assistant-box] [data-attachment-tile="file"] img');
  check("the PDF tile draws its first page", (await pdfImg.count()) === 1 && (await pdfImg.first().evaluate((el) => el.naturalWidth)) > 300);
  check("the PDF tile says PDF", /PDF/.test(await tray.locator('[data-assistant-box] [data-attachment-tile="file"]').first().innerText()));
  check("the text file's tile says its name and MD", /earnings_call_notes\.md[\s\S]*MD/.test(await tray.locator('[data-assistant-box] [data-attachment-tile="file"]').nth(1).innerText()));
  const size = await tiles.first().boundingBox();
  check("a tile is a square", Math.abs(size.width - size.height) < 2 && size.width >= 80, `${size.width}x${size.height}`);
  await shot("1-composer");
  await pdfImg.first().click();
  await page.locator("[data-attachment-large]").waitFor();
  await shot("2-pdf-open-large");
  await page.keyboard.press("Escape");
  check("Escape closes the large picture", (await page.locator("[data-attachment-large]").count()) === 0);
  await tiles.nth(2).hover();
  await tiles.nth(2).locator('[data-track="assistant-attachment-remove"]').click();
  check("✕ removes a tile", (await tiles.count()) === 2);
  await box.fill("What does the dossier say about revenue?");
  await box.press("Enter");
  await page.waitForFunction(() => /revenue mix/.test(document.body.innerText), null, { timeout: 60000 });
  const sent = tray.locator('[data-attachment-tile]');
  check("the sent message keeps the tiles", (await sent.count()) === 2 && (await tray.locator('[data-assistant-box] [data-attachment-tile]').count()) === 0, String(await sent.count()));
  await shot("3-sent");
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();
  const conv = tray.locator('[data-track="assistant-conversations"], button:has-text("Conversations")').first();
  await conv.click();
  await tray.locator('[data-track="assistant-conversation-open"]').first().click();
  await page.waitForFunction(() => document.querySelectorAll('[data-attachment-tile]').length === 2, null, { timeout: 20000 });
  const back = tray.locator('[data-attachment-tile="file"] img');
  await page.waitForLoadState("networkidle");
  check("a restored conversation draws the PDF's first page", (await back.count()) === 1 && (await back.first().evaluate((el) => el.naturalWidth)) > 300);
  await shot("4-restored");
  check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) { check("run", false, String(e).slice(0, 400)); await page.screenshot({ path: `${SHOT}/fail.png` }); }
console.log(results.join("\n"));
await browser.close();
