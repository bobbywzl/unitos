// UI strings of the works surfaces, the guide dialog, and the feedback
// button. zh glossary: dict/common.ts. Every key exists in both languages —
// zh's type enforces it. In the guide dialog every tool and every side panel
// tab is one card: a name key and a body key that stands alone.

export const en = {
  // Works shelf
  corpora: "Projects",
  newWork: "New project",
  untitledProject: "Untitled project",
  deleteProjectTitle: "Delete “{title}”?",
  deleteProjectNotes: "The project, its sections, and all its notes go. This cannot be undone.",
  deleteProjectKeeps: "These documents are in this project only. They stay in the library, with their words; Add a document › Library puts one in a project again:",
  deleteProjectKeepsNone: "Its documents stay in the library and in their other projects.",
  deleteProject: "Delete project",
  corpusTitle: "Project title",
  renameCorpus: "Rename project",
  // Work card
  sectionCountOne: "{n} section",
  sectionCountOther: "{n} sections",
  documentCountOne: "{n} document",
  documentCountOther: "{n} documents",
  pendingCount: "{n} pending",
  moreActionsFor: "More actions for {title}",
  projectActions: "Project actions",
  notes: "Notes",
  rename: "Rename",
  // Offline copy (SPEC.md §17, Unitos Ultra): the menu item, the card's badge
  saveOffline: "Save for offline",
  removeOffline: "Remove offline copy",
  savingOffline: "Saving for offline…",
  savingOfflinePages: "Saving pages…",
  savingOfflineFiles: "Saving images…",
  progressCounting: "Counting…",
  offlineBadge: "Offline",
  offlineNeedsUltra: "Save for offline is Unitos Ultra.",
  offlineSaved: "Saved for offline. It opens without a connection.",
  offlineSaveFailed: "Save for offline failed. Try again.",
  // Welcome flow (first visit): the splash, then the nudges — the onboarding
  // feature look: the target glows, one small translucent caption beside it
  welcomeName: "Welcome {name}",
  welcomeTagline: "Unitos Notebook, your all-powerful notemaker",
  nudgeProject: "Start here: press New project. A project binds documents and notes.",
  nudgeDocument: "Add more documents with +: a PDF, a web page, a video, or Google Drive.",
  nudgeSelect: "Select any passage of the text. A toolbar appears: the Assistant, Explain, Simplify, Comment, and colors.",
  nudgeRail:
    "The side panel: Assistant, Graph, Notes, Annotations, Extract. Open one and explore.",
  nudgeTools:
    "Extract answers one question with quotes. Contents, top left, jumps to any part of the article.",
  nudgeMerge: "Hold a note over another note until the ring closes. The two join into one note.",
  nudgeFloat: "Hold a note and drag it onto the article. The note floats there while you read.",
  nudgeFullPage: "The four arrows open the notes full page: every note of the project, and each section as a board.",
  nudgeBoard: "Click a section's title to open it as a board: its notes side by side, filling the screen.",

  // Companions (SPEC.md §23): the web apps for the steps around dissecting a
  // document that Unitos does not do, under Projects on the dashboard.
  companions: "Companions",
  companionsIntro:
    "Web apps for the steps around a document that Unitos does not do. Each opens in a new tab.",
  companionsBefore: "Before the reading",
  companionsAfter: "After the reading",
  companionSponsored: "Sponsored",
  companionMathpix:
    "A photo of handwriting or maths becomes text and LaTeX. Unitos converts a whole handwritten PDF; this is for one formula.",
  companionPdf24:
    "Split, merge, rotate, and OCR a PDF before it goes into a project. Unitos takes a PDF whole.",
  companionConnectedPapers:
    "The papers around one paper, for deciding what is worth dissecting in the first place.",
  companionDeepl:
    "Translate loose text and whole files. Unitos translates an open document's blocks, not a file you are sending on.",
  companionOverleaf: "Write the LaTeX the notes feed, with the notes beside it.",
  companionZotero: "Keep and cite the references a project's documents rest on.",
  companionAnki: "Turn the notes into cards that come back until they stick.",
  nudgeSettings: "Settings live under More. Open it to connect Google Drive.",
  nudgeDrive: "Link Google Drive: add a file straight from your Drive, no download.",
  nudgeDone: "Got it",
  // Guide dialog
  guideLabel: "Guide",
  guideTitle: "Guide",
  guideDistillHeader: "Extract",
  guideDistillBody: "Ask one question. Get the quotes that answer it.",
  guideDistillNotesBody: "Click a quote to jump to it. Add to notes saves it as a pending note.",
  guideCircleHeader: "Circle & ask",
  guideCircleBody: "Hold and circle part of a figure or equation, then ask about it.",
  guideCirclePagesBody: "On a handwritten page, drag the highlighter over a part, then ask.",
  guideSelectHeader: "Select text",
  guideDefine: "Define",
  guideDefineBody: "The meaning of one word in this sentence.",
  guideAssistant: "Assistant",
  guideAssistantBody: "Ask a question or give a command about the selection.",
  guideExplain: "Explain",
  guideExplainBody: "A short explanation, tuned to your background.",
  guideSimplify: "Simplify",
  guideSimplifyBody: "The selection in plain words.",
  guideColors: "Colors",
  guideColorsBody: "Highlight the selection.",
  guideComment: "Comment",
  guideCommentBody: "Comment on the selection.",
  guideAddTo: "Add to",
  guideAddToBody: "Save the selection as a note.",
  guideLink: "Link across texts",
  guideLinkBody: "Link the selection to another passage.",
  guideVoice: "Voice",
  guideVoiceBody: "Read the selection aloud.",
  guideDistill: "Extract",
  guidePanelHeader: "Side panel",
  guidePanelNotesBody: "The open document's notes. Hold a note to drag it or merge it.",
  guidePanelAssistantBody: "Ask about the page or the whole project.",
  guidePanelDistillBody: "Every extraction of the open document.",
  guidePanelAnnotations: "Annotations",
  guidePanelAnnotationsBody: "Every highlight, comment, explanation, and link.",
  guidePanelEdits: "History",
  guidePanelEditsBody: "Every edit and deletion in the project.",
  guidePanelGraphBody: "The project's documents and links. Stitch works across them.",
  guidePanelReaderViewBody: "Two documents at once.",
  // Collapse (SPEC.md §28) and Contents (SPEC.md §26): the article's own controls.
  guideCollapseHeader: "Collapse",
  guideCollapseBody: "Every block shows its core: what it really says, in plain words.",
  guideCollapseWholeBody: "Click a collapsed block to read it whole.",
  // The reading position and the left-off mark (SPEC.md §6).
  guideLeftOffHeader: "Where you left off",
  // Keys (guide-dialog.tsx): every key the reader answers to.
  guideKeysHeader: "Keys",
  guideKeyEscape: "Close the open card or dialog.",
  guideKeyUndo: "Undo.",
  guideKeyRedo: "Redo.",
  guideKeyCopy: "Copy the selection.",
  guideKeyEnter: "Send. Shift + Enter starts a new line.",
  guideKeySaveNote: "Save the note.",
  guideKeyIndent: "Indent or outdent a list line.",
  guideKeyPick: "Pick a document in the graph.",
  guideKeyPlay: "Play or pause.",
  guideKeySeek: "Back or forward 5 seconds.",
  guideKeyFullscreen: "Full screen.",
  guideKeySelectAll: "Select all text.",
  guideKeyExtend: "Grow or shrink the selection.",
  guideKeyQueueDecide: "Pending note: accept or reject.",
  guideKeyQueueMove: "Pending note: next or previous.",
  guideKeyQueueEdit: "Pending note: edit.",
  guideKeyQueueJump: "Pending note: jump to its quote.",
  guideKeyList: "Document list: move, jump by letter, open a folder, reorder.",
  guideLeftOffBody: "A document opens where you left off, on any device.",
  // The release notifications (SPEC.md §18, lib/releases.ts): one per release, on the dashboard.
  release20260924Title: "New: Collapse, the annotations full page, By document, Conversations",
  release20260924Body:
    "- **Collapse** — the button at the top right of the article, beside Extract. Every block shows its core: what it really says, in plain words. Click a collapsed block to read it whole.\n- **Annotations full page** — the four arrows in the Annotations tab: every annotation of the project, grouped by document. Every kind of annotation now carries one color everywhere: comment blue, explain violet, simplify green, analyze teal, visualize magenta, assistant Unitos orange.\n- **By document** — on the notes full page: the project's notes as a grid, one column per document, one row per section. The notes tray now shows the open document's notes only.\n- **Conversations** — at the top of the Assistant tab: your conversations of the project, one click to open each. New conversation keeps the old one. The scope and thinking rows sit right above the box.\n- **Drag an annotation onto a note** — the note gets the quote, a row that opens the annotation, and the annotation's text.\n- **Contents** stays at the top left as you scroll.\n\nThe controls that are new glow until you press them. Open the guide with the ? at the top right of the reader, or More › Guide on a phone.",
  release20260925Title: "New: Define",
  release20260925Body:
    "- **Define** — select one word in any document: an article, a PDF, a transcript, slides, a sheet, a blank document. Not on Chinese text. Define is the first row of the AI toolbar, under the highlight colors. It gives the meaning the word has in that sentence, in plain words, tuned to your background. A key term shows the glossary's definition at once. Nothing is saved.\n\nThe controls that are new glow until you press them. Open the guide with the ? at the top right of the reader, or More › Guide on a phone.",
  release20260925bTitle: "New: the reader opens where you left off",
  release20260925bBody:
    "- **Where you left off** — a document opens where you left off, in any tab and on any device you sign in on.\n- **The left-off mark** — a small ribbon above the block marks the place, so you can find it again after you scroll away.\n\nOpen the guide with the ? at the top right of the reader, or More › Guide on a phone.",
  release20261103Title: "New: Read aloud for the whole document",
  release20261103Body:
    "- **Read aloud** — the button at the top right of the article, beside Collapse. It reads the document aloud from where you are to the end, in the same natural voice as Read aloud on a selection. The paragraph being read is marked, and the page follows it. Press it again to pause; ✕ stops.\n\nThe controls that are new glow until you press them.",
  release20261116Title: "New: write on a document with a pen",
  release20261116Body:
    "- **Jot** — on an iPad, or any screen with a pen, press Jot at the foot of the reader and write over the document. The jottings stay with the paragraph they are written on. A finger still scrolls and selects. The bar holds the pen, the eraser, five colors, two widths, and Undo.\n- **Finger selection** — on a touch screen, draw a finger along a line to select its words. The tools open when the finger lifts.",
  release20261105Title: "New: the highlighter on pages",
  release20261105Body:
    "- **The highlighter on pages** — on a handwritten page, a drag now paints a haze instead of drawing a loop. Drag again for more lines. The haze is what Ask, Explain, and Comment read, and a color keeps it as a highlight. Loops drawn before stay as they are.",
  // Feedback button
  feedback: "Feedback",
  feedbackBug: "bug",
  feedbackIdea: "idea",
  feedbackOther: "other",
  feedbackPlaceholder: "What happened, or what would help?",
  feedbackFailed: "Not sent. Try again.",
  feedbackSent: "Sent ✓",
  feedbackSending: "Sending…",
  feedbackSend: "Send",
  // Photos and links on feedback (SPEC.md §18)
  feedbackAddPhoto: "Add photo",
  feedbackAddPhotoTitle: "Attach a photo: a screenshot of what happened",
  feedbackAddLink: "Add link",
  feedbackLinkPlaceholder: "Paste a link, then press Enter",
  feedbackLinkInvalid: "That is not a link. It must start with http:// or https://.",
  feedbackPhotoFailed: "The photo did not upload. Try again.",
  feedbackPhotoLimit: "At most {n} photos.",
  feedbackLinkLimit: "At most {n} links.",
  feedbackRemovePhoto: "Remove this photo",
  feedbackRemoveLink: "Remove this link",
  // A reply to feedback: a notification on the dashboard (SPEC.md §18). The
  // card reads this title, the feedback's message, then the reply.
  feedbackReplyTitle: "Reply to your feedback",
  // Share target: /share, where a shared URL or file lands
  shareAddTitle: "Add to a project",
  shareAddChoose: "Choose a project",
  shareAddNothing: "Nothing to add. Share a link or a PDF to Unitos from another app.",
  shareAddNoProjects: "No projects yet. Create one first.",
  shareAddGoHome: "Go to Projects",
  shareAddFailed: "Not added. Try again.",
  // Shared with you shelf
  sharedWithYou: "Shared with you",
  byOwner: "by {name}",
  sharedBadge: "Shared · {n}",
  // Notifications (SPEC.md §18): one pop-up over the dashboard
  notifications: "Notifications",
  dismiss: "Dismiss",
  dismissAll: "Dismiss all",
  notificationCount: "{n} of {total}",
  // The not-found page under a project's URL (SPEC.md §12)
  projectNotFoundBody: "This project was deleted, or it is no longer shared with you.",
};
