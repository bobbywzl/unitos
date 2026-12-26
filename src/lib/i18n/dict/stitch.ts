// UI strings of the graph's assistant (code: stitch) and the generated content, both in the graph
// (SPEC.md §22). zh glossary: dict/common.ts — stitch 缝合 · generated
// document 生成文档 · pick(为缝合选中节点) 选取.

export const en = {
  generated: "Generated content",
  generatedEmpty: "Nothing generated yet.",
  generatedFrom: "From the command: {command}",
  generatedToggleTitle: "Generated documents",
  openGenerated: "Open",
  blockCount: "{n} blocks",
  deleteGeneratedTitle: "Delete",
  confirmDeleteGenerated: "Delete this generated document? Its annotations go with it. Notes that quote it keep their quotes.",

  // The assistant's box in the graph and on a generated document (stitch-box.tsx)
  stitch: "Assistant",
  stitchTitle: "Assistant",
  stitchPlaceholder: "Search or ask",
  stitchFollowUp: "Ask a follow-up",
  stitchPageAsk: "How did I do?",
  stitchThread: "Conversation",
  stitchPagePlaceholder: "What should change?",
  stitchSend: "Send",
  stitchStop: "Stop",
  stitchExpand: "Assistant",
  stitchCollapse: "Close",
  // Which documents the command reads: the nodes picked in the graph, or
  // every document when none is picked.
  stitchScopeAll: "Every document ({n})",
  stitchScopePicked: "{n} documents picked",
  stitchScopePickedOne: "1 document picked",
  stitchPick: "Pick documents",
  stitchPickTitle: "Pick documents",
  stitchPickDone: "Done",
  stitchPickClear: "Clear",
  stitchPickClearTitle: "Clear picks",
  stitchUnpick: "Remove",
  // The chips. Each says what it makes: the first two answer in the box,
  // the third asks for links, the fourth for a page.
  stitchSuggestGather: "Extract the points on…",
  stitchSuggestContradict: "Find where these documents contradict each other",
  stitchSuggestConnect: "Link the passages that answer…",
  stitchSuggestSynthesis: "Write one page that combines what they say about…",
  stitchSuggestRemove: "Remove the weak links",
  stitchSuggestTree: "Show as a tree",
  stitchSuggestGroups: "Group by topic",
  // A command that changed the graph's structure (SPEC.md §22): the reply.
  structureTree: "The graph is a tree.",
  structureGroups: "The graph is in {n} groups.",
  structureGrid: "The graph is a grid.",
  structureNoGroups: "No links to group by. Say how to group: “group by topic”.",
  undone: "Undone",
  stitchLinksMade1: "{n} link proposed, between the documents read. Accept it under Recommended links.",
  stitchLinksMadeN: "{n} links proposed, between the documents read. Accept them under Recommended links.",
  // Added to a reply when the model wanted to make links and the command named none.
  stitchLinksHeld: "No links were made: this command did not ask for links. Say \"link these passages\" to get them.",
  stitchDocumentMade: "Page written: {title}",
  stitchOpenDocument: "Open",
  stitchNothingStored: "Nothing was stored.",
  stitchFailed: "The assistant failed. {reason}",
  stitchViewer: "Viewers can read the documents. Ask an editor to ask the assistant.",
  // What was read of each document (StitchDocument). A document not read
  // shows why; a transcript that failed shows the stored reason.
  stitchDocumentsRead: "Read {read} of {total} documents",
  stitchNotEnoughRead: "The assistant did not run. It needs two documents it can read.",
  stitchUnitText: "blocks",
  stitchUnitTranscript: "transcript lines",
  stitchUnitConverted: "converted blocks",
  stitchDocumentRead: "{n} {unit} read",
  stitchDocumentTranscriptPending: "Not read: the transcript is still being written",
  stitchDocumentTranscriptStale: "Not read: the last transcription run did not finish",
  stitchDocumentTranscriptFailed: "Not read: transcription failed. {detail}",
  stitchDocumentTranscriptNone: "Not read: no transcript yet. Open the document to transcribe it",
  stitchDocumentConversionPending: "Not read: conversion to text is still running",
  stitchDocumentConversionFailed: "Not read: conversion to text failed. {detail}",
  stitchDocumentConversionNone: "Not read: handwritten and not converted to text yet",
  stitchDocumentNoText: "Not read: no text",

  // The search panel (assistant-search.tsx)
  search: "Search",
  // The intent of the words typed (lib/graph/intent.ts): the search panel's
  // first row and the Send button read it.
  intentAsk: "Ask",
  intentTask: "Task",
  searchDocuments: "Documents",
  searchLinks: "Links",
  searchText: "Text",
  searchRecommended: "Recommended",
  searchNone: "No matches",
  // A link the assistant proposes to remove
  removalRemove: "Remove",
  removalKeep: "Keep",
  removalRemoved: "Removed",
  removalKept: "Kept",
};
