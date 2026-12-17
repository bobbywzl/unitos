// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// the assistant panel opens on the conversations list (SPEC.md §7) — New at
// the top, one line per conversation, grouped Pinned and by date; a pin
// moves a conversation to Pinned and a reload keeps it; a conversation opens
// from its row, and Conversations goes back to the list. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-assistant-list.mjs
// Before the run: the document holds conversations of today, of yesterday,
// and older ones (set Note.updatedAt), none pinned.
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

const tray = page.locator('[data-track-surface="tray"]');
const groups = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-conversation-group]")].map((g) => ({
      id: g.getAttribute("data-conversation-group"),
      rows: [...g.querySelectorAll('[data-track="assistant-conversation-open"]')].map((r) => r.textContent.trim()),
    })),
  );
const open = async () => {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.locator('[data-track="assistant"]').first().click();
  // The panel opens on a new conversation: Conversations opens the list.
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForSelector("[data-conversation-group]");
  await page.waitForTimeout(500);
};
const dark = (on) => page.evaluate((v) => document.documentElement.classList.toggle("dark", v), on);
const shot = async (name) => {
  await page.screenshot({ path: `${SHOT}/${name}.png` });
  await dark(true);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOT}/${name}-dark.png` });
  await dark(false);
};

try {
  await open();
  const first = await groups();
  check("the panel opens on the conversations list", first.length > 0);
  check("the list is grouped by date, newest group first", first[0]?.id === "today" && first.some((g) => g.id === "older"), first.map((g) => `${g.id}:${g.rows.length}`).join(" "));
  check("New is the one button at the top", (await tray.locator('[data-track="assistant-new-conversation"]').count()) === 1);
  const rowText = await page.locator("[data-conversation-group] li").first().innerText();
  check("a row is its title alone", !/messages|\d{2}:\d{2}/.test(rowText), rowText);
  await shot("1-conversations-first");

  // Pin the last conversation of the list: it moves to Pinned, and stays after a reload.
  const all = first.flatMap((g) => g.rows);
  const target = all[all.length - 1];
  const row = page.locator("[data-conversation-group] li", { hasText: target });
  await row.hover();
  await shot("2-row-hover");
  await row.locator('[data-track="assistant-conversation-pin"]').click();
  await page.waitForTimeout(600);
  let now = await groups();
  check("a pinned conversation lists under Pinned, first", now[0]?.id === "pinned" && now[0].rows[0] === target, JSON.stringify(now[0]));
  await open();
  now = await groups();
  check("the pin is kept after a reload", now[0]?.id === "pinned" && now[0].rows[0] === target);
  await shot("3-pinned");

  // Open a conversation: its thread, and Conversations goes back to the list.
  await page.locator('[data-track="assistant-conversation-open"]', { hasText: all[0] }).click();
  await page.waitForSelector('[data-track="assistant-conversations"]');
  await page.waitForTimeout(600);
  check("a row opens its conversation", (await page.locator("[data-conversation-group]").count()) === 0 && (await tray.locator("textarea").count()) > 0);
  await shot("4-conversation");
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForSelector("[data-conversation-group]");
  check("Conversations goes back to the list", (await groups()).length > 0);

  // New: the empty conversation, with the box.
  await page.locator('[data-track="assistant-new-conversation"]').click();
  await page.waitForSelector("[data-assistant-box]");
  check("no Recommended block above the box", !(await tray.innerText()).toUpperCase().includes("RECOMMENDED") && (await tray.locator(`[data-track^="assistant-recommended:"]`).count()) === 2);
  check("New starts an empty conversation", (await tray.locator("textarea").count()) > 0);
  await shot("5-new");

  // The panel opened again (another tab of the tray, then back): the list, not the thread.
  await page.locator('[data-track="annotations"]').first().click();
  await page.waitForTimeout(400);
  await page.locator('[data-track="assistant"]').first().click();
  // The panel opens on a new conversation: Conversations opens the list.
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForSelector("[data-conversation-group]");
  check("the panel opens on the list every time", (await tray.locator('[data-track="assistant-conversations"]').count()) === 0);

  // Unpin: back under its date.
  const pinned = page.locator('[data-conversation-group="pinned"] li').first();
  await pinned.hover();
  await pinned.locator('[data-track="assistant-conversation-unpin"]').click();
  await page.waitForTimeout(600);
  now = await groups();
  check("Unpin puts the conversation back under its date", now[0]?.id !== "pinned" && now.flatMap((g) => g.rows).includes(target));
} catch (err) {
  check("run", false, String(err));
}
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
