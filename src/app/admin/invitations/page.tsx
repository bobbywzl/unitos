import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Tile } from "@/components/admin/charts";
import { isAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { serverT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

// Admin: invitations (lib/invitations.ts): how many invitations each account
// sent and to whom, which links were opened, who joined, and which of those
// made a new account. Server-rendered; the newest ROWS_MAX invitations.

const ROWS_MAX = 2000;
const LIST_ROWS = 300;

function fmt(n: number): string {
  return n.toLocaleString();
}

function ago(t: TFunc, now: number, then: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return t("admin.agoNow");
  if (minutes < 60) return t("admin.agoMinutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t("admin.agoHours", { n: hours });
  return t("admin.agoDays", { n: Math.floor(hours / 24) });
}

function Section({
  id,
  title,
  empty,
  head,
  rows,
}: {
  id: string;
  title: string;
  empty: string;
  head: { label: string; right?: boolean }[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <section id={id} className="overflow-x-auto rounded-2xl bg-card p-4 shadow-soft">
      <p className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">{title}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-sand-500">{empty}</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-line text-left text-[10px] tracking-wider text-sand-500 uppercase">
              {head.map((h, i) => (
                <th key={h.label} className={`py-2 font-semibold ${i > 0 ? "pl-3" : ""} ${h.right ? "text-right" : ""}`}>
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

export default async function AdminInvitationsPage() {
  if (!(await isAdmin())) redirect("/admin/login");
  const t = await serverT();
  // Force-dynamic admin page: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  const invitations = await db.invitation.findMany({ orderBy: { createdAt: "desc" }, take: ROWS_MAX });
  const [users, notebooks] = await Promise.all([
    db.user.findMany({
      where: { id: { in: [...new Set(invitations.flatMap((i) => (i.invitedById ? [i.invitedById] : [])))] } },
      select: { id: true, email: true },
    }),
    db.notebook.findMany({
      where: { id: { in: [...new Set(invitations.map((i) => i.notebookId))] } },
      select: { id: true, title: true },
    }),
  ]);
  const emailOf = new Map(users.map((u) => [u.id, u.email]));
  const titleOf = new Map(notebooks.map((n) => [n.id, n.title]));
  const from = (id: string | null) => (id ? (emailOf.get(id) ?? id) : "—");

  type Count = { sent: number; opened: number; joined: number; fresh: number; to: Set<string> };
  const by = new Map<string, Count>();
  for (const i of invitations) {
    const key = i.invitedById ?? "";
    const c = by.get(key) ?? { sent: 0, opened: 0, joined: 0, fresh: 0, to: new Set<string>() };
    c.sent += 1;
    if (i.openedAt) c.opened += 1;
    if (i.joinedAt) c.joined += 1;
    if (i.newAccount) c.fresh += 1;
    c.to.add(i.email);
    by.set(key, c);
  }
  const total = (pick: (c: Count) => number) => [...by.values()].reduce((a, c) => a + pick(c), 0);
  const yes = (on: boolean) => (on ? t("admin.invitationsYes") : t("admin.invitationsNo"));

  return (
    <main className="mx-auto max-w-5xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-[28px]">{t("admin.invitations")}</h1>
        <p className="text-sm text-sand-600">{t("admin.invitationsDesc")}</p>
      </header>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label={t("admin.invitationsSent")} value={fmt(total((c) => c.sent))} />
          <Tile label={t("admin.invitationsOpened")} value={fmt(total((c) => c.opened))} />
          <Tile label={t("admin.invitationsJoined")} value={fmt(total((c) => c.joined))} />
          <Tile label={t("admin.invitationsNew")} value={fmt(total((c) => c.fresh))} />
        </div>

        <Section
          id="by"
          title={t("admin.invitationsBy")}
          empty={t("admin.invitationsNone")}
          head={[
            { label: t("admin.invitationsColFrom") },
            { label: t("admin.invitationsSent"), right: true },
            { label: t("admin.invitationsOpened"), right: true },
            { label: t("admin.invitationsJoined"), right: true },
            { label: t("admin.invitationsNew"), right: true },
            { label: t("admin.invitationsColTo") },
          ]}
          rows={[...by.entries()]
            .sort((a, b) => b[1].sent - a[1].sent)
            .map(([id, c]) => ({
              key: id,
              cells: [
                <b key="f">{from(id || null)}</b>,
                fmt(c.sent),
                fmt(c.opened),
                fmt(c.joined),
                fmt(c.fresh),
                <span key="t" className="text-sand-600">{[...c.to].join(", ")}</span>,
              ],
            }))}
        />

        <Section
          id="all"
          title={t("admin.invitationsAll")}
          empty={t("admin.invitationsNone")}
          head={[
            { label: t("admin.invitationsColFrom") },
            { label: t("admin.invitationsColTo") },
            { label: t("admin.invitationsColProject") },
            { label: t("admin.invitationsSent"), right: true },
            { label: t("admin.invitationsColEmailed"), right: true },
            { label: t("admin.invitationsOpened"), right: true },
            { label: t("admin.invitationsJoined"), right: true },
          ]}
          rows={invitations.slice(0, LIST_ROWS).map((i) => ({
            key: i.id,
            cells: [
              from(i.invitedById),
              <b key="t">{i.email}</b>,
              titleOf.get(i.notebookId) ?? t("admin.invitationsProjectGone"),
              ago(t, now, i.createdAt.getTime()),
              yes(Boolean(i.emailedAt)),
              i.openedAt ? `${ago(t, now, i.openedAt.getTime())} · ${fmt(i.opens)}` : "—",
              i.joinedAt ? (
                <span key="j" className={i.newAccount ? "font-semibold text-clay-800" : ""}>
                  {i.newAccount ? t("admin.invitationsNewAccount") : t("admin.invitationsYes")}
                </span>
              ) : (
                "—"
              ),
            ],
          }))}
        />
      </div>
    </main>
  );
}
