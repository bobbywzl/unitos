// Start without sign-up (SPEC.md §2, lib/virtual.ts). The front door has two
// buttons: Start and, under it, Sign in. Start makes a virtual account and
// opens the dashboard. The sign-up ask opens after work and before the person
// leaves; sign-up keeps the account's work on the same account; a sign-in to
// an account that exists moves the work there. The limits refuse a virtual
// account's calls with the sign-up header.
// Sign-in must be on, and the server's log must be readable (EMAIL_ECHO):
//   SESSION_SECRET=x RESEND_API_KEY=x EMAIL_FROM=x@y.z EMAIL_ECHO=1 GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock \
//     VIRTUAL_ADDS=2 VIRTUAL_PER_IP_DAY=4 npx next dev --webpack --port 3311 > /tmp/signin-dev.log 2>&1
//   QA_LOG=/tmp/signin-dev.log node scripts/qa/ui-start-without-signup.mjs [outDir]
// The database needs at least one account before the run and no virtual
// account made in the last day (the run counts on VIRTUAL_PER_IP_DAY=4), and
// DATABASE_URL set for the script.
import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT ?? "playwright-core");

const OUT = process.argv[2] ?? "scripts/qa/out";
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const LOG = process.env.QA_LOG ?? "/tmp/signin-dev.log";
mkdirSync(OUT, { recursive: true });
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const db = new PrismaClient();
const run = randomBytes(3).toString("hex");
const fresh = `new-${run}@example.com`;
const withPassword = `pass-${run}@example.com`;
const salt = randomBytes(16).toString("hex");
const hash = scryptSync("correct horse", salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
const existing = await db.user.create({ data: { email: withPassword, name: "Pass", passwordHash: `s1$${salt}$${hash}` } });

const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM ?? "/opt/pw-browsers/chromium", headless: true });
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

async function open(context, path = "/signin") {
  const page = await context.newPage();
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 120_000 });
  const notice = page.locator('[role="dialog"]');
  if (await notice.waitFor({ timeout: 10_000 }).then(() => true, () => false)) {
    await notice.getByRole("button", { name: "Continue" }).click();
    await notice.waitFor({ state: "detached" });
  }
  return page;
}
const card = (page) => page.locator(".si-paper:not([role=dialog] *)");
const ask = (page) => page.locator("[data-sign-up-ask]");
const sessionUser = async (context) => {
  const token = (await context.cookies()).find((c) => c.name === "dissect-session")?.value ?? "";
  const session = await db.session.findUnique({ where: { token }, include: { user: true } });
  return { token, user: session?.user ?? null };
};
// A call from the page, as the app makes one.
const call = (page, path, body) =>
  page.evaluate(
    async ([p, b]) => {
      const res = await fetch(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
      return { status: res.status, signUp: res.headers.get("x-sign-up"), json: await res.json().catch(() => null) };
    },
    [path, body],
  );
async function start(context, name) {
  const page = await open(context);
  await card(page).getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 120_000 });
  await page.waitForLoadState("networkidle");
  check(`${name}: Start opens the dashboard`, new URL(page.url()).pathname === "/");
  return page;
}

// ── The front door: two buttons ─────────────────────────────────────────────
for (const [name, options] of [["desktop", desktop], ["phone", phone]]) {
  const context = await browser.newContext(options);
  const page = await open(context);
  const c = card(page);
  const startButton = c.getByRole("button", { name: "Start", exact: true });
  const signIn = c.getByRole("link", { name: "Sign in", exact: true });
  check(`${name}: the card has Start and Sign in`, (await startButton.count()) === 1 && (await signIn.count()) === 1);
  check(`${name}: the card has no other button, link, or field`, (await c.locator("button, a, input").count()) === 2);
  const a = await startButton.boundingBox();
  const b = await signIn.boundingBox();
  check(`${name}: Sign in is under Start and smaller`, Boolean(a && b && b.y > a.y + a.height && b.height < a.height && b.width < a.width));
  await page.screenshot({ path: `${OUT}/1-front-door-${name}.png` });
  await signIn.click();
  await page.waitForURL(/mode=sign/);
  check(`${name}: Sign in opens Sign in or sign up`, (await card(page).getByText("Sign in or sign up", { exact: true }).count()) === 1 && (await card(page).locator('input[type="email"]').count()) === 1);
  check(`${name}: no Start on the sign-in card`, (await card(page).getByRole("button", { name: "Start", exact: true }).count()) === 0);
  if (name === "desktop") await page.screenshot({ path: `${OUT}/2-sign-in-card.png` });
  await context.close();
}

