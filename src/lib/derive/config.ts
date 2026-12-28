import type { DerivationType } from "@prisma/client";
import { isLang, LANG_COOKIE } from "@/lib/i18n/config";
import { translate } from "@/lib/i18n/dictionaries";
import type { ProjectPlan } from "@/lib/types";

// The models (SPEC.md §2). The assistant — its answers and its edit
// commands — runs on Claude Sonnet 5.5 (CLAUDE_SONNET_5_5 below): it reads
// pictures, and it is the model the assistant's other surfaces already run
// on (the note's assistant, Save as note, the assistant's suggestions);
// Gemini 3.8 Flash ran it while GEMINI_ROUTING was on (the client is
// lib/gemini.ts), and Claude Haiku 5.5 after Gemini went off. GLM 5.3, Z.ai's flagship, is behind the reader's
// tools, the assistant with Web on, Stitch's answer, and the merge of notes; GLM 5.3
// Flash, its small sibling, behind every reading but the parse — the
// readings copy claims into structure, and Flash reads a million tokens for
// a tenth of the price. The parse passes run on Claude Opus 5.5 at max
// effort (PARSE_MODEL below): what the parse gets wrong, every later tool
// inherits.
// Both run through the gateway (lib/gateway.ts): without it, a GLM id
// resolves to Kimi K3 (lib/models.ts). Kimi K3, Moonshot AI's flagship,
// keeps what GLM 5.3 cannot do: it reads images (VISION_MODEL: a circled
// figure, a picture in the assistant, a video frame). The handwritten passes and Visualize
// run on Claude Opus 5.5 (HANDWRITTEN_MODEL and VISUALIZE_MODEL below). The
// clients live in lib/kimi.ts (the OpenAI-compatible client: Kimi, and
// under the gateway GLM) and lib/claude.ts, not here: client components
// import this file.
export const KIMI_K3 = "kimi-k3";
export const GLM_5_3 = "glm-5.3";
export const GLM_5_3_FLASH = "glm-5.3-flash";
export const CLAUDE_FABLE_5_1 = "claude-fable-5-1";
export const CLAUDE_OPUS_5_5 = "claude-opus-5-5";
// Kimi K3 is off: Moonshot refused every call at a balance of zero (20 Oct
// 2026, exceeded_current_quota_error), and Highlight & ask answered nothing.
// The features it served run elsewhere (VISION_MODEL, DISTILL below, the
// Chinese reader's rule in lib/feature-models.ts, the fallbacks) until this
// is true again.
export const KIMI_ROUTING = false;
// GLM is off: Z.ai's token bundle ran out (Dec 2026), and without it a GLM
// id resolves to Kimi K3, which is off too. Off, no feature's default is a
// GLM id: the reader's tools run on Claude Sonnet 5.5 (TOOL_MODEL below),
// the readings on Claude Haiku 5.5 (READING_MODEL), Stitch's answer on
// Claude Opus 5.5, and GLM leaves the fallback lists
// (lib/feature-models.ts). True routes all of it back.
export const GLM_ROUTING = false;
// Gemini is off: its API refused every call when the credit ran out (Nov
// 2026). Off, no call goes to Gemini (geminiConfigured() in
// lib/video/gemini.ts answers false whatever key is set): the assistant and
// its commands run on Claude Sonnet 5.5, Web on searches with Claude's web
// search (lib/web-search.ts), the video's text passes (naming the speakers,
// tidying a transcript) run on Claude Haiku 5.5, and the passes that watch
// or hear the media itself (a transcription rung, a clip's description, the
// speakers by voice) step aside for the rungs that need no Gemini. True
// routes all of it back. The voice model (Gemini 4 Live, lib/voice/live.ts)
// is not under this switch: it is called whenever GEMINI_API_KEY is set,
// and a refused call falls to the voices and rungs from before it.
export const GEMINI_ROUTING = false;
// Claude Haiku 5.5: Anthropic's fast, low-cost model ($0.10 in, $0.50 out
// per million tokens), with pictures and a 1M context. It has no
// server-side refusal fallback (claudeOptions in lib/claude.ts sends none).
// It runs the video's text passes while Gemini is off, and stands in the
// fallback lists (lib/feature-models.ts).
export const CLAUDE_HAIKU_5_5 = "claude-haiku-5-5";
// The assistant with Web on runs on GLM 5.3, the same model as with Web
// off. The search follows the model that answers (lib/kimi.ts): Z.ai's Web
// Search API under GLM, Moonshot's web-search formula under Kimi K3 — which
// is what a GLM id resolves to without the gateway.
// While GLM is off this path is closed: the assistant is a Claude model and
// searches with Claude's web search (lib/web-search.ts).
export const WEB_SEARCH_MODEL = GLM_5_3;
// Claude Sonnet 5.5 ($2 in, $10 out per million tokens, pictures, a 1M
// context): the assistant while Gemini is off (DERIVATION_MODEL.SYNTHESIS),
// and the voice command (SPEC.md §6, VOICE_MODEL below).
export const CLAUDE_SONNET_5_5 = "claude-sonnet-5-5";
// GLM 5.3 takes text alone. A call that carries an image — Highlight & ask on
// a figure, a page image, a picture attached to the assistant, a video
// frame — goes to the vision model instead, whatever the feature's model:
// Claude Sonnet 5.5, which reads small print and numbers in a figure at
// two fifths of Opus 5.5's price (Kimi K3 while KIMI_ROUTING).
// The reader's tools (Explain, Simplify, Summarize, Ask, Compare, Analyze,
// Extract, Formalize), the contents, and Merge with AI: GLM 5.3 while
// GLM_ROUTING, else Claude Sonnet 5.5.
export const TOOL_MODEL = GLM_ROUTING ? GLM_5_3 : CLAUDE_SONNET_5_5;
// The readings, which find and copy passages into structure (SALIENCE,
// EXTRACT, FIND, Define, the glossary, the skeleton, the gist, the
// recommended-links scan, the grammar check): GLM 5.3 Flash while
// GLM_ROUTING, else Claude Haiku 5.5, Anthropic's cheapest ($0.10 in, $0.50
// out per million tokens; $0.50 and $2.50 on a prompt over 100,000 tokens).
export const READING_MODEL = GLM_ROUTING ? GLM_5_3_FLASH : CLAUDE_HAIKU_5_5;
export const VISION_MODEL = KIMI_ROUTING ? KIMI_K3 : CLAUDE_SONNET_5_5;
// Gemini's flash model reads video (SPEC.md §11): transcription and clip
// descriptions. The client is lib/video/gemini.ts.
export const GEMINI_FLASH = "gemini-3.7-flash";
// The assistant (SPEC.md §7): its answers and its edit commands. Called as
// written, not as the gemini role's default: the bimonthly model update
// moves the video's flash, and the assistant stays on 3.8 Flash until
// someone changes this line. Gemini reads pictures, so a picture in the
// assistant stays on it too (VISION_MODEL is for the models that cannot).
export const GEMINI_3_8_FLASH = "gemini-3.8-flash";

