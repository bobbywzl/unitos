// The Sign in button on the front door (/signin), on a phone, a tablet, and a
// desktop. The beta notice that opens first has Continue alone. Sign-in must be on:
//   SESSION_SECRET=x RESEND_API_KEY=x EMAIL_FROM=x@y.z EMAIL_ECHO=1 GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock npm run dev -- --port 3311
//   node scripts/qa/ui-signin-button.mjs [outDir]
import { chromium } from "playwright-core";

const OUT = process.argv[2] ?? "scripts/qa/out";
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const devices = [
  ["phone", { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ["tablet", { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ["desktop", { viewport: { width: 1440, height: 900 } }],
];

for (const [name, options] of devices) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(`${BASE}/signin`, { waitUntil: "networkidle", timeout: 120_000 });

  // The beta notice opens first: Continue is its one button.
  const notice = page.locator('[role="dialog"]');
  await notice.waitFor({ timeout: 10_000 });
  const inNotice = notice.getByRole("link", { name: "Sign in" });
  check(`${name}: the beta notice has no Sign in button`, (await inNotice.count()) === 0);
  check(`${name}: Continue is the beta notice's one button`, (await notice.locator("button, a").count()) === 1);
  await page.screenshot({ path: `${OUT}/signin-${name}-notice.png` });
  await notice.getByRole("button", { name: "Continue" }).click();
  await notice.waitFor({ state: "detached" });

  // The card: Start now, the "or" line, Sign in (as tall and as wide as
  // Start now), then Google when it is on.
  const start = page.getByRole("button", { name: /Start now/ });
  const signin = page.getByRole("link", { name: "Sign in", exact: true });
  const or = page.getByText("or", { exact: true });
  check(`${name}: Sign in is on the card`, (await signin.count()) === 1);
  const a = await start.boundingBox();
  const b = await signin.boundingBox();
  const o = await or.boundingBox();
  check(`${name}: "or" is under Start now`, o.y > a.y + a.height);
  check(`${name}: Sign in is right under "or"`, b.y > o.y + o.height && b.y - (o.y + o.height) < 24, `gap ${Math.round(b.y - o.y - o.height)}px`);
  const google = page.getByRole("link", { name: /Google/ });
  if (await google.count()) {
    const g = await google.boundingBox();
    check(`${name}: Google is under Sign in`, g.y > b.y + b.height);
  }
  check(`${name}: same width and height`, Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1, `${Math.round(b.width)}x${Math.round(b.height)}`);
  check(`${name}: it is on the screen without scrolling`, b.y + b.height <= options.viewport.height, `bottom ${Math.round(b.y + b.height)} of ${options.viewport.height}`);
  check(`${name}: the page does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: `${OUT}/signin-${name}.png` });

  await signin.click();
  await page.waitForURL(/mode=in/);
  check(`${name}: it opens the email and password form`, (await page.locator("input[type=password]").count()) === 1);
  await context.close();
}

await browser.close();
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
