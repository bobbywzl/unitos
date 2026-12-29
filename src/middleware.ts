import { NextResponse, type NextRequest } from "next/server";
import { appShellOf, PHONE_PATH } from "@/lib/app-shell";
import { ACCOUNT_COOKIE, ACCOUNT_HEADER, INVITE_COOKIE, SESSION_COOKIE, SIGN_UP_HEADER, VIRTUAL_SESSION_PREFIX, VISITOR_COOKIE } from "@/lib/constants";
import { isLang, LANG_COOKIE, type Lang } from "@/lib/i18n/config";
import { virtualGate } from "@/lib/virtual-gate";
import { BUILD_HOST, BUILD_HOST_HEADER, FLIGHT_HEADER, FLIGHT_QUERY, flightHeaders, OWN_BUILD_HEADER, OWN_BUILD_MISS_HEADER, ownBuildOrigin, PASSED_ON_HEADER } from "@/lib/own-build";

// The three error bodies this gate can send, in both languages: the same
// words as common.unauthorized, common.signInToContinue, and
// common.accountChanged in lib/i18n/dict/common.ts. Copied here, not
// imported: the dictionary module carries every string of the app, and the
// edge bundle that runs on every request would carry all of it.
const GATE_STRINGS = {
  en: {
    unauthorized: "Unauthorized",
    signInToContinue: "Sign in to continue.",
    accountChanged: "This tab was open with a different account. Reload the page.",
    signUp: "Sign up to continue.",
    tryAgain: "Try again.",
  },
  zh: {
    unauthorized: "未授权",
    signInToContinue: "请登录后继续。",
    accountChanged: "此标签页原先属于其他账户。请刷新页面。",
    signUp: "请注册后继续。",
    tryAgain: "请重试。",
  },
} as const satisfies Record<Lang, Record<string, string>>;

// The request cookie picks the language for the error bodies this gate can send.
function requestLang(request: NextRequest): Lang {
  const value = request.cookies.get(LANG_COOKIE)?.value;
  return isLang(value) ? value : "en";
}

function gateText(request: NextRequest, key: keyof (typeof GATE_STRINGS)["en"]): string {
  return GATE_STRINGS[requestLang(request)][key];
}

// Edge gate, two doors (Scalae pattern):
// 1. /admin has its own password cookie gate (lib/admin-auth), deliberately
//    decoupled from reader sign-in — an admin need not be a signed-in reader.
// 2. Everything else requires a session cookie when Google sign-in is
//    configured. A fast presence check only — real validation happens in
//    lib/auth (currentUser); this shapes the redirect UX. With sign-in off
//    (single-reader mode) everything passes through.
// The visitor cookie (the onboarding funnel, lib/funnel.ts): a random id on
// the first page a browser opens, one year, httpOnly. Every page response
// that lacks one sets one; API responses never do, so the id is the
// browser's, never a caller's.
const VISITOR_MAX_AGE = 365 * 24 * 60 * 60;

function withVisitor(request: NextRequest, response: NextResponse): NextResponse {
  const { pathname } = request.nextUrl;
  // Not on an API answer, and not on a file (the service worker).
  if (pathname.startsWith("/api/") || pathname.includes(".")) return response;
  if (request.cookies.get(VISITOR_COOKIE)?.value) return response;
  response.cookies.set(VISITOR_COOKIE, crypto.randomUUID(), {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: VISITOR_MAX_AGE,
  });
  return response;
}

export async function middleware(request: NextRequest) {
  const response = phoneStart(request) ?? gate(request);
  // The gate let the request through: a refresh from a tab of another build
  // is answered by that build.
  if (response.headers.get("x-middleware-next") === "1") {
    const refused = await virtualLimit(request);
    if (refused) return refused;
    const own = await fromOwnBuild(request);
    if (own instanceof Response) return own;
    // The build route says why the older build gave no answer: its status,
    // or "error" when the fetch failed.
    if (own && request.nextUrl.pathname === "/api/build") response.headers.set(OWN_BUILD_MISS_HEADER, own);
  }
  return withVisitor(request, response);
}

// A virtual account (lib/virtual.ts) has no email behind it, so its cost is
// limited: before a call that needs a model or adds a document goes through,
// the allowance route (Node, with the database) says whether the account is
// under its limits. Only a session whose token opens with the virtual prefix
// is asked about, so an account's calls pay nothing for this. Past a limit
// the call is refused with the sign-up header, and the sign-up ask opens
// (components/sign-up-ask.tsx). No answer from the route refuses too: the
// limit is what keeps the cost bounded.
const ALLOWANCE_WAIT_MS = 8_000;