// The constants above are the roles' defaults. The bimonthly model update
// (lib/models.ts, /api/cron/models) moves each role to the newest version
// of its family as the provider's model list publishes it; the clients
// (lib/kimi.ts, lib/claude.ts, lib/video/gemini.ts) resolve a default id to
// the role's current id on every call. A constant that is not a role
// default (an alias rung like gemini-flash-latest) is called as is.

// Reasoning effort per call, for the OpenAI-compatible client's models. Kimi
// K3 and GLM 5.3 always reason and take the same three levels; "max" is the
// default of both and the slowest. The reader's tools answer at "high";
// ANALYZE reads a figure or table at "max": a misread number is worse than
// a slow answer. A reading of a whole document (the skeleton, the contents,
// Stitch's select pass) runs at "low": Kimi counts its reasoning against the
// output budget, and the budget is the clock — a call free to think for tens
// of thousands of tokens takes minutes and outlives the request that made it.
export type KimiEffort = "low" | "high" | "max";
export const DEFAULT_EFFORT: KimiEffort = "high";

// Reasoning effort per Claude call. Claude Fable 5.1 always reasons; "max" is
// its slowest and its most thorough.
export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

// An SVG chart (SPEC.md §2): a figure whose media is inline SVG. Wherever
// a model reads one — Analyze on it, the assistant acting on it — the call
// goes to Claude Opus 5.5 with the whole source (lib/derive/svg-chart.ts),
// whatever the feature's model: reading a drawing from its code is where
// Opus 5.5 leads, and GLM 5.3 reads it as XML with no picture. High effort,
// not max: a chart of thousands of elements at max outlives the request.
export const SVG_CHART_MODEL = CLAUDE_OPUS_5_5;
export const SVG_CHART_EFFORT: ClaudeEffort = "high";

