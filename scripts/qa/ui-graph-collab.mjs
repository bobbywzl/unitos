// Collaboration in the graph (SPEC.md §13), in a real browser with three
// accounts: a collaborator's link, moved node, Arrange, and edited link show
// in another account's open graph with no reload; a curve and a row carry
// the collaborator's mark for a link changed while the account was away;
// the history keeps a link edit and an arranged graph; a viewer's move
// stays in the viewer's browser.
//   node scripts/qa/seed-graph-collab.mjs
//   node scripts/qa/ui-graph-collab.mjs <outDir>
// The app runs on :3311 with sign-in on.
import { chromium } from "playwright-core";
const [OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const NB = "qa-gc-project";
let failed = 0;
const check = (n, ok, d = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`); if (!ok) failed++; };
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
async function open(who, theme = "light") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: "dissect-session", value: `qa-gc-${who}-session`, url: BASE }]);
  await context.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const page = await context.newPage();
  await page.goto(`${BASE}/n/${NB}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.locator('[data-track="graph"]').first().click();
  await page.locator(".react-flow__node").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  return page;
}
const place = (page, id) =>
  page.locator(`.react-flow__node[data-id="${id}"]`).evaluate((el) => {
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform);
    return m ? { x: Math.round(Number(m[1])), y: Math.round(Number(m[2])) } : null;
  });
const edges = (page) => page.locator("[data-graph-edge]").evaluateAll((els) => els.map((e) => e.getAttribute("data-graph-edge")));
const until = async (fn, ms = 25000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
};
const D = (i) => `qa-gc-doc-${i}`;

