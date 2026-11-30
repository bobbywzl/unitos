// The project lookup (SPEC.md §7, lib/assistant/project-lookup.ts), checked
// on a project of three documents: the overview, each tool's answer, and a
// message that reads another document through a tool, sent by the app's own
// Claude client to a local server that answers as the Messages API does.
// No key, no database.
// Run: npx tsx scripts/qa/project-lookup-check.ts
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ModelMessage } from "ai";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${detail}`}`);
}

type WireBlock = { type: string; text?: string; content?: unknown; name?: string };
type WireMessage = { role: string; content: WireBlock[] | string; output_config?: { effort?: string } };
type Body = { system?: WireBlock[]; messages?: WireMessage[]; tools?: { name: string }[]; tool_choice?: { type: string } };
const captured: Body[] = [];
// The model's script: what each request in turn is answered with.
let script: ("search" | "text")[] = [];

const sse = (events: [string, unknown][]) => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
const start = (model: unknown): [string, unknown] => ["message_start", { type: "message_start", message: { id: "msg_check", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 0 } } }];

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const body = JSON.parse(raw) as Body & { model?: string };
    captured.push(body);
    const next = script.shift() ?? "text";
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (next === "search") {
      res.end(
        sse([
          start(body.model),
          ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_1", name: "search_project", input: {} } }],
          ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"query":"Uber market entry"}' } }],
          ["content_block_stop", { type: "content_block_stop", index: 0 }],
          ["message_delta", { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 12 } }],
          ["message_stop", { type: "message_stop" }],
        ]),
      );
      return;
    }
    res.end(
      sse([
        start(body.model),
        ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
        ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Uber entered first and asked later [block w3]." } }],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
        ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 9 } }],
        ["message_stop", { type: "message_stop" }],
      ]),
    );
  });
});

