// Link search (SPEC.md §22): the matching, with no browser.
//   npx tsx scripts/qa/link-search-check.ts
import { linkSearchWords, searchLinks } from "../../src/lib/graph/link-search";
import type { GraphEdge, GraphEdgeLink } from "../../src/lib/types";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}
const link = (id: string, over: Partial<GraphEdgeLink>): GraphEdgeLink => ({
  id,
  fromDocumentId: "a",
  fromTitle: "Alpha report",
  toDocumentId: "b",
  toTitle: "Beta memo",
  quotedText: "",
  toQuotedText: null,
  fromBlockText: "The whole block names zebra here.",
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
});
const links = [
  link("rec", { reason: "Capital spending rises", recommended: true }),
  link("desc", { reason: "Capital spending, a year apart", quotedText: "Costs grew" }),
  link("quote", { quotedText: "Revenue grew 20%", toQuotedText: "Margins fell on capital outlay" }),
  link("title", { title: "Shared view on hiring" }),
  link("note", { quotedText: "x", fromNotes: [{ id: "n", kind: "note", color: null, text: "My thought on pricing power", linked: true }] }),
];
const edges: GraphEdge[] = [{ a: "a", b: "b", accepted: 4, recommended: 1, links } as GraphEdge];
const ids = (q: string) => searchLinks(edges, linkSearchWords(q)).map((h) => h.link.id).join(",");

check("no words, no rows", ids("  ") === "");
check("a description matches, the links before the recommended links", ids("capital spending") === "desc,rec", ids("capital spending"));
check("the case is ignored", ids("CAPITAL") === "desc,quote,rec", ids("CAPITAL"));
check("a quote at the from end matches", ids("revenue") === "quote");
check("a quote at the to end matches", ids("margins") === "quote");
check("a link title matches", ids("hiring") === "title");
check("a note at an end matches", ids("pricing") === "note");
check("words in two fields of one link match", ids("year costs") === "desc", ids("year costs"));
check("every word must be in the link", ids("capital hiring") === "");
check("a document's text is not searched", ids("zebra") === "");
check("a document's title is not searched", ids("alpha") === "");
const hit = searchLinks(edges, linkSearchWords("margins"))[0];
check("the row shows the field that holds the word", hit.snippet === "Margins fell on capital outlay", hit.snippet);
process.exit(failed ? 1 : 0);
