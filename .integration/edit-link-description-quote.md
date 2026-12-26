**Intent:** Let a reader change a recommended link's description before Accept, and change a link's description and quote from a click on the link's words in the document.

**Files:**
- `src/app/api/links/[linkId]/route.ts`: `accept` with `reason` in one PATCH; `resize` grows or shrinks an end's quote by one word.
- `src/lib/links/quote-resize.ts`: the word step, pure.
- `src/lib/links/reason-drafts.ts`: the typed description of a recommended link, kept per tab until Accept.
- `src/components/graph/link-detail.tsx`, `link-panel.tsx`, `graph-overlay.tsx`, `all-links.tsx`: the description box on recommended links; Accept and Accept all send the draft.
- `src/app/n/[notebookId]/page.tsx`: each link mark carries its end and the other end's quote.
- `src/components/reader/block-view.tsx`, `src/components/docs/annotation-marks.tsx`: a click on a link's words asks for the link card.
- `src/components/reader/reader-interactions.tsx`: the link card opens on that click; + and − on the quote, Select, Open.
- `src/lib/links/pick.ts`: `OPEN_LINK_EVENT`, `stay` on a pick.
- `scripts/qa/quote-resize-check.ts`, `scripts/qa/ui-link-edit.mjs`: checks.
- `SPEC.md`, `CLAUDE.md`: §13 and the vocabulary.

**Decisions:**
- A recommended link's typed description is a draft sent with Accept, not saved on its own: a saved reason turns a Stitch link into a made link.
- In the block reader a plain click on a link's words opens the link card; before, it went to the other end. The chain, Open on the card, and Ctrl/⌘ click still go there.
- The quote changes by one word a press (+ and − at each side), and Select for other words; no drag handles.
