// UI strings of the outline surfaces. zh glossary: dict/common.ts. Every key
// exists in both languages — zh's type enforces it.

export const en = {
  // Notes full page header (notes/page.tsx, outline.tsx)
  reader: "Reader",

  // Search and empty states
  searchNotes: "Search notes",
  noNotesMatch: "No notes match “{query}”.",
  emptySections: "No sections yet. Add one to start taking notes.",
  emptyTrayPrefix: "No sections yet. Add one on the ",
  notesFullPage: "notes full page",
  emptyTraySuffix: ".",

  // Sections
  addSection: "Add section",
  addSectionBtn: "Section",
  sectionTitle: "Section title",
  renameSection: "Rename section",
  reorderSection: "Drag to reorder section {title}",

  // Note cards
  addNoteBtn: "Note",
  writeNotePlaceholder: "Write a note (markdown)",
  // The save state at the top of a note being edited (SPEC.md §6)
  saving: "Saving…",
  saved: "Saved",
  saveFailed: "Not saved",
  savedOffline: "Saved offline",
  waitingSync: "Waiting to sync",
  // Two saves of one note from the same text (lib/notes/conflict.ts): lines
  // both changed are kept twice, under these marker lines.
  savedBoth: "Saved · both versions kept",
  conflictOther: "Changed in two places at once. The other version:",
  conflictYours: "Your version:",
  conflictEnd: "End of the two versions. Keep one, then delete these marker lines.",
  // Hold to drag (SPEC.md §6): a hold anywhere on a note picks it up. One
  // short line: the tip sits on the cards around the one under the pointer.
  holdToDrag: "Hold to move",
  holdToDragPage: "Hold to move",
  holdToMoveCard: "Hold to move",
  holdToDragTile: "Open",
  // A section's board (SPEC.md §6): the section's notes filling the screen as tiles.
  openBoardTitle: "Open board",
  boardSections: "Sections inside",
  boardEmpty: "No notes in this section yet.",
  openNoteTitle: "Open this note",
  pendingLabel: "Pending",
  acceptTitle: "Accept (Enter)",
  rejectTitle: "Reject (Backspace)",
  editTitle: "Edit",
  noteText: "Note text",
  // The note's title and body (SPEC.md §6).
  titlePlaceholder: "Title",
  gistTitleTip: "Written by AI",
  noteTitleLabel: "Note title",
  // The note floats: dragged out of the tray, over the article, and back.
  dockBack: "Back to the tray",
  dockBackTitle: "Dock",
  dropToDock: "Let go to put the note back in the tray",
  floatingLabel: "In a floating card over the article",
  floatingTitle: "Note",
  dropLinkIntoNote: "Drop the link into this note",
  copy: "Copy",
  copied: "Copied",
  copyTitle: "Copy",
  noteDeleted: "Note deleted",
  notesDeleted: "{n} notes deleted",
  undoDeleteTitle: "Undo",
  undoPostedTitle: "Undo",
  sectionDeleted: "“{title}” deleted",
  sectionDeletedNotes: "“{title}” deleted · {n} notes",
  sectionDeletedOneNote: "“{title}” deleted · 1 note",
  highlightDeleted: "Highlight deleted",
  commentDeleted: "Comment deleted",
  annotationDeleted: "Annotation deleted",
  conversationDeleted: "Conversation deleted",
  undoSectionDeleteTitle: "Undo",
  sectionUndoFailed: "The section did not come back: {reason}. History keeps it: Restore is on its row.",
  editCanceled: "Edit canceled",
  undoCancelTitle: "Undo",
  deleteFailed: "The note was not deleted and is back in its place: {reason}",
  // Words kept when their note went (SPEC.md §6, lib/notes/gone.ts).
  keptAsNewNote: "This note was deleted elsewhere. Your words are kept in a new note.",
  historyRestoreMergeTitle: "Undo merge",
  // A quote whose place the document no longer has (SPEC.md §6).
  quoteSourceLost: "The quote is in the note. Its passage changed in the document, so it has no source.",
  // The merge's Undo, once the merged note changed (SPEC.md §6).
  mergeEditedSince: "Edited since the merge",
  // The voice command's recording, kept after a send that failed (SPEC.md §6).
  sendCommandAgain: "Send again",
  sendCommandAgainTitle: "Send again",
  discardCommand: "Discard the recording",
  anchorUnresolvedTitle: "Anchor unresolved. Quoted text: {quote}",
  unresolvedLabel: "unresolved:",

  // Ticker selection (upper-right of every accepted note)
  selectNote: "Select note",
  // What the circle is for: the tray has merge, pin, delete; the notes full page adds compare.
  selectNoteTitle: "Select",
  selectNoteTitleCompare: "Select",
  selectedCount: "{n} selected",
  merge: "Merge",
  // A merged note's seam (lib/notes/join.ts): the subtitle over a note's
  // text when the note had no title. Dimmed, and deleted like any line.
  mergedNote: "Merged note",
  // A quote in a note points back to the reader (SPEC.md §6).
  quoteJump: "Jump to quote",
  quoteUnresolved: "Quote lost",
  // A quote whose document was deleted keeps its words (SPEC.md §5).
  quoteDocumentDeleted: "Document deleted",
  deletedDocument: "Deleted document",
  // A quote dragged from the reader (lib/quote-drag.ts): the caret says where it lands.
  dropQuoteHere: "Drop here",
  dropQuoteIntoNote: "Drop to add",
  mergeTitle: "Merge",
  // Merging (SPEC.md §6): a note held over another until the ring closes, or
  // a card dropped on the floating note card, joins the text as it is. Merge
  // with AI is the ticker's other bulk action.
  mergeWithAi: "Merge with AI",
  mergeWithAiTitle: "Merge with AI",
  joinText: "Join text",
  joinTextTitle: "Put the text into this note as it is",
  merging: "Merging with AI…",
  mergeStopTitle: "Stop",
  mergedNotes: "{n} notes merged into one",
  undoMergeTitle: "Undo",
  dropNote: "Drop to merge",
  dropQuoteSectionTop: "Let go to make a new note at the top of {section}",
  dropQuoteSectionEnd: "Let go to make a new note at the end of {section}",
  dropAnnotation: "Drop to add",
  // An annotation reference in a note (lib/annotation-reference.ts): the
  // row's second line, its tooltip, and the annotation beside the note on the
  // notes full page (annotation-side.tsx).
  annotationReference: "Annotation",
  annotationReferenceTitle: "Open this annotation",
  // The quote symbol in an annotation reference's box (markdown.tsx): the
  // words the annotation is anchored to, and the jump to them.
  annotationQuoteJump: "Jump to this quote in the reader: “{quote}”",
  annotationQuote: "The quote: “{quote}”",
  // The log lines an annotation reference lands (lib/annotation-reference.ts): who said each
  referenceYou: "You",
  referenceAssistant: "Assistant",
  annotationJump: "Jump to this annotation in the reader",
  annotationGone: "This annotation was deleted. History can restore it.",
  pin: "Pin",
  unpin: "Unpin",
  pinnedLabel: "Pinned",
  clearSelection: "Clear selection",
  holdToMerge: "Hold to merge",

  // Pending queue
  pendingHeader: "Pending · {n}",
  acceptAll: "Accept all",
  acceptAllTitle: "Accept all",
  noteRejected: "Note rejected",
  undo: "Undo",

  // Note structure: the header row's id and collapse, Collapse all, the compare view
  noteIdTitle: "Copy {id}",
  copyNoteId: "Copy note ID",
  collapseNote: "Collapse note",
  expandNote: "Expand note",
  collapseAll: "Collapse all",
  collapseAllTitle: "Fold every note to one line",
  copyAnnotationId: "Copy annotation ID",
  annotationIdTitle: "Copy {id}",
  collapseAnnotation: "Collapse annotation",
  expandAnnotation: "Expand annotation",
  expandAllAnnotationsTitle: "Show every annotation whole",
  collapseAllAnnotationsTitle: "Fold every annotation to one line",
  expandAll: "Expand all",
  expandAllTitle: "Show every note whole",
  compare: "Compare",
  compareTitle: "Compare",
  compareCount: "Compare · {n} notes",
  layoutColumns: "Side by side",
  layoutRows: "Stacked",
  // The notes tray holds the open document's notes (SPEC.md §6): the line
  // under the queue counts the pending notes the notes full page holds.
  pendingElsewhere: "{n} pending in other documents · Notes full page",
  pendingElsewhereTitle: "More pending notes",
  // Document columns (SPEC.md §6): the project's notes as a grid over the page,
  // one column per document, one row per section.
  documentColumns: "Document columns",
  notesViewMenu: "View",
  groupBy: "Group by",
  groupByEdited: "Last edited",
  groupBySection: "Section",
  groupByDocument: "Document",
  groupByWeek: "Week added",
  groupByMonth: "Month added",
  groupByTitle: "Title, A to Z",
  groupProject: "Project",
  groupUntitled: "No title",
  groupWeekOf: "Week of {date}",
  notesScope: "Which notes show",
  scopeProject: "All notes",
  scopeProjectTitle: "Whole project",
  scopeDocument: "This document",
  scopeDocumentTitle: "This document",
  byDocumentTitle: "Compare documents",
  byDocumentHint: "One column per document, one row per section. A note sits under the document it was written in or quotes.",
  byDocumentCount: "{n} documents",
  byDocumentEmpty: "No notes yet. Select text and press Add to notes.",
  projectColumn: "Project",
  addToCompare: "Add note…",
  removeFromCompare: "Remove from compare",
  notesLabel: "Notes",

  collapseSectionTitle: "Collapse",
  addNoteTitle: "Add note",
  addNoteInTitle: "Add note",
  // Voice command (SPEC.md §6)
  speakNote: "Command",
  speakNoteTitle: "Voice command",
  stopRecording: "Stop",
  voiceNoteTranscribing: "Transcribing…",
  voiceStagePlan: "Reading the document…",
  voiceStageWrite: "Writing the notes…",
  voiceNoteEmpty: "Nothing was recorded.",
  voiceNoteUnsupported: "This browser cannot record audio.",
  micDenied: "Microphone access was refused. Allow it in the browser to speak a command.",
  deleteSectionTitle: "Delete section",
  addSectionTitle: "Add section",
  pinTitle: "Pin",
  unpinTitle: "Unpin",
  deleteSelectedTitle: "Delete",
  deleteNoteTitle: "Delete this note",
  undoRejectTitle: "Undo",

  // The note editor's bar (note-editor.tsx): every tool's tooltip names the
  // tool on the first line and the key or the typed shortcut on the second.
  // {mod} is ⌘ on a Mac and Ctrl elsewhere.
  tipUndo: "Undo\n{mod}+Z",
  tipRedo: "Redo\nShift+{mod}+Z",
  tipLineMenu: "Line style",
  lineText: "Text",
  tipLineText: "Text",
  tipHeading1: "Heading 1",
  tipHeading2: "Heading 2",
  tipHeading3: "Heading 3",
  tipBulletedList: "Bulleted list",
  tipDashList: "Dash list",
  tipNumberedList: "Numbered list",
  tipChecklist: "Checklist",
  tipQuote: "Quote",
  tipBold: "Bold\n{mod}+B",
  tipItalic: "Italic\n{mod}+I",
  tipUnderline: "Underline\n{mod}+U",
  tipColor: "{color}",
  tipOutdent: "Outdent\nShift+Tab",
  tipIndent: "Indent\nTab",
  tipImage: "Image",
  // The tray's editor has the core tools; the notes full page adds H1, indent, and the image.
  tipColors: "Text color",
  // The note's history (SPEC.md §12): who wrote and edited this note, and when.
  history: "History",
  historyTitle: "History",
  historyCreated: "wrote the note",
  historyEdited: "edited the note",
  historyRestore: "Restore",
  historyRestoreTitle: "Restore",
  historyShow: "Show text",
  historyHide: "Hide text",
  repliesTitle: "{n} replies",
  // The source count's tooltip: how many, then each document once.
  sourceTitle: "1 source · {titles}",
  sourcesTitle: "{n} sources · {titles}",
  taskToggleTitle: "Tick",
};
