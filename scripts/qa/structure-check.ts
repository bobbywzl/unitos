// The graph's structure (SPEC.md §13, §22): the rules that read a command,
// and the layouts. No model, no browser.
//   npx tsx scripts/qa/structure-check.ts
import { ruleIntent } from "../../src/lib/graph/intent";
import { TILE_HEIGHT, TILE_WIDTH } from "../../src/lib/graph/layout";
import { groupsLayout, linkGroups, normalizeGroups, parseStructure, treeLayout } from "../../src/lib/graph/structure";
import { ruleStructure } from "../../src/lib/graph/structure-command";
import type { GraphEdge, GraphNode } from "../../src/lib/types";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

// ── The rules ────────────────────────────────────────────────────────────
const plain: [string, string][] = [
  ["show this as a tree", "tree"],
  ["Tree", "tree"],
  ["tree map", "tree"],
  ["cloud map", "groups"],
  ["group these", "groups"],
  ["Put the documents into clusters", "groups"],
  ["back to the grid", "grid"],
  ["显示为树", "tree"],
  ["把文档分组", "groups"],
];
for (const [text, kind] of plain) {
  const rule = ruleStructure(text);
  check(`"${text}" is a plain ${kind}`, rule?.kind === kind && rule.plain === true, JSON.stringify(rule));
}
const model: [string, string | null][] = [
  ["group by topic", "groups"],
  ["a tree from the DD Notes", "tree"],
  ["cluster the 2016 calls apart from the rest", "groups"],
  ["rearrange so the market report is in the middle", null],
  ["cloud revenue points", "groups"],
];
for (const [text, kind] of model) {
  const rule = ruleStructure(text);
  check(`"${text}" goes to the model`, rule !== null && rule.plain === false && rule.kind === kind, JSON.stringify(rule));
}
for (const text of [
  "What do they say about cloud costs?",
  "Extract the points on cloud revenue",
  "Link the passages in each group",
  "Write a page that groups the claims by year",
  "Remove the weak links",
  "Where do these contradict each other",
  "mobile search",
]) {
  check(`"${text}" is not a structure command`, ruleStructure(text) === null, JSON.stringify(ruleStructure(text)));
}
check("a structure command is a Task", ruleIntent("show this as a tree").intent === "task" && ruleIntent("show this as a tree").sure);
check("a question on a tree is an Ask", ruleIntent("What is a decision tree?").intent === "ask");

// ── The layouts ──────────────────────────────────────────────────────────
const node = (id: string): GraphNode => ({ id, title: `Document ${id}`, hasVideo: false, generated: false });
const edge = (a: string, b: string, n = 1): GraphEdge =>
  ({ a, b, accepted: n, recommended: 0, links: Array.from({ length: n }, (_, i) => ({ id: `${a}${b}${i}` })) }) as unknown as GraphEdge;
const nodes = ["a", "b", "c", "d", "e", "f", "g", "h", "x", "y"].map(node);
const edges = [edge("a", "b", 3), edge("a", "c"), edge("b", "d"), edge("b", "e"), edge("c", "f"), edge("g", "h", 2)];

function noOverlap(places: Map<string, { x: number; y: number }>): boolean {
  const all = [...places.values()];
  return all.every((p, i) => all.every((q, j) => i === j || Math.abs(p.x - q.x) >= TILE_WIDTH || Math.abs(p.y - q.y) >= TILE_HEIGHT));
}

const tree = treeLayout(nodes, edges, null);
check("the tree places every node", tree.size === nodes.length);
check("no two nodes of the tree overlap", noOverlap(tree));
check("the most linked document is the root", tree.get("b")!.y === 0 && tree.get("a")!.y > 0);
check("a child stands under its parent's row", tree.get("c")!.y > tree.get("a")!.y && tree.get("f")!.y > tree.get("c")!.y);
check("a parent stands over its children", tree.get("b")!.x === (tree.get("a")!.x + tree.get("e")!.x) / 2);
check("documents no link joins to the root make their own tree", tree.get("g")!.y === 0 && tree.get("h")!.y > 0);
check("documents with no link stand under the trees", tree.get("x")!.y > tree.get("f")!.y && tree.get("y")!.y === tree.get("x")!.y);
const rooted = treeLayout(nodes, edges, "d");
check("a named root is the top", rooted.get("d")!.y === 0 && rooted.get("b")!.y > 0 && rooted.get("a")!.y > rooted.get("b")!.y);
check("the tree is the same each time", JSON.stringify([...treeLayout(nodes, edges, null)]) === JSON.stringify([...tree]));

const made = linkGroups(nodes, edges);
check("the links make two groups", made.length === 2, JSON.stringify(made));
check("a group holds the documents its links join", made[0].ids.length === 6 && made[1].ids.sort().join("") === "gh");
check("a group is named by its most linked document", made[0].name === "Document a" || made[0].name === "Document b", made[0].name);
check("documents with no link are in no group made by links", !made.some((g) => g.ids.includes("x")));

const groups = [
  { name: "One", ids: ["a", "b", "c", "zz"] },
  { name: "Two", ids: ["d", "e", "a"] },
  { name: "Empty", ids: [] },
];
const normal = normalizeGroups(nodes, groups);
check("a document is in its first group only", normal[1].ids.join("") === "de");
check("an id that is no node drops", normal[0].ids.join("") === "abc");
check("an empty group drops, the rest make a last group with no name", normal.length === 3 && normal[2].name === "" && normal[2].ids.length === 5);
const placed = groupsLayout(nodes, edges, groups, 1.6);
check("the groups place every node", placed.size === nodes.length);
check("no two nodes of the groups overlap", noOverlap(placed));
const box = (ids: string[]) => {
  const ps = ids.map((id) => placed.get(id)!);
  return { x0: Math.min(...ps.map((p) => p.x)), x1: Math.max(...ps.map((p) => p.x)) + TILE_WIDTH, y0: Math.min(...ps.map((p) => p.y)), y1: Math.max(...ps.map((p) => p.y)) + TILE_HEIGHT };
};
const one = box(normal[0].ids);
const two = box(normal[1].ids);
check("two groups do not share room", one.x1 < two.x0 || two.x1 < one.x0 || one.y1 < two.y0 || two.y1 < one.y0);

check("a stored structure reads back", JSON.stringify(parseStructure(JSON.parse(JSON.stringify({ kind: "groups", groups })))) === JSON.stringify({ kind: "groups", groups }));
check("a bad stored structure is none", parseStructure({ kind: "ring" }) === null && parseStructure("tree") === null);

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
