**Intent:** Give the assistant under every open note what the sidebar assistant reads: the reader's selection, the project's other documents, and the notes on them.

**Files:**
- `src/app/api/notes/[noteId]/assistant/route.ts`: the selection in the body, the project overview and the project lookup's tools, other notes with their document, quotes checked against every document of the project, the new quotes returned with their place.
- `src/lib/prompts/note-assistant.ts`: the selection, the notes' documents, rules 4a and 4b.
- `src/lib/notes/assistant-quotes.ts`: finds each new quote of a change in one block of the project.
- `src/components/outline/note-assistant.tsx`: the quote chip for the reader's selection, the panel open until folded, quotes passed on Accept.
- `src/components/outline/note-card.tsx`, `floating-note-editor.tsx`: Accept attaches each new quote as a source, as a dropped quote.
- `SPEC.md` §6.

**Decisions:**
- The panel shows under every open note until the reader folds it (before: an Assistant chip until pressed). A browser that stored "closed" keeps it folded.
- The note's assistant keeps its own route and its Accept / Reject change card; it does not take the sidebar's actions (document edits, new notes, attachments).
- A quote with skipped words or over several blocks gets no source.