// Model per derivation type (SPEC.md §2). One place to change. GLM 5.3 for
// the tools that reason over a passage or answer the reader; GLM 5.3 Flash
// for the readings, which find and copy passages into structure. Extract
// (DISTILL) runs on GLM 5.3 (Kimi K3 while KIMI_ROUTING): a question
// against the whole document, and the quotes have to be copied exactly.
// Define runs on GLM 5.3 Flash: a
// definition is one sentence, two at most, like the glossary's, and the
// reader waits for it with the toolbar open.
export const DERIVATION_MODEL: Record<DerivationType, string> = {
  EXPLAIN: TOOL_MODEL,
  SIMPLIFY: TOOL_MODEL,
  SALIENCE: READING_MODEL,
  EXTRACT: READING_MODEL,
  SUMMARIZE: TOOL_MODEL,
  SYNTHESIS: GEMINI_ROUTING ? GEMINI_3_8_FLASH : CLAUDE_SONNET_5_5,
  FIND: READING_MODEL,
  DISTILL: KIMI_ROUTING ? KIMI_K3 : TOOL_MODEL, // Extract: the reader's question and the quotes that answer it
  FORMALIZE: TOOL_MODEL,
  ASK: TOOL_MODEL,
  COMPARE: TOOL_MODEL,
  ANALYZE: TOOL_MODEL, // an image attached goes to VISION_MODEL, an SVG chart to SVG_CHART_MODEL (api/derive)
  VOICE: CLAUDE_SONNET_5_5, // the voice command (SPEC.md §6): VOICE_MODEL below, not a chat call
  VISUALIZE: CLAUDE_OPUS_5_5, // the strongest model at drawing: the picture has to be faithful or refused (SPEC.md §20)
  DEFINE: READING_MODEL, // one word in its sentence (SPEC.md §6)
};

export const DERIVATION_EFFORT: Record<DerivationType, KimiEffort> = {
  EXPLAIN: DEFAULT_EFFORT,
  SIMPLIFY: DEFAULT_EFFORT,
  SALIENCE: DEFAULT_EFFORT,
  EXTRACT: DEFAULT_EFFORT,
  SUMMARIZE: DEFAULT_EFFORT,
  SYNTHESIS: DEFAULT_EFFORT,
  FIND: DEFAULT_EFFORT,
  DISTILL: DEFAULT_EFFORT,
  FORMALIZE: DEFAULT_EFFORT,
  ASK: DEFAULT_EFFORT,
  COMPARE: DEFAULT_EFFORT,
  ANALYZE: GLM_ROUTING ? "max" : "high", // Claude at "max" can outlive the request (Visualize did)
  VOICE: DEFAULT_EFFORT,
  VISUALIZE: "max", // not a Kimi call: VISUALIZE_EFFORT below is the effort used
  DEFINE: "low", // a word in its sentence needs little reasoning, and the reader is waiting
};

// The voice command (SPEC.md §6): a spoken command over the open document and
// the section's notes becomes pending notes with the document's quotes as
// sources. Claude Sonnet 5.5: it follows a multi-part spoken instruction and
// copies quotes exactly at a fifth of Opus 5.5's price ($2 / $10 per million
// tokens against $5 / $25), and its context holds a whole document with the
// notes; the document prefix is cached, so a second command on the same
// document reads it at a tenth of the price. Deep Thinking runs at "high",
// Fast Thinking at "low" (lib/assistant/thinking.ts).
export const VOICE_MODEL = CLAUDE_SONNET_5_5;
export const VOICE_EFFORT: Record<"fast" | "deep", ClaudeEffort> = { fast: "low", deep: "high" };

// Save as note (SPEC.md §7): an answer organized into one note, its quotes
// copied verbatim from the blocks the answer cites. The voice command's
// reasons hold: Claude Sonnet 5.5 copies quotes exactly and keeps every point.
export const ORGANIZE_MODEL = CLAUDE_SONNET_5_5;
export const ORGANIZE_EFFORT: ClaudeEffort = "medium";
export const ORGANIZE_MAX_OUTPUT_TOKENS = 16384;

// The note's assistant (SPEC.md §6): a message about the open note becomes
// an answer and, when the message asks for a change, the note as it should
// read. Claude Sonnet 5.5, for the same reasons: it follows an instruction to
// the letter and keeps every quote word for word. With the web on, the web
// feature's model answers, like every assistant surface.
export const NOTE_ASSISTANT_MODEL = CLAUDE_SONNET_5_5;
export const NOTE_ASSISTANT_EFFORT: Record<"fast" | "deep", ClaudeEffort> = { fast: "low", deep: "high" };
export const NOTE_ASSISTANT_MAX_OUTPUT_TOKENS = 32768;

