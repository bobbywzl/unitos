import { isStepCount, streamText, type ModelMessage, type ToolSet } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  attachedFileSchema,
  attachedImageSchema,
  conversationTurnSchema,
  MAX_FILES_PER_MESSAGE,
  MAX_HISTORY_TURNS,
  MAX_IMAGES_PER_CONVERSATION,
  MAX_IMAGES_PER_MESSAGE,
} from "@/lib/assistant/attachments";
import { depthNote, resolvedThinking, thinkingEffort, thinkingSchema } from "@/lib/assistant/thinking";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import {
  MAX_OUTPUT_TOKENS,
  STREAM_ERROR_TOKEN,
  STREAM_PLAN_TOKEN,
  SUGGEST_DEADLINE_MS,
} from "@/lib/derive/config";
import { loadProfile, pageNames, sectionSkeleton } from "@/lib/derive/context";
import { scanActionsFence, planShape, splitActionsFence, type DocumentEdits } from "@/lib/assistant/plan";
import { projectPlan } from "@/lib/assistant/project-plan";
import { runRevise } from "@/lib/assistant/revise";
import { callForJson, httpFailure, modelErrorMessage } from "@/lib/derive/json-call";
import { failureLine, wordedReason } from "@/app/api/assistant/failure-line";
import { importShared } from "@/lib/docs/server";
import { takesSuggestions } from "@/lib/docs/suggest-ops";
import { carriedOptions, type Carry } from "@/lib/derive/paused-turn";
import { HEARTBEAT_MS, streamTextTo } from "@/lib/derive/text-stream";
import { ensureDigest } from "@/lib/digest/ensure";
import { rankDocumentsForQuestion } from "@/lib/digest/rank";
import { corpusBudget, corpusLayers, corpusPickedLayers, documentMaterial, documentReadsWhole, documentSystem, LAYERS_BUDGET } from "@/lib/digest/render";
import { documentLayer, markConversation, materialLayer, rulesLayer, stableLayer } from "@/lib/assistant/context";
import { steadyRequest, turnEffortFailed } from "@/lib/claude";
import { isClaudeId } from "@/lib/model-call";
import { projectPicks, projectReadsWhole } from "@/lib/assistant/project-reading";
import { LOOKUP_STEPS, projectOverview, projectSkeletons, projectTools } from "@/lib/assistant/project-lookup";
import { chooseScope } from "@/lib/assistant/scope";
import { GOOGLE_SEARCH_TOOL } from "@/lib/web-search";
import { checkOutput } from "@/lib/derive/check";
import { currentLang, serverT } from "@/lib/i18n/server";
import { gatewayHeaders } from "@/lib/gateway";
import { WEB_SEARCH_MAX_USES } from "@/lib/kimi";
import { isSearchCall, NO_WEB_MESSAGE, retryCalls, webCall, WebSources } from "@/lib/web-search";
import type { ModelCall } from "@/lib/model-call";
import { featureCall, featureConfigured, pictureFeature } from "@/lib/feature-models";
import { addTokens, computeCostUsd, recordUsage, sdkTokens, type TokenCounts } from "@/lib/usage";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { synthesisActions, synthesisAskPrompt, synthesisHistoryTurn, synthesisTaskPrompt } from "@/lib/prompts/synthesis";
import { transcriptContext } from "@/lib/assistant/transcript";
import { pageLines } from "@/lib/assistant/pages";
import { sheetKeepLines } from "@/lib/replica";
import { parseBody } from "@/lib/validate";

// A revise action reads the document part by part after the answer (lib/assistant/revise.ts).
export const maxDuration = 300;

