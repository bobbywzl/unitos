**Intent:** At Project scope the assistant reads a project of about 20 documents whole in one prompt, and names and cites each document it answers from.

**Files:**
- `src/lib/derive/config.ts`: `ASSISTANT_WHOLE_TOKENS` (320,000) takes the place of `ASSISTANT_WHOLE_THRESHOLD` (120,000 characters).
- `src/lib/assistant/project-reading.ts`: `estimatedTokens`, `projectReadsWhole`; the reading passes run only past the limit.
- `src/app/api/assistant/route.ts`: a project that fits is rendered with no text cut and no ranking; a message that names another document runs at Project scope; the message carries the rule on documents.
- `src/lib/assistant/scope.ts`: `otherTitles`.
- `src/lib/prompts/synthesis.ts`: `ACROSS_DOCUMENTS_RULE`.
- `src/lib/digest/render.ts`: the documents layer opens with the list of the documents.
- `scripts/qa/project-whole-check.ts`, `scripts/qa/seed-twenty.mjs`, `scripts/qa/ui-twenty-documents.mjs`: the checks.
- `SPEC.md` §7.

**Decisions:**
- The limit is 320,000 estimated tokens, not the model's 1,000,000: the first message of an hour pays for the documents in full (about $1.30 at the limit on Claude Sonnet 5.5). A lower limit sends a project of 20 papers to the reading passes, which read picked blocks only.
- This page scope is unchanged: a message on the open document does not pay for the whole project. It reads the other documents through the project lookup.
- The token count is an estimate from characters, set high, not a call to the token counting API: no extra request per message.
