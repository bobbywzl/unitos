# read-aloud-pick

**Intent:** The Read aloud button, pressed with no text highlighted, lets the reader click the word the reading starts at.

**Files:**
- `src/components/reader/read-aloud-pick.tsx`: new. The pick (cursor, tint on the word under the pointer, the click) and `piecesFromWord`.
- `src/components/reader/reader-interactions.tsx`: the button turns the pick on and off; `readFromWord` starts the reading.
- `src/app/globals.css`: the pick cursor.
- `src/lib/i18n/dict/reader.ts`, `reader.zh.ts`: Click a word, and the button's tooltip.
- `SPEC.md`: §6 Voice.

**Decisions:**
- The button no longer reads from the reading position at once: a press with no highlight always asks for a word.
- A press outside the article turns the pick off.
- A click on a block drawn as its core reads that block whole.