// VISUALIZE (SPEC.md §20, Unitos Ultra) runs on Claude Opus 5.5 at high
// reasoning effort: the model first judges whether a picture can carry the
// passage's core idea with certainty, and draws only then. Opus 5.5 leads the
// board for vector graphics written as code, which is what a visualization
// is, and costs half of Claude Fable 5.1 for the same drawing. Not "max":
// at max the draw alone often took most of the route's 300 s, the check then
// ran past it, and the host ended the function with nothing sent, which the
// card read as an empty response.
export const VISUALIZE_MODEL = CLAUDE_OPUS_5_5;
export const VISUALIZE_EFFORT: ClaudeEffort = "high";

// The time budget of one Visualize run (the derive route's maxDuration is
// 300 s). Every model call aborts at the deadline, so the run always answers
// before the host ends the function: with the picture, or with a line that
// says the time ran out. The margin is for the save after the calls.
export const VISUALIZE_DEADLINE_MARGIN_MS = 20_000;
// The check starts only with this much time left; with less, the picture
// stands as drawn, as when the check fails.
export const VISUALIZE_CHECK_MIN_MS = 75_000;

// The check (SPEC.md §20): a second call on the same model and effort, after
// the picture is drawn and laid out. It is the one pass that sees the
// finished picture — the pass that drew it never does — so it catches what
// only the result shows: a diagram that reads as a strip, a drawing the
// reduction cut into, a caption that says more than the picture does. It
// keeps the picture, replaces it, or withdraws it. One place to turn off.
export const VISUALIZE_CHECK = true;
// Past this a picture or an animation is kept as drawn: reading back an SVG
// this large costs more than the check is worth, and one that big is rare. A
// simulation is checked on its spec whatever its size — its frames are the
// server's.
export const VISUALIZE_CHECK_MAX_SVG = 40_000;

// Kimi K3 counts its reasoning tokens against this ceiling too (Moonshot asks
// for 16000 or more), so every budget leaves room for the model to think
// before it writes. Too tight a ceiling truncates a JSON derivation mid-object
// and fails validation.
export const MAX_OUTPUT_TOKENS: Record<DerivationType, number> = {
  EXPLAIN: 16384,
  SIMPLIFY: 16384,
  SALIENCE: 24576,
  EXTRACT: 24576,
  SUMMARIZE: 24576,
  SYNTHESIS: 32768,
  FIND: 24576,
  DISTILL: 24576,
  FORMALIZE: 65536, // a long transcript's article is long
  ASK: 16384,
  COMPARE: 32768, // two documents' points, each with its spans
  ANALYZE: 32768, // three short sections, read at "max" effort: room for the reasoning
  VOICE: 16384, // a few notes with their quotes, and the short reasoning before them
  VISUALIZE: 32768, // the judgment, then a diagram spec or an SVG; an animation's SVG is long
  DEFINE: 16384, // two sentences at most; the floor Moonshot asks for
};

// The ingest-time corpus scan for recommended links (SPEC.md §13). Not a
// DerivationType — it runs as a background job, not through /api/derive. Two
// passes, the scan and the check, both at the reader's effort: the scan
// reads the whole project, and "max" over that much text outruns the request.
export const CONNECT_MODEL = READING_MODEL;
export const CONNECT_EFFORT: KimiEffort = DEFAULT_EFFORT;

