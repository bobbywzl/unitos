// The Feedback box (SPEC.md §18): the + menu, a photo, a file, a link, a
// screenshot, a screen recording, the send, the assistant's reply, a later
// message, the reload, New, and the admin inbox.
// Run: node scripts/qa/ui-feedback-box.mjs <outDir>
// (app on :3111 with EMAIL_ECHO=1 ADMIN_PASSWORD=qa and the mock model;
// MOCK_ANSWERS holds an answer that matches "assistant in the Feedback box")
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [SHOT = "/tmp/feedback-box"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:3111";
mkdirSync(SHOT, { recursive: true });
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
// A cloud container's browser cannot capture a screen ("Could not start
// video source"), so the browser's picker is stood in for: getDisplayMedia
// answers with the live stream of a drawn canvas. Everything after the
// picker is the app's own code: the frame grab, the recorder, the upload.
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const standInScreen = () => {
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const c = canvas.getContext("2d");
    let n = 0;
    const draw = () => {
      c.fillStyle = "#f5f0e8";
      c.fillRect(0, 0, 1280, 720);
      c.fillStyle = "#c46a35";
      c.fillRect(80 + ((n * 6) % 900), 300, 200, 120);
      c.fillStyle = "#2b2520";
      c.font = "48px sans-serif";
      c.fillText(`Stand-in screen, frame ${n++}`, 80, 120);
    };
    draw();
    setInterval(draw, 33);
    return canvas.captureStream(30);
  };
};
writeFileSync(`${SHOT}/report.pdf`, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGP8z8DAwMDAxAADdGYAAEPMAQ8Wk7tDAAAAAElFTkSuQmCC", "base64");
writeFileSync(`${SHOT}/photo.png`, PNG);

for (const scheme of ["light", "dark"]) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  await page.addInitScript(standInScreen);
  await page.addInitScript((s) => {
    if (s === "dark") localStorage.setItem("theme", "dark");
  }, scheme);
  const shot = (name) => page.screenshot({ path: `${SHOT}/${name}${scheme === "dark" ? "-dark" : ""}.png` });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("unitos:draft:feedback")).forEach((k) => localStorage.removeItem(k)));
  await page.reload({ waitUntil: "networkidle" });
  const box = page.locator("[data-feedback-box]");
  await page.locator("[data-feedback-button]").click();
  await box.waitFor();
  await page.waitForTimeout(300);
  check((await box.getByRole("radio").allTextContents()).join() === "Bug,Idea,Other", "the kinds read Bug, Idea, Other");
  check(await box.locator('[data-track="feedback-screenshot"]').isVisible(), "Screenshot is a button of the empty box");
  check(await box.locator('[data-track="feedback-record"]').isVisible(), "Record screen is a button of the empty box");
  await shot("1-empty");

  await box.locator('[data-track="feedback-add"]').click();
  const menu = box.locator("[data-feedback-menu]");
  await menu.waitFor();
  check((await menu.getByRole("menuitem").allTextContents()).join() === "Screenshot,Record screen,Photo,File,Link", "the + menu lists Screenshot, Record screen, Photo, File, Link");
  await page.waitForTimeout(300);
  await shot("2-plus-menu");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check((await menu.count()) === 0 && (await box.isVisible()), "Escape closes the + menu and keeps the box");

  // A photo, a PDF, a link.
  await box.locator("[data-feedback-photo-input]").setInputFiles(`${SHOT}/photo.png`);
  await box.locator("[data-feedback-attached] img").first().waitFor();
  await box.locator("[data-feedback-file-input]").setInputFiles(`${SHOT}/report.pdf`);
  await box.locator('[data-feedback-file="file"]').waitFor();
  await box.locator('[data-track="feedback-add"]').click();
  await menu.locator('[data-track="feedback-add-link"]').click();
  await box.locator('input[type="url"]').fill("https://example.com/page");
  await page.keyboard.press("Enter");
  check((await box.locator("[data-feedback-attached] a", { hasText: "example.com/page" }).count()) === 1, "the link is attached");

  // A screenshot.
  await box.locator('[data-track="feedback-screenshot"]').first().click();
  await box.locator("[data-feedback-attached] img").nth(1).waitFor({ timeout: 15000 }).catch(() => {});
  check((await box.locator("[data-feedback-attached] img").count()) === 2, "the screenshot is attached as a photo");

  // A screen recording: the box leaves, the pill counts, Stop brings the box back with the recording.
  await box.locator('[data-track="feedback-record"]').first().click();
  const pill = page.locator("[data-feedback-recording]");
  await pill.waitFor({ timeout: 15000 }).catch(() => {});
  check(await pill.isVisible(), "the recording pill shows");
  await page.waitForTimeout(300);
  check(!(await box.isVisible()), "the box is off the screen while the recording runs");
  await page.waitForTimeout(2600);
  await shot("3-recording");
  await pill.locator('[data-track="feedback-record-stop"]').click();
  await box.locator('[data-feedback-file="recording"]').waitFor({ timeout: 20000 }).catch(() => {});
  check((await box.locator('[data-feedback-file="recording"]').count()) === 1, "the screen recording is attached");

  await box.locator("textarea").fill("The Download button does nothing when I press it.");
  await page.waitForTimeout(300);
  await shot("4-ready-to-send");
  await box.locator('[data-track="feedback-send"]').click();
  await box.locator('[data-feedback-turn="assistant"]').waitFor({ timeout: 30000 }).catch(() => {});
  check((await box.locator('[data-feedback-turn="user"]').count()) === 1, "the message is in the conversation");
  check(/Sent/.test(await box.locator('[data-feedback-turn="user"]').innerText()), "the message reads Sent");
  check((await box.locator('[data-feedback-turn="assistant"]').count()) === 1, "the assistant replied");
  check((await box.locator("textarea").inputValue()) === "", "the message box is empty after the send");
  await shot("5-assistant-reply");

  // A later message goes to the same feedback.
  await box.locator("textarea").fill("It was the PDF named Report.");
  await page.keyboard.press("Enter");
  await box.locator('[data-feedback-turn="assistant"]').nth(1).waitFor({ timeout: 30000 }).catch(() => {});
  check((await box.locator('[data-feedback-turn="user"]').count()) === 2, "the later message is in the conversation");
  await shot("6-later-message");

  // A reload keeps the conversation.
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-feedback-button]").click();
  await box.waitFor();
  check((await box.locator("[data-feedback-turn]").count()) >= 3, "a reload keeps the conversation");
  await box.locator('[data-track="feedback-new"]').click();
  check((await box.locator("[data-feedback-turn]").count()) === 0, "New opens an empty box");
  await context.close();
}

