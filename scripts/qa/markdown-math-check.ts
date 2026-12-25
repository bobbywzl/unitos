// Formulas in markdown (lib/markdown-math.ts): what is a formula, what is
// not, and the line each line of the result came from. Prints PASS/FAIL.
//   npx tsx scripts/qa/markdown-math-check.ts
import { mathOfCode, mathToCode } from "../../src/lib/markdown-math";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${ok || !detail ? "" : " — " + detail}`);
const formulas = (text: string) => (mathToCode(text).text.match(/umath:[di]:[^`]*/g) ?? []).map((m) => mathOfCode(m)?.tex);
const same = (name: string, text: string) => check(name, mathToCode(text).text === text, mathToCode(text).text);

same("two prices on a line stay prices", "It costs $5 and $10 today.");
same("a price range stays a price range", "range $5-$10 ok");
same("escaped brackets with no TeX stay", "\\[draft\\] note");
same("a fence keeps its dollars", "```bash\necho $HOME:$PATH$\n```");
same("an indented fence keeps its dollars", "- step\n  ```sh\n  a=$b$c\n  ```");
same("inline code keeps its dollars", "run `$x$` now");
check("$…$ in a sentence is a formula", formulas("Energy is $E = mc^2$ here.")[0] === "E = mc^2");
check("an escaped dollar opens no formula", formulas("escaped \\$5 and $x$").join() === "x");
check("\\(…\\) and \\[…\\] are formulas", formulas("\\(a_b\\) and \\[x^2\\]").join() === "a_b,x^2");
check("a bar in a formula stays out of the table", mathToCode("| a | $x|y$ |").text === "| a | `umath:i:x%7Cy` |");
const block = mathToCode("Sum:\n$$\n\\sum_{i=1}^n i\n$$\n- [ ] task");
check("$$…$$ over lines is one formula", formulas("Sum:\n$$\n\\sum_{i=1}^n i\n$$\n- [ ] task")[0] === "\\sum_{i=1}^n i");
check("a line after it keeps its line as written", block.lineOf?.[2] === 4, JSON.stringify(block.lineOf));
check("no formula, no line map", mathToCode("plain\ntext").lineOf === null);

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
