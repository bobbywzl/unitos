// Invitations (lib/invitations.ts). A share with a new collaborator sends
// one email with a link. Signed out, the link opens the sign-in page with
// the card lit; after the sign-up the project opens. Signed in, the link
// opens the project. Another account sees whose invitation it is. The admin
// page lists who invited whom.
// Sign-in must be on, and the server's log must be readable (EMAIL_ECHO):
//   SESSION_SECRET=x RESEND_API_KEY=x EMAIL_FROM=x@y.z EMAIL_ECHO=1 GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock \
//     npx next dev --webpack --port 3311 > /tmp/invite-dev.log 2>&1
//   QA_LOG=/tmp/invite-dev.log node scripts/qa/ui-invitation.mjs [outDir]
// DATABASE_URL must be set for the script. Use a database of its own: the
// first account adopts the local reader's data.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT ?? "playwright-core");

const OUT = process.argv[2] ?? "scripts/qa/out";
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const LOG = process.env.QA_LOG ?? "/tmp/invite-dev.log";
mkdirSync(OUT, { recursive: true });
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const db = new PrismaClient();
const run = randomBytes(3).toString("hex");
const host = new URL(BASE).hostname;
async function account(email, name) {
  const user = await db.user.create({ data: { email, name } });
  const token = randomBytes(16).toString("hex");
  await db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 86_400_000) } });
  const cookies = [
    { name: "dissect-session", value: token, domain: host, path: "/" },
    { name: "dissect-account", value: user.id, domain: host, path: "/" },
  ];
  return { user, cookies };
}
// The first account of an empty database adopts the local reader's data.
if ((await db.user.count()) === 0) await db.user.create({ data: { email: `first-${run}@example.com`, name: "First" } });
const owner = await account(`owner-${run}@example.com`, "Mia Chen");
const other = await account(`other-${run}@example.com`, "Other");
const project = await db.notebook.create({ data: { userId: owner.user.id, title: "Housing research" } });
const invited = `new-${run}@example.com`;

const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM ?? "/opt/pw-browsers/chromium", headless: true });
const context = (cookies = []) =>
  browser.newContext({ viewport: { width: 1440, height: 900 } }).then(async (c) => {
    if (cookies.length) await c.addCookies(cookies);
    return c;
  });
const card = (page) => page.locator(".si-paper:not([role=dialog] *)");

// 1. The owner shares the project: one invitation, one email.
const ownerCtx = await context(owner.cookies);
const share = await ownerCtx.request.post(`${BASE}/api/notebooks/${project.id}/collaborators`, {
  data: { email: invited, role: "editor" },
  headers: { origin: BASE },
});
check("share answers 201", share.status() === 201, String(share.status()));
let rows = await db.invitation.findMany({ where: { notebookId: project.id } });
check("one invitation row", rows.length === 1 && rows[0].email === invited && rows[0].invitedById === owner.user.id);
check("the email went out", Boolean(rows[0]?.emailedAt));
const link = `${BASE}/invite/${rows[0].token}`;
const log = () => readFileSync(LOG, "utf8");
check("the email holds the link", log().includes(`/invite/${rows[0].token}`));
check("the email says who and where", log().includes("Mia Chen invited you to Housing research"));
const again = await ownerCtx.request.post(`${BASE}/api/notebooks/${project.id}/collaborators`, {
  data: { email: invited, role: "viewer" },
  headers: { origin: BASE },
});
check("a role change sends no invitation", again.status() === 200 && (await db.invitation.count({ where: { notebookId: project.id } })) === 1);

// 2. Signed out: the sign-in page, the card lit.
const guestCtx = await context();
const guest = await guestCtx.newPage();
await guest.goto(link, { waitUntil: "networkidle", timeout: 120_000 });
check("signed out lands on the sign-in page", new URL(guest.url()).pathname === "/signin", guest.url());
await card(guest).waitFor({ timeout: 30_000 });
check("the card is lit", await card(guest).evaluate((el) => el.classList.contains("si-invited")));
check("the card says who invited", (await guest.locator("[data-invited]").innerText()) === "Mia Chen invited you to Housing research");
check("the card holds the invited email", (await card(guest).locator('input[name="email"]').inputValue()) === invited);
await guest.waitForTimeout(6000);
check("no beta notice over the card", (await guest.locator('[role="dialog"]').count()) === 0);
await guest.screenshot({ path: `${OUT}/1-signin-lit.png` });
await guest.emulateMedia({ colorScheme: "dark" });
await guest.screenshot({ path: `${OUT}/1-signin-lit-dark.png` });
await guest.emulateMedia({ colorScheme: "light" });
rows = await db.invitation.findMany({ where: { notebookId: project.id } });
check("the open is recorded", Boolean(rows[0].openedAt) && rows[0].opens === 1 && !rows[0].joinedAt);