// Stitch (SPEC.md §22): the assistant over the project's documents, from the
// graph. The documents are read through their skeletons (SKELETON_* below):
// a select pass reads every skeleton and names the blocks the command needs
// — ids only, at "low": a reading, not a problem to reason through. Past
// STITCH_SKELETON_BUDGET of skeleton text a route pass at "low" reads the
// gists and part summaries first and names the parts, and the select pass
// reads only those parts' lines, ranked against the command when they
// still run past the budget (lib/graph/rank.ts). The answer pass reads the
// selected blocks' real text at the reader's effort and answers with links,
// a generated document, or both. Documents under STITCH_WHOLE_THRESHOLD
// together skip every pass but the answer: the answer pass reads them
// whole. Not a DerivationType — it runs through
// /api/notebooks/[notebookId]/stitch.
// While GLM is off (GLM_ROUTING) the answer pass runs on Claude Opus 5.5:
// the links it recommends, the links it proposes to remove, the page it
// writes, and the similar links are the judgments the reader acts on. The
// route and select passes, readings of the skeletons that name ids, run on
// Claude Sonnet 5.5: a select call reads up to STITCH_SKELETON_BUDGET, and a
// block it misses the answer pass never sees.
export const STITCH_MODEL = GLM_ROUTING ? GLM_5_3 : CLAUDE_OPUS_5_5; // the answer pass
export const STITCH_SELECT_MODEL = GLM_ROUTING ? GLM_5_3_FLASH : CLAUDE_SONNET_5_5; // the route and select passes: readings of the skeletons
export const STITCH_ROUTE_EFFORT: KimiEffort = "low";
export const STITCH_SELECT_EFFORT: KimiEffort = "low";
export const STITCH_SELECT_MAX_OUTPUT_TOKENS = 16384; // a list of ids, with the short reasoning before it
export const STITCH_EFFORT: KimiEffort = "high";
export const STITCH_MAX_OUTPUT_TOKENS = 32768; // a page of whole-block references and the model's own writing
export const STITCH_WHOLE_THRESHOLD = 120_000; // chars of document text; under it the answer pass reads the documents whole
export const STITCH_SKELETON_BUDGET = 200_000; // chars of skeleton text one select call reads; past it the route pass runs first
export const STITCH_SELECTED_BUDGET = 200_000; // chars of real block text the answer pass reads
// Past STITCH_SKELETON_BUDGET the select pass reads every line in groups of
// this many chars of skeleton, the groups at once, so no line goes unread
// and no call reads more than a few documents' worth; the route pass runs
// first only past STITCH_GROUPED_MAX of skeleton (about 300 articles).
export const STITCH_SKELETON_GROUP = 60_000;
export const STITCH_GROUPED_MAX = 1_200_000;
export const STITCH_GROUP_CONCURRENCY = 6;
// The model passes together get this long; the route's limit (300 s) keeps
// the rest for storing the answer. Past it the run stops and the reader is
// told to narrow the command instead of reading a stream that ended empty.
export const STITCH_DEADLINE_MS = 270_000;
// Extract's clock (SPEC.md §4), the same as Stitch's: the route allows 300
// seconds, and past this the run stops and says it ran out of time.
export const DISTILL_DEADLINE_MS = 270_000;
// The assistant at Project scope (SPEC.md §7) reads every document whole, in one prompt,
// while the documents' text stays under this many tokens, as
// estimatedTokens counts them (lib/assistant/project-reading.ts): about 20
// documents of 15 pages each. The model takes 1,000,000 tokens; the rest is
// room for what the reader made, the conversation, and the answer. The
// documents are the first context layer, kept for an hour
// (lib/assistant/context.ts): the first message of the hour pays for them
// in full (Claude Sonnet 5.5: about $1.30 at the limit), every later
// message reads them at a twentieth of the price (about $0.03). Past the
// limit a message reads the blocks the reading passes pick for it.
export const ASSISTANT_WHOLE_TOKENS = 320_000;

// The skeleton of a document (SPEC.md §22): the document collapsed for
// Stitch — a gist, one summary per part of the contents, one line per
// block that keeps every claim and number and drops the wording. Built in
// the background after an add (lib/graph/skeleton.ts), one call per window
// of SKELETON_WINDOW_CHARS at "low": a reading, and the
// lines are copied more than composed, so GLM 5.3 Flash. Rebuilt when more than
// SKELETON_STALE_FRACTION of the document's text has changed since; under
// that the changed blocks read as their own first words, no model call.
export const SKELETON_MODEL = READING_MODEL;
export const SKELETON_EFFORT: KimiEffort = "low";
export const SKELETON_MAX_OUTPUT_TOKENS = 32768; // a line per block of the window, with the short reasoning before them
export const SKELETON_WINDOW_CHARS = 100_000;
export const SKELETON_STALE_FRACTION = 0.1;
export const SKELETON_STALE_MS = 10 * 60_000; // a build older than this is a dead run

// The contents of a document (SPEC.md §26): the parts the reader jumps
// between, each with the block it starts at. One call over the whole
// document at "low": a reading of where the parts begin,
// not a problem to reason through, and a long document at "high" outran
// the request. GLM 5.3, not Flash: a part's title and its start are what
// the reader navigates by, and Flash cut parts and misnamed them.
export const CONTENTS_MODEL = TOOL_MODEL;
export const CONTENTS_EFFORT: KimiEffort = "low";
export const CONTENTS_MAX_OUTPUT_TOKENS = 16384; // a list of titles and block ids, with the short reasoning before it

