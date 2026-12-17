# claude/clean-assistant-chat

**Intent:** make the assistant chat clean on desktop and phone: no scope, thinking, or Web control; a new conversation on every opening; a summary as a conversation; every conversation in the list; full screen with a big microphone on a phone.

**Files:**
- `src/lib/assistant/scope.ts`: new, picks This page or Project from the message.
- `src/app/api/assistant/route.ts`: takes scope `auto` and resolves it.
- `src/components/assistant/assistant-panel.tsx`: the scope row, the summary card, the History button, and the first load of the newest conversation removed; `askSummary`; the box's layout below md; Send only with a message.
- `src/components/assistant/web-chip.tsx`, `thinking-chips.tsx`, `src/lib/assistant/thinking.ts`: the web always on, thinking always Auto, no chip.
- `src/components/reader/reader-interactions.tsx`, `video/assistant-card.tsx`, `outline/note-assistant.tsx`, `phone/phone-assistant.tsx`: the chips removed; the phone page's box with the big microphone.
- `src/components/reader/workspace.tsx`: below md the assistant covers the screen.
- `src/lib/i18n/dict/assistant*.ts`: unused keys removed, one placeholder.
- `SPEC.md`, `CLAUDE.md`, `scripts/qa/*`: the rules and the checks.

**Decisions:**
- The scope is picked by words, no model call. This page is the default: it reaches the other documents through the tools.
- The tasks (contradictions, gaps, unsourced) show only with no document open.
- A summary in the chat has no Regenerate: the stored summary answers.
- The assistant history page has no button; it stays at its address.
- Below md the Drive button is hidden: the paperclip's file picker reaches Drive.
- The phone page still opens on the project's newest conversation.
