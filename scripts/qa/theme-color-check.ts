// A document's own colors in dark mode (lib/theme-color.ts): black draws as
// the ink, a dark color as a lighter shade that reads on the dark page, a
// color that reads stays, and a light background is marked.
// Run: npx tsx --tsconfig tsconfig.json scripts/qa/theme-color-check.ts
import { darkColor, isLightBackground, parseColor, themedHtml, themedStyle } from "@/lib/theme-color";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${detail}`}`);
}

const PAGE = [0x22, 0x1e, 0x1a];
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const reads = (hex: string) => (lum(parseColor(hex)!.rgb) + 0.05) / (lum(PAGE) + 0.05);

for (const ink of ["#000000", "#000", "black", "rgb(0, 0, 0)", "#222222", "#333", "rgb(32, 33, 36)"]) check(`${ink} draws as the ink`, darkColor(ink) === "#f2e9dc", String(darkColor(ink)));
for (const light of ["#ffffff", "#cccccc", "#ffff00", "#8ab4f8"]) check(`${light} stays`, darkColor(light) === light, String(darkColor(light)));
// Every color of a 12 step cube reads on the dark page.
let low = "";
for (let r = 0; r <= 255; r += 23) for (let g = 0; g <= 255; g += 23) for (let b = 0; b <= 255; b += 23) {
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  const dark = darkColor(hex);
  if (!dark || reads(dark) < 4.5) low ||= `${hex} -> ${dark}`;
}
check("every color reads at 4.5:1 on the dark page", low === "", low);
check("a color that cannot be read is left", darkColor("var(--x)") === null && darkColor("inherit") === null);
check("a light background", isLightBackground("#ffff00") && isLightBackground("#d9d9d9") && isLightBackground("color-mix(in srgb, #ffff00 55%, transparent)"));
check("a dark background", !isLightBackground("#333333") && !isLightBackground("#20124d") && !isLightBackground("transparent"));
check("a color gets its mark", themedStyle("color:#1f2a44") === "color:#1f2a44;--tc-dark:#b8c7e9", themedStyle("color:#1f2a44"));
check("a light background gets its mark", themedStyle("background-color: #d9d9d9; padding: 2px") === "background-color: #d9d9d9; padding: 2px;--on-light:1");
check("a border's color is no text color", themedStyle("border-top:0.5pt solid #000000") === "border-top:0.5pt solid #000000");
check("a marked style stays", themedStyle(themedStyle("color:#000")) === themedStyle("color:#000"));
const html = '<table><tr><td style="background:#fff8e1;color:#3e2723">a &lt;b&gt;</td><td class="x">b</td></tr></table>';
const themed = themedHtml(html);
check("html: the marks land in the style", themed.includes('style="background:#fff8e1;color:#3e2723;--tc-dark:#f2e9dc;--on-light:1"'), themed);
check("html: the text and the tags stay", themed.replace(/;--tc-dark:[^;"]+|;--on-light:1/g, "") === html);
check("html without a color stays", themedHtml("<p>plain</p>") === "<p>plain</p>");

process.exit(failed ? 1 : 0);