// The assistant's suggestions (SPEC.md §29): the assistant edits a rich text
// as suggestions an editor accepts or rejects. Claude Sonnet 5.5, as the voice
// command: it copies `find` exactly (a misquote is a skipped change) and
// follows many rules at once at a fifth of Opus 5.5's price, and the
// document prefix is cached, so every window and every command on the same
// document reads it from the cache. Deep Thinking at "high", Fast Thinking
// at "low". A whole document runs one call per window of the scope's text,
// SUGGEST_PARALLEL at once.
export const SUGGEST_MODEL = CLAUDE_SONNET_5_5;
export const SUGGEST_EFFORT: Record<"fast" | "deep", ClaudeEffort> = { fast: "low", deep: "high" };
export const SUGGEST_MAX_OUTPUT_TOKENS = 32768; // room for the reasoning and the ops
// The one pass (lib/assistant/one-pass.ts): a scope this long or shorter is
// read in one call, the whole document as context and the answer by
// reference; a rewrite of all of it is about 10,000 output tokens. Longer
// goes by the windows.
export const ONE_PASS_MAX_CHARS = 40_000;
export const SUGGEST_CHECK_MAX_OUTPUT_TOKENS = 8192; // the check's reasoning and the ops it drops
export const SUGGEST_MAX_OPS = 80; // per call: a window's worth; more is a model running away
export const SUGGEST_WINDOW_CHARS = 8_000; // a window's full rewrite is about 2,500 output tokens: under a minute
export const SUGGEST_WINDOW_ROWS = 60; // short lines and empty paragraphs take an op each: a window's rows stay under SUGGEST_MAX_OPS
export const SUGGEST_MAX_WINDOWS = 12; // per command, about 16,000 words; past it the reader selects words or names a section
export const SUGGEST_PARALLEL = 4; // windows at once: the gateway's rate limits
export const SUGGEST_MAX_NEW_CHARS = 100_000; // new text per command, across its windows
export const SUGGEST_DEADLINE_MS = 270_000; // the route allows 300 s; windows not started by then are reported

// The merge of notes (SPEC.md §6): the reader drops a note on another and
// picks Merge with AI, and the model writes the one note that replaces both.
// It rewrites the reader's own words, so it reasons at the reader's effort.
export const MERGE_MODEL = TOOL_MODEL;
export const MERGE_EFFORT: KimiEffort = DEFAULT_EFFORT;

// The gist of a note — the phrase its collapsed row shows (SPEC.md §6): a
// five-word label from a short text, so the lowest effort.
export const GIST_MODEL = READING_MODEL;
export const GIST_EFFORT: KimiEffort = "low";

// The starter of the assistant bar (SPEC.md §7): one short question about
// the selected words, shown in the bar's empty box; Tab takes it. It runs
// each time the bar opens on new words, before the reader has asked for
// anything, so the cheapest Claude at the lowest effort.
export const STARTER_MODEL = CLAUDE_HAIKU_5_5;
export const STARTER_EFFORT: KimiEffort = "low";
export const STARTER_MAX_OUTPUT_TOKENS = 512;

// The intent of the words typed in the assistant's box in the graph (SPEC.md
// §22): Ask or Task, shown while the reader types. It runs at each pause in
// the typing, before the reader has sent anything, so the cheapest Claude at
// the lowest effort, and a one-word answer.
export const INTENT_MODEL = CLAUDE_HAIKU_5_5;
export const INTENT_EFFORT: KimiEffort = "low";
export const INTENT_MAX_OUTPUT_TOKENS = 256;

// A command that changes the graph's structure (SPEC.md §22): a tree, or
// groups by what the command says. The reader waits for the nodes to move,
// and the model reads titles and gists only, so the cheapest Claude at the
// lowest effort.
export const STRUCTURE_MODEL = CLAUDE_HAIKU_5_5;
export const STRUCTURE_EFFORT: KimiEffort = "low";
export const STRUCTURE_MAX_OUTPUT_TOKENS = 3000;

// The clean-up of voice typing (SPEC.md §6): the words just typed by voice,
// written again without the fillers, the false starts, and the repeats. It
// runs when the microphone turns off and the reader waits for it, so the
// cheapest Claude at the lowest effort.
export const VOICE_CLEAN_MODEL = CLAUDE_HAIKU_5_5;
export const VOICE_CLEAN_EFFORT: KimiEffort = "low";
export const VOICE_CLEAN_MAX_OUTPUT_TOKENS = 4096;

// The conversation title (SPEC.md §7): the phrase the conversations list
// shows for a conversation of the sidebar assistant, written once from its
// first message and first answer. A few words from a short text, so the
// cheapest Claude at the lowest effort.
export const CONVERSATION_TITLE_MODEL = CLAUDE_HAIKU_5_5;
export const CONVERSATION_TITLE_EFFORT: KimiEffort = "low";
export const CONVERSATION_TITLE_MAX_OUTPUT_TOKENS = 2048;