// ── Places kept in a browser before any shape was shared still stand.
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: "dissect-session", value: "qa-gc-sam-session", url: BASE }]);
  await context.addInitScript((nb) => {
    const places = Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`qa-gc-doc-${i}`, { x: 40 + i * 300, y: i % 2 ? 260 : 20 }]));
    localStorage.setItem(`unitos-graph-places:${nb}`, JSON.stringify(places));
  }, NB);
  const page = await context.newPage();
  await page.goto(`${BASE}/n/${NB}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.locator('[data-track="graph"]').first().click();
  await page.locator(".react-flow__node").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const p = await place(page, D(3));
  check("with no shared shape, a browser's own places stand", p && p.x === 940 && p.y === 260, JSON.stringify(p));
  await context.close();
}

// ── Away marks: Bobby comes back after two hours.
const bobby = await open("bobby");
const badges = await bobby.locator("[data-graph-away]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-graph-away"), e.getAttribute("aria-label")]));
check("curves Linda changed while Bobby was away carry her badge", badges.length === 3 && badges.every(([, name]) => name === "Linda"), JSON.stringify(badges));
check("a curve nobody changed carries none", !badges.some(([id]) => id === `${D(2)}|${D(3)}` || id === `${D(3)}|${D(4)}`));
await bobby.screenshot({ path: `${OUT}/1-away-badges.png` });
await bobby.locator(`[data-graph-edge="${D(0)}|${D(1)}"] .react-flow__edge-interaction`).click({ force: true });
const panel = bobby.locator("[data-link-panel]");
await panel.waitFor({ timeout: 10000 });
await bobby.waitForTimeout(600);
const bars = await panel.locator("[data-away-link]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-away-link"), e.getAttribute("data-tip"), getComputedStyle(e).backgroundColor]));
check("the row of Linda's link carries a bar in her color, Bobby's row none", bars.length === 1 && bars[0][0] === "qa-gc-l4" && bars[0][1] === "Linda" && bars[0][2] === "rgb(59, 125, 216)", JSON.stringify(bars));
await bobby.screenshot({ path: `${OUT}/2-away-row-bar.png` });
await bobby.locator(".react-flow__pane").click({ position: { x: 30, y: 300 } });

// ── A moved node: Linda drags, Bobby's open graph follows.
const linda = await open("linda");
check("Linda sees no mark for her own links", (await linda.locator("[data-graph-away]").count()) === 0);
const before = await place(bobby, D(5));
const node = linda.locator(`.react-flow__node[data-id="${D(5)}"]`);
const box = await node.boundingBox();
await linda.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await linda.mouse.down();
await linda.mouse.move(box.x + box.width / 2 + 140, box.y + box.height / 2 - 90, { steps: 12 });
await linda.mouse.up();
const lindaAt = await place(linda, D(5));
const followed = await until(async () => {
  const p = await place(bobby, D(5));
  return p && Math.abs(p.x - lindaAt.x) <= 1 && Math.abs(p.y - lindaAt.y) <= 1 ? p : null;
});
check("Bobby's graph moves the node to where Linda put it, no reload", Boolean(followed), `${JSON.stringify(before)} → ${JSON.stringify(await place(bobby, D(5)))}, Linda ${JSON.stringify(lindaAt)}`);
const notice = bobby.locator("[data-graph-arranged-by]");
check("a notice names Linda", (await notice.count()) === 1 && /Linda arranged/.test((await notice.textContent()) ?? ""), (await notice.textContent().catch(() => "")) ?? "");
await bobby.screenshot({ path: `${OUT}/3-moved-by-linda.png` });
check("Linda sees no notice for her own move", (await linda.locator("[data-graph-arranged-by]").count()) === 0);
const others = await Promise.all([0, 1, 2, 3, 4].map(async (i) => JSON.stringify(await place(bobby, D(i))) === JSON.stringify(await place(linda, D(i)))));
check("every other node stands at the same place in both graphs", others.every(Boolean));

// ── Arrange: Bobby presses it, Linda's graph slides back to the grid.
await bobby.locator('[data-track="graph-arrange"]').click();
await bobby.waitForTimeout(1200);
const grid = await place(bobby, D(5));
const back = await until(async () => {
  const p = await place(linda, D(5));
  return p && Math.abs(p.x - grid.x) <= 1 && Math.abs(p.y - grid.y) <= 1 ? p : null;
});
check("Linda's graph slides back to the grid after Bobby's Arrange", Boolean(back), `${JSON.stringify(await place(linda, D(5)))} vs ${JSON.stringify(grid)}`);
check("Linda's notice names Bobby", /Bobby arranged/.test((await linda.locator("[data-graph-arranged-by]").textContent().catch(() => "")) ?? ""));
check("Arrange is gone in Linda's graph", (await linda.locator('[data-track="graph-arrange"]').count()) === 0);
await linda.screenshot({ path: `${OUT}/4-arranged-by-bobby.png` });

// ── Undo: Bobby takes his Arrange back, Linda's graph follows.
await bobby.locator("[data-graph-undo] button").first().click().catch(() => {});
const undone = await until(async () => {
  const p = await place(linda, D(5));
  return p && Math.abs(p.x - lindaAt.x) <= 1 && Math.abs(p.y - lindaAt.y) <= 1 ? p : null;
});
check("Bobby's Undo of Arrange reaches Linda's graph", Boolean(undone), JSON.stringify(await place(linda, D(5))));

// ── A link: Linda makes one, Bobby's graph draws it with the caret in the empty box.
await bobby.locator("textarea[data-refresh-when-empty]").first().click();
const had = (await edges(bobby)).length;
const made = await linda.evaluate(async ([from, to]) => {
  const res = await fetch("/api/links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fromDocumentId: from, toDocumentId: to, reason: "Auctions in the record" }) });
  return { status: res.status, id: (await res.json()).id };
}, [D(2), D(5)]);
check("Linda's link is made", made.status === 201, String(made.status));
const drew = await until(async () => ((await edges(bobby)).includes(`${D(2)}|${D(5)}`) ? true : null));
check("Bobby's graph draws Linda's new curve, no reload, caret in the empty box", Boolean(drew), `${had} → ${(await edges(bobby)).length}`);
check("a link made while Bobby is here carries no badge", (await bobby.locator(`[data-graph-away="${D(2)}|${D(5)}"]`).count()) === 0);
await bobby.screenshot({ path: `${OUT}/5-new-link-live.png` });

// ── An edited link: Linda changes the description, Bobby's open panel shows it.
await bobby.locator(`[data-graph-edge="${D(2)}|${D(5)}"] .react-flow__edge-interaction`).click({ force: true });
await panel.waitFor({ timeout: 10000 });
const patched = await linda.evaluate(async (id) => (await fetch(`/api/links/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Auction evidence at trial" }) })).status, made.id);
check("Linda's edit is saved", patched === 200, String(patched));
const shown = await until(async () => (/Auction evidence at trial/.test((await panel.textContent()) ?? "") ? true : null));
check("Bobby's open links panel shows the new description, no reload", Boolean(shown));
await bobby.screenshot({ path: `${OUT}/6-edited-link-live.png` });

// ── History: the link edit and the arranged graph.
await bobby.keyboard.press("Escape");
await bobby.keyboard.press("Escape");
await bobby.keyboard.press("Escape");
await bobby.waitForTimeout(600);
// Full reading (SPEC.md §6) keeps the bars away: the pointer at the window's top edge brings them.
await bobby.mouse.move(700, 4);
await bobby.waitForTimeout(600);
await bobby.locator('[data-track="history"]').first().click();
await bobby.waitForTimeout(1500);
const history = (await bobby.locator("body").textContent()) ?? "";
check("History has the link's edit, with the old and the new description", /Auctions in the record/.test(history) && /Auction evidence at trial/.test(history));
check("History has the arranged graph", /Graph\s*Arranged/.test(history), (/Graph.{0,30}/.exec(history) ?? [""])[0]);
await bobby.screenshot({ path: `${OUT}/7-history.png` });

// ── A viewer: Sam's move stays in Sam's browser.
const sam = await open("sam");
const samNode = sam.locator(`.react-flow__node[data-id="${D(0)}"]`);
const sb = await samNode.boundingBox();
const puts = [];
sam.on("request", (r) => { if (r.url().includes("/graph-shape")) puts.push(r.method()); });
const lindaBefore = await place(linda, D(0));
await sam.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
await sam.mouse.down();
await sam.mouse.move(sb.x + sb.width / 2 + 120, sb.y + sb.height / 2 + 60, { steps: 10 });
await sam.mouse.up();
await sam.waitForTimeout(11000);
check("a viewer's move sends nothing", puts.length === 0, puts.join(","));
check("a viewer's move leaves Linda's graph as it was", JSON.stringify(await place(linda, D(0))) === JSON.stringify(lindaBefore));
const refused = await sam.evaluate(async (nb) => (await fetch(`/api/notebooks/${nb}/graph-shape`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ places: null, structure: null }) })).status, NB);
check("the route refuses a viewer", refused === 403, String(refused));

await browser.close();
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
