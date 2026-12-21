// A tab's refresh is answered by the tab's own build.
//
// After a deploy, the page data a refresh fetches comes from the newer
// build, and Next loads the whole page again when the data's build is not
// the tab's (lib/held-router.ts). The reader made a comment or ran an AI
// tool, the refresh that follows came, and the page loaded again under them
// (reader report, three times). Every merge is a deploy, so a tab the reader
// works in met this many times a day.
//
// Vercel keeps every deployment at an address of its own. So the tab names
// its build's address on a refresh (the header below), and the middleware of
// the build that answers fetches the page data from that address and passes
// it on. The data's build is the tab's, and the page changes in place.
//
// Only a refresh of the open page asks this. A move to another page takes
// the newer build's data, and the full page load that goes with it: the
// older build's page data names script files only the older build serves,
// and the tab holds those of the open page alone.
//
// When the older build does not answer with page data (the deployment is
// gone, or Vercel asks for a sign-in at its address), the newer build
// answers as before.

/** The address of the deployment this code came from: host, no scheme. */
export const BUILD_HOST = process.env.NEXT_PUBLIC_BUILD_HOST ?? "";

/** On a refresh's request: the address of the tab's build. */
export const BUILD_HOST_HEADER = "x-unitos-build-host";
/**
 * On a refresh's request: the headers that make it a request for page data,
 * as URL-encoded JSON. Next takes those headers off a request before the
 * middleware reads it, so the tab sends them a second time under this name
 * and the middleware puts them on the request it passes on.
 */
export const FLIGHT_HEADER = "x-unitos-flight";
export const FLIGHT_NAMES = ["rsc", "next-router-state-tree"] as const;
/** The query entry Next adds to a request for page data, and keeps from the middleware too. The server redirects a request for page data that lacks it. */
export const FLIGHT_QUERY = "_rsc";
/** On a request this build passes to another build: never passed on twice. */
export const PASSED_ON_HEADER = "x-unitos-passed-on";
/** On an answer another build gave. */
export const OWN_BUILD_HEADER = "x-unitos-own-build";
/** On the build route's answer when another build was asked and gave none: its status, or "error". */
export const OWN_BUILD_MISS_HEADER = "x-unitos-own-build-miss";

const VERCEL_HOST = /^[a-z0-9]+(?:-[a-z0-9]+)*\.vercel\.app$/;

/**
 * The origin to fetch from for a tab that names `asked` as its build's
 * address, or null when the address is not a build of this project.
 *
 * The request carries the reader's session, so the address is never taken on
 * its word. A deployment's address on Vercel is
 * `<project>-<id>-<team>.vercel.app`: `asked` must equal this build's own
 * address in every part but one. `allow` lists whole origins that pass as
 * they are (BUILD_HOST_ALLOW, for a run outside Vercel).
 */
export function ownBuildOrigin(own: string, asked: string, allow: string): string | null {
  if (!asked || asked === own) return null;
  for (const entry of allow.split(",")) {
    const origin = entry.trim().replace(/\/$/, "");
    if (!origin) continue;
    try {
      if (new URL(origin).host === asked) return origin;
    } catch {
      // Not an origin: skipped.
    }
  }
  if (!VERCEL_HOST.test(own) || !VERCEL_HOST.test(asked)) return null;
  const a = own.split("-");
  const b = asked.split("-");
  if (a.length !== b.length) return null;
  let differ = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differ++;
  return differ === 1 ? `https://${asked}` : null;
}

/** The page data headers a refresh carries under FLIGHT_HEADER, or null when it carries none. */
export function flightHeaders(value: string | null): Record<string, string> | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(value));
    if (!parsed || typeof parsed !== "object") return null;
    const out: Record<string, string> = {};
    for (const name of [...FLIGHT_NAMES, FLIGHT_QUERY]) {
      const v = (parsed as Record<string, unknown>)[name];
      if (typeof v === "string") out[name] = v;
    }
    return out.rsc === "1" ? out : null;
  } catch {
    return null;
  }
}

/**
 * Names the tab's build on every refresh of the open page: a GET for page
 * data (the `rsc` header), not a prefetch, at the address the tab shows.
 * The request is passed on untouched otherwise.
 */
export function refreshFromOwnBuild(): () => void {
  if (!BUILD_HOST) return () => undefined;
  const native = window.fetch;
  const named: typeof window.fetch = (input, init) => {
    try {
      if (isRefresh(input, init)) {
        const headers = new Headers(init?.headers);
        headers.set(BUILD_HOST_HEADER, BUILD_HOST);
        const flight: Record<string, string> = {};
        for (const name of FLIGHT_NAMES) {
          const value = headers.get(name);
          if (value !== null) flight[name] = value;
        }
        const query = new URL(String(input), window.location.href).searchParams.get(FLIGHT_QUERY);
        if (query !== null) flight[FLIGHT_QUERY] = query;
        headers.set(FLIGHT_HEADER, encodeURIComponent(JSON.stringify(flight)));
        return native(input, { ...init, headers });
      }
    } catch {
      // Sent as it came.
    }
    return native(input, init);
  };
  window.fetch = named;
  return () => {
    if (window.fetch === named) window.fetch = native;
  };
}

function isRefresh(input: RequestInfo | URL, init: RequestInit | undefined): boolean {
  if (input instanceof Request) return false;
  if (init?.method && init.method.toUpperCase() !== "GET") return false;
  const headers = new Headers(init?.headers);
  if (headers.get("rsc") !== "1") return false;
  if (headers.has("next-router-prefetch") || headers.has("next-router-segment-prefetch")) return false;
  const url = new URL(String(input), window.location.href);
  if (url.origin !== window.location.origin || url.pathname !== window.location.pathname) return false;
  const asked = new URLSearchParams(url.search);
  asked.delete("_rsc");
  asked.sort();
  const shown = new URLSearchParams(window.location.search);
  shown.sort();
  return asked.toString() === shown.toString();
}
