import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { isAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { gatewayConfigured } from "@/lib/gateway";
import {
  gatewayAdminConfigured,
  gatewayErrorMessage,
  gatewaySpend,
  gatewayTagSpend,
  type GatewaySpend,
  type GatewayTagSpend,
} from "@/lib/gateway-admin";
import { FIXED_COSTS, MONTHS_PER_YEAR, fixedCostsPerMonth } from "@/lib/fixed-costs";
import { providerOf } from "@/lib/usage";
import { anthropicAdminConfigured, anthropicBill, moonshotBalance, moonshotSpend, snapshotBalances, type ProviderBill } from "@/lib/provider-bills";
import { ProviderBills, type ProviderCard } from "@/components/admin/provider-bills";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { serverT } from "@/lib/i18n/server";
import { BarList, CostTable, DailyChart, fmtTok, fmtUsd, fmtUsdFine, Tile, type CostRow } from "@/components/admin/charts";
import { UsageWindowSwitch } from "@/components/admin/usage-window";
import { tzOffsetOf, usageWindowDays, usageWindowOf, usageWindowStart, type UsageWindow } from "@/lib/usage-window";

export const dynamic = "force-dynamic";

// Admin: AI cost and tokens (Scalae admin pattern) — totals, per function,
// per model, per provider, per account, per day. Server-rendered. The Cost
// section is the app's own record over one window, picked with the switch
// (lib/usage-window.ts): its tiles and its four tables all read that
// window and carry the same columns, so a function's cost per call today
// reads off one row. With the gateway set
// (SPEC.md §2), the figures are the gateway's: every call it carried, at
// the provider's price, under the model that answered; the app's own
// records then cover only what the gateway does not price — Deepgram,
// DeepL, the Edge voice, the browser, email — and one tile says what the
// app's own count makes of the gateway's models, as a check on the two
// price lists. Without the gateway, the app's records are the whole page,
// priced at list at call time.

// The providers whose cost the gateway prices (litellm/config.yaml). The
// rest is priced by the app alone.
const GATEWAY_PROVIDERS = new Set(["zai", "moonshot", "anthropic", "google", "groq", "openai"]);

type Fetched<T> = { ok: true; data: T } | { ok: false; error: string };

async function fetched<T>(run: () => Promise<T>): Promise<Fetched<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (err) {
    return { ok: false, error: gatewayErrorMessage(err) };
  }
}