// A phone: no screen capture rows are required; the box fits the screen.
{
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => window.dispatchEvent(new Event("unitos:feedback-open")));
  const box = page.locator("[data-feedback-box]");
  await box.waitFor();
  await page.waitForTimeout(300);
  const rect = await box.boundingBox();
  check(rect && rect.x >= 0 && rect.x + rect.width <= 390 && rect.y >= 0, "the box fits a phone's screen");
  await page.screenshot({ path: `${SHOT}/7-phone.png` });
  await context.close();
}

// The admin inbox shows the conversation, the file, and the recording.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE}/admin/login`, { waitUntil: "networkidle" });
  await page.locator('input[type="password"]').fill(process.env.ADMIN_PASSWORD ?? "qa");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/admin\/?$/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle");
  const item = page.locator("#inbox li", { hasText: "The Download button does nothing when I press it." }).first();
  await item.scrollIntoViewIfNeeded();
  check((await item.locator("video").count()) === 1, "the inbox plays the screen recording");
  check((await item.locator("a", { hasText: "report.pdf" }).count()) === 1, "the inbox links the file");
  check((await item.locator("[data-feedback-thread] li").count()) >= 3, "the inbox shows the conversation");
  const ready = await item.locator("video").evaluate((v) => new Promise((r) => (v.readyState >= 1 ? r(true) : (v.addEventListener("loadedmetadata", () => r(true)), v.addEventListener("error", () => r(false)), setTimeout(() => r(false), 8000)))));
  check(ready, "the screen recording loads in the inbox");
  await item.screenshot({ path: `${SHOT}/8-admin-inbox.png` });
  await context.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
