import { isStepCount, type ModelMessage, type ToolSet } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolvedThinking, thinkingSchema } from "@/lib/assistant/thinking";
import { noteAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { NOTE_ASSISTANT_EFFORT, NOTE_ASSISTANT_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { loadProfile, pageNames } from "@/lib/derive/context";
import { callForJson } from "@/lib/derive/json-call";
import { groundingOf, ungrounded } from "@/lib/docs/grounding";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { currentLang, serverT } from "@/lib/i18n/server";
import { WEB_SEARCH_MAX_USES } from "@/lib/kimi";
import { GOOGLE_SEARCH_TOOL, NO_WEB_MESSAGE, retryCalls, webCall, WebSources } from "@/lib/web-search";
import { checkNoteQuotes } from "@/lib/notes/assistant-check";
import { newQuoteSources } from "@/lib/notes/assistant-quotes";
import { ensureDigest } from "@/lib/digest/ensure";
import { LOOKUP_STEPS, projectOverview, projectSkeletons, projectTools } from "@/lib/assistant/project-lookup";
import type { QuoteDrag } from "@/lib/quote-drag";
import { noteAssistantPrompt } from "@/lib/prompts/note-assistant";
import { parseBody } from "@/lib/validate";
import { documentLayer, materialLayer } from "@/lib/assistant/context";

export const maxDuration = 180;

// The note's assistant (SPEC.md §6): the panel docked at the bottom of an
// open note. A message about the note is answered by one model call that
// reads the note as the editor holds it, its sources, the document it
// belongs to whole, the words the reader selected in the reader, and the
// reader's other notes, each with its document, with the web when the
// Web toggle is on. The project's other documents ride as their gists and
// parts, and the model reads more through the project lookup's tools
// (lib/assistant/project-lookup.ts), as the sidebar assistant does. The
// answer is the reply and, when the message asks for a
// change, the note as it should read. The route changes nothing: the panel
// shows the change, and Apply puts it into the editor's draft, which saves
// as any edit does and which Cancel takes back.
const MAX_HISTORY = 20;

const bodySchema = z.object({
  message: z.string().trim().min(1).max(8000),
  // The note as the open editor holds it: the reader may have typed since
  // the last save.
  draft: z.string().max(50_000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(60_000) }))
    .max(60)
    .default([]),
  // The document open in the reader, when it is the project's: the note's
  // own document wins.
  documentId: z.string().min(1).optional(),
  // The words the reader selected in the reader, in the document above.
  selection: z.string().trim().min(1).max(8000).optional(),
  thinking: thinkingSchema.optional(),
  web: z.boolean().optional(),
});

const answerSchema = z.object({
  reply: z.string().max(60_000),
  content: z.string().max(50_000).nullable().optional(),
});

export type NoteAssistantAnswer = {
  reply: string;
  // The note as it should read; null when the message asked no change.
  content: string | null;
  // What the checks took out of the change, or found in it.
  warnings: string[];
  // The new quotes of the change, each with its place in its document:
  // Accept makes each a source of the note, as a quote dropped into it.
  quotes: QuoteDrag[];
};

