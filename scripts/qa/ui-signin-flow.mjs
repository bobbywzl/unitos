// One flow for sign in and sign up, behind Sign in on the front door
// (/signin?mode=sign; ui-start-without-signup.mjs covers the front door). The first
// screen: Sign in or sign up, the email, Continue, "or", Google, Apple. The
// email decides the next step: no account → the sign-up box; an account with
// a password → email and password; an account with no password → the email
// link. A new email from Google or Apple lands on the sign-up box too.
// Sign-in must be on, and the server's log must be readable (EMAIL_ECHO):
//   SESSION_SECRET=x RESEND_API_KEY=x EMAIL_FROM=x@y.z EMAIL_ECHO=1 GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock \
//     npx next dev --webpack --port 3311 > /tmp/signin-dev.log 2>&1
//   QA_LOG=/tmp/signin-dev.log node scripts/qa/ui-signin-flow.mjs [outDir]
// The database needs at least one account before the run (the first account
// adopts the local reader's data), and DATABASE_URL set for the script.
import { createHmac, randomBytes, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT ?? "playwright-core");

const OUT = process.argv[2] ?? "scripts/qa/out";
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const LOG = process.env.QA_LOG ?? "/tmp/signin-dev.log";
const SECRET = process.env.SESSION_SECRET ?? "x";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const db = new PrismaClient();
const run = randomBytes(3).toString("hex");
const fresh = `new-${run}@example.com`;
const withPassword = `pass-${run}@example.com`;
const linkOnly = `link-${run}@example.com`;
const viaGoogle = `google-${run}@example.com`;
const salt = randomBytes(16).toString("hex");
const hash = scryptSync("correct horse", salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
await db.user.create({ data: { email: withPassword, name: "Pass", passwordHash: `s1$${salt}$${hash}` } });
await db.user.create({ data: { email: linkOnly, name: "Link" } });

const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM ?? "/opt/pw-browsers/chromium", headless: true });
const devices = [
  ["phone", { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ["desktop", { viewport: { width: 1440, height: 900 } }],
];

async function open(context) {
  const page = await context.newPage();
  await page.goto(`${BASE}/signin?mode=sign`, { waitUntil: "networkidle", timeout: 120_000 });
  const notice = page.locator('[role="dialog"]');
  if (await notice.waitFor({ timeout: 10_000 }).then(() => true, () => false)) {
    await notice.getByRole("button", { name: "Continue" }).click();
    await notice.waitFor({ state: "detached" });
  }
  return page;
}
const card = (page) => page.locator(".si-paper:not([role=dialog] *)");

for (const [name, options] of devices) {
  // The first screen, top to bottom.
  let context = await browser.newContext(options);
  let page = await open(context);
  const c = card(page);
  const title = c.getByText("Sign in or sign up", { exact: true });
  const email = c.locator('input[type="email"]');
  const go = c.getByRole("button", { name: "Continue" });
  const or = c.getByText("or", { exact: true });
  const google = c.getByRole("link", { name: "Continue with Google" });
  check(`${name}: the heading reads Sign in or sign up`, (await title.count()) === 1);
  check(`${name}: no Sign in button, no Start now`, (await c.getByRole("link", { name: "Sign in", exact: true }).count()) === 0 && (await c.getByRole("button", { name: /Start now/ }).count()) === 0);
  check(`${name}: no password field`, (await c.locator('input[type="password"]').count()) === 0);
  const ys = [];
  for (const el of [title, email, go, or, google]) ys.push((await el.boundingBox()).y);
  check(`${name}: heading, email, Continue, or, Google in this order`, ys.every((y, i) => i === 0 || y > ys[i - 1]), ys.map(Math.round).join(" "));
  const g = await google.boundingBox();
  check(`${name}: the card is on the screen without scrolling`, g.y + g.height <= options.viewport.height);
  check(`${name}: the page does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: `${OUT}/1-first-screen-${name}.png` });

  // A new email: the sign-up box, the email filled in.
  await email.fill(name === "phone" ? `phone-${fresh}` : fresh);
  await go.click();
  await page.waitForURL(/mode=up/);
  check(`${name}: a new email opens the sign-up box`, (await card(page).getByRole("button", { name: /Start now/ }).count()) === 1);
  check(`${name}: the sign-up box holds the email`, (await card(page).locator('input[type="email"]').inputValue()).endsWith(fresh));
  check(`${name}: the sign-up box has no Google button`, (await card(page).getByRole("link", { name: /Google/ }).count()) === 0);
  await page.screenshot({ path: `${OUT}/2-sign-up-box-${name}.png` });
  if (name === "desktop") {
    await card(page).getByRole("button", { name: /Start now/ }).click();
    await page.waitForURL(/sent=/);
    check(`desktop: Start now sends the confirmation link`, (await card(page).getByText("Check your email").count()) === 1);
    await page.screenshot({ path: `${OUT}/3-check-your-email-${name}.png` });
    const links = [...readFileSync(LOG, "utf8").matchAll(/http:\/\/localhost:\d+\/api\/auth\/email\/confirm\?token=[0-9a-f]{64}/g)];
    await page.goto(links.at(-1)[0], { waitUntil: "domcontentloaded" });
    check(`desktop: the link opens the new account`, new URL(page.url()).pathname === "/" && Boolean(await db.user.findUnique({ where: { email: fresh } })));
  }
  await context.close();

  // An account with a password: the sign-in step.
  context = await browser.newContext(options);
  page = await open(context);
  await card(page).locator('input[type="email"]').fill(withPassword);
  await card(page).getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/mode=in/);
  check(`${name}: a known email opens email and password`, (await card(page).locator('input[type="password"]').count()) === 1);
  check(`${name}: the sign-in step holds the email`, (await card(page).locator('input[type="email"]').inputValue()) === withPassword);
  await page.screenshot({ path: `${OUT}/4-sign-in-step-${name}.png` });
  await card(page).locator('input[type="password"]').fill("wrong");
  await card(page).getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/error=/);
  check(`${name}: a wrong password keeps the email`, (await card(page).locator('input[type="email"]').inputValue()) === withPassword);
  await card(page).locator('input[type="password"]').fill("correct horse");
  await card(page).getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  check(`${name}: the right password signs in`, true);
  await context.close();

  if (name !== "desktop") continue;

  // An account with no password: its sign-in is the email link.
  context = await browser.newContext(options);
  page = await open(context);
  await card(page).locator('input[type="email"]').fill(linkOnly);
  await card(page).getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/sent=/);
  check(`desktop: a known email with no password gets the link`, (await card(page).getByText("Check your email").count()) === 1);
  const before = await db.user.count();
  const links = [...readFileSync(LOG, "utf8").matchAll(/http:\/\/localhost:\d+\/api\/auth\/email\/confirm\?token=[0-9a-f]{64}/g)];
  await page.goto(links.at(-1)[0], { waitUntil: "domcontentloaded" });
  check(`desktop: the link signs the account in, no second account`, new URL(page.url()).pathname === "/" && (await db.user.count()) === before);
  await context.close();

  // Google verified a new email: the callback keeps the profile in the
  // signed cookie and opens the sign-up box. The cookie is made here as
  // lib/auth.ts makes it, since Google cannot be reached from a test.
  context = await browser.newContext(options);
  const body = Buffer.from(JSON.stringify({ email: viaGoogle, name: "Gee", picture: "", exp: Date.now() + 600_000 })).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(`signup.${body}`).digest("hex");
  await context.addCookies([{ name: "dissect-signup", value: `${body}.${sig}`, url: BASE, httpOnly: true }]);
  page = await context.newPage();
  await page.goto(`${BASE}/signin?mode=up&via=google`, { waitUntil: "networkidle" });
  const notice = page.locator('[role="dialog"]');
  if (await notice.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await notice.getByRole("button", { name: "Continue" }).click();
  check(`desktop: a new Google email opens the sign-up box with the email`, (await card(page).locator('input[type="email"]').inputValue()) === viaGoogle);
  check(`desktop: no account before Start now`, !(await db.user.findUnique({ where: { email: viaGoogle } })));
  await page.screenshot({ path: `${OUT}/5-sign-up-box-after-google-${name}.png` });
  await card(page).getByRole("button", { name: /Start now/ }).click();
  await page.waitForURL((u) => u.pathname === "/");
  check(`desktop: Start now creates the account and signs in`, Boolean(await db.user.findUnique({ where: { email: viaGoogle } })));
  await context.close();

  // A forged cookie opens nothing.
  context = await browser.newContext(options);
  await context.addCookies([{ name: "dissect-signup", value: `${body}.${"0".repeat(64)}`, url: BASE, httpOnly: true }]);
  const res = await context.request.post(`${BASE}/api/auth/signup`, { maxRedirects: 0 });
  check(`desktop: a forged cookie is refused`, res.status() === 303 && /error=/.test(res.headers().location ?? ""));
  await context.close();
}

await browser.close();
await db.$disconnect();
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
