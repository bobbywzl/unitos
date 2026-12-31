// The split plan of a PDF on disk (SPEC.md §15): the slices the upload box
// would propose. Run: npx tsx scripts/qa/pdf-split-plan.mts file.pdf [more.pdf]
import "@/lib/pdf-runtime";
import { readFileSync } from "node:fs";
import { readSplitFacts } from "@/lib/parse/pdf-split-facts";
import { splitPlan } from "@/lib/pdf-split";

async function main() {
  for (const path of process.argv.slice(2)) {
    const started = Date.now();
    const { pages, outline } = await readSplitFacts(new Uint8Array(readFileSync(path)));
    const plan = splitPlan(pages, outline);
    console.log(`${path}: ${plan.pageCount} pages, ${plan.slices.length} slice(s), ${Date.now() - started} ms`);
    if (plan.slices.length > 1) for (const slice of plan.slices) console.log(`  ${slice.from}–${slice.to}  ${slice.kind}  ${slice.title}`);
  }
}
void main();
