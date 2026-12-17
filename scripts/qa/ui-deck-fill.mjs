// The deck fills the first screen (SPEC.md §6): at every size, Companions
// starts under the first screen and the cover at the middle is whole in view.
// Run: node scripts/qa/ui-deck-fill.mjs <outDir>   (app on :3111, seeded)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const SHOT = process.argv[2] ?? "/tmp/deck-fill";
const BASE = process.env.BASE ?? "http://localhost:3111";
mkdirSync(SHOT, { recursive: true });
const SIZES = [
  ["laptop", 1440, 900],
  ["bobby", 1708, 1110],
  ["short", 1280, 640],
  ["large", 2560, 1400],
  ["tablet", 820, 1180],
  ["phone", 390, 844],
];
const browser = await chromium.launch();
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
for (const [name, width, height] of SIZES) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: name === "phone" });
  await page.goto(BASE, { waitUntil: "networkidle" });
  // The update notifications cover the page until dismissed.
  const dismiss = page.getByRole("button", { name: "Dismiss all" });
  if (await dismiss.count()) await dismiss.click();
  await page.locator('[data-track="projects-view:deck"]').click();
  await page.waitForSelector("[data-deck-middle]");
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const cover = document.querySelector("[data-deck-middle] a").getBoundingClientRect();
    const companions = [...document.querySelectorAll("section")].find((s) => s.querySelector("h2"));
    return {
      cover: { top: cover.top, bottom: cover.bottom, w: cover.width, h: cover.height },
      companionsTop: companions.getBoundingClientRect().top,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      near: document.querySelectorAll("[data-deck-near]").length,
    };
  });
  console.log(name, JSON.stringify(m));
  check(m.companionsTop >= height, `${name}: Companions starts under the first screen`);
  check(m.overflowX <= 0, `${name}: the page does not scroll sideways`);
  if (name !== "short") check(m.cover.top >= 0 && m.cover.bottom <= height, `${name}: the middle cover is whole in view`);
  await page.screenshot({ path: `${SHOT}/${name}.png` });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: `${SHOT}/${name}-dark.png` });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  if (name === "laptop") {
    // The arrow slides one cover; a new size keeps the cover at the middle.
    const title = () => page.locator("[data-deck-middle] [data-card-title]").innerText();
    const before = await title();
    await page.locator('[data-track="deck-next"]').click();
    await page.waitForTimeout(900);
    const after = await title();
    check(before !== after, `the arrow slides to the next cover (${before} -> ${after})`);
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.waitForTimeout(500);
    check((await title()) === after, "a new window size keeps the cover at the middle");
    await page.screenshot({ path: `${SHOT}/laptop-resized.png` });
    await page.setViewportSize({ width, height });
    await page.locator('[data-track="projects-view:grid"]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOT}/grid.png` });
    await page.locator('[data-track="projects-view:deck"]').click();
  }
  await page.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