async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.ANTHROPIC_API_KEY = "sk-ant-check";
  delete process.env.AI_GATEWAY_URL;

  const { LOOKUP_BUDGET, LOOKUP_CALLS, LOOKUP_STEPS, projectOverview, projectTools, readBlocks, readLayers, readOutline, searchProject, digestBlocks } = await import("../../src/lib/assistant/project-lookup");
  const { blockHash, SKELETON_VERSION } = await import("../../src/lib/graph/skeleton");
  const { documentLayer, materialLayer } = await import("../../src/lib/assistant/context");
  const { documentMaterial } = await import("../../src/lib/digest/render");
  const { claudeOptions, steadyRequest } = await import("../../src/lib/claude");
  const { createAnthropic } = await import("@ai-sdk/anthropic");
  const { isStepCount, streamText } = await import("ai");
  const { streamTextTo } = await import("../../src/lib/derive/text-stream");
  type DigestParts = import("../../src/lib/digest/types").DigestParts;
  type DigestDocument = import("../../src/lib/digest/types").DigestDocument;
  type Skeleton = import("../../src/lib/graph/skeleton").Skeleton;

  const doc = (id: string, title: string, blocks: [string, string, string][]): DigestDocument => {
    const text = blocks.map(([bid, type, words]) => `[block ${bid}] (${type})\n${words}`).join("\n\n");
    return { id, title, sourceUrl: null, video: null, chars: text.length, text, glossary: [], annotations: [], distillations: [], extractions: [], summaries: [], salience: [], links: [], edits: [] };
  };
  const open = doc("d1", "Week 1-4", [
    ["a1", "HEADING", "Understanding versus knowledge"],
    ["a2", "PARAGRAPH", "Nietzsche mocks philosophers who look behind things for a true world."],
  ]);
  const week5 = doc("d2", "Week 5-6", [
    ["w1", "HEADING", "Commanders and legislators"],
    ["w2", "PARAGRAPH", "The philosopher of the future is a commander and a legislator: he says what shall be."],
    ["w3", "PARAGRAPH", "An example from class: Uber entered each market before the law allowed it, a hostile market entry, and asked for the rule after the riders had come."],
    ["w4", "PARAGRAPH", "The sovereign individual keeps a promise against accident and against fate."],
  ]);
  const week7 = doc("d3", "Week 7", [
    ["s1", "PARAGRAPH", "Altruism is read as a need of the weak. The market rewards the one who entered first."],
    ["s2", "PARAGRAPH", "读者的笔记：永恒轮回是一个检验。"],
  ]);
  week5.annotations.push({ id: "n9", section: "Annotations", hidden: true, status: "ACCEPTED", kind: "comment", color: null, content: "Compare with the legislator in S211.", sources: [{ documentId: "d2", documentTitle: "Week 5-6", quote: "a commander and a legislator", orphaned: false, startTime: null, endTime: null }] });
  const parts: DigestParts = {
    corpusId: "p1",
    corpusTitle: "Nietzsche",
    sections: ["Recommended"],
    notes: [{ id: "n1", section: "Recommended", hidden: false, status: "ACCEPTED", kind: "note", color: null, content: "The legislator creates values.", sources: [{ documentId: "d2", documentTitle: "Week 5-6", quote: "he says what shall be", orphaned: false, startTime: null, endTime: null }] }],
    looseAnnotations: [],
    documents: [open, week5, week7],
  };
  const skeleton: Skeleton = {
    v: SKELETON_VERSION,
    gist: "Notes on the philosopher as commander, with a class example.",
    parts: [{ blockId: "w1", title: "Commanders and legislators", summary: "The philosopher of the future legislates values." }],
    lines: digestBlocks(week5).map((b) => ({ blockId: b.id, hash: blockHash(b.text), text: b.id === "w3" ? "Class example: Uber entered markets before the law allowed." : b.text.slice(0, 40) })),
    chars: week5.chars,
  };
  const skeletons = new Map<string, Skeleton | null>([["d1", null], ["d2", skeleton], ["d3", null]]);

  // Stage 1: the overview.
  const overview = projectOverview(parts, skeletons, "d1") ?? "";
  check("the overview names each other document as id — title", overview.includes("### d2 — Week 5-6") && overview.includes("### d3 — Week 7"));
  check("the overview leaves the open document out", !overview.includes("d1 — Week 1-4"));
  check("a document with a skeleton shows its gist and its parts", overview.includes("Gist: Notes on the philosopher as commander") && overview.includes("- Commanders and legislators [block w1]: The philosopher of the future legislates values."));
  check("a document with no skeleton shows how it opens", overview.includes("Opens: Altruism is read as a need of the weak."));
  check("the overview holds no block text of another document", !overview.includes("hostile market entry"));
  check("the overview names the tools and their rules", overview.includes("search_project") && overview.includes("read_blocks") && overview.includes("Rules for the tools:"));
  check("the overview is the same text twice", overview === projectOverview(parts, skeletons, "d1"));
  check("a project of one document has no overview", projectOverview({ ...parts, documents: [open] }, skeletons, "d1") === null);
  const many = { ...parts, documents: [open, ...Array.from({ length: 400 }, (_, i) => ({ ...week5, id: `x${i}`, title: `Reading ${i}` }))] };
  const manyOverview = projectOverview(many, new Map(many.documents.map((d) => [d.id, skeleton])), "d1") ?? "";
  check("a long project's overview stays under its budget and keeps every gist", manyOverview.length < 60_000 && manyOverview.includes("### x399 — Reading 399"), String(manyOverview.length));

  // Stage 2: the search and the outline.
  const hits = searchProject(parts, "Uber hostile market entry");
  check("the search finds the block in another document, under its tag and its document", hits.includes("[block w3] (in d2 — Week 5-6)") && hits.includes("Uber entered each market"), hits);
  check("the best hit comes first", hits.split("\n")[1]?.startsWith("[block w3]") === true, hits);
  check("a block that holds only a common word is no hit", !searchProject(parts, "Uber hostile entry").includes("[block s1]"));
  check("the search reads notes and annotations", searchProject(parts, "legislator creates values").includes("[note n1]") && searchProject(parts, "S211").includes("[note n9]"));
  check("the search reads Chinese", searchProject(parts, "永恒轮回").includes("[block s2]"));
  check("the search keeps to one document when asked", !searchProject(parts, "market", "d3").includes("[block w3]") && searchProject(parts, "market", "d3").includes("[block s1]"));
  check("no hit says so and names the next step", searchProject(parts, "Zarathustra").startsWith("No block, note, or annotation holds"));
  const outline = readOutline(parts, skeletons, "d2");
  check("the outline is one skeleton line per block under its part", outline.includes("## Commanders and legislators") && outline.includes("[block w3] Class example: Uber entered markets before the law allowed.") && outline.split("[block ").length - 1 === 4, outline);
  check("the outline never holds the whole text", !outline.includes("asked for the rule after the riders had come"));
  check("the outline reads on from a block", !readOutline(parts, skeletons, "d2", "w3").includes("[block w2]") && readOutline(parts, skeletons, "d2", "w3").includes("[block w4]"));
  check("a document with no skeleton reads as its blocks' first words", readOutline(parts, skeletons, "d3").includes("[block s1] Altruism is read as a need of the weak."));
  check("an unknown document lists the documents", readOutline(parts, skeletons, "nope").includes("d2 — Week 5-6"));

  // Stage 3: the text and the layers.
  const read = readBlocks(parts, ["w3"]);
  check("a block reads as the document layer writes it", read.includes("## Document d2 — Week 5-6") && read.includes(digestBlocks(week5)[2].segment) && !read.includes("[block w2]"), read);
  check("around brings the neighbours", readBlocks(parts, ["w3"], 1).includes("[block w2]") && readBlocks(parts, ["w3"], 1).includes("[block w4]") && !readBlocks(parts, ["w3"], 1).includes("[block w1]"));
  check("blocks of two documents read under each document", readBlocks(parts, ["s1", "w2"]).indexOf("## Document d2") < readBlocks(parts, ["s1", "w2"]).indexOf("## Document d3"));
  check("an unknown block id is named", readBlocks(parts, ["w3", "zz"]).includes("No block in this project has the id zz."));
  const layers = readLayers(parts, "d2");
  check("the layers hold the annotations and the notes that cite the document", layers.includes("[note n9] comment") && layers.includes("[note n1]"), layers);

  // The budget of one message.
  const seen: string[] = [];
  const tools = projectTools(parts, skeletons, (name) => seen.push(name));
  const run = (name: string, input: unknown) => (tools[name] as unknown as { execute: (input: unknown, options: unknown) => Promise<string> }).execute(input, {});
  check("a tool answers and is counted", (await run("search_project", { query: "Uber" })).includes("[block w3]") && seen.join() === "search_project");
  const big = { ...parts, documents: [open, doc("d9", "Long", Array.from({ length: 200 }, (_, i): [string, string, string] => [`L${i}`, "PARAGRAPH", "word ".repeat(400)]))] };
  const bigTools = projectTools(big, new Map());
  let spent = 0;
  let last = "";
  for (let i = 0; i < 5; i++) {
    last = await (bigTools.read_blocks as unknown as { execute: (input: unknown, options: unknown) => Promise<string> }).execute({ blockIds: Array.from({ length: 40 }, (_, j) => `L${i * 20 + j}`) }, {});
    if (!last.startsWith("The lookups of this message are spent")) spent += last.length;
  }
  check("the lookups of one message stay under the budget, then say they are spent", spent <= LOOKUP_BUDGET + 100 && last.startsWith("The lookups of this message are spent"), String(spent));

  // A message at This page scope that needs another document: the request
  // carries the overview and the tools, the model searches, and the second
  // request holds the hit.
  const SONNET = "claude-sonnet-5-5";
  const model = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL: process.env.ANTHROPIC_BASE_URL })(SONNET);
  const messages: ModelMessage[] = [
    documentLayer(open.title, digestBlocks(open).map((b) => ({ id: b.id, type: b.type as "PARAGRAPH", text: b.text, startTime: null, endTime: null, cell: null, page: null })), null, null),
    { role: "system", content: overview },
    materialLayer(documentMaterial(parts, "d1") ?? ""),
    { role: "user", content: "Question: put the Uber example in Recommended." },
  ];
  const request = steadyRequest(SONNET, claudeOptions("low", SONNET), messages);
  const steps = LOOKUP_STEPS + 1;
  const effortLast = (list: ModelMessage[]) => {
    const at = list.findIndex((m) => m.role === "system" && m.content === "" && (m.providerOptions?.anthropic as { effort?: unknown } | undefined)?.effort !== undefined);
    return at < 0 || at === list.length - 1 ? list : [...list.slice(0, at), ...list.slice(at + 1), list[at]];
  };
  script = ["search", "text"];
  captured.length = 0;
  let sent = "";
  const answer = await streamTextTo(
    streamText({
      model,
      maxOutputTokens: 1024,
      providerOptions: request.providerOptions,
      headers: request.headers,
      allowSystemInMessages: true,
      messages: request.messages,
      tools: projectTools(parts, skeletons),
      stopWhen: isStepCount(steps),
      prepareStep: ({ stepNumber, messages: stepMessages }) => (request.steady && stepNumber > 0 ? { messages: effortLast(stepMessages) } : {}),
    }),
    (chunk) => (sent += chunk),
    { t: ((key: string) => key) as never },
  );
  check("the message takes two requests: the search, then the answer", captured.length === 2, String(captured.length));
  const [first, second] = captured;
  const systemText = (body: Body) => [...(body.system ?? []), ...(body.messages ?? []).filter((m) => m.role === "system").flatMap((m) => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content))].map((b) => b.text ?? "").join("\n");
  check("the first request carries the four tools", (first.tools ?? []).map((tool) => tool.name).sort().join() === "read_blocks,read_layers,read_outline,search_project", JSON.stringify(first.tools?.map((tool) => tool.name)));
  check("the first request holds the overview and no text of the other documents", systemText(first).includes("### d2 — Week 5-6") && !JSON.stringify(first).includes("hostile market entry"));
  const results = (second.messages ?? []).flatMap((m) => (typeof m.content === "string" ? [] : m.content)).filter((b) => b.type === "tool_result");
  check("the second request holds the search's hit", results.length === 1 && JSON.stringify(results[0]).includes("[block w3]"), JSON.stringify(results));
  const lastMessage = (second.messages ?? [])[(second.messages ?? []).length - 1];
  check("the turn's effort is the last message of the second request too", request.steady && lastMessage?.role === "system" && lastMessage.output_config?.effort === "low", JSON.stringify(lastMessage));
  check("the answer streams whole, with the block it read", answer === "Uber entered first and asked later [block w3]." && sent.trim() === answer, sent);

  // A model that only looks up: the last lookup says so, the next reads nothing.
  const limited = projectTools(parts, skeletons);
  const answers: string[] = [];
  for (let i = 0; i <= LOOKUP_CALLS; i++) answers.push(await (limited.search_project as unknown as { execute: (input: unknown, options: unknown) => Promise<string> }).execute({ query: "Uber" }, {}));
  check("the last lookup says it is the last, and the next reads nothing", answers[LOOKUP_CALLS - 1].endsWith("This was the last lookup of this message. Answer now.") && !answers[LOOKUP_CALLS - 2].includes("last lookup") && answers[LOOKUP_CALLS].startsWith("The lookups of this message are spent") && LOOKUP_STEPS > LOOKUP_CALLS);

  server.close();
  console.log(failed === 0 ? "\nall checks pass" : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
