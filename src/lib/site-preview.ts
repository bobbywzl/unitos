import { decodePage } from "@/lib/parse/charset";
import { publicFetch } from "@/lib/public-url";

// The site preview (SPEC.md §6): what a web page says about itself in its
// head, read once per address for the card a hover on a web link shows
// (components/site-preview.tsx). No model runs. The page is read through
// publicFetch, so a link to this machine or a private network is refused.

export type SitePreview = {
  /** The address after redirects. */
  url: string;
  /** The host with no www. */
  host: string;
  /** The site's name: og:site_name, else null (the card shows the host). */
  site: string | null;
  title: string | null;
  description: string | null;
  /** The page's picture: og:image, absolute, https only. */
  image: string | null;
  /** The site's icon, absolute, https only. */
  icon: string | null;
  author: string | null;
  /** ISO date the page was published, when the page says. */
  published: string | null;
};

const TIMEOUT_MS = 6_000;
// The head holds every tag read here; a page's first 400 KB always has it.
const MAX_BYTES = 400 * 1024;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 400;

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36 Unitos/1.0",
  Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
  "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function clean(text: string | undefined, max: number): string | null {
  if (!text) return null;
  const flat = decodeEntities(text.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  if (!flat) return null;
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

function absolute(raw: string | undefined, base: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(decodeEntities(raw.trim()), base);
    // The reader's page is https: a plain http picture would not load.
    if (url.protocol === "http:") url.protocol = "https:";
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function isoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const time = Date.parse(raw.trim());
  if (!Number.isFinite(time)) return null;
  const year = new Date(time).getUTCFullYear();
  return year >= 1990 && year <= 2100 ? new Date(time).toISOString() : null;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** What a page's html says about the page. `url` is the page's address. */
export function readSitePreview(html: string, url: string): SitePreview {
  const meta = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attributes(tag);
    const key = (a.property ?? a.name ?? a.itemprop ?? "").toLowerCase();
    const value = a.content;
    if (key && value && !meta.has(key)) meta.set(key, value);
  }
  const first = (...keys: string[]) => {
    for (const key of keys) {
      const value = meta.get(key);
      if (value?.trim()) return value;
    }
    return undefined;
  };

  let icon: string | undefined;
  let iconRank = 0;
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attributes(tag);
    const rel = (a.rel ?? "").toLowerCase();
    if (!a.href || !/\bicon\b/.test(rel)) continue;
    // A plain icon first, then the touch icon; a mask icon is one color.
    const rank = rel.includes("mask") ? 0 : rel.includes("apple") ? 1 : 2;
    if (rank > iconRank) {
      icon = a.href;
      iconRank = rank;
    }
  }

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  return {
    url,
    host: hostOf(url),
    site: clean(first("og:site_name", "application-name", "al:ios:app_name"), 80),
    title: clean(first("og:title", "twitter:title") ?? titleTag, TITLE_MAX),
    description: clean(first("og:description", "twitter:description", "description"), DESCRIPTION_MAX),
    image: absolute(first("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"), url),
    icon: absolute(icon ?? "/favicon.ico", url),
    author: clean(first("author", "article:author", "parsely-author", "dc.creator", "citation_author"), 80)?.replace(/^https?:\/\/\S+$/, "") || null,
    published: isoDate(
      first("article:published_time", "og:article:published_time", "datepublished", "date", "parsely-pub-date", "dc.date", "citation_publication_date", "pubdate"),
    ),
  };
}

async function readHead(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    // Every tag read here stands in the head.
    if (/<\/head>|<body[\s>]/i.test(new TextDecoder("latin1").decode(value))) break;
  }
  await reader.cancel().catch(() => {});
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

async function fetchSitePreview(url: string): Promise<SitePreview | null> {
  try {
    const res = await publicFetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/html|xml/i.test(type)) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const bytes = await readHead(res.body as ReadableStream<Uint8Array> | null);
    const preview = readSitePreview(decodePage(bytes, type), url);
    return preview.title || preview.description ? preview : null;
  } catch {
    return null;
  }
}

// One read per address per server instance: an answer is kept a day, a
// failure ten minutes. The newest 500 addresses stay.
const KEEP_MS = 24 * 60 * 60 * 1000;
const KEEP_FAILED_MS = 10 * 60 * 1000;
const KEEP_MAX = 500;
const kept = new Map<string, { at: number; preview: Promise<SitePreview | null> }>();

/** The preview of a web address, or null when the page cannot be read. */
export function sitePreview(url: string): Promise<SitePreview | null> {
  const now = Date.now();
  const hit = kept.get(url);
  if (hit && now - hit.at < KEEP_MS) return hit.preview;
  const entry = { at: now, preview: fetchSitePreview(url) };
  kept.delete(url);
  kept.set(url, entry);
  void entry.preview.then((preview) => {
    if (!preview && kept.get(url) === entry) entry.at = now - KEEP_MS + KEEP_FAILED_MS;
  });
  while (kept.size > KEEP_MAX) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
  return entry.preview;
}
