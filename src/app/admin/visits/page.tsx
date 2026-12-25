import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { isAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { FUNNEL_PAGE_STEPS } from "@/lib/funnel";
import { serverT } from "@/lib/i18n/server";
import type { TFunc } from "@/lib/i18n/dictionaries";
import {
  backOuts,
  isPageEvent,
  lastClicks,
  pageEvent,
  repeats,
  stoppedAccounts,
  visitsOf,
  type VisitEvent,
} from "@/lib/visits";
import { Tile } from "@/components/admin/charts";

export const dynamic = "force-dynamic";

// Admin: visits (lib/visits.ts, SPEC.md §7): where accounts leave, what they
// go back on, which accounts stopped, and which accounts use one function
// over and over. Read from the click telemetry and the funnel's page steps
// of signed-in accounts; the window (?days=7|30|90, 30 by default) picks the
// events. Server-rendered like the clicks page. Control ids are code and
// render as-is.

const DAY = 86_400_000;
const WINDOWS = [7, 30, 90] as const;
// The page reads this many events at most, the newest first.
const EVENTS_MAX = 300_000;
const ROWS = 15;

function fmt(n: number): string {
  return n.toLocaleString();
}

function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "";
}

function ago(t: TFunc, now: number, then: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return t("admin.agoNow");
  if (minutes < 60) return t("admin.agoMinutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t("admin.agoHours", { n: hours });
  return t("admin.agoDays", { n: Math.floor(hours / 24) });
}

function Name({ t, name }: { t: TFunc; name: string }) {
  if (isPageEvent(name)) return <span>{t("admin.visitsPage", { page: name.slice(5) })}</span>;
  return <span className="font-mono">{name}</span>;
}

function Section({
  id,
  title,
  desc,
  empty,
  head,
  rows,
}: {
  id: string;
  title: string;
  desc: string;
  empty: string;
  head: { label: string; right?: boolean }[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <section id={id} className="overflow-x-auto rounded-2xl bg-card p-4 shadow-soft">
      <p className="text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">{title}</p>
      <p className="mt-0.5 mb-2 text-xs text-sand-600">{desc}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-sand-500">{empty}</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-line text-left text-[10px] tracking-wider text-sand-500 uppercase">
              {head.map((h, i) => (
                <th
                  key={h.label}
                  className={`py-2 font-semibold ${i > 0 ? "pl-3" : ""} ${h.right ? "text-right" : ""}`}
                >
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.key}>
                {r.cells.map((cell, i) => (
                  <td
                    key={i}
                    className={`py-2 text-sand-800 ${i > 0 ? "pl-3" : ""} ${
                      head[i]?.right ? "text-right whitespace-nowrap tabular-nums" : ""
                    }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function AdminVisitsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  if (!(await isAdmin())) redirect("/admin/login");
  const t = await serverT();
  const { days: daysParam } = await searchParams;
  const windowDays = WINDOWS.find((n) => String(n) === daysParam) ?? 30;

  // Force-dynamic admin page: the clock is the query parameter.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const since = new Date(now - windowDays * DAY);

  const [clicks, pages, users] = await Promise.all([
    db.clickEvent.findMany({
      where: { createdAt: { gte: since }, userId: { not: null }, NOT: { control: { startsWith: "lead-predicted:" } } },
      select: { id: true, userId: true, control: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: EVENTS_MAX,
    }),
    db.funnelEvent.findMany({
      where: { createdAt: { gte: since }, userId: { not: null }, step: { in: [...FUNNEL_PAGE_STEPS] } },
      select: { userId: true, step: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: EVENTS_MAX,
    }),
    db.user.findMany({ select: { id: true, email: true, lastSeenAt: true } }),
  ]);

  // Oldest first; clicks of one batch written before a click carried its own
  // time share a time, and their ids keep their order.
  const events: VisitEvent[] = [];
  for (let i = clicks.length - 1; i >= 0; i--) {
    const c = clicks[i];
    if (c.userId) events.push({ userId: c.userId, at: c.createdAt.getTime(), name: c.control });
  }
  for (const p of pages) {
    if (p.userId) events.push({ userId: p.userId, at: p.createdAt.getTime(), name: pageEvent(p.step) });
  }

  const visits = visitsOf(events);
  const last = lastClicks(visits, now);
  const backs = backOuts(visits);
  const seen = new Map(users.map((u) => [u.id, u.lastSeenAt.getTime()]));
  const stopped = stoppedAccounts(visits, seen, now);
  const repeated = repeats(events);

  const emailOf = new Map(users.map((u) => [u.id, u.email]));
  const account = (userId: string) => emailOf.get(userId) ?? (userId === "user-1" ? t("admin.localReader") : userId);
  const accounts = new Set(visits.map((v) => v.userId)).size;

  return (
    <main className="mx-auto max-w-4xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-[28px]">{t("admin.visits")}</h1>
        <p className="text-sm text-sand-600">{t("admin.visitsDesc")}</p>
      </header>

      <div className="mb-4 flex items-center gap-1">
        {WINDOWS.map((n) => (
          <Link
            key={n}
            href={`/admin/visits?days=${n}`}
            aria-pressed={windowDays === n}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              windowDays === n ? "bg-ink text-paper" : "bg-card text-sand-600 shadow-soft hover:text-clay-800"
            }`}
          >
            {t("admin.funnelWindow", { n })}
          </Link>
        ))}
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label={t("admin.visitsTileVisits")} value={fmt(visits.length)} />
          <Tile label={t("admin.visitsTileAccounts")} value={fmt(accounts)} />
          <Tile label={t("admin.visitsTileBacks")} value={fmt(backs.reduce((a, r) => a + r.backs, 0))} />
          <Tile label={t("admin.visitsTileStopped")} value={fmt(stopped.length)} />
        </div>

        <Section
          id="last"
          title={t("admin.visitsLast")}
          desc={t("admin.visitsLastDesc")}
          empty={t("admin.visitsNone")}
          head={[
            { label: t("admin.visitsColLast") },
            { label: t("admin.visitsColEnds"), right: true },
            { label: t("admin.visitsColOfEnded"), right: true },
            { label: t("admin.visitsColOfIts"), right: true },
            { label: t("admin.clicksColAccounts"), right: true },
          ]}
          rows={last.rows.slice(0, ROWS).map((r) => ({
            key: r.name,
            cells: [
              <Name key="n" t={t} name={r.name} />,
              <b key="e">{fmt(r.ends)}</b>,
              pct(r.ends, last.ended),
              pct(r.ends, r.visits),
              fmt(r.accounts),
            ],
          }))}
        />

        <Section
          id="back"
          title={t("admin.visitsBack")}
          desc={t("admin.visitsBackDesc")}
          empty={t("admin.visitsNone")}
          head={[
            { label: t("admin.clicksColControl") },
            { label: t("admin.visitsColBacks"), right: true },
            { label: t("admin.visitsColOfUses"), right: true },
            { label: t("admin.clicksColAccounts"), right: true },
            { label: t("admin.visitsColBy") },
          ]}
          rows={backs.slice(0, ROWS).map((r) => ({
            key: r.name,
            cells: [
              <Name key="n" t={t} name={r.name} />,
              <b key="b">{fmt(r.backs)}</b>,
              pct(r.backs, r.uses),
              fmt(r.accounts),
              <Name key="by" t={t} name={r.by} />,
            ],
          }))}
        />

        <Section
          id="stopped"
          title={t("admin.visitsStopped")}
          desc={t("admin.visitsStoppedDesc")}
          empty={t("admin.visitsNone")}
          head={[
            { label: t("admin.clicksColAccount") },
            { label: t("admin.funnelColLast"), right: true },
            { label: t("admin.visitsColVisits"), right: true },
            { label: t("admin.visitsColTrail") },
          ]}
          rows={stopped.slice(0, 50).map((r) => ({
            key: r.userId,
            cells: [
              <span key="a" className="block max-w-[220px] truncate">
                {account(r.userId)}
              </span>,
              ago(t, now, r.lastAt),
              fmt(r.visits),
              r.trail.length === 0 ? (
                <span key="t" className="text-sand-500">
                  {t("admin.visitsNoTrail")}
                </span>
              ) : (
                <span key="t" className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  {r.trail.map((name, i) => (
                    <span key={i} className={i === r.trail.length - 1 ? "font-semibold" : "text-sand-600"}>
                      {i > 0 && <span className="mr-1.5 text-sand-400">›</span>}
                      <Name t={t} name={name} />
                    </span>
                  ))}
                </span>
              ),
            ],
          }))}
        />

        <Section
          id="repeat"
          title={t("admin.visitsRepeat")}
          desc={t("admin.visitsRepeatDesc")}
          empty={t("admin.visitsNone")}
          head={[
            { label: t("admin.clicksColAccount") },
            { label: t("admin.visitsColTop") },
            { label: t("admin.visitsColShare"), right: true },
            { label: t("admin.visitsColUses"), right: true },
            { label: t("admin.visitsColFunctions"), right: true },
          ]}
          rows={repeated.slice(0, 50).map((r) => ({
            key: r.userId,
            cells: [
              <span key="a" className="block max-w-[220px] truncate">
                {account(r.userId)}
              </span>,
              <Name key="n" t={t} name={r.top} />,
              <b key="s">{pct(r.topUses, r.uses)}</b>,
              fmt(r.uses),
              fmt(r.functions),
            ],
          }))}
        />
      </div>
    </main>
  );
}
