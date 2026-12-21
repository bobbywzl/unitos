// A commutative diagram stays one figure (lib/parse/pdf/math/display.ts,
// joinDiagramRows): a page with three diagrams (xy-pic two rows, TikZ-cd two
// rows, TikZ-cd three rows) is typeset with pdflatex and parsed. Each diagram
// must read as one crop. Needs TeX Live with xy-pic and tikz-cd (the app
// never needs it). Prints PASS/FAIL.
//   npx tsx scripts/qa/pdf-diagram-rows.mts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePdf } from "@/lib/parse/pdf";

const TEX = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,amssymb,tikz-cd}
\usepackage[all]{xy}
\newcommand{\filler}{The most important concept in this proof is defining the action of $\eta$ on the identity morphism of $A$, $1_A$. Note that $f$ is general, as this diagram must commute for any of the morphisms between $A$ and $X$. }
\begin{document}
\filler\filler For a morphism $f\colon A\to X$ we have the following commutative diagram:
\[
\xymatrix{
h^A(A) \ar[r]^{\eta_A} \ar[d]_{h^A(f)} & F(A) \ar[d]^{F(f)} \\
h^A(X) \ar[r]^{\eta_X} & F(X)
}
\]
\filler\filler
\newpage
\filler With tikz-cd the same square reads as the following commutative diagram:
\[
\begin{tikzcd}
h^A(A) \arrow[r, "\eta_A"] \arrow[d, "h^A(f)"'] & F(A) \arrow[d, "F(f)"] \\
h^A(X) \arrow[r, "\eta_X"] & F(X)
\end{tikzcd}
\]
\filler A larger diagram with three rows:
\[
\begin{tikzcd}
A \arrow[r, "f"] \arrow[d, "\alpha"'] \arrow[dr, "h"] & B \arrow[d, "\beta"] \arrow[r, "g"] & C \arrow[d, "\gamma"] \\
A' \arrow[r, "f'"'] \arrow[d] & B' \arrow[r, "g'"'] \arrow[d] & C' \arrow[d] \\
A'' \arrow[r] & B'' \arrow[r] & C''
\end{tikzcd}
\]
\filler
\end{document}
`;
const dir = mkdtempSync(join(tmpdir(), "diagram-rows-"));
writeFileSync(join(dir, "d.tex"), TEX);
execFileSync("pdflatex", ["-interaction=batchmode", "d.tex"], { cwd: dir, stdio: "ignore" });
const { blocks } = await parsePdf(new Uint8Array(readFileSync(join(dir, "d.pdf"))));
const figures = blocks.filter((b) => b.type === "FIGURE");
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) process.exitCode = 1;
};
check("three diagrams read as three figures", figures.length === 3, figures.map((f) => f.text).join(" | "));
check("the xy-pic square holds both rows", /F\(A\).*F\(X\)/.test(figures[0]?.text ?? ""));
check("the TikZ-cd square holds both rows", /F\(A\).*F\(X\)/.test(figures[1]?.text ?? ""));
check("the three-row diagram holds every row", /C .*C′ .*C′′/.test(figures[2]?.text ?? ""), figures[2]?.text);
