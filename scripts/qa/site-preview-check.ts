// The site preview's reading of a page's head (lib/site-preview.ts). Prints
// PASS/FAIL.
//   npx tsx scripts/qa/site-preview-check.ts
import { readSitePreview } from "../../src/lib/site-preview";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${ok || !detail ? "" : " — " + detail}`);

const full = readSitePreview(
  `<html><head><title>Fallback &amp; title</title>
  <meta property="og:site_name" content="IBM">
  <meta content="On-premises vs. cloud &#8211; what differs" property="og:title">
  <meta name="description" content="Plain   description.">
  <meta property='og:description' content='Open Graph description with &quot;quotes&quot;.'>
  <meta property="og:image" content="/img/card.png?a=1&amp;b=2">
  <meta name="author" content="Ada Writer">
  <meta property="article:published_time" content="2025-03-04T10:00:00Z">
  <link rel="mask-icon" href="/mask.svg"><link rel="apple-touch-icon" href="/touch.png"><link rel="shortcut icon" href="//cdn.ibm.com/fav.ico">
  </head><body><meta property="og:title" content="late"></body></html>`,
  "https://www.ibm.com/think/topics/on-premises-vs-cloud",
);
check("the host has no www.", full.host === "ibm.com", full.host);
check("the site's name is og:site_name", full.site === "IBM");
check("og:title wins over <title>, entities read", full.title === "On-premises vs. cloud – what differs", full.title ?? "");
check("og:description wins over description", full.description === 'Open Graph description with "quotes".', full.description ?? "");
check("the picture's address is absolute", full.image === "https://www.ibm.com/img/card.png?a=1&b=2", full.image ?? "");
check("the plain icon wins over the touch and the mask icon", full.icon === "https://cdn.ibm.com/fav.ico", full.icon ?? "");
check("the author and the date are read", full.author === "Ada Writer" && full.published === "2025-03-04T10:00:00.000Z");

const bare = readSitePreview("<html><head><title>\n  Only a title </title></head></html>", "http://example.org/a/b");
check("a page with a title only", bare.title === "Only a title" && bare.description === null && bare.site === null && bare.image === null);
check("no icon named: /favicon.ico over https", bare.icon === "https://example.org/favicon.ico", bare.icon ?? "");

const odd = readSitePreview(
  `<meta property="og:image" content="javascript:alert(1)"><meta name="date" content="not a date"><meta name="description" content="${"x".repeat(900)}"><meta property="article:author" content="https://facebook.com/someone">`,
  "https://example.org/",
);
check("a picture that is not a web address is dropped", odd.image === null);
check("a date that does not parse is dropped", odd.published === null);
check("a long description is cut", (odd.description?.length ?? 0) === 400 && odd.description!.endsWith("…"));
check("an author that is an address is dropped", odd.author === null, odd.author ?? "");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