// Assistant panel with two scopes, both reading the digest (SPEC.md §7).
// Scope ids stay as wire values: document = This page (the open document
// whole), notebook = Project (this project whole). At both the assistant
// may propose changes anywhere in the project. SYNTHESIS derivations;
// transient output.
const assistantSchema = z.object({
  notebookId: z.string().min(1),
  // auto: the route picks from the message (lib/assistant/scope.ts); what
  // every surface sends. document and notebook stay for an open tab that
  // loaded before the scope control was removed.
  scope: z.enum(["auto", "document", "notebook"]),
  // document scope: the open document. notebook scope: the document the
  // reader shows, when there is one: "here" and "this document" mean it.
  documentId: z.string().min(1).optional(),
  task: z.enum(["ask", "contradictions", "gaps", "unsourced"]),
  question: z.string().max(4000).optional(),
  // ask only: the assistant may search the web and cite outside sources
  // (SPEC.md §7).
  web: z.boolean().optional(),
  // How hard the model thinks about this message (SPEC.md §7): Fast Thinking
  // or Deep Thinking. Absent = Deep, the effort every answer used before the
  // choice existed.
  thinking: thinkingSchema.optional(),
  // ask only: the conversation so far, oldest first (SPEC.md §7). The
  // question continues it. The prompt reads the newest MAX_HISTORY_TURNS.
  history: z.array(conversationTurnSchema).max(200).optional(),
  // ask only: what the reader attached to this message. An image is stored
  // (POST /api/images) and rides as its id; a file rides as its text
  // (lib/assistant/attachments.ts).
  images: z.array(attachedImageSchema).max(MAX_IMAGES_PER_MESSAGE).optional(),
  files: z.array(attachedFileSchema).max(MAX_FILES_PER_MESSAGE).optional(),
  // The block the caret stands in in the open document, the "here" of a
  // change to a document with rich text (SPEC.md §29).
  caretBlockId: z.string().min(1).max(64).optional(),
  // false: a surface with no reader and no edit notice (the phone page)
  // takes no actions; the answer says where a change runs.
  actions: z.boolean().optional(),
});


const issuesSchema = z.object({
  issues: z
    .array(
      z.object({
        noteIds: z.array(z.string()).max(10),
        issue: z.string().min(1).max(500),
        explanation: z.string().min(1).max(2000),
      }),
    )
    .max(30),
});

// A steady request's effort message (lib/claude.ts), moved after the
// messages a tool step added.
function effortLast(messages: ModelMessage[]): ModelMessage[] {
  const isEffort = (m: ModelMessage) =>
    m.role === "system" && m.content === "" && (m.providerOptions?.anthropic as { effort?: unknown } | undefined)?.effort !== undefined;
  const at = messages.findIndex(isEffort);
  if (at < 0 || at === messages.length - 1) return messages;
  return [...messages.slice(0, at), ...messages.slice(at + 1), messages[at]];
}

// Any unexpected throw still answers with the reason, never a bare 500.
export async function POST(req: Request) {
  const t = await serverT();
  try {
    return await handle(req, t);
  } catch (err) {
    console.error("[assistant] failed:", err);
    return NextResponse.json(
      { error: t("assistant.failedServer") },
      { status: 500 },
    );
  }
}

