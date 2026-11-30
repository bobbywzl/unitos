// Cite tags come off an answer and the cited words stay, whole or in chunks
// cut anywhere (lib/cite-tags.ts).
// Run: npx tsx --tsconfig tsconfig.json scripts/qa/cite-tags-check.ts
import { CiteTagStream, stripCiteTags } from "@/lib/cite-tags";

let failed = 0;
function check(name: string, got: string, want: string) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got:  ${got}\n     want: ${want}`}`);
}

function streamed(text: string, size: number): string {
  const stream = new CiteTagStream();
  let out = "";
  for (let i = 0; i < text.length; i += size) out += stream.push(text.slice(i, i + size));
  return out + stream.end();
}

const answer =
  '- <cite index="1-1">In November 2014, Yahoo replaced Google.</cite> <cite index="1-1,2-3">Google had paid $300 million.</cite>\n' +
  '- Later, <cite index="2-1">Mozilla ended the deal</cite>, in 2017.';
const clean =
  "- In November 2014, Yahoo replaced Google. Google had paid $300 million.\n- Later, Mozilla ended the deal, in 2017.";

check("whole", stripCiteTags(answer), clean);
for (const size of [1, 2, 3, 5, 7, 11, 40]) check(`chunks of ${size}`, streamed(answer, size), clean);
check("json", stripCiteTags('{"a":"<cite index=\\"1-1\\">words</cite>"}'), '{"a":"words"}');
for (const size of [1, 4]) check(`json, chunks of ${size}`, streamed('{"a":"<cite index=\\"1-1\\">words</cite>"}', size), '{"a":"words"}');
check("a cite tag of the text stays", stripCiteTags("HTML has <cite>Title</cite> and a < b."), "HTML has <cite>Title</cite> and a < b.");
check("the same in chunks", streamed("HTML has <cite>Title</cite> and a < b, <code>x</code>.", 1), "HTML has <cite>Title</cite> and a < b, <code>x</code>.");
check("a text that ends in a cut tag", streamed('ends <cite index="1', 3), 'ends <cite index="1');
check("nothing to drop", stripCiteTags("plain **words** [block b1]"), "plain **words** [block b1]");

process.exit(failed ? 1 : 0);
