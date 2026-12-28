import { namesLinks } from "@/lib/graph/link-words";
import type { StructureKind } from "@/lib/graph/structure";

// A command that changes the graph's structure (SPEC.md §22), read in the
// browser before anything is sent: "show this as a tree", "group these",
// "back to the grid". The rules answer three things: whether the words are
// about the structure at all, which structure they name, and whether they
// say nothing more than that (plain). A plain command runs at once with no
// model. A command that says more ("group by topic", "a tree from the 2019
// memo") goes to the structure route, where the cheapest model reads it
// with the documents' titles. Words that are not about the structure go to
// the assistant as before.

const TREE = /\b(?:tree|trees|hierarch(?:y|ies|ical))\b|树|层级|层次/i;
const GROUPS =
  /\b(?:clouds?|clusters?|clustered|clustering|groups?|grouped|grouping|buckets?|categor(?:y|ies|i[sz]e))\b|云|分组|聚类|归类|分类|按主题/i;
const GRID = /\bgrid\b|网格|格子/i;
/** Words about the structure that name none. */
const GENERAL =
  /\b(?:layout|lay\s+out|arrange|rearrange|re-arrange|organi[sz]e|reorgani[sz]e|restructure|structure)\b|排列|布局|整理|重组|结构/i;

// What sends a command to the assistant instead: a question, and a command
// that makes a page or removes links (lib/graph/intent.ts reads the same).
const QUESTION =
  /[?？]\s*$|[吗呢]\s*$|^(?:what|why|how|who|whom|whose|when|where|which|is|are|was|were|does|do|did|has|have|had|should|would|will|explain|tell me|describe|compare|summari[sz]e|define|find|extract|list)\b|^(?:什么|为什么|为何|怎么|怎样|如何|谁|哪|是否|有没有|解释|说明|比较|总结|提取|找出)/i;
const OTHER_TASK =
  /\b(?:write|draft|compose|create|generate|produce|prepare|remove|delete|prune|unlink)\b|写|撰写|起草|生成|删除|移除|去掉|删掉/i;

// The words a plain command is made of, beside the structure's own word.
const PLAIN_WORDS = new Set([
  "show", "display", "view", "see", "make", "turn", "switch", "change", "put", "set", "use", "draw", "lay", "out",
  "arrange", "rearrange", "organize", "organise", "reorganize", "reorganise", "restructure", "structure", "layout",
  "this", "that", "these", "those", "it", "them", "the", "a", "an", "my", "our", "all", "every", "everything",
  "graph", "map", "mode", "documents", "document", "docs", "nodes", "cards", "project",
  "as", "in", "into", "to", "like", "on", "up", "back", "again", "now", "please", "me", "of", "and", "with", "by",
  "links", "link", "linked",
]);
const PLAIN_ZH = /[把将这个些图谱图表文档节点全部所有显示成为变成做排列布局整理用以按照链接视图模式回到恢复请的一下，。！\s]/g;

export type StructureRule = {
  /** The structure the words name; null = they name none, the model reads them. */
  kind: StructureKind | null;
  /** The words say the structure and nothing more: it runs with no model. */
  plain: boolean;
};

/** The rules' reading of a command: null when the words are not about the
    graph's structure. */
export function ruleStructure(text: string): StructureRule | null {
  const words = text.trim();
  if (!words || words.length > 400) return null;
  if (QUESTION.test(words) || OTHER_TASK.test(words)) return null;
  const kinds: StructureKind[] = [];
  if (TREE.test(words)) kinds.push("tree");
  if (GROUPS.test(words)) kinds.push("groups");
  if (GRID.test(words)) kinds.push("grid");
  if (kinds.length === 0 && !GENERAL.test(words)) return null;
  // "Link the passages in each group": a command to link is the assistant's.
  if (namesLinks(words) && !/\bby\s+links?\b|按链接/i.test(words)) return null;
  const kind = kinds.length === 1 ? kinds[0] : null;
  if (!kind) return { kind: null, plain: false };
  const rest = words
    .replace(TREE, " ")
    .replace(GROUPS, " ")
    .replace(GRID, " ")
    .replace(PLAIN_ZH, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !PLAIN_WORDS.has(w));
  return { kind, plain: rest.length === 0 };
}