// 3. The new account: Continue, Start now, the confirmation link, the project.
await card(guest).getByRole("button", { name: "Continue" }).click();
await guest.waitForURL(/mode=up/);
check("the sign-up box keeps the card lit", await card(guest).evaluate((el) => el.classList.contains("si-invited")));
await guest.screenshot({ path: `${OUT}/2-signup-lit.png` });
await card(guest).getByRole("button", { name: /Start now/ }).click();
await guest.waitForURL(/sent=/);
const confirm = [...log().matchAll(/https?:\/\/\S+\/api\/auth\/email\/confirm\?token=\S+/g)].pop()?.[0];
check("confirmation link in the log", Boolean(confirm));
await guest.goto(confirm.replace(/^https?:\/\/[^/]+/, BASE), { waitUntil: "domcontentloaded", timeout: 120_000 });
await guest.waitForURL(new RegExp(`/n/${project.id}`), { timeout: 120_000 }).catch(() => {});
check("after the sign-up the project opens", new URL(guest.url()).pathname === `/n/${project.id}`, guest.url());
await guest.waitForLoadState("networkidle").catch(() => {});
await guest.screenshot({ path: `${OUT}/3-project-after-signup.png` });
rows = await db.invitation.findMany({ where: { notebookId: project.id } });
check("the join is recorded as a new account", Boolean(rows[0].joinedAt) && rows[0].newAccount === true);
check("the invite cookie is gone", !(await guestCtx.cookies()).some((c) => c.name === "dissect-invite" && c.value));

// 4. Signed in: the link opens the project.
await guest.goto(link, { waitUntil: "domcontentloaded", timeout: 120_000 });
check("signed in, the link opens the project", new URL(guest.url()).pathname === `/n/${project.id}`, guest.url());

// 5. Another account: whose invitation it is, then Switch account.
const otherCtx = await context(other.cookies);
const stray = await otherCtx.newPage();
await stray.goto(link, { waitUntil: "networkidle", timeout: 120_000 });
check("another account lands on the invitation page", new URL(stray.url()).pathname === "/invite", stray.url());
check("the page names the invited email", (await stray.locator("h1").innerText()).includes(invited));
await stray.screenshot({ path: `${OUT}/4-other-account.png` });
await stray.getByRole("link", { name: "Switch account" }).click();
await stray.waitForURL(/\/signin/, { timeout: 120_000 });
await card(stray).waitFor({ timeout: 30_000 });
check("Switch account opens the lit card", await card(stray).evaluate((el) => el.classList.contains("si-invited")));

// 6. An account that exists and is signed out: sign-in, then the project.
const known = `known-${run}@example.com`;
const knownAccount = await account(known, "Known");
await ownerCtx.request.post(`${BASE}/api/notebooks/${project.id}/collaborators`, { data: { email: known, role: "viewer" }, headers: { origin: BASE } });
const knownRow = await db.invitation.findFirst({ where: { email: known } });
const knownCtx = await context();
const back = await knownCtx.newPage();
await back.goto(`${BASE}/invite/${knownRow.token}`, { waitUntil: "networkidle", timeout: 120_000 });
check("an existing account, signed out, lands on the lit card", await card(back).evaluate((el) => el.classList.contains("si-invited")));
await knownCtx.addCookies(knownAccount.cookies);
await back.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 120_000 });
await back.waitForURL(new RegExp(`/n/${project.id}`), { timeout: 120_000 }).catch(() => {});
check("after the sign-in the project opens", new URL(back.url()).pathname === `/n/${project.id}`, back.url());
const knownAfter = await db.invitation.findFirst({ where: { email: known } });
check("the join is recorded, not as a new account", Boolean(knownAfter.joinedAt) && knownAfter.newAccount === false);
await back.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 120_000 });
check("the dashboard opens again afterwards", new URL(back.url()).pathname === "/", back.url());

// 7. A link that names no invitation.
await back.goto(`${BASE}/invite/nothing`, { waitUntil: "domcontentloaded", timeout: 120_000 });
check("an unknown link opens the dashboard", new URL(back.url()).pathname === "/", back.url());

// 8. The admin's Invitations page.
const adminCtx = await context([{ name: "admin-auth", value: "true", domain: host, path: "/" }]);
const admin = await adminCtx.newPage();
await admin.goto(`${BASE}/admin/invitations`, { waitUntil: "networkidle", timeout: 120_000 });
const by = await admin.locator("#by").innerText();
check("the admin page counts the owner's invitations", by.includes(owner.user.email) && by.includes(invited) && by.includes(known));
const all = await admin.locator("#all").innerText();
check("the admin page marks the new account", all.includes("New account") && all.includes("Housing research"));
await admin.screenshot({ path: `${OUT}/5-admin-invitations.png`, fullPage: true });

await browser.close();
await db.$disconnect();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
