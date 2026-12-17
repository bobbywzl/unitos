// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// the clean assistant chat (SPEC.md §7). The assistant opens on a new
// conversation; no scope, thinking, or Web control; Send shows once the box
// holds words; the summary bubbles go once the box holds words; a summary is
// a conversation; Conversations lists every conversation, with no History
// button; below md the assistant covers the screen and the microphone is the
// big button beside the box. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-clean-assistant.mjs
// MOCK_ANSWERS: "What is the main point" and "across all the documents".
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });

async function run(kind, viewport) {
  const phone = kind === "phone";
  const context = await browser.newContext({ viewport, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  const scopes = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/assistant") && r.method() === "POST") scopes.push(JSON.parse(r.postData() ?? "{}"));
  });
  const tray = page.locator('[data-track-surface="tray"]');
  const box = tray.locator("[data-assistant-box] textarea");
  const dark = (on) => page.evaluate((v) => document.documentElement.classList.toggle("dark", v), on);
  const shot = async (name) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SHOT}/${kind}-${name}.png` });
    await dark(true);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOT}/${kind}-${name}-dark.png` });
    await dark(false);
  };
  const open = async () => {
    await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
    // The dev build's own indicator stands over the bottom bar on a phone.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.locator('[data-track="assistant"]:visible').first().click();
    await box.waitFor();
  };
  const is = (name, ok, detail) => check(`${kind}: ${name}`, ok, detail);
  try {
    await open();
    is("the assistant opens on a new conversation", (await page.locator("[data-conversation-group]").count()) === 0 && (await tray.locator('[data-track="assistant-conversation-open"]').count()) === 0);
    is("no scope, thinking, or Web control", (await tray.locator('[data-track^="assistant-scope"], [data-track^="assistant-thinking"], [data-track^="assistant-web"]').count()) === 0);
    is("no Send while the box is empty", (await tray.locator('[data-assistant-box] button[type="submit"]').count()) === 0);
    is("the summary bubbles show", (await tray.locator('[data-track^="assistant-recommended:"]:visible').count()) === 2);
    if (phone) {
      // The sheet slides in first.
      await page.waitForTimeout(500);
      const rect = await tray.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight };
      });
      is("the assistant covers the screen", rect.x === 0 && rect.y === 0 && rect.w === rect.vw && rect.h === rect.vh, JSON.stringify(rect));
      const mic = await tray.locator('[data-assistant-box] [data-track="assistant-voice-typing"]:visible').boundingBox();
      is("the microphone is the big button beside the box", mic !== null && mic.width >= 48, JSON.stringify(mic));
    }
    await shot("1-new-conversation");

    await box.click();
    await page.keyboard.type("What is the main point?");
    is("Send shows once the box holds words", await tray.locator('[data-assistant-box] button[type="submit"]').isVisible());
    is("the summary bubbles go once the box holds words", (await tray.locator('[data-track^="assistant-recommended:"]').count()) === 0);
    await shot("2-typed");

    await tray.locator('[data-assistant-box] button[type="submit"]').click();
    await tray.getByText("default deals shape outcomes").waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    is("the message names no scope: the route picks", scopes[0]?.scope === "auto" && scopes[0]?.web === true && scopes[0]?.thinking === "auto", JSON.stringify({ scope: scopes[0]?.scope, web: scopes[0]?.web, thinking: scopes[0]?.thinking }));
    is("no summary bubbles in a conversation", (await tray.locator('[data-track^="assistant-recommended:"]').count()) === 0);
    await shot("3-conversation");

    // A summary is a conversation.
    await page.locator('[data-track="assistant-new-conversation"]:visible').first().click();
    await tray.locator('[data-track="assistant-recommended:layman"]').click();
    await page.waitForFunction(() => {
      const answers = document.querySelectorAll('[data-track-surface="tray"] .prose');
      return answers.length > 0 && answers[answers.length - 1].textContent.trim().length > 20;
    }, null, { timeout: 60000 });
    await page.waitForTimeout(2500);
    is("a summary opens as a conversation", await tray.getByText("Layman summary", { exact: true }).first().isVisible() && (await tray.locator('[data-track^="assistant-recommended:"]').count()) === 0);
    await shot("4-summary-conversation");

    await page.locator('[data-track="assistant-conversations"]:visible').click();
    await page.waitForSelector("[data-conversation-group]");
    await page.waitForTimeout(600);
    const rows = await tray.locator('[data-conversation-group] [data-track="assistant-conversation-open"]').allInnerTexts();
    is("the list holds the summary and the question", rows.length >= 2 && rows.some((r) => /Layman summary/i.test(r)), rows.join(" | "));
    is("no History button", (await tray.locator('[data-track="assistant-history"]').count()) === 0);
    await shot("5-conversations");

    // Every opening is a new conversation.
    await open();
    is("after a reload the assistant opens on a new conversation", (await page.locator("[data-conversation-group]").count()) === 0 && (await tray.locator('[data-track^="assistant-recommended:"]:visible').count()) === 2);

    await box.click();
    await page.keyboard.type("Compare the claims across all the documents");
    await tray.locator('[data-assistant-box] button[type="submit"]').click();
    await tray.getByText("Across the project").waitFor({ timeout: 60000 });
    is("no errors on the page", errors.length === 0, errors.slice(0, 3).join(" ; "));
  } catch (err) {
    is("ran to the end", false, String(err).slice(0, 300));
    await page.screenshot({ path: `${SHOT}/${kind}-failed.png` });
  }
  await context.close();
}

await run("desktop", { width: 1440, height: 900 });
await run("phone", { width: 390, height: 844 });
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