export default async function AdminUsagePage({ searchParams }: { searchParams: Promise<{ w?: string; tz?: string }> }) {
  if (!(await isAdmin())) redirect("/admin/login");
  const t = await serverT();

  // Force-dynamic admin page: the clock is the query parameter.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const since30 = new Date(now - 30 * 86_400_000);

  const gateway = gatewayConfigured() && gatewayAdminConfigured();

  // The window (SPEC.md §7): the app's own records are kept for good, so
  // every window is a slice of one history. All time's days run from the
  // first record, so its cost per day is over days the app was in use.
  const params = await searchParams;
  const win = usageWindowOf(params.w);
  const winStart = usageWindowStart(win, now, tzOffsetOf(params.tz));
  const inWindow = winStart ? { createdAt: { gte: winStart } } : {};
  const first = await db.usageEvent.findFirst({ orderBy: { createdAt: "asc" }, select: { createdAt: true } });
  const firstDay = first ? new Date(first.createdAt) : new Date(now);
  const allDays = Math.max(1, Math.ceil((now - firstDay.getTime()) / 86_400_000));
  const winDays = usageWindowDays(win, allDays);

  // The providers' balances, kept before the bills are read (one row an hour at most).
  await snapshotBalances();

  const [totals, cost30, byFeature, byModel, byUser, byDayRaw, users, byModel30, byFeature30, spend, tags, anthropic, balance, moonshot] = await Promise.all([
    // The window's totals. The app's records are never deleted (SPEC.md §7).
    db.usageEvent.aggregate({
      where: inWindow,
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true, costUsd: true },
    }),
    db.usageEvent.aggregate({
      where: { createdAt: { gte: since30 } },
      _sum: { costUsd: true },
    }),
    db.usageEvent.groupBy({
      by: ["feature"],
      where: inWindow,
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
      orderBy: { _sum: { costUsd: "desc" } },
    }),
    db.usageEvent.groupBy({
      by: ["model"],
      where: inWindow,
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
      orderBy: { _sum: { costUsd: "desc" } },
    }),
    db.usageEvent.groupBy({
      by: ["userId"],
      where: inWindow,
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
      orderBy: { _sum: { costUsd: "desc" } },
    }),
    db.$queryRaw<{ day: Date; cost: number }[]>(Prisma.sql`
      SELECT date_trunc('day', "createdAt") AS day, sum("costUsd")::float8 AS cost
      FROM "UsageEvent" WHERE "createdAt" >= ${since30}
      GROUP BY 1 ORDER BY 1`),
    db.user.findMany({ select: { id: true, email: true } }),
    // The last 30 days by model and by function, for the gateway view: what
    // the app's own count makes of the gateway's models, and the cost of
    // the services outside the gateway.
    db.usageEvent.groupBy({
      by: ["model"],
      where: { createdAt: { gte: since30 } },
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
    }),
    db.usageEvent.groupBy({
      by: ["feature", "model"],
      where: { createdAt: { gte: since30 } },
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
    }),
    gateway ? fetched<GatewaySpend>(() => gatewaySpend(30)) : null,
    gateway ? fetched<GatewayTagSpend>(() => gatewayTagSpend(30)) : null,
    anthropicAdminConfigured() ? fetched<ProviderBill>(() => anthropicBill(30)) : null,
    moonshotBalance(),
    moonshotSpend(30),
  ]);
  // Provider bills (components/admin/provider-bills.tsx): each provider's
  // bill for the last 30 days beside the app's count of the same days.
  const appOf = (provider: string) => {
    const rows = byModel30.filter((r) => providerOf(r.model) === provider);
    return {
      costUsd: rows.reduce((sum, r) => sum + (r._sum.costUsd ?? 0), 0),
      tokens: rows.reduce((sum, r) => sum + (r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0), 0),
      calls: rows.reduce((sum, r) => sum + r._count, 0),
      byModel: rows.map((r) => ({ label: r.model, costUsd: r._sum.costUsd ?? 0 })).sort((a, b) => b.costUsd - a.costUsd),
    };
  };
  const cards: ProviderCard[] = [
    {
      provider: "anthropic",
      name: "Anthropic",
      console: "https://platform.claude.com/cost",
      app: appOf("anthropic"),
      bill: anthropic,
      noApi: anthropic ? null : "setKey",
      balance: null,
      fromBalance: false,
    },
    {
      provider: "moonshot",
      name: "Moonshot AI",
      console: "https://platform.kimi.ai/console/account",
      app: appOf("moonshot"),
      bill: moonshot ? { ok: true, data: moonshot } : null,
      noApi: moonshot ? null : "noRows",
      balance,
      fromBalance: true,
    },
    {
      provider: "zai",
      name: "Z.ai",
      console: "https://z.ai/manage-apikey/usage-bundles",
      app: appOf("zai"),
      bill: null,
      noApi: "bundle",
      balance: null,
      fromBalance: false,
    },
    { provider: "google", name: "Google", console: null, app: appOf("google"), bill: null, noApi: "none", balance: null, fromBalance: false },
  ];
  // The app's own count over 30 days, split by whether the gateway prices
  // the model: the gateway providers' part is the cross-check tile; the
  // rest is the "outside the gateway" figure and its by-function rows.
  const appGatewayUsd = byModel30
    .filter((r) => GATEWAY_PROVIDERS.has(providerOf(r.model)))
    .reduce((sum, r) => sum + (r._sum.costUsd ?? 0), 0);
  const outside = byFeature30.filter((r) => !GATEWAY_PROVIDERS.has(providerOf(r.model)));
  const outsideUsd = outside.reduce((sum, r) => sum + (r._sum.costUsd ?? 0), 0);
  const outsideByFeature = [...outside
    .reduce((acc, r) => {
      const row = acc.get(r.feature) ?? { label: r.feature, costUsd: 0, tokens: 0, calls: 0 };
      row.costUsd += r._sum.costUsd ?? 0;
      row.tokens += (r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0);
      row.calls += r._count;
      acc.set(r.feature, row);
      return acc;
    }, new Map<string, { label: string; costUsd: number; tokens: number; calls: number }>())
    .values()].sort((a, b) => b.costUsd - a.costUsd);

  // The provider of each row is read from its model (lib/usage.ts), not from
  // the provider column it was written with: a row stamped before a provider
  // was named would otherwise sit under the wrong one forever.
  const byProvider = [...byModel
    .reduce((acc, r) => {
      const key = providerOf(r.model);
      const row = acc.get(key) ?? { label: key, _count: 0, _sum: { inputTokens: 0, outputTokens: 0, costUsd: 0 } };
      row._count += r._count;
      row._sum.inputTokens += r._sum.inputTokens ?? 0;
      row._sum.outputTokens += r._sum.outputTokens ?? 0;
      row._sum.costUsd += r._sum.costUsd ?? 0;
      acc.set(key, row);
      return acc;
    }, new Map<string, { label: string; _count: number; _sum: { inputTokens: number; outputTokens: number; costUsd: number } }>())
    .values()].sort((a, b) => b._sum.costUsd - a._sum.costUsd);

  const emailOf = new Map(users.map((u) => [u.id, u.email]));
  const calls = totals._count;

  // The spending estimate: the AI cost of the last 30 days as one month —
  // under the gateway, the gateway's spend plus what it does not price;
  // else the app's own count — plus the fixed costs (lib/fixed-costs.ts).
  const aiPerMonth = gateway && spend?.ok ? spend.data.totalUsd + outsideUsd : (cost30._sum.costUsd ?? 0);
  const spendingPerMonth = aiPerMonth + fixedCostsPerMonth();

  // Fill the trailing 30 calendar days so quiet days render as gaps.
  const costByDay = new Map(byDayRaw.map((d) => [d.day.toISOString().slice(0, 10), d.cost]));
  const days = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(now - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    return { day, costUsd: costByDay.get(day) ?? 0 };
  });

  const rowsOf = (
    rows: { label: string; _count: number; _sum: { inputTokens: number | null; outputTokens: number | null; costUsd: number | null } }[],
  ): CostRow[] =>
    rows.map((r) => ({
      label: r.label,
      costUsd: r._sum.costUsd ?? 0,
      tokens: (r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0),
      calls: r._count,
    }));

  return (
    <main className="mx-auto max-w-4xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-[28px]">{t("admin.usage")}</h1>
        <p className="text-sm text-sand-600">{gateway ? t("admin.usageGatewayDesc") : t("admin.usageDesc")}</p>
      </header>

      <div id="spending" className="mb-4 grid grid-cols-2 gap-3">
        <Tile label={t("admin.usageSpending") + " " + t("admin.usageColPerMonth")} value={fmtUsd(spendingPerMonth)} />
        <Tile label={t("admin.usageSpending") + " " + t("admin.usageColPerYear")} value={fmtUsd(spendingPerMonth * MONTHS_PER_YEAR)} />
      </div>
      <SpendingTable t={t} aiPerMonth={aiPerMonth} />

      <ProviderBills t={t} cards={cards} />

      {gateway && spend && !spend.ok && <p className="mb-4 text-xs text-red-600">{spend.error}</p>}
      {gateway && spend?.ok ? (
        <div id="gateway" className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label={t("admin.gatewaySpend30")} value={fmtUsd(spend.data.totalUsd)} />
            <Tile label={t("admin.usageAppCount")} value={fmtUsd(appGatewayUsd)} />
            <Tile label={t("admin.usageOutside")} value={fmtUsd(outsideUsd)} />
            <Tile label={t("admin.gatewayRequests")} value={spend.data.requests.toLocaleString()} />
            <Tile label={t("admin.gatewayFailed")} value={spend.data.failed.toLocaleString()} />
            <Tile label={t("admin.usageTokensIn")} value={fmtTok(spend.data.inputTokens)} />
            <Tile label={t("admin.usageTokensOut")} value={fmtTok(spend.data.outputTokens)} />
            <Tile label={t("admin.usageCacheRead")} value={fmtTok(spend.data.cacheReadTokens)} />
          </div>
          <p className="text-xs text-sand-500">{t("admin.usageAppCountHint")}</p>

          <DailyChart title={t("admin.gatewayDaily")} days={spend.data.days} />

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <BarList t={t} title={t("admin.usageByProvider")} rows={spend.data.byProvider} />
            <BarList t={t} title={t("admin.usageByModel")} rows={spend.data.byModel} />
            {tags?.ok ? (
              <BarList t={t} title={t("admin.usageByFunction")} rows={tags.data.byFeature} />
            ) : (
              <BarList t={t} title={t("admin.usageOutsideBy")} rows={outsideByFeature} />
            )}
          </div>
          {tags && !tags.ok && <p className="text-xs text-red-600">{tags.error}</p>}

          {tags?.ok && (
            <div className="overflow-x-auto rounded-2xl bg-card p-4 shadow-soft">
              <p className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
                {t("admin.usageByUser")}
              </p>
              {tags.data.byUser.length === 0 ? (
                <p className="text-xs text-sand-500">{t("admin.gatewayNoTagged")}</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line text-left text-[10px] tracking-wider text-sand-500 uppercase">
                      <th className="py-2 font-semibold">{t("admin.usageColAccount")}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t("admin.usageColCalls")}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t("admin.gatewayColTokens")}</th>
                      <th className="py-2 text-right font-semibold">{t("admin.usageColCost")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {tags.data.byUser.map((r) => (
                      <tr key={r.label}>
                        <td className="max-w-[240px] truncate py-2 text-sand-800">
                          {emailOf.get(r.label) ?? (r.label === "user-1" ? t("admin.localReader") : r.label)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.calls.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtTok(r.tokens)}</td>
                        <td className="py-2 text-right font-semibold tabular-nums">{fmtUsd(r.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tags?.ok && outsideByFeature.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <BarList t={t} title={t("admin.usageOutsideBy")} rows={outsideByFeature} />
            </div>
          )}

          <CostSection
            t={t}
            win={win}
            days={winDays}
            totals={{
              costUsd: totals._sum.costUsd ?? 0,
              calls,
              inputTokens: totals._sum.inputTokens ?? 0,
              outputTokens: totals._sum.outputTokens ?? 0,
            }}
            byFunction={rowsOf(byFeature.map((r) => ({ ...r, label: r.feature })))}
            byModel={rowsOf(byModel.map((r) => ({ ...r, label: r.model })))}
            byProvider={rowsOf(byProvider)}
            byAccount={rowsOf(
              byUser.map((r) => ({
                ...r,
                label: r.userId
                  ? (emailOf.get(r.userId) ?? (r.userId === "user-1" ? t("admin.localReader") : r.userId))
                  : t("admin.usageBackground"),
              })),
            )}
          />
        </div>
      ) : !first ? (
        <p className="text-sm text-sand-600">{t("admin.usageEmpty")}</p>
      ) : (
        <div id="app" className="space-y-4">
          <DailyChart title={t("admin.usageDaily")} days={days} />
          <CostSection
            t={t}
            win={win}
            days={winDays}
            totals={{
              costUsd: totals._sum.costUsd ?? 0,
              calls,
              inputTokens: totals._sum.inputTokens ?? 0,
              outputTokens: totals._sum.outputTokens ?? 0,
            }}
            byFunction={rowsOf(byFeature.map((r) => ({ ...r, label: r.feature })))}
            byModel={rowsOf(byModel.map((r) => ({ ...r, label: r.model })))}
            byProvider={rowsOf(byProvider)}
            byAccount={rowsOf(
              byUser.map((r) => ({
                ...r,
                label: r.userId
                  ? (emailOf.get(r.userId) ?? (r.userId === "user-1" ? t("admin.localReader") : r.userId))
                  : t("admin.usageBackground"),
              })),
            )}
          />
        </div>
      )}
    </main>
  );
}

// The spending estimate table: the AI cost as one month, one row per fixed
// cost, and the total, each per month and per year.
function SpendingTable({ t, aiPerMonth }: { t: TFunc; aiPerMonth: number }) {
  const rows = [
    { label: t("admin.usageSpendingAi"), usdPerMonth: aiPerMonth },
    ...FIXED_COSTS,
  ];
  const total = aiPerMonth + fixedCostsPerMonth();
  return (
    <div className="mb-4 overflow-x-auto rounded-2xl bg-card p-4 shadow-soft">
      <p className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">{t("admin.usageSpending")}</p>
      <p className="mb-2 text-xs text-sand-500">{t("admin.usageSpendingHint")}</p>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-line text-left text-[10px] tracking-wider text-sand-500 uppercase">
            <th className="py-2 font-semibold">{t("admin.usageColItem")}</th>
            <th className="px-3 py-2 text-right font-semibold">{t("admin.usageColPerMonth")}</th>
            <th className="py-2 text-right font-semibold">{t("admin.usageColPerYear")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="py-2 text-sand-800">{row.label}</td>
              <td className="px-3 py-2 text-right tabular-nums">{fmtUsd(row.usdPerMonth)}</td>
              <td className="py-2 text-right tabular-nums">{fmtUsd(row.usdPerMonth * MONTHS_PER_YEAR)}</td>
            </tr>
          ))}
          <tr>
            <td className="py-2 font-semibold text-sand-800">{t("admin.usageSpendingTotal")}</td>
            <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtUsd(total)}</td>
            <td className="py-2 text-right font-semibold tabular-nums">{fmtUsd(total * MONTHS_PER_YEAR)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// The Cost section: the app's own record over the window the switch picks.
// The tiles are the window's totals; the four tables split it by function,
// model, provider, and account, each with the same columns.
function CostSection({
  t,
  win,
  days,
  totals,
  byFunction,
  byModel,
  byProvider,
  byAccount,
}: {
  t: TFunc;
  win: UsageWindow;
  days: number;
  totals: { costUsd: number; calls: number; inputTokens: number; outputTokens: number };
  byFunction: CostRow[];
  byModel: CostRow[];
  byProvider: CostRow[];
  byAccount: CostRow[];
}) {
  const labels: Record<UsageWindow, string> = {
    today: t("admin.usageWinToday"),
    "7": t("admin.usageWinDays", { n: 7 }),
    "30": t("admin.usageWinDays", { n: 30 }),
    "90": t("admin.usageWinDays", { n: 90 }),
    all: t("admin.usageWinAll"),
  };
  return (
    <section id="cost" className="scroll-mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <h2 className="text-lg font-bold text-sand-800">{t("admin.usageCost")}</h2>
        <UsageWindowSwitch current={win} labels={labels} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label={t("admin.usageColCost")} value={fmtUsd(totals.costUsd)} />
        <Tile label={t("admin.usageColPerDay")} value={fmtUsd(totals.costUsd / days)} />
        <Tile label={t("admin.usageColPerCall")} value={fmtUsdFine(totals.calls > 0 ? totals.costUsd / totals.calls : 0)} />
        <Tile label={t("admin.usageColCalls")} value={totals.calls.toLocaleString()} />
        <Tile label={t("admin.usageTokensIn")} value={fmtTok(totals.inputTokens)} />
        <Tile label={t("admin.usageTokensOut")} value={fmtTok(totals.outputTokens)} />
      </div>
      {totals.calls === 0 ? (
        <p className="text-sm text-sand-600">{t("admin.usageWinEmpty")}</p>
      ) : (
        <>
          <CostTable t={t} name={t("admin.usageColFunction")} rows={byFunction} mono />
          <CostTable t={t} name={t("admin.usageColModel")} rows={byModel} mono />
          <CostTable t={t} name={t("admin.usageColProvider")} rows={byProvider} mono />
          <CostTable t={t} name={t("admin.usageColAccount")} rows={byAccount} />
        </>
      )}
    </section>
  );
}
