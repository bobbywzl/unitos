// The scope of a message (SPEC.md §7), decided from the message itself: the
// reader never picks This page or Project. A message that names the project,
// its documents as a group, or a reading across documents runs at Project
// scope; every other message runs at This page while a document is open,
// where the other documents still ride as their gists and parts and the
// tools read their text. With no document open every message is Project
// scope. The signals are words, never a model call, as in depth.ts.
// Client-safe: no imports.

export type AssistantScope = "document" | "notebook";

// The project, its documents as a group, or a reading across them.
const PROJECT =
  /\b(project|notebook|corpus|all (the |of the |my |these )?(documents|docs|files|papers|articles|sources|readings)|every (document|doc|file|paper|article|source)|each (document|doc|file|paper|article|source)|(other|both|two|three|four|five|several|multiple|these|those) (documents|docs|files|papers|articles|sources)|across (the |my |all |these )?(documents|docs|files|papers|articles|sources|everything)|between (the |these |those |my )?(documents|docs|files|papers|articles|sources)|which (document|doc|file|paper|article|source)|(another|other|any) (document|doc|file|paper|article|source)|all (my |the )?notes|everything i('ve| have) (read|added|uploaded))\b|项目|所有文档|全部文档|每[个篇份]文档|其他文档|别的文档|另一[个篇份]文档|哪[个篇份]文档|这[些几两]个?[篇份]?文档|文档之间|跨文档|所有(文章|文件|资料|笔记)|全部(文章|文件|资料|笔记)|其他(文章|文件|资料)|哪[个篇份](文章|文件)/i;

// A message that only continues the one before it: its scope is that one's.
const FOLLOW_UP = /^\s*(yes|yes please|ok|okay|sure|go ahead|do it|go on|continue|more|and\b.{0,40}|what about .{0,40}|why|how so|好|好的|可以|继续|然后呢|为什么|还有呢?)[.!?。！？]?\s*$/i;

/** The scope a message runs at. `open` = a document is open; `previous` is
    the reader's message before this one, when the conversation has one. */
export function chooseScope(input: { message: string; open: boolean; previous?: string }): AssistantScope {
  if (!input.open) return "notebook";
  if (PROJECT.test(input.message)) return "notebook";
  if (input.previous && FOLLOW_UP.test(input.message) && PROJECT.test(input.previous)) return "notebook";
  return "document";
}
