// A document's own colors in dark mode (SPEC.md §12). A document stores the
// colors its file or its writer gave it: a run's color, a highlight, a
// cell's background. They were picked for a white page. Dark mode draws the
// page dark, so each color draws through one of two marks in the inline
// style, read by globals.css:
//   --tc-dark: the color the words take on the dark page: the ink for
//     black, a lighter shade of the same hue for a dark color, the color
//     itself when it already reads.
//   --on-light: the element paints a light background, so everything in it
//     keeps the light theme's colors.
// Nothing stored changes: the marks are written where the color is drawn.

/** The dark page (globals.css --card under .dark) and the ink on it. */
const DARK_PAGE = "#221e1a";
const DARK_INK = "#f2e9dc";
/** The light theme's ink. */
const LIGHT_INK = "#201e1d";
/** The least contrast words keep on the dark page (WCAG AA). */
const READS = 4.5;

type Rgb = [number, number, number];

const NAMED: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  gray: "#808080",
  grey: "#808080",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  navy: "#000080",
  maroon: "#800000",
  purple: "#800080",
  teal: "#008080",
  olive: "#808000",
};

/** A CSS color as channels and alpha: #rgb, #rrggbb, #rrggbbaa, rgb(), rgba(),
    a common name, or one color mixed with transparent (the reader's
    highlight); null for anything else. */
export function parseColor(value: string): { rgb: Rgb; alpha: number } | null {
  const v = value.trim().toLowerCase();
  const named = NAMED[v];
  const hex = /^#([0-9a-f]{3,8})$/.exec(named ?? v)?.[1];
  if (hex && (hex.length === 3 || hex.length === 4)) {
    const c = [...hex].map((d) => parseInt(d + d, 16));
    return { rgb: [c[0], c[1], c[2]], alpha: c.length === 4 ? c[3] / 255 : 1 };
  }
  if (hex && (hex.length === 6 || hex.length === 8)) {
    const c = [0, 2, 4, 6].filter((at) => at < hex.length).map((at) => parseInt(hex.slice(at, at + 2), 16));
    return { rgb: [c[0], c[1], c[2]], alpha: c.length === 4 ? c[3] / 255 : 1 };
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (fn) {
    const alpha = fn[4] === undefined ? 1 : fn[4].endsWith("%") ? parseFloat(fn[4]) / 100 : Number(fn[4]);
    return { rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: Math.min(1, Math.max(0, alpha)) };
  }
  const mix = /^color-mix\(in srgb,\s*(#[0-9a-f]{3,8})\s+([\d.]+)%,\s*transparent\)$/.exec(v);
  if (mix) {
    const inner = parseColor(mix[1]);
    return inner ? { rgb: inner.rgb, alpha: (inner.alpha * Number(mix[2])) / 100 } : null;
  }
  return null;
}

const toHex = (c: Rgb) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => linear(v / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;

/** Black and near black: the page's ink, no color (lib/parse/pdf/look.ts). */
function isInk(c: Rgb): boolean {
  return Math.max(...c) <= 0x40 && Math.max(...c) - Math.min(...c) <= 0x20;
}

// OKLab (Björn Ottosson): lightness, and the two color axes.
function toOklab(c: Rgb): [number, number, number] {
  const [r, g, b] = c.map((v) => linear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** The sRGB channels of an OKLab color, each 0 to 1 when it is in gamut. */
function fromOklab(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** An OKLab color as sRGB, its chroma cut until it fits the gamut. */
function inGamut(L: number, a: number, b: number): Rgb {
  let lo = 0;
  let hi = 1;
  const fits = (k: number) => fromOklab(L, a * k, b * k).every((v) => v >= -0.0005 && v <= 1.0005);
  if (!fits(1)) {
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
  } else lo = 1;
  return fromOklab(L, a * lo, b * lo).map((v) => gamma(Math.min(1, Math.max(0, v))) * 255) as Rgb;
}

const cache = new Map<string, string>();

/** The color the words of `color` take on the dark page: the ink for black
    and near black, the color itself when it reads there, else a lighter
    shade of the same hue. A color that cannot be read is null: the words
    keep it. A see-through color is read as drawn over white. */
export function darkColor(color: string): string | null {
  const key = color.trim().toLowerCase();
  const known = cache.get(key);
  if (known !== undefined) return known;
  const parsed = parseColor(key);
  if (!parsed) return null;
  const c = parsed.rgb.map((v) => v * parsed.alpha + 255 * (1 - parsed.alpha)) as Rgb;
  const page = rgbOf(DARK_PAGE);
  let out: string;
  if (isInk(c)) out = DARK_INK;
  else if (contrast(c, page) >= READS) out = toHex(c);
  else {
    const [L, a, b] = toOklab(c);
    // The darker the color, the lighter its shade: black's neighbors land
    // next to the ink, a mid color a little above where it started.
    let lifted = Math.max(L, 0.93 - 0.35 * L);
    let rgb = inGamut(lifted, a, b);
    while (contrast(rgb, page) < READS && lifted < 0.99) {
      lifted += 0.02;
      rgb = inGamut(lifted, a, b);
    }
    out = toHex(rgb);
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}

/** Whether a background reads as light in dark mode: drawn over the dark
    page, the light theme's ink reads better on it than the dark theme's. */
export function isLightBackground(color: string): boolean {
  const parsed = parseColor(color);
  if (!parsed || parsed.alpha === 0) return false;
  const page = rgbOf(DARK_PAGE);
  const c = parsed.rgb.map((v, i) => v * parsed.alpha + page[i] * (1 - parsed.alpha)) as Rgb;
  return contrast(c, rgbOf(LIGHT_INK)) > contrast(c, rgbOf(DARK_INK));
}

/** The mark of a text color, to add to the inline style that sets it; ""
    when the color cannot be read. */
export function darkColorMark(color: string): string {
  const dark = darkColor(color);
  return dark ? `--tc-dark:${dark}` : "";
}

/** The mark of a light background, to add to the inline style that paints it. */
export const ON_LIGHT_MARK = "--on-light:1";

/** An inline style's text with the marks its colors need. */
export function themedStyle(style: string): string {
  if (style.includes("--tc-dark") || style.includes("--on-light")) return style;
  let color: string | null = null;
  let background: string | null = null;
  for (const part of style.split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const name = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).replace(/!important/i, "").trim();
    if (name === "color") color = value;
    else if (name === "background-color") background = value;
    // The shorthand's first word is its color when it names one.
    else if (name === "background") background = value.split(/\s+(?![^(]*\))/).find((word) => parseColor(word)) ?? background;
  }
  const marks = [color ? darkColorMark(color) : "", background && isLightBackground(background) ? ON_LIGHT_MARK : ""].filter(Boolean);
  if (marks.length === 0) return style;
  return `${style.replace(/;\s*$/, "")};${marks.join(";")}`;
}

const STYLE_ATTR = /(\sstyle=)(?:"([^"]*)"|'([^']*)')/gi;

/** A block's stored html with the marks its inline colors need. The html's
    text and tags stay as they are. */
export function themedHtml(html: string): string {
  if (!/color|background/i.test(html)) return html;
  return html.replace(STYLE_ATTR, (whole, lead: string, double: string | undefined, single: string | undefined) => {
    const style = (double ?? single ?? "").replace(/&quot;/g, '"');
    if (!/color|background/i.test(style)) return whole;
    const themed = themedStyle(style);
    return themed === style ? whole : `${lead}"${themed.replace(/"/g, "&quot;")}"`;
  });
}
