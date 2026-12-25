import { featureConfigured } from "@/lib/feature-models";
import { NextResponse } from "next/server";
import { notebookAccess } from "@/lib/collab";
import { linkScanHeld, linkScanRunsLeft, LINK_SCAN_RUNS_PER_MONTH, scanProject } from "@/lib/connect";
import { db } from "@/lib/db";
import { currentLang, serverT } from "@/lib/i18n/server";
import { ndjsonHeartbeat, ndjsonWriter } from "@/lib/ndjson";

// Two passes over whole documents, for several documents (lib/connect.ts).
export const maxDuration = 300;

/** Runs of Recommend links this account has left this month: what the
    button shows after a stopped run. */
export async function GET(_req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  return NextResponse.json({ runsLeft: await linkScanRunsLeft(access.user.id) });
}

// Recommend links (SPEC.md §13): the project scan the reader asks for from
// the graph. Nothing scans on its own — the scan reads whole documents
// against whole documents — so this route is the only way links are
// proposed, and an account gets LINK_SCAN_RUNS_PER_MONTH runs a calendar
// month. A run counts against the month only when it proposed a link: the
// run's row is written before the scan starts and its linkCount rises as
// each document's links are stored, so a run that found none, failed, or
// was stopped before its first link spends nothing. One run at a time per
// account, and LINK_SCAN_STARTS_PER_DAY starts in 24 hours, bound what runs
// that count for nothing can spend.
// A body with `progress: true` is answered as NDJSON: one {done, total}
// line as each document's scan starts, then the result line (or {error}).
export async function POST(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const t = await serverT();
  if (!(await featureConfigured("connect"))) {
    return NextResponse.json({ error: t("api.deriveNeedsKey") }, { status: 503 });
  }
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const userId = access.user.id;
  const body = (await req.json().catch(() => null)) as { progress?: unknown } | null;
  const progress = body?.progress === true;

  const left = await linkScanRunsLeft(userId);
  if (left <= 0) {
    return NextResponse.json(
      { error: t("api.linkScanQuotaSpent", { n: LINK_SCAN_RUNS_PER_MONTH }), runsLeft: 0 },
      { status: 429 },
    );
  }
  const held = await linkScanHeld(userId);
  if (held) {
    return NextResponse.json(
      { error: t(held === "running" ? "api.linkScanRunning" : "api.linkScanDaySpent"), runsLeft: left },
      { status: held === "running" ? 409 : 429 },
    );
  }
  const run = await db.linkScanRun.create({
    data: { userId, notebookId },
    select: { id: true },
  });
  const lang = await currentLang();
  const scan = async (onDocument?: (done: number, total: number) => void) => {
    try {
      const result = await scanProject(notebookId, userId, {
        lang,
        signal: req.signal,
        onDocument,
        onLinks: async (count) => {
          await db.linkScanRun.update({ where: { id: run.id }, data: { linkCount: { increment: count } } });
        },
      });
      return { ok: true, ...result };
    } finally {
      await db.linkScanRun.update({ where: { id: run.id }, data: { endedAt: new Date() } }).catch(() => {});
    }
  };
  if (!progress) {
    const result = await scan();
    return NextResponse.json({ ...result, runsLeft: await linkScanRunsLeft(userId) });
  }
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = ndjsonWriter(controller);
      const stopHeartbeat = ndjsonHeartbeat(controller);
      const write = (value: unknown) => {
        try {
          send(value);
        } catch {
          // The reader stopped the run: the stream is closed.
        }
      };
      try {
        const result = await scan((done, total) => write({ done, total }));
        write({ ...result, runsLeft: await linkScanRunsLeft(userId) });
      } catch (err) {
        console.error("[connect] failed:", err);
        write({ error: t("common.requestFailed") });
      } finally {
        stopHeartbeat();
        try {
          controller.close();
        } catch {
          // Closed already.
        }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
}
