// The intent of what is typed in the assistant's box in the graph (SPEC.md
// §22): Ask (the reader wants an answer) or Task (the reader wants the
// assistant to make or change something in the project). The box shows the
// intent while the reader types, before anything is sent. Two readings give
// it: the rules below, in the browser, at each key; and the cheapest model,
// once the typing pauses (`POST /api/notebooks/[notebookId]/intent`). The
// model's reading of the same words wins. The intent is a label only: what
// the assistant does with the command is the route's own decision
// (lib/graph/stitch.ts).
//
// A new intent is one more entry in INTENTS, one more line in the prompt
// (lib/prompts/intent.ts), one more word in the dictionary, and one more
// icon in the box.

export const INTENTS = ["ask", "task"] as const;
export type Intent = (typeof INTENTS)[number];

/** The longest text the route reads. */
export const INTENT_MAX_CHARS = 600;
/** Under this many characters the model is not asked: the rules answer. */
export const INTENT_MIN_CHARS = 8;

// The words that ask for links, in the languages a command is most often
// typed in. A link is stored only when the model says the command asks for
// links AND the reader's own words name one: the model's reading alone is
// not enough to put links in the project. The list is wide on the verbs for
// linking and leaves out words a command to extract uses ("related to",
// "about the relation between").
const LINK_WORDS: RegExp[] = [
  /\b(?:inter|hyper)?link(?:s|ed|ing)?\b/i,
  /\bconnect(?:s|ed|ing|ion|ions)?\b/i,
  /\bcross[-\s]?referenc(?:e|es|ed|ing)\b/i,
  /\btie\b[^.?!\n]{0,60}\btogether\b/i,
  /链接|連結|连接|連接|关联|關聯|串联|串聯|连起来|連起來|联系起来|聯繫起來/,
  /\b(?:enlaza\w*|enlace\w*|vincul\w*|conect\w*)/i, // es, pt
  /\b(?:relie\w*|lien|liens|lier|connecte\w*)\b/i, // fr
  /\b(?:verkn(?:ü|ue)pf\w*|verbind\w*|verlink\w*)/i, // de
  /リンク|関連付け|結びつけ|つなげ|つなぐ/, // ja
  /링크|연결/, // ko
];

/** The text names a link: one of the words that ask for links is in it. */
export function namesLinks(text: string): boolean {
  return LINK_WORDS.some((rx) => rx.test(text));
}

// The words that ask the assistant to write a page: a verb of making, then
// a thing that is written.
const PAGE_WORDS: RegExp[] = [
  /\b(?:write|draft|make|create|generate|compose|produce|build|prepare|put together)\b[^.?!\n]{0,60}\b(?:page|document|doc|memo|report|brief|briefing|outline|essay|summary|table|timeline|list)\b/i,
  /(?:写|撰写|起草|生成|做|整理)[^。？！\n]{0,20}(?:一页|页面|文档|报告|备忘录|摘要|总结|提纲|大纲|表格|时间线|清单)/,
];

// The words that ask the assistant to remove links, or to change the project.
const CHANGE_WORDS: RegExp[] = [
  /\b(?:remove|delete|drop|prune|unlink|clean up|get rid of)\b/i,
  /删除|移除|去掉|清理|删掉/,
];

// How a question opens, and how it ends.
const QUESTION_OPEN =
  /^(?:what|why|how|who|whom|whose|when|where|which|is|are|was|were|does|do|did|has|have|had|should|would|will|explain|tell me|describe|compare|summari[sz]e|define)\b/i;
const QUESTION_OPEN_ZH = /^(?:什么|为什么|为何|怎么|怎样|如何|谁|哪|是否|有没有|解释|说明|比较|总结)/;
const QUESTION_END = /[?？]\s*$|[吗呢]\s*$/;

/** The rules' reading of the words: the intent, and whether the rules are
    sure of it. A reading that is not sure is Ask until the model answers. */
export function ruleIntent(text: string): { intent: Intent; sure: boolean } {
  const words = text.trim();
  if (!words) return { intent: "ask", sure: false };
  const question = QUESTION_END.test(words) || QUESTION_OPEN.test(words) || QUESTION_OPEN_ZH.test(words);
  const makes = namesLinks(words) || PAGE_WORDS.some((rx) => rx.test(words)) || CHANGE_WORDS.some((rx) => rx.test(words));
  // "What links these two reports?" has a word for linking and is a
  // question: the rules are sure of neither, and the model reads it.
  if (makes && question) return { intent: "ask", sure: false };
  if (makes) return { intent: "task", sure: true };
  return { intent: "ask", sure: question };
}

/** The intent the box shows for the words now in it. answered: what the
    model said of these exact words, when it has. shown: the words the box
    last showed an intent for, and that intent. While the reader goes on
    typing the same command, the intent shown stays until a sure rule or the
    model says otherwise, so the label does not flip at each key. */
export function intentOf(text: string, answered: Intent | undefined, shown: { text: string; intent: Intent } | null): Intent {
  if (answered) return answered;
  const rule = ruleIntent(text);
  if (rule.sure) return rule.intent;
  const words = text.trim();
  if (shown && shown.text && words.startsWith(shown.text)) return shown.intent;
  return rule.intent;
}