// ── Start: a virtual account, the dashboard, the asks ───────────────────────
const context = await browser.newContext(desktop);
let page = await start(context, "desktop");
const { token, user: made } = await sessionUser(context);
check("the account is virtual, with no email of a person", Boolean(made?.virtual && made.email.endsWith("@virtual.unitos") && token.startsWith("v.")));
check("the account is on the trial", Boolean(made?.trialEndsAt && made.trialEndsAt > new Date()));
check("the dashboard header has Sign up and no email", (await page.getByRole("link", { name: "Sign up", exact: true }).count()) === 1 && !(await page.locator("body").innerText()).includes("@virtual.unitos"));
check("no ask before the account has a project", (await ask(page).count()) === 0);
await page.screenshot({ path: `${OUT}/3-new-dashboard.png` });

const project = await call(page, "/api/notebooks", { title: "My first project" });
check("a virtual account makes a project", project.status === 201);
const projectId = project.json?.id;

// Inside the project: the pointer leaves through the top edge.
await page.goto(`${BASE}/n/${projectId}`, { waitUntil: "networkidle", timeout: 120_000 });
check("no ask while the person works", (await ask(page).count()) === 0);
await page.evaluate(() => document.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, clientY: 0, relatedTarget: null })));
await ask(page).waitFor({ timeout: 5_000 }).catch(() => {});
check("the ask opens when the pointer leaves through the top", (await ask(page).getByText("Sign up to keep your work").count()) === 1);
await page.screenshot({ path: `${OUT}/4-ask-on-the-way-out.png` });
await ask(page).getByRole("button", { name: "Not now" }).click();
await ask(page).waitFor({ state: "detached" });
await page.evaluate(() => document.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, clientY: 0, relatedTarget: null })));
await page.waitForTimeout(400);
check("the ask opens once per tab on the way out", (await ask(page).count()) === 0);

// Back on the dashboard, after work.
await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 120_000 });
await ask(page).waitFor({ timeout: 5_000 }).catch(() => {});
check("the ask opens on the dashboard after work", (await ask(page).getByText("Sign up to keep your work").count()) === 1);
await page.screenshot({ path: `${OUT}/5-ask-on-the-dashboard.png` });
await page.keyboard.press("Escape");
await ask(page).waitFor({ state: "detached" });
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);
check("the dashboard ask opens once per tab", (await ask(page).count()) === 0);

// ── The limits ──────────────────────────────────────────────────────────────
let res = await call(page, "/api/derive", {});
check("under the limit a call that needs a model goes through to its route", res.status !== 403 && !res.signUp, `status ${res.status}`);
check("no ask on a call that went through", (await ask(page).count()) === 0);
await db.usageEvent.create({ data: { userId: made.id, provider: "anthropic", model: "claude-sonnet-5-6", feature: "assistant", costUsd: 1.01 } });
res = await call(page, "/api/derive", {});
check("past the spend limit the call is refused with the sign-up header", res.status === 403 && res.signUp === "1" && res.json?.code === "signUp");
await ask(page).waitFor({ timeout: 5_000 }).catch(() => {});
check("the ask reads Sign up to continue", (await ask(page).getByText("Sign up to continue").count()) === 1);
await page.screenshot({ path: `${OUT}/6-ask-at-the-limit.png` });
await page.keyboard.press("Escape");
await ask(page).waitFor({ state: "detached" });
res = await call(page, `/api/notes`, {});
check("past the limit a write that needs no model is not refused", res.status !== 403);
const adds = [];
for (let i = 0; i < 3; i++) adds.push(await call(page, "/api/documents", {}));
check("two adds go through to the route, the third is refused (VIRTUAL_ADDS=2)", adds[0].status !== 403 && adds[1].status !== 403 && adds[2].status === 403 && adds[2].signUp === "1", adds.map((a) => a.status).join(" "));
await page.keyboard.press("Escape");
res = await call(page, `/api/notebooks/${projectId}/collaborators`, { email: "friend@example.com", role: "viewer" });
check("Share asks for sign-up", res.status === 403 && res.signUp === "1");
check("no collaborator row was made", (await db.notebookCollaborator.count({ where: { notebookId: projectId } })) === 0);

// ── Settings: Sign up, and Sign out asks first ──────────────────────────────
await page.goto(`${BASE}/settings`, { waitUntil: "networkidle", timeout: 120_000 });
check("Settings shows Sign up in place of the email", (await page.getByRole("link", { name: "Sign up", exact: true }).count()) === 1 && !(await page.locator("body").innerText()).includes("@virtual.unitos"));
await page.getByRole("link", { name: "Sign out", exact: true }).click();
await ask(page).waitFor({ timeout: 5_000 }).catch(() => {});
check("Sign out opens the ask, with Sign out as its second button", (await ask(page).getByRole("button", { name: "Sign out" }).count()) === 1 && new URL(page.url()).pathname === "/settings");
await page.screenshot({ path: `${OUT}/7-sign-out-asks.png` });