// The link title (SPEC.md §13): the phrase the links panel shows for a link
// with no description, written once from the passage at each end. A few
// words from two short texts, so the cheapest Claude at the lowest effort.
export const LINK_TITLE_MODEL = CLAUDE_HAIKU_5_5;
export const LINK_TITLE_EFFORT: KimiEffort = "low";
export const LINK_TITLE_MAX_OUTPUT_TOKENS = 2048;

// The assistant's reply in the Feedback box (SPEC.md §18): a few sentences
// from a short conversation and the guide. The cheapest Claude writes it.
export const FEEDBACK_REPLY_MODEL = CLAUDE_HAIKU_5_5;
export const FEEDBACK_REPLY_EFFORT: KimiEffort = "low";
export const FEEDBACK_REPLY_MAX_OUTPUT_TOKENS = 2048;

// Speaker voices (SPEC.md §6, Voice): who speaks in a document that is a
// conversation, found once per document when Read aloud first reads it. The
// cheapest Claude at the lowest effort: the reader waits for it before the
// first word. With labels in the document the call reads the names alone
// (about 200 tokens); with none it reads the first SPEAKER_VOICES_LINE_CHARS
// characters of each block, at most SPEAKER_VOICES_MAX_LINES blocks.
export const SPEAKER_VOICES_MODEL = CLAUDE_HAIKU_5_5;
export const SPEAKER_VOICES_EFFORT: KimiEffort = "low";
export const SPEAKER_VOICES_MAX_OUTPUT_TOKENS = 8192;
export const SPEAKER_VOICES_LINE_CHARS = 160;
export const SPEAKER_VOICES_MAX_LINES = 600;

// The grammar check of the page editor and the note editor (SPEC.md §29): a
// few paragraphs per call, each paragraph's mistakes as the exact wrong
// words, the replacement, and why. It runs in the background as the reader
// writes, so the cheapest reader at the lowest effort.
export const GRAMMAR_MODEL = READING_MODEL;
export const GRAMMAR_EFFORT: KimiEffort = "low";
export const GRAMMAR_MAX_OUTPUT_TOKENS = 8192; // the short reasoning and a few issues per paragraph

// The parse passes — the URL core, structure, and layout passes (SPEC.md §2)
// — run on Claude Opus 5.5 at high effort, the strongest reader of a page's
// own HTML. The passes answer with ops by block index, and what the parse
// gets wrong every later tool inherits — a heading read as a paragraph, a
// figure row split, a caption dropped — so the parse gets the strongest
// model, not the cheapest. The figure rules stay the code's
// (lib/parse/structure.ts, layout.ts: a figure with media is never
// dropped), whatever the model. The effort was "max" until 2026-12-28: the
// reader waits for the passes with the progress card open, and at "max" the
// layout pass alone took 70 s of an 86 s add (9,600 output tokens, most of
// them reasoning). "high" reasons less, so the passes answer sooner and
// cost less. The layout pass reads the page's whole HTML against the
// request's time budget (modelPassDeadline), and a pass that outruns it is
// skipped and the mechanical parse stands. A claude- id here runs through
// lib/claude.ts; any other id through lib/kimi.ts (lib/model-call.ts), with
// the same prompts, so the model is one constant.
export const PARSE_MODEL = CLAUDE_OPUS_5_5;
export const PARSE_EFFORT: ClaudeEffort = "high";
// The thorough window of a URL import's passes (lib/parse/hedge.ts): the
// passes reason at PARSE_EFFORT for this long from their start. A pass that
// has not answered by then starts again at PARSE_QUICK_EFFORT beside the
// first call, and the first answer is the pass's. 30 s of thorough reading,
// then a quick answer, keeps an add of a long page near a minute.
export const PARSE_THOROUGH_MS = 30_000;
export const PARSE_QUICK_EFFORT: ClaudeEffort = "low";

// The vision check (SPEC.md §2, lib/parse/vision-check.ts): the last pass
// of a URL import reads pictures of the page and of the reader's rendering
// side by side, so it runs on the model that reads images. VISION_CHECK=off
// in the environment turns it off. Up to this many pictures per set.
export const VISION_CHECK_MODEL = VISION_MODEL;
export const VISION_CHECK_EFFORT: KimiEffort = "high";
export const VISION_CHECK_TILES = 8;

// The upload assistant's review and instruction check (SPEC.md §15). Not a
// DerivationType — it runs before ingest, not through /api/derive.
export const UPLOAD_MODEL = PARSE_MODEL;