export async function POST(req: Request, ctx: { params: Promise<{ noteId: string }> }) {
  const t = await serverT();
  const { noteId } = await ctx.params;
  const { data, error } = await parseBody(req, bodySchema);
  if (error) return error;
  const access = await noteAccess(noteId, "editor");
  if (access instanceof NextResponse) return access;
  if (!(await featureConfigured("note-assistant"))) {
    return NextResponse.json({ error: t("api.noteAssistantNeedsKey") }, { status: 503 });
  }

  const note = await db.note.findUnique({
    where: { id: noteId },
    include: {
      section: { select: { notebookId: true, title: true, hidden: true } },
      sources: { select: { quotedText: true, documentId: true, document: { select: { title: true } } } },
    },
  });
  if (!note) return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
  const notebookId = note.section.notebookId;

  // The document the note is about: its own, else its first source's, else
  // the one open in the reader — when it is attached to this project.
  const candidate = note.documentId ?? note.sources.find((s) => s.documentId)?.documentId ?? data.documentId ?? null;
  const document = candidate
    ? await db.document.findFirst({
        where: { id: candidate, notebooks: { some: { notebookId } } },
        include: {
          blocks: { orderBy: { order: "asc" }, select: { id: true, type: true, text: true, cell: true, page: true } },
        },
      })
    : null;

  // The document the reader shows, when it is the project's and not the
  // note's own: the selection's words are its words.
  const shown =
    data.documentId && data.documentId !== document?.id
      ? await db.document.findFirst({
          where: { id: data.documentId, notebooks: { some: { notebookId } } },
          select: { id: true, title: true },
        })
      : null;

  const [profile, others, lang, digest] = await Promise.all([
    loadProfile(notebookId),
    db.note.findMany({
      where: { id: { not: noteId }, section: { notebookId, hidden: false }, status: "ACCEPTED" },
      orderBy: { createdAt: "asc" },
      take: 400,
      select: {
        content: true,
        section: { select: { title: true } },
        document: { select: { title: true } },
        sources: { select: { document: { select: { title: true } } }, take: 1 },
      },
    }),
    currentLang(),
    // The project lookup reads the digest. A digest that fails to build
    // costs the lookup alone: the note's own document still answers.
    ensureDigest(notebookId).catch((err: unknown) => {
      console.error("[note-assistant] no digest, answering without the project lookup:", err);
      return null;
    }),
  ]);
  // The project's other documents as their gists and parts, and the tools
  // that read them (lib/assistant/project-lookup.ts).
  const skeletons = digest ? await projectSkeletons(notebookId) : null;
  const overview = digest && skeletons ? projectOverview(digest.parts, skeletons, document?.id ?? null) : null;
  const lookup: ToolSet | null = digest && skeletons && overview ? projectTools(digest.parts, skeletons) : null;

  const history = data.history.slice(-MAX_HISTORY).filter((turn) => turn.content.trim());
  // With the web on, Gemini with Google Search answers (lib/web-search.ts,
  // SPEC.md §7); else the note's assistant's own model.
  const web = data.web ?? true;
  const effort = NOTE_ASSISTANT_EFFORT[resolvedThinking(data.thinking, { message: data.message })];
  const webTurn = web ? await webCall(effort) : null;
  const call = webTurn ? webTurn.call : await featureCall("note-assistant", effort);
  const pages = new WebSources();
  // The lookup tools ride with every model's call but one: Google Search
  // takes no other tool beside it (as the sidebar assistant, api/assistant).
  const toolsWith = (web: ToolSet | null): { tools: ToolSet; stopWhen: ReturnType<typeof isStepCount> } | null => {
    const withLookup = lookup !== null && !(web && GOOGLE_SEARCH_TOOL in web);
    const tools = withLookup ? { ...lookup, ...web } : web;
    if (!tools) return null;
    return { tools, stopWhen: isStepCount((web ? WEB_SEARCH_MAX_USES : 0) + (withLookup ? LOOKUP_STEPS : 0) + 1) };
  };
  const firstTools = toolsWith(webTurn?.tools ?? null);
  const messages: ModelMessage[] = [
    ...(document
      ? [
          documentLayer(document.title, document.blocks, document.references, pageNames(document)),
        ]
      : []),
    ...(overview ? [materialLayer(overview)] : []),
    ...history.map((turn) => ({ role: turn.role, content: turn.content }) as ModelMessage),
    {
      role: "user",
      content: noteAssistantPrompt({
        profile,
        lang,
        note: data.draft,
        section: note.section.title,
        sources: note.sources.map((s) => ({
          documentTitle: s.document?.title ?? "",
          quotedText: s.quotedText.slice(0, 600),
        })),
        documentTitle: document?.title ?? null,
        otherNotes: others.map((n) => ({
          sectionTitle: n.section.title,
          documentTitle: n.document?.title ?? n.sources[0]?.document?.title ?? null,
          content: n.content,
        })),
        selection: data.selection
          ? { text: data.selection, documentTitle: (shown ?? document)?.title ?? null }
          : null,
        lookup: lookup !== null,
        message: data.message,
        continued: history.length > 0,
        web,
      }),
    },
  ];
  let result = await callForJson({
    model: call.model,
    messages,
    maxOutputTokens: NOTE_ASSISTANT_MAX_OUTPUT_TOKENS,
    providerOptions: call.providerOptions,
    schema: answerSchema,
    label: "note-assistant",
    usage: { userId: access.user.id, feature: "note-assistant", model: call.modelId },
    abortSignal: req.signal,
    ...(firstTools ?? {}),
    ...(webTurn ? { toolCallUsd: webTurn.searchUsd, pages } : {}),
  });
  // The model failed (the search refused, the provider out of service or
  // out of balance): with the web, the note's own assistant answers without
  // it; then the next call of retryCalls (lib/web-search.ts). A reply
  // without the web opens with one line that says the search failed and why.
  let webFailed: string | null = null;
  if (!result.ok && !req.signal.aborted) {
    const firstReason = result.error;
    const retries = [
      ...(webTurn ? [{ call: await featureCall("note-assistant", effort), tools: null }] : []),
      ...(await retryCalls(webTurn ? (await featureCall("note-assistant", effort)).modelId : call.modelId, effort, false, false)),
    ];
    for (const retry of retries) {
      console.error(`[note-assistant] ${call.modelId} failed, running again on ${retry.call.modelId}:`, result.ok ? "" : result.error);
      result = await callForJson({
        model: retry.call.model,
        messages: webTurn ? [...messages, NO_WEB_MESSAGE] : messages,
        maxOutputTokens: NOTE_ASSISTANT_MAX_OUTPUT_TOKENS,
        providerOptions: retry.call.providerOptions,
        schema: answerSchema,
        label: "note-assistant",
        usage: { userId: access.user.id, feature: "note-assistant", model: retry.call.modelId },
        abortSignal: req.signal,
        // Without the web the project lookup still reads the project.
        ...(toolsWith(null) ?? {}),
      });
      if (result.ok) {
        if (webTurn) webFailed = t("assistant.webFailed", { reason: firstReason });
        break;
      }
      if (req.signal.aborted) break;
    }
  }
  if (!result.ok) {
    return NextResponse.json({ error: t("api.noteAssistantFailed", { reason: result.error }) }, { status: 422 });
  }

  // The checks (SPEC.md §6): a quote line of the change must be words the
  // note, its sources, or the document already hold — one that is not is
  // taken out, named in a warning. A number or a quotation in the change
  // that nothing the model read holds is named too (the plan's grounding,
  // lib/docs/grounding.ts); with the web on, the pages it read are not kept,
  // so numbers go unchecked.
  const warnings: string[] = [];
  let content = result.data.content?.trim() || null;
  if (content !== null && content === data.draft.trim()) content = null;
  let quotes: QuoteDrag[] = [];
  if (content !== null) {
    // The project's documents, the note's own first: a quote of another
    // document the lookup read is the document's words too.
    const attached = await db.notebookDocument.findMany({ where: { notebookId }, select: { documentId: true } });
    const ids = attached.map((a) => a.documentId);
    const rows = await db.block.findMany({
      where: { documentId: { in: ids } },
      orderBy: [{ documentId: "asc" }, { order: "asc" }],
      select: { id: true, documentId: true, text: true },
    });
    const first = [document?.id, shown?.id];
    const rank = (id: string) => {
      const at = first.indexOf(id);
      return at < 0 ? first.length : at;
    };
    const projectBlocks = rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => rank(a.row.documentId) - rank(b.row.documentId) || a.index - b.index)
      .map((entry) => entry.row);
    const material = [
      data.draft,
      ...note.sources.map((s) => s.quotedText),
      ...(data.selection ? [data.selection] : []),
      ...projectBlocks.map((b) => b.text),
    ];
    const checked = checkNoteQuotes(content, material);
    content = checked.content;
    for (const quote of checked.removed) warnings.push(t("api.noteAssistantQuoteRemoved", { quote }));
    quotes = newQuoteSources(data.draft, content, projectBlocks);
    if (!web) {
      const grounding = groundingOf([
        ...material,
        data.message,
        ...history.map((turn) => turn.content),
        ...others.map((n) => n.content),
      ]);
      const fact = ungrounded(content, grounding);
      if (fact) warnings.push(t("api.noteAssistantUngrounded", { fact }));
    }
  }
  // The pages the search read, under the reply (lib/web-search.ts).
  const reply = (webFailed ? `${webFailed}\n\n` : "") + result.data.reply.trim();
  return NextResponse.json({
    reply: reply + pages.section(reply, t("assistant.webSources"), (code) => t("assistant.webSearchError", { code })),
    content,
    warnings,
    quotes,
  } satisfies NoteAssistantAnswer);
}
