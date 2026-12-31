// The links panel's groups (lib/graph/link-parts.ts): run with
//   npx tsx scripts/qa/link-parts-check.ts
import { groupByDocument, linkPlace, partAt } from "../../src/lib/graph/link-parts";
import type { GraphEdge, GraphEdgeLink } from "../../src/lib/types";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

const parts = [
  { title: "One", order: 3 },
  { title: "Two", order: 9 },
];
check("before the first part", partAt(parts, 1), null);
check("at a part's start", partAt(parts, 3), parts[0]);
check("inside the last part", partAt(parts, 40), parts[1]);
check("no parts", partAt([], 4), null);

function link(id: string, over: Partial<GraphEdgeLink>): GraphEdgeLink {
  return {
    id,
    fromDocumentId: "a",
    fromTitle: "A",
    toDocumentId: "b",
    toTitle: "B",
    quotedText: "q",
    toQuotedText: "t",
    fromBlockText: null,
    toBlockText: null,
    fromWhole: false,
    fromNotes: [],
    toNotes: [],
    fromPart: null,
    toPart: null,
    reason: null,
    title: null,
    recommended: false,
    ai: false,
    replies: [],
    ...over,
  };
}
const edge = (a: string, b: string, links: GraphEdgeLink[]): GraphEdge => ({ a, b, accepted: links.length, ai: 0, recommended: 0, links });
const edges = [
  edge("a", "b", [
    link("1", { fromPart: parts[1] }),
    link("2", { fromPart: parts[0] }),
    link("3", { fromWhole: true }),
    link("4", {}),
    // To this document: the part of the to end.
    link("5", { fromDocumentId: "b", toDocumentId: "a", fromPart: { title: "Other", order: 1 }, toPart: parts[1] }),
    link("6", { fromDocumentId: "b", toDocumentId: "a", toQuotedText: null }),
  ]),
  edge("a", "c", [link("7", { toDocumentId: "c", fromPart: parts[1] }), link("8", { toDocumentId: "c", fromPart: parts[1] })]),
  edge("a", "a", [link("9", { toDocumentId: "a", fromPart: parts[0], toPart: parts[1] })]),
  edge("b", "c", [link("10", { fromDocumentId: "b", toDocumentId: "c" })]),
];
check(
  "by document, most links first, each in reading order",
  groupByDocument("a", edges).map((d) => `${d.otherId}:${d.links.map((l) => l.id).join(",")}`),
  ["b:3,6,4,2,1,5", "c:7,8", "a:9"],
);
check(
  "the place of each end in this document",
  edges[0].links.map((l) => { const p = linkPlace("a", l); return `${l.id}:${p.kind}:${p.title ?? ""}`; }),
  ["1:part:Two", "2:part:One", "3:whole:", "4:start:", "5:part:Two", "6:whole:"],
);
check(
  "only the links that pass",
  groupByDocument("a", edges, (l) => l.id === "7" || l.id === "9").map((d) => `${d.otherId}:${d.links.map((l) => l.id).join(",")}`),
  ["c:7", "a:9"],
);
check("a document with no links", groupByDocument("z", edges), []);
process.exit(failed ? 1 : 0);