async function virtualLimit(request: NextRequest): Promise<NextResponse | null> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token?.startsWith(VIRTUAL_SESSION_PREFIX)) return null;
  const kind = virtualGate(request.nextUrl.pathname, request.method);
  if (!kind) return null;
  let allowed: boolean | null = null;
  try {
    const res = await fetch(new URL(`/api/auth/allowance?kind=${kind}`, request.nextUrl.origin), {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(ALLOWANCE_WAIT_MS),
    });
    if (res.ok) allowed = ((await res.json()) as { allowed?: unknown }).allowed === true;
  } catch {
    allowed = null;
  }
  if (allowed) return null;
  if (allowed === null) return NextResponse.json({ error: gateText(request, "tryAgain") }, { status: 503 });
  return NextResponse.json(
    { error: gateText(request, "signUp"), code: "signUp" },
    { status: 403, headers: { [SIGN_UP_HEADER]: "1" } },
  );
}

// How long the tab's build has to start its answer. The middleware itself
// must start one within 25 s on Vercel.
const OWN_BUILD_WAIT_MS = 15_000;
const NOT_PASSED_ON = /^(host|connection|content-length|accept-encoding|x-forwarded-.*|x-vercel-.*|x-real-ip|forwarded)$/i;
const NOT_PASSED_BACK = /^(content-encoding|content-length|transfer-encoding|connection)$/i;

// A refresh from a tab an older build drew (lib/own-build.ts): the page data
// comes from the tab's build, at the deployment's own address, so the page
// changes in place. Null when this build answers: the request is not such a
// refresh. A string when the tab's build gave no page data: its status, or
// "error". /api/build is answered the
// same way, so one request with the header says whether this works on the
// live site.
async function fromOwnBuild(request: NextRequest): Promise<Response | string | null> {
  if (request.method !== "GET") return null;
  const asked = request.headers.get(BUILD_HOST_HEADER);
  if (!asked || request.headers.has(PASSED_ON_HEADER)) return null;
  const { pathname, search } = request.nextUrl;
  const probe = pathname === "/api/build";
  // Next keeps the page data headers from the middleware: the tab sent them
  // a second time (FLIGHT_HEADER).
  const flight = flightHeaders(request.headers.get(FLIGHT_HEADER));
  if (!probe && !flight) return null;
  const origin = ownBuildOrigin(BUILD_HOST, asked, process.env.BUILD_HOST_ALLOW ?? "");
  if (!origin) return null;

  const headers = new Headers();
  request.headers.forEach((value, name) => {
    if (!NOT_PASSED_ON.test(name)) headers.set(name, value);
  });
  headers.delete(FLIGHT_HEADER);
  const query = new URLSearchParams(search);
  if (!probe && flight) {
    for (const [name, value] of Object.entries(flight)) {
      if (name === FLIGHT_QUERY) query.set(FLIGHT_QUERY, value);
      else headers.set(name, value);
    }
  }
  const asks = query.toString();
  headers.set(PASSED_ON_HEADER, "1");
  // Vercel asks for a sign-in at a deployment's own address unless the
  // project's bypass secret comes with the request.
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    headers.set("x-vercel-protection-bypass", process.env.VERCEL_AUTOMATION_BYPASS_SECRET);
  }
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), OWN_BUILD_WAIT_MS);
  try {
    const res = await fetch(`${origin}${pathname}${asks ? `?${asks}` : ""}`, { headers, redirect: "manual", cache: "no-store", signal: wait.signal });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !res.body || !type.startsWith(probe ? "application/json" : "text/x-component")) {
      void res.body?.cancel().catch(() => undefined);
      return String(res.status);
    }
    const answer = new Headers();
    res.headers.forEach((value, name) => {
      if (!NOT_PASSED_BACK.test(name)) answer.append(name, value);
    });
    answer.set(OWN_BUILD_HEADER, "1");
    return new Response(res.body, { status: res.status, headers: answer });
  } catch {
    return "error";
  } finally {
    clearTimeout(timer);
  }
}

// The iPhone app (SPEC.md §33) opens on the phone page, not the dashboard:
// its start address, and where every sign-in ends, is "/". Only the app on
// an iPhone is sent there; a browser on a phone keeps the dashboard.
function phoneStart(request: NextRequest): NextResponse | null {
  if (request.nextUrl.pathname !== "/") return null;
  if (appShellOf(request.headers.get("user-agent"))?.device !== "iphone") return null;
  return NextResponse.redirect(new URL(PHONE_PATH, request.url));
}

