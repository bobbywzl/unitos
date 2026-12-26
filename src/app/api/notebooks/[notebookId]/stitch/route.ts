import { featureConfigured } from "@/lib/feature-models";
import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { STITCH_DEADLINE_MS, STREAM_ERROR_TOKEN } from "@/lib/derive/config";
import { modelErrorMessage } from "@/lib/derive/json-call";
import { stageToken } from "@/lib/derive/stages";
import { stitch } from "@/lib/graph/stitch";
import { STITCH_TURN_MAX } from "@/lib/graph/stitch-limits";
import { currentLang, serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

export const maxDuration = 300;

// Stitch (SPEC.md §22): one command over the project's documents, from the
// graph — the documents named by documentIds (the nodes selected in the
// graph), or every attached document when none are named. Answers over the
// heartbeat stream (the DISTILL pattern): spaces while the model works, then
// the result JSON or the in-band error token. Stop aborts the request; a
// stopped run stores nothing more. The model passes get STITCH_DEADLINE_MS
// together: past it the run is cut and the reader is told so in-band, never
// left with a stream that ended empty.
const requestSchema = z.object({
  command: z.string().trim().min(1).max(4_000),
  documentIds: z.array(z.string().min(1)).max(200).optional(),
  // The generated document the reader has open (the Stitch box on a page
  // Stitch wrote): the message is about this page. The page is read as the
  // page under discussion, never as one of the documents.
  pageId: z.string().min(1).optional(),
  // The box shows the run's stages (lib/derive/stages.ts): the stream
  // carries them only when asked.
  progress: z.boolean().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        // An answer can be a full extraction (lib/graph/stitch.ts); the box
        // sends each turn cut to this (STITCH_TURN_MAX).
        content: z.string().min(1).max(STITCH_TURN_MAX),
      }),
    )
    .max(20)
    .default([]),
});

class StitchFailure extends Error {}

const PAGE_TEXT_MAX = 40_000;

/** A generated document as the model reads it: its blocks in order, a
    heading under its markdown level, cut at PAGE_TEXT_MAX characters. */
function pageText(blocks: { type: string; text: string; html: string | null }[]): string {
  const lines = blocks
    .filter((b) => b.text.trim())
    .map((b) => (b.type === "HEADING" ? `${/^<h3/i.test(b.html ?? "") ? "###" : "##"} ${b.text.trim()}` : b.text.trim()));
  const text = lines.join("\n\n");
  return text.length > PAGE_TEXT_MAX ? `${text.slice(0, PAGE_TEXT_MAX)}\n[the page goes on]` : text;
}

export async function POST(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const t = await serverT();
  const { notebookId } = await ctx.params;
  if (!(await featureConfigured("stitch"))) {
    return NextResponse.json({ error: t("api.assistantNeedsKey") }, { status: 503 });
  }
  const { data, error } = await parseBody(req, requestSchema);
  if (error) return error;
  const access = await notebookAccess(notebookId, "editor");
  if (access instanceof NextResponse) return access;
  // The documents to read: the selected ones, distinct and attached to this
  // project; or every attached document. Fewer than two cannot be stitched.
  let selected = data.documentIds ? [...new Set(data.documentIds)] : null;
  let page: { title: string; command: string; text: string } | undefined;
  if (data.pageId) {
    const row = await db.notebookDocument.findUnique({
      where: { notebookId_documentId: { notebookId, documentId: data.pageId } },
      select: {
        document: {
          select: {
            title: true,
            generatedCommand: true,
            blocks: { orderBy: { order: "asc" }, select: { type: true, text: true, html: true } },
          },
        },
      },
    });
    if (!row || row.document.generatedCommand === null) {
      return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
    }
    page = {
      title: row.document.title,
      command: row.document.generatedCommand,
      text: pageText(row.document.blocks),
    };
    // The documents the page is written from: every document of the project
    // that is not itself a generated document (the page, an earlier writing
    // of it, another page), or the picked ones among them. A page written
    // again never quotes a page.
    const others = await db.notebookDocument.findMany({
      where: {
        notebookId,
        document: { generatedCommand: null },
        ...(selected ? { documentId: { in: selected } } : {}),
      },
      select: { documentId: true },
    });
    selected = others.map((o) => o.documentId);
  }
  const attached = await db.notebookDocument.count({
    where: { notebookId, ...(selected ? { documentId: { in: selected } } : {}) },
  });
  if (attached < 2) {
    return NextResponse.json({ error: t("api.stitchNeedsTwo") }, { status: 400 });
  }
  const lang = await currentLang();

  const encoder = new TextEncoder();
  let cancelled = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (!cancelled) controller.enqueue(encoder.encode(text));
      };
      heartbeat = setInterval(() => send(" "), 5_000);
      const deadline = AbortSignal.timeout(STITCH_DEADLINE_MS);
      try {
        const result = await stitch({
          notebookId,
          documentIds: selected,
          userId: access.user.id,
          lang,
          command: data.command,
          history: data.history,
          page,
          signal: AbortSignal.any([req.signal, deadline]),
          onStage: data.progress ? (stage) => send(stageToken(stage)) : undefined,
          onFailure: (reason) => new StitchFailure(reason),
        });
        if (cancelled || req.signal.aborted) return;
        send(JSON.stringify({ ok: true, ...result }));
      } catch (err) {
        if (!cancelled && !req.signal.aborted) {
          console.error("[stitch] failed:", err);
          if (deadline.aborted) {
            send(`${STREAM_ERROR_TOKEN}${t("api.stitchTimedOut")}`);
          } else {
            const reason = err instanceof StitchFailure ? err.message : modelErrorMessage(err);
            send(`${STREAM_ERROR_TOKEN}${t("api.stitchFailed", { reason })}`);
          }
        }
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
      if (heartbeat) clearInterval(heartbeat);
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
