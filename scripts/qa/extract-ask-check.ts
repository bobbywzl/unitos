// The extract action of the sidebar assistant (SPEC.md §7): how the plan
// takes it out of the actions block. Run: npx tsx scripts/qa/extract-ask-check.ts
import { takeExtract } from "../../src/lib/assistant/extract-ask";

const results: string[] = [];
const check = (name: string, ok: boolean) => results.push(`${ok ? "PASS" : "FAIL"} ${name}`);
const where = { openDocumentId: "doc-a", attachedIds: new Set(["doc-a", "doc-b"]) };
const extract = { type: "extract", question: "What does it say about price?", scope: "document", description: "Run Extract." };
const comment = { type: "comment", blockId: "b1", quote: "q", comment: "c", description: "d" };

let taken = takeExtract([extract], where);
check("the open document's extraction names it", taken.extract?.scope === "document" && taken.extract.documentId === "doc-a");
check("the extract action leaves the actions", Array.isArray(taken.rest) && taken.rest.length === 0);

taken = takeExtract({ actions: [comment, { ...extract, scope: "project" }] }, where);
check("the project's extraction names no document", taken.extract?.scope === "project" && taken.extract.documentId === undefined);
check("the other actions stay", Array.isArray(taken.rest) && taken.rest.length === 1);

taken = takeExtract([extract], { openDocumentId: null, attachedIds: where.attachedIds });
check("no open document: the project's extraction", taken.extract?.scope === "project");

taken = takeExtract([{ ...extract, documentId: "doc-b" }], where);
check("a named document of the project is read", taken.extract?.documentId === "doc-b");

taken = takeExtract([{ ...extract, documentId: "doc-x" }], where);
check("a document outside the project is not", taken.extract?.documentId === "doc-a");

taken = takeExtract([{ type: "extract", question: " " }], where);
check("an extract action with no question is no ask", taken.extract === null);

taken = takeExtract([comment], where);
check("a plan with no extract action is as it was", taken.extract === null && Array.isArray(taken.rest) && taken.rest.length === 1);

taken = takeExtract(undefined, where);
check("an unreadable block has no ask", taken.extract === null && taken.rest === undefined);

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("FAIL"))) process.exit(1);