function gate(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
    if (pathname === "/admin/login" || pathname.startsWith("/api/admin/auth")) {
      return NextResponse.next();
    }
    const adminAuth = request.cookies.get("admin-auth")?.value;
    if (adminAuth !== "true") {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          { error: gateText(request, "unauthorized") },
          { status: 401 },
        );
      }
      return NextResponse.redirect(new URL("/admin/login", request.url));
    }
    return NextResponse.next();
  }

  // Same switch as lib/auth authEnabled() — not imported, that module needs
  // node:crypto and this runs at the edge.
  const authOn = Boolean(
    process.env.SESSION_SECRET &&
      ((process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) ||
        (process.env.APPLE_CLIENT_ID &&
          process.env.APPLE_TEAM_ID &&
          process.env.APPLE_KEY_ID &&
          process.env.APPLE_PRIVATE_KEY) ||
        (process.env.RESEND_API_KEY && process.env.EMAIL_FROM)),
  );
  if (!authOn) return NextResponse.next();

  // Public doors: the sign-in page, the password reset page, the auth
  // callbacks, the cron endpoint, the two legal documents — those are
  // linked from Google's consent screen, so a signed-out reader must reach
  // them without hitting the gate — the plan page, the plans page, and the
  // confirmation page, which without an order shows nothing of an account
  // (SPEC.md §24; they 404 while billing is off), the Stripe webhook, which
  // has no session, and
  // the transcription job's next leg (SPEC.md §11): the app calling its own
  // transcribe route with no session and CRON_SECRET as the bearer. The
  // header only opens the door; the route refuses without the secret.
  // The offline page and the service worker (SPEC.md §17) hold no data:
  // the worker fetches both without a session. The funnel route takes the
  // sign-in page's step from a signed-out browser.
  if (
    pathname === "/signin" ||
    pathname === "/reset" ||
    pathname === "/offline" ||
    pathname === "/sw.js" ||
    // The app's universal-links file (SPEC.md §33): iOS fetches it with no
    // session. It names the app and two addresses and nothing of an account.
    pathname === "/.well-known/apple-app-site-association" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/billing" ||
    pathname === "/plans" ||
    pathname === "/billing/confirmed" ||
    pathname === "/api/stripe/webhook" ||
    // The bookmarklet's post (SPEC.md §15) comes from the site's origin, so
    // the session cookie (SameSite Lax) is not on it: the route stages the
    // page and redirects to /share, which asks for the session.
    (pathname === "/share/target" && request.method === "POST") ||
    pathname === "/api/funnel" ||
    // An invitation's link (lib/invitations.ts): signed out, it leads to the
    // sign-in page. It shows nothing of the project.
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/cron/") ||
    (pathname.startsWith("/api/documents/") &&
      pathname.endsWith("/transcribe") &&
      request.headers.get("x-transcribe-leg") === "1")
  ) {
    return NextResponse.next();
  }
  // A stale tab's API call: the page was rendered for one account (the header
  // api() sends) but the browser has since signed into another (the account
  // cookie). Refuse instead of writing as the wrong account; the tab's account
  // guard shows the notice. The code tells this refusal from a stale write's
  // 409: the offline queue keeps the write for its own account
  // (lib/offline/queue.ts).
  if (pathname.startsWith("/api/")) {
    const rendered = request.headers.get(ACCOUNT_HEADER);
    const account = request.cookies.get(ACCOUNT_COOKIE)?.value;
    if (rendered && account && rendered !== account) {
      return NextResponse.json(
        { error: gateText(request, "accountChanged"), code: "accountChanged" },
        { status: 409 },
      );
    }
  }
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  if (session) {
    // The first page after a sign-in that began on an invitation's link is
    // the invitation's project: the link's route opens it and clears the
    // cookie. A virtual account has not signed in yet, so its dashboard
    // opens as it is.
    const invite = request.cookies.get(INVITE_COOKIE)?.value;
    if (pathname === "/" && invite && !session.startsWith(VIRTUAL_SESSION_PREFIX) && /^[\w-]{1,100}$/.test(invite)) {
      return NextResponse.redirect(new URL(`/invite/${invite}`, request.url));
    }
    return NextResponse.next();
  }
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: gateText(request, "signInToContinue") },
      { status: 401 },
    );
  }
  return NextResponse.redirect(new URL("/signin", request.url));
}

export const config = {
  // Everything except Next internals and static assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
