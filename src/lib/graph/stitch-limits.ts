// Stitch's sizes that the box and the route share (SPEC.md §22). Apart from
// lib/graph/stitch.ts, which is server code: the box imports this.

/** The characters of one earlier turn the box sends back with a command.
    A reply can be a full extraction, longer than this: the turn is cut, the
    route refuses nothing, and the model still reads what was asked and the
    start of what was answered. */
export const STITCH_TURN_MAX = 20_000;

/** The links one command may propose. Few, so each is worth an Accept. */
export const STITCH_LINKS_MAX = 8;
/** The links of one command between one pair of documents, when three or
    more documents are read: the links reach across the documents. */
export const STITCH_LINKS_PER_PAIR = 3;
/** The links of one command that may end on an annotation a tool wrote (an
    explanation, a simplification, an analysis). Few: the reader's own
    notes and annotations count for more than a tool's output. */
export const STITCH_LINKS_AI_ENDS = 2;
/** The links of one command that may end in the same block. */
export const STITCH_LINKS_PER_PASSAGE = 2;
/** The links of one command, between one pair of documents, that may end
    in the same part of a document. One, so a pair's links spread over the
    parts of each document. */
export const STITCH_LINKS_PER_PART = 1;
/** The sources one text part of a generated document keeps. Each is a
    Stitch link (lib/links/stitch-link.ts). */
export const STITCH_SOURCES_PER_PART = 3;
/** The links of the project the answer pass is shown, newest first, when a
    command names links: what it may propose to remove, and what it must not
    propose again. */
export const STITCH_LINK_LIST_MAX = 80;
/** The characters of each passage in a link's line. */
export const STITCH_LINK_QUOTE_MAX = 90;
/** The annotations and the notes of the project the answer pass is shown,
    newest first, when a command names links: what a link may end on. */
export const STITCH_NOTE_LIST_MAX = 60;
/** The characters of an annotation's or a note's own words in its line.
    Long enough for a reader's whole note: a note cut short is misread. */
export const STITCH_NOTE_TEXT_MAX = 600;
/** The characters of a context line: the one sentence under a quote of a
    link that says what the quote is about. */
export const STITCH_CONTEXT_MAX = 240;