// Handwritten documents (SPEC.md §16): Import PDF's judgment and conversion
// read page images, and run on Claude Opus 5.5 at high effort. Not
// DerivationTypes: classification runs inside Import PDF, conversion as a
// background job. The client is lib/claude.ts.
export const HANDWRITTEN_MODEL = CLAUDE_OPUS_5_5;
export const HANDWRITTEN_EFFORT: ClaudeEffort = "high";
export const CLASSIFY_MODEL = HANDWRITTEN_MODEL;
export const CONVERT_MODEL = HANDWRITTEN_MODEL;
// A scan of printed pages reads inside the add, against its time limit
// (lib/handwritten/convert.ts transcribePages): print reads at low effort.
export const SCAN_EFFORT: ClaudeEffort = "low";

export const ANNOTATIONS_SECTION_TITLE = "Annotations";

// A streaming derivation commits HTTP 200 the moment the stream opens, so a
// failure after that reports in-band: the stream ends with this token and the
// reason. The client splits it off and shows the reason, never a silent stall.
// The heartbeat spaces before the first text delta (lib/derive/text-stream.ts)
// leave with the text's leading whitespace.
export const STREAM_ERROR_TOKEN = "\u0000error\u0000";

export function splitStreamError(text: string): { text: string; error: string | null } {
  const at = text.indexOf(STREAM_ERROR_TOKEN);
  if (at === -1) return { text: text.trimStart(), error: null };
  const reason = text.slice(at + STREAM_ERROR_TOKEN.length);
  // A reason with a status code or a provider's JSON (a server from before
  // the routes worded every reason, a proxy) is not for the reader: the
  // plain line shows, and the reason goes to the console.
  const raw = RAW_REASON.test(reason.trim());
  if (raw) console.warn("stream failed:", reason.slice(0, 500));
  return {
    text: text.slice(0, at).trimStart(),
    error: reason && !raw ? reason : modelCallFailed(),
  };
}

const RAW_REASON = /^\d{3}\b|[{}]|^(failed to fetch|request failed)/i;

// The token with no reason, or a raw one, falls back to the assistant's
// plain line (SPEC.md §7). Only the client splits streams, so the language
// comes from the cookie, same as lib/api.ts.
function modelCallFailed(): string {
  if (typeof document === "undefined") return translate("en", "assistant.failedServer");
  const value = document.cookie.match(new RegExp(`(?:^|; )${LANG_COOKIE}=([^;]+)`))?.[1];
  return translate(isLang(value) ? value : "en", "assistant.failedServer");
}

// EXPLAIN, SIMPLIFY, and ANALYZE persist their annotation before the stream
// closes, then the stream ends with this token + the note id. The client splits it off, so
// the card can delete its annotation and a refresh always finds the stored mark.
export const STREAM_NOTE_TOKEN = "\u0000note\u0000";

// The sidebar assistant's plan (SPEC.md §7): the answer streams, then the
// token, then the plan as JSON — the actions the reader approves in the
// plan card, and the warnings for the ones that did not validate.
export const STREAM_PLAN_TOKEN = "\u0000plan\u0000";

export function splitStreamPlan(text: string): {
  text: string;
  plan: ProjectPlan | null;
} {
  const at = text.indexOf(STREAM_PLAN_TOKEN);
  if (at === -1) return { text, plan: null };
  let plan: ProjectPlan | null = null;
  try {
    const parsed = JSON.parse(text.slice(at + STREAM_PLAN_TOKEN.length)) as Partial<ProjectPlan>;
    // elsewhere: the other documents' actions, which go to the edit notice.
    plan = { actions: parsed.actions ?? [], warnings: parsed.warnings ?? [], elsewhere: parsed.elsewhere ?? [], ...(parsed.extract ? { extract: parsed.extract } : {}) };
  } catch {
    // Still streaming, or cut off: no plan yet.
  }
  return { text: text.slice(0, at).trimEnd(), plan };
}

export function splitStreamNote(text: string): { text: string; noteId: string | null } {
  const at = text.indexOf(STREAM_NOTE_TOKEN);
  if (at === -1) return { text, noteId: null };
  return {
    text: text.slice(0, at),
    noteId: text.slice(at + STREAM_NOTE_TOKEN.length) || null,
  };
}

// Similar links (SPEC.md §13, lib/links/similar.ts): one small run per link
// the reader makes. The stitch feature's model answers, at a low effort and
// with a short answer; past STITCH_WHOLE_THRESHOLD the reading passes pick
// the blocks first, as for a Stitch command.
export const SIMILAR_LINKS_EFFORT: KimiEffort = "low";
export const SIMILAR_LINKS_MAX_OUTPUT_TOKENS = 4096;