// ── Sign up: the same account keeps everything ──────────────────────────────
await ask(page).getByRole("link", { name: "Sign up", exact: true }).click();
await page.waitForURL(/\/signin\?mode=sign/);
await page.waitForLoadState("networkidle");
check("a virtual account sees the sign-in card, with no Start and no beta notice", (await card(page).locator('input[type="email"]').count()) === 1 && (await card(page).getByRole("button", { name: "Start", exact: true }).count()) === 0 && (await page.locator('[role="dialog"]').count()) === 0);
await page.screenshot({ path: `${OUT}/8-sign-up-card.png` });
await card(page).locator('input[type="email"]').fill(fresh);
await card(page).getByRole("button", { name: "Continue" }).click();
await page.waitForURL(/mode=up/);
await card(page).getByRole("button", { name: /Start now/ }).click();
await page.waitForURL(/sent=/);
const links = [...readFileSync(LOG, "utf8").matchAll(/http:\/\/localhost:\d+\/api\/auth\/email\/confirm\?token=[0-9a-f]{64}/g)];
await page.goto(links.at(-1)[0].replace(/http:\/\/localhost:\d+/, BASE), { waitUntil: "networkidle", timeout: 120_000 });
check("the confirmation link opens the dashboard", new URL(page.url()).pathname === "/");
const after = await sessionUser(context);
check("sign-up kept the same account", after.user?.id === made.id && after.user.email === fresh && after.user.virtual === false, `${after.user?.id} ${after.user?.email}`);
check("the session is an account's session now", !after.token.startsWith("v.") && (await db.session.count({ where: { token } })) === 0);
check("the project is still the account's", (await db.notebook.findUnique({ where: { id: projectId } }))?.userId === made.id && (await page.getByText("My first project").count()) > 0);
check("the header shows the email, and no Sign up", (await page.getByText(fresh).count()) > 0 && (await page.getByRole("link", { name: "Sign up", exact: true }).count()) === 0);
await page.waitForTimeout(600);
check("no ask for an account", (await ask(page).count()) === 0);
res = await call(page, "/api/derive", {});
check("an account's calls are not limited", res.status !== 403 && !res.signUp);
await page.screenshot({ path: `${OUT}/9-signed-up-dashboard.png` });
await context.close();

// ── Sign in to an account that exists: the work moves there ─────────────────
const second = await browser.newContext(desktop);
page = await start(second, "second browser");
const guest = (await sessionUser(second)).user;
const theirs = (await call(page, "/api/notebooks", { title: "Made before sign-in" })).json;
const sectionId = (await db.section.findFirst({ where: { notebookId: theirs.id } })).id;
const note = await db.note.create({ data: { sectionId, content: "A note the guest wrote", createdById: guest.id, order: 0 } });
await page.goto(`${BASE}/signin?mode=sign`, { waitUntil: "networkidle" });
await card(page).locator('input[type="email"]').fill(withPassword);
await card(page).getByRole("button", { name: "Continue" }).click();
await page.waitForURL(/mode=in/);
await card(page).locator('input[type="password"]').fill("correct horse");
await card(page).getByRole("button", { name: "Sign in" }).click();
await page.waitForURL(`${BASE}/`, { timeout: 120_000 });
await page.waitForLoadState("networkidle");
const signedIn = (await sessionUser(second)).user;
check("the sign-in lands in the account that exists", signedIn?.id === existing.id);
check("the project moved to that account", (await db.notebook.findUnique({ where: { id: theirs.id } }))?.userId === existing.id && (await page.getByText("Made before sign-in").count()) > 0);
check("the note carries that account's name", (await db.note.findUnique({ where: { id: note.id } }))?.createdById === existing.id);
check("the virtual account's row is kept, with no session", (await db.user.count({ where: { id: guest.id } })) === 1 && (await db.session.count({ where: { userId: guest.id } })) === 0);
await second.close();

// ── The limit on new virtual accounts per address ───────────────────────────
// Two were made above (desktop, second browser); two more make four.
for (const name of ["third account", "fourth account"]) {
  const more = await browser.newContext(desktop);
  await start(more, name);
  await more.close();
}
const fifth = await browser.newContext(desktop);
page = await open(fifth);
await card(page).getByRole("button", { name: "Start", exact: true }).click();
await page.waitForURL(/\/signin\?mode=sign/, { timeout: 120_000 }).catch(() => {});
check("past the limit per address, Start opens the sign-in card (VIRTUAL_PER_IP_DAY=4)", /mode=sign/.test(page.url()) && (await fifth.cookies()).every((c) => c.name !== "dissect-session"), page.url());
await fifth.close();

await browser.close();
await db.$disconnect();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