async function handle(req: Request, t: TFunc) {
  const started = Date.now();
  // The assistant's own model needs its key (Claude Sonnet 5.5: ANTHROPIC_API_KEY).
  if (!(await featureConfigured("assistant"))) {
    return NextResponse.json({ error: t("api.assistantNeedsKey") }, { status: 503 });
  }
  const { data: sent, error } = await parseBody(req, assistantSchema);
  if (error) return error;
  // The scope the message runs at (SPEC.md §7): the assistant's own pick
  // from the message. A task reads the project.
  const data = {
    ...sent,
    scope:
      sent.scope !== "auto"
        ? sent.scope
        : sent.task !== "ask"
          ? ("notebook" as const)
          : chooseScope({
              message: sent.question ?? "",
              open: Boolean(sent.documentId),
              previous: [...(sent.history ?? [])].reverse().find((turn) => turn.role === "user")?.content,
            }),
  };

  if (data.task !== "ask" && data.scope !== "notebook") {
    return NextResponse.json({ error: t("api.taskCorpusScope") }, { status: 400 });
  }
  if (data.scope === "document" && !data.documentId) {
    return NextResponse.json({ error: t("api.missingDocumentId") }, { status: 400 });
  }
  const question = data.question?.trim() ?? "";
  const images = data.images ?? [];
  const files = data.files ?? [];
  if (data.task === "ask" && !question && images.length === 0 && files.length === 0) {
    return NextResponse.json({ error: t("api.questionRequired") }, { status: 400 });
  }
  // The assistant reads the digest and can write through act: editor.
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const user = access.user;
  // The model is picked once the messages are built (below); the usage
  // record names it then.
  const usageMeta = { userId: user.id, feature: "assistant", model: "" };

  const profile = await loadProfile(data.notebookId);
  const maxOutputTokens = MAX_OUTPUT_TOKENS.SYNTHESIS;

  // The digest is the scope context, sent in the context layers (SPEC.md §2,
  // lib/assistant/context.ts): what changes least first, each layer marked
  // for the cache, so the next message reads them at the cache's price.
  let layers: ModelMessage[];
  // Where the rules layer goes among them: after the documents, which are
  // kept as long, and before what the reader made.
  let rulesAt: number;
  let scopeLabel: string;
  // Project scope over more than one document: the answer follows the rule
  // on documents (lib/prompts/synthesis.ts).
  let acrossDocuments = false;
  const digest = await ensureDigest(data.notebookId);
  if (!digest) return NextResponse.json({ error: t("api.corpusNotFound") }, { status: 404 });
  // A message that names another document of the project by its title
  // reads across documents (lib/assistant/scope.ts): Project scope.
  if (sent.scope === "auto" && data.scope === "document" && data.task === "ask") {
    data.scope = chooseScope({
      message: question,
      open: true,
      previous: [...(data.history ?? [])].reverse().find((turn) => turn.role === "user")?.content,
      otherTitles: digest.parts.documents.filter((d) => d.id !== data.documentId).map((d) => d.title),
    });
  }
  // How hard this message runs (SPEC.md §7): the reader's choice, or Auto's
  // reading of the message (lib/assistant/depth.ts).
  const depthInput = { message: question, turns: data.history?.length ?? 0, attachments: images.length + files.length, scope: data.scope };
  const effort = thinkingEffort(data.thinking, depthInput);
  // The project lookup (lib/assistant/project-lookup.ts): where a message
  // does not read every document whole, the other documents ride as their
  // gists and parts, and the model reads more through the tools when it
  // needs it. Null where every document is in the prompt whole.
  let lookup: ToolSet | null = null;
  let lookups = 0;
  let lookupChars = 0;
  const lookupTools = (skeletons: Awaited<ReturnType<typeof projectSkeletons>>) =>
    projectTools(digest.parts, skeletons, (_name, chars) => {
      lookups++;
      lookupChars += chars;
    });
  if (data.scope === "document") {
    // This page: the open document, whole, then the project and everything
    // the reader made on the document. The document layer is rendered from
    // the document's blocks as the selection chat renders it, byte for
    // byte, so the two read one cache entry; a new note costs the material
    // layer again and never the document.
    const material = documentMaterial(digest.parts, data.documentId!);
    if (material === null) {
      return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
    }
    const open = documentReadsWhole(digest.parts, data.documentId!)
      ? await db.document.findUnique({
          where: { id: data.documentId! },
          select: {
            title: true,
            references: true,
            importRev: true,
            pageLabels: true,
            blocks: {
              orderBy: { order: "asc" },
              select: { id: true, type: true, text: true, startTime: true, endTime: true, cell: true, page: true },
            },
          },
        })
      : null;
    // A document past the text budget is cut by the digest, as before: one
    // layer, the text and the material together.
    layers = open
      ? [documentLayer(open.title, open.blocks, open.references, pageNames(open)), materialLayer(material)]
      : [materialLayer(documentSystem(digest.parts, data.documentId!) ?? material)];
    rulesAt = open ? 1 : 0;
    scopeLabel =
      "this page: the open document in full, and every note, annotation, distillation, extraction, and summary on it";
    // The other documents: their gists and parts, before what the reader
    // made, since they change only when a document does. A task reads no
    // other document.
    if (data.task === "ask" && digest.parts.documents.length > 1) {
      const skeletons = await projectSkeletons(data.notebookId);
      const overview = projectOverview(digest.parts, skeletons, data.documentId!);
      if (overview) {
        layers.splice(layers.length - 1, 0, { role: "system", content: overview });
        lookup = lookupTools(skeletons);
        scopeLabel += "; the project's other documents as their gists and parts, and their text through the tools";
      }
    }
  } else {
    // Every document whole, in one prompt, while the documents fit it
    // (ASSISTANT_WHOLE_TOKENS). Past that, the message reads the blocks it
    // needs, found from the documents' skeletons
    // (lib/assistant/project-reading.ts).
    const fits = projectReadsWhole(digest.parts.documents);
    const picks = fits ? null : await projectPicks({
      notebookId: data.notebookId,
      documents: digest.parts.documents,
      question,
      history: data.history ?? [],
      profile,
      userId: access.user.id,
      signal: req.signal,
    }).catch((err: unknown) => {
      // A reading that fails reads the digest, cut at the text budget.
      console.warn("[assistant] project reading failed, reading the digest whole:", err);
      return null;
    });
    if (picks) {
      // What the reader made is the same for every message; the picked
      // blocks are this message's alone, so they follow it unmarked.
      const picked = corpusPickedLayers(digest.parts, picks);
      layers = [materialLayer(picked.material), { role: "system", content: picked.picked }];
      rulesAt = 0;
      scopeLabel =
        "this project: each document's gist and the blocks picked for this message, and every note, annotation, distillation, extraction, and summary in it";
      acrossDocuments = digest.parts.documents.length > 1;
      // The picks are a first read: the tools read what they missed.
      if (data.task === "ask") {
        const skeletons = await projectSkeletons(data.notebookId);
        const overview = projectOverview(digest.parts, skeletons, null);
        if (overview) {
          layers.splice(0, 0, { role: "system", content: overview });
          rulesAt = 1;
          lookup = lookupTools(skeletons);
          scopeLabel += "; the rest of each document through the tools";
        }
      }
    } else {
      // Past the text budget, the documents render in the order the question
      // needs them (lib/digest/rank.ts), so the cut falls on the rest.
      // A project that fits is never cut and never ranked: its documents
      // stay in one order, so the cache reads them.
      const documents = fits ? digest.parts.documents : await rankDocumentsForQuestion(digest.parts.documents, question, access.user.id);
      const whole = corpusLayers({ ...digest.parts, documents }, fits ? { text: Infinity, layers: LAYERS_BUDGET } : corpusBudget());
      acrossDocuments = digest.parts.documents.length > 1;
      layers = [stableLayer(whole.documents), materialLayer(whole.material)];
      rulesAt = 1;
      scopeLabel =
        "this project: every document in full, and every note, annotation, distillation, extraction, and summary in it";
    }
  }
  const systemChars = layers.reduce((n, layer) => n + (typeof layer.content === "string" ? layer.content.length : 0), 0);

  const lang = await currentLang();
  // Both scopes (SPEC.md §7): the assistant may propose actions on any
  // document of the project, the notes, and the annotations. The sections
  // and the attached documents go in the prompt; the plan validates each
  // action against its own document after the answer
  // (lib/assistant/project-plan.ts). A document with rich text changes
  // through the assistant's suggestions (SPEC.md §29).
  const act =
    data.task === "ask" && data.actions !== false
      ? await (async () => {
          const [sections, attached] = await Promise.all([
            sectionSkeleton(data.notebookId),
            db.notebookDocument.findMany({
              where: { notebookId: data.notebookId },
              include: { document: { select: { id: true, title: true } } },
            }),
          ]);
          const attachedDocs = attached.map((nd) => nd.document);
          // The open document: the scope's at This page; at Project scope
          // the one the reader shows, when the panel names it.
          const openDocumentId = data.documentId && attachedDocs.some((d) => d.id === data.documentId) ? data.documentId : null;
          if (data.scope !== "document" || !openDocumentId) {
            return { sections, attachedDocs, openDocumentId, page: null };
          }
          // Whether the document has rich text, never the rich text itself:
          // an import's runs to megabytes.
          const [open] = await db.$queryRaw<{ richText: boolean; format: string | null }[]>`
              SELECT ("richText" IS NOT NULL) AS "richText", "format" FROM "Document" WHERE "id" = ${openDocumentId}`;
          // An import another account's project holds takes no edits.
          const edits: DocumentEdits =
            !open || !takesSuggestions(open) ? "blocks" : (await importShared(openDocumentId)) ? "none" : "suggestions";
          // What each sheet keeps as it is, for the rules on sheets; a
          // video's or an audio's voices, chapters, and anchored words; a
          // handwritten document's pages and the blocks of each page's words.
          const [sheets, transcript, pages] = await Promise.all([
            open?.format === "sheets"
              ? db.block
                  .findMany({ where: { documentId: openDocumentId, type: "SHEET" }, orderBy: { order: "asc" }, select: { id: true, type: true, html: true } })
                  .then(sheetKeepLines)
              : [],
            transcriptContext(openDocumentId),
            db.block
              .findFirst({ where: { documentId: openDocumentId, type: "PAGE" }, select: { id: true } })
              .then((page) =>
                page
                  ? db.block.findMany({ where: { documentId: openDocumentId }, orderBy: { order: "asc" }, select: { id: true, type: true, page: true } }).then(pageLines)
                  : [],
              ),
          ]);
          return { sections, attachedDocs, openDocumentId, page: { edits, sheets, transcript, pages } };
        })()
      : null;
  const messages: ModelMessage[] = [...layers];
  if (data.task === "ask") {
    // The rules layer (lib/assistant/context.ts): the action types and the
    // rules for actions, the same for every message, so the cache reads
    // them. The rules of the answer stay in the message.
    if (act) {
      messages.splice(
        rulesAt,
        0,
        rulesLayer(
          synthesisActions({
            sections: act.sections,
            otherDocuments: act.attachedDocs.filter((d) => d.id !== (data.scope === "document" ? act.openDocumentId : null)),
            open: data.scope === "document",
            edits: act.page?.edits,
            sheets: act.page?.sheets,
            pages: act.page?.pages,
            transcript: act.page?.transcript?.lines ?? null,
          }),
        ),
      );
    }
    // The conversation (SPEC.md §7): the turns so far go in as messages, the
    // reader's with the images they carried, then this message with the
    // rules. A turn with no text is skipped: a stopped answer left nothing.
    const history = (data.history ?? [])
      .filter((turn) => turn.role === "user" || turn.content.trim() !== "")
      .slice(-MAX_HISTORY_TURNS);
    // The newest MAX_IMAGES_PER_CONVERSATION images across the conversation
    // reach the model; older ones are named in their turn instead. Only the
    // reader's own stored images attach.
    const wantedIds: string[] = [];
    for (const turn of history) for (const img of turn.images ?? []) wantedIds.push(img.id);
    for (const img of images) wantedIds.push(img.id);
    const shownIds = new Set(wantedIds.slice(-MAX_IMAGES_PER_CONVERSATION));
    const stored =
      shownIds.size > 0
        ? await db.imageAsset.findMany({
            where: { id: { in: [...shownIds] }, userId: user.id },
            select: { id: true, mimeType: true, data: true },
          })
        : [];
    const bytesById = new Map(stored.map((img) => [img.id, img]));
    const imageParts = (ids: { id: string }[]) =>
      ids.flatMap((img) => {
        const found = bytesById.get(img.id);
        return found
          ? [{ type: "file" as const, data: new Uint8Array(found.data), mediaType: found.mimeType }]
          : [];
      });
    for (const turn of history) {
      if (turn.role === "assistant") {
        messages.push({ role: "assistant", content: turn.content });
        continue;
      }
      const parts = imageParts(turn.images ?? []);
      const text = synthesisHistoryTurn({
        content: turn.content,
        files: turn.files,
        images: (turn.images ?? []).map((img) => ({ name: img.name, shown: bytesById.has(img.id) })),
      });
      messages.push({
        role: "user",
        content: parts.length > 0 ? [{ type: "text", text }, ...parts] : text,
      });
    }
    // The turns so far are the same in the next request: the conversation
    // layer ends here. This message, with its rules, is new every time.
    // A request takes four markers: with the web on, the search's own
    // cache write takes the place of this one.
    if (history.length > 0 && data.web !== true) markConversation(messages);
    const parts = imageParts(images);
    const text = synthesisAskPrompt({
      profile,
      lang,
      scopeLabel,
      acrossDocuments,
      question,
      web: data.web,
      continued: history.length > 0,
      files,
      imageCount: parts.length,
      actions: act !== null,
      openDocument: act?.openDocumentId ? (data.scope === "document" ? "scope" : "shown") : null,
      caretBlockId: act?.openDocumentId ? data.caretBlockId : undefined,
    });
    messages.push({
      role: "user",
      content: parts.length > 0 ? [{ type: "text", text }, ...parts] : text,
    });
  } else {
    messages.push({
      role: "user",
      content: synthesisTaskPrompt({ profile, lang, task: data.task }),
    });
  }

  // The assistant runs on Gemini 3.8 Flash (SPEC.md §2). With Web on it runs
  // on WEB_SEARCH_MODEL, whose provider does the search. A picture among the
  // messages — one actually attached, this turn's or an earlier one's —
  // stays on the assistant's model when it reads pictures, and goes to Kimi
  // K3 when it is GLM, which takes text alone (pictureFeature). A text file
  // rides as text and changes nothing.
  const pictured = messages.some(
    (m) =>
      Array.isArray(m.content) &&
      m.content.some((part) => part.type === "file" && part.mediaType.startsWith("image/")),
  );
  // With the web on: Gemini with Google Search (lib/web-search.ts).
  const webTurn = data.web === true ? await webCall(effort) : null;
  const chat = webTurn ? webTurn.call : await featureCall(pictured ? await pictureFeature("assistant") : "assistant", effort);
  usageMeta.model = chat.modelId;
  const model = chat.model;

  if (data.task === "ask") {
    // Web access (SPEC.md §7): the model calls the web-search tool of its
    // provider (lib/kimi.ts), reads the result, and answers with the pages
    // it used as links; the answer streams as before.
    const web = data.web === true;
    const searchUsd = webTurn?.searchUsd ?? 0;
    const pages = new WebSources();
    // The layers, the rules layer among them, and this message are not turns.
    const turns = messages.length - layers.length - (act ? 1 : 0) - 1;
    let searches = 0;
    // Whether the last call carried the turn's effort in a message of its
    // own (steadyRequest, lib/claude.ts): a 400 on it runs again plain.
    let steady = false;
    // The answer on one model: with the web, or without it when the web
    // turn failed before any words came (below). plain: the request as it
    // was built, the effort at its top. carry: the call continues a turn the
    // call before left open (lib/derive/paused-turn.ts); what that call
    // wrote follows the request as it was sent, nothing before it changed.
    const startAsk = (call: ModelCall, tools: ToolSet | null, askMessages: ModelMessage[], plain = false, carry?: Carry) => {
      usageMeta.model = call.modelId;
      const request =
        !plain && isClaudeId(call.modelId)
          ? steadyRequest(call.modelId, call.providerOptions, askMessages)
          : { providerOptions: call.providerOptions, messages: askMessages, headers: {}, steady: false };
      steady = request.steady;
      // The lookup tools ride with every model's call but one: Google
      // Search takes no other tool beside it.
      const withLookup = lookup !== null && !(tools && GOOGLE_SEARCH_TOOL in tools);
      const allTools: ToolSet | null = withLookup ? { ...lookup, ...tools } : tools;
      const steps = (tools ? WEB_SEARCH_MAX_USES : 0) + (withLookup ? LOOKUP_STEPS : 0) + 1;
      return streamText({
      model: call.model,
      maxOutputTokens,
      providerOptions: carriedOptions(request.providerOptions, carry),
      headers: { ...gatewayHeaders(usageMeta), ...request.headers },
      allowSystemInMessages: true,
      messages: carry ? [...request.messages, ...carry.messages] : request.messages,
      ...(allTools
        ? {
            tools: allTools,
            stopWhen: isStepCount(steps),
            ...(carry?.answerNow ? { toolChoice: "none" as const } : {}),
            // The turn's effort stays the last message of every step
            // (steadyRequest), after the lookups' results.
            ...(withLookup && request.steady
              ? {
                  prepareStep: ({ stepNumber, messages: stepMessages }: { stepNumber: number; messages: ModelMessage[] }) =>
                    stepNumber > 0 ? { messages: effortLast(stepMessages) } : {},
                }
              : {}),
          }
        : {}),
      // Stop aborts here too (SPEC.md §6): the client disconnecting stops the
      // model call, not just the response the client would have read.
      abortSignal: req.signal,
      onEnd: ({ usage, providerMetadata, finishReason, rawFinishReason }) => {
        console.log(
          `[assistant] ask finish=${finishReason}${rawFinishReason && rawFinishReason !== finishReason ? `(${rawFinishReason})` : ""} scope=${data.scope} thinking=${depthNote(data.thinking, depthInput)} web=${web} turns=${turns} images=${images.length} files=${files.length} searches=${searches} lookups=${lookups} lookupChars=${lookupChars} chars=${systemChars} cacheRead=${usage.inputTokenDetails.cacheReadTokens ?? 0} ` +
            `cacheWrite=${usage.inputTokenDetails.cacheWriteTokens ?? 0} output=${usage.outputTokens ?? 0}`,
        );
        const tokens = sdkTokens(usage, providerMetadata);
        recordUsage(usageMeta, tokens, computeCostUsd(usageMeta.model, tokens) + searches * searchUsd);
      },
      // Stop (SPEC.md §6): the steps that finished were billed, so they are
      // recorded. A step cut off mid-answer reports no usage at all — the
      // provider billed it and the page cannot know, so a stopped answer
      // reads a little under what it cost.
      onAbort: ({ steps }) => {
        const tokens = steps.reduce<TokenCounts>(
          (sum, step) => addTokens(sum, sdkTokens(step.usage)),
          {},
        );
        recordUsage(usageMeta, tokens, computeCostUsd(usageMeta.model, tokens) + searches * searchUsd);
      },
      });
    };
    const result = startAsk(chat, webTurn?.tools ?? null, messages);
    // A model failure must reach the reader: the stream ends with
    // STREAM_ERROR_TOKEN + the reason, never a silent empty 200
    // (lib/derive/text-stream.ts, the derive route's pattern: heartbeat spaces
    // while the model reasons or searches, the real reason on failure).
    const encoder = new TextEncoder();
    let cancelled = false;
    // The plan (SPEC.md §7): the fence's content as actions, each validated
    // and enriched against its own document (lib/assistant/project-plan.ts),
    // so the client executes ready-made requests after the reader approves
    // them. Each action that does not read is a warning and the others
    // stand; a fence where nothing reads is one warning. A suggest action
    // that does not read runs with the answer, which says what will change,
    // as its instruction.
    //
    // A revise action (a document without rich text) is read part by part
    // now (lib/assistant/revise.ts): the plan carries the block actions it
    // finds in its place. Heartbeat spaces keep the stream open meanwhile;
    // the answer's end is trimmed, so they never show.
    const planFrom = async (answer: string, content: string, send: (chunk: string) => void) => {
      const history = data.history ?? [];
      const heartbeat = setInterval(() => send(" "), HEARTBEAT_MS);
      try {
        return await projectPlan({
          content,
          answer,
          notebookId: data.notebookId,
          openDocumentId: act!.openDocumentId,
          openEdits: act!.page?.edits ?? null,
          attached: act!.attachedDocs,
          sectionIds: new Set(act!.sections.map((s) => s.id)),
          // A web search's pages are not kept: with the web on, new words go
          // unchecked. Words may come from any document or note of the
          // project: an action copies or moves them across it.
          sources: data.web
            ? undefined
            : [
                question,
                ...files.map((f) => f.text ?? ""),
                ...history.map((turn) => turn.content),
                answer,
                ...digest.parts.documents.map((d) => d.text),
                ...digest.parts.notes.map((n) => n.content),
              ],
          t,
          revise: ({ ctx, title, references, action }) => {
            const deadline = AbortSignal.timeout(Math.max(1_000, started + SUGGEST_DEADLINE_MS - Date.now()));
            return runRevise({
              userId: user.id,
              document: { title, references, blocks: ctx.blocks as Parameters<typeof runRevise>[0]["document"]["blocks"] },
              shape: planShape(ctx),
              profile,
              lang,
              t,
              command: question,
              instruction: action.instruction,
              material: answer.slice(0, 20_000) || null,
              history: history
                .filter((turn) => turn.content.trim())
                .slice(-20)
                .map((turn) => ({ role: turn.role, content: turn.content.slice(0, 8000) })),
              blockIds: action.blockIds,
              sections: action.sections,
              reorder: action.reorder,
              caretBlockId: ctx.documentId === act!.openDocumentId ? (data.caretBlockId ?? null) : null,
              thinking: resolvedThinking(data.thinking, depthInput),
              signal: AbortSignal.any([req.signal, deadline]),
              deadline,
            });
          },
        });
      } finally {
        clearInterval(heartbeat);
      }
    };
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // A closed stream takes nothing more: the heartbeat runs on a timer,
        // and a throw there would take the process down.
        const send = (chunk: string) => {
          if (cancelled) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cancelled = true;
          }
        };
        // The answer streams up to the actions block; the block and what
        // follows stay on the server, which reads it as the plan: the
        // reader never sees the JSON. Text that could still
        // become the block (a fence whose JSON is not read yet) waits for
        // the next chunk (scanActionsFence).
        let relayed = "";
        let sent = 0;
        const relay = (chunk: string) => {
          relayed += chunk;
          const scan = scanActionsFence(relayed, false);
          const safe = scan ? scan.at : relayed.length;
          if (safe > sent) {
            send(relayed.slice(sent, safe));
            sent = safe;
          }
        };
        // The answer whole, once the model is done: what the relay held back
        // and was not the block goes out now.
        const flush = () => {
          const scan = scanActionsFence(relayed, true);
          const end = scan ? scan.at : relayed.length;
          if (end > sent) send(relayed.slice(sent, end));
          sent = Math.max(sent, end);
        };
        try {
          const onPart = (part: Parameters<NonNullable<Parameters<typeof streamTextTo>[2]["onPart"]>>[0]) => {
            if (isSearchCall(part)) searches++;
            pages.read(part);
          };
          // A turn the call left open runs on, on the same model with the
          // same tools (lib/derive/paused-turn.ts).
          const resumeOn =
            (call: ModelCall, tools: ToolSet | null, askMessages: ModelMessage[], plain = false) =>
            (carry: Carry) =>
              startAsk(call, tools, askMessages, plain, carry);
          let full: string;
          try {
            full = await streamTextTo(result, relay, { t, onPart, resume: resumeOn(chat, webTurn?.tools ?? null, messages) }).catch((err: unknown) => {
              // The API refused the per-message effort before any words
              // came: the same call again, the effort at its top.
              if (req.signal.aborted || relayed.trim() !== "" || !steady) throw err;
              if (!turnEffortFailed(httpFailure(err)?.status, "assistant:ask")) throw err;
              return streamTextTo(startAsk(chat, webTurn?.tools ?? null, messages, true), relay, {
                t,
                onPart,
                resume: resumeOn(chat, webTurn?.tools ?? null, messages, true),
              });
            });
          } catch (err) {
            // The model failed before any words came (the search refused, the
            // provider out of service or out of balance): the turn runs again
            // on the next call of retryCalls (lib/web-search.ts) — after a
            // web turn, the web feature's model with its own search, then a
            // fallback model without the web. An answer without the web
            // opens with one line that says the search failed and why.
            if (req.signal.aborted || relayed.trim() !== "") throw err;
            const firstReason = modelErrorMessage(err);
            let failure: unknown = err;
            let answered: string | null = null;
            for (const retry of await retryCalls(chat.modelId, effort, webTurn !== null, pictured)) {
              console.error(
                `[assistant] ${usageMeta.model} failed, running again on ${retry.call.modelId}${retry.tools ? " with its search" : ""}:`,
                modelErrorMessage(failure),
              );
              const withoutWeb = webTurn !== null && retry.tools === null;
              // After a failed web turn the answer says why, whichever model answers.
              let head =
                webTurn === null
                  ? ""
                  : `${t(withoutWeb ? "assistant.webFailed" : "assistant.webRetried", { reason: firstReason })}\n\n`;
              const relayAfterHead = (chunk: string) => {
                if (head && chunk.trim()) {
                  relay(head);
                  head = "";
                }
                relay(chunk);
              };
              try {
                const retryMessages = withoutWeb ? [...messages, NO_WEB_MESSAGE] : messages;
                answered = await streamTextTo(startAsk(retry.call, retry.tools, retryMessages), relayAfterHead, {
                  t,
                  onPart,
                  resume: resumeOn(retry.call, retry.tools, retryMessages),
                });
                break;
              } catch (retryErr) {
                failure = retryErr;
                if (req.signal.aborted || relayed.trim() !== "") throw retryErr;
              }
            }
            if (answered === null) throw failure;
            full = answered;
          }
          const { text, content } = splitActionsFence(full);
          // The text before the fence, whole: the relay held back what could
          // have been the fence's start.
          flush();
          // The pages the search read, under the answer (lib/web-search.ts).
          const sources = pages.section(text, t("assistant.webSources"), (code) => t("assistant.webSearchError", { code }));
          if (sources) send(sources);
          if (act && content !== null) {
            send(`${STREAM_PLAN_TOKEN}${JSON.stringify(await planFrom(text, content, send))}`);
          }
          // The check (SPEC.md §25): the answer against its rubric, after
          // the reader has it; a weak answer is flagged for the loop.
          if (text.trim() && question) {
            void checkOutput({
              tool: "assistant",
              input: question,
              output: text,
              lang,
              userId: access.user.id,
              notebookId: data.notebookId,
              documentId: data.documentId ?? null,
            });
          }
        } catch (err) {
          // Stopped by the reader: nobody is listening.
          if (req.signal.aborted) return;
          console.error("[assistant] stream error:", err);
          // The reason rides with the line, so the owner can tell what to fix.
          send(`${STREAM_ERROR_TOKEN}${t("assistant.failedReason", { reason: modelErrorMessage(err) })}`);
        } finally {
          if (!cancelled) controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  const result = await callForJson({
    model,
    messages,
    maxOutputTokens,
    providerOptions: chat.providerOptions,
    schema: issuesSchema,
    label: `assistant:${data.task}`,
    usage: usageMeta,
    abortSignal: req.signal,
  });
  if (!result.ok) {
    const error = wordedReason(t, result.error)
      ? t("api.taskFailed", { reason: result.error })
      : failureLine(t, result.error, `assistant:${data.task}`);
    return NextResponse.json({ error }, { status: 422 });
  }
  // Keep only note ids that exist in this corpus.
  const validIds = new Set(
    (
      await db.note.findMany({
        where: { section: { notebookId: data.notebookId } },
        select: { id: true },
      })
    ).map((n) => n.id),
  );
  const issues = result.data.issues.map((issue) => ({
    ...issue,
    noteIds: issue.noteIds.filter((id) => validIds.has(id)),
  }));
  return NextResponse.json({ issues });
}
