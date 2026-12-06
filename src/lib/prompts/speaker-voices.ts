// SPEAKER VOICES: who speaks in a document that is a conversation (SPEC.md
// §6, Voice), so Read aloud reads each speaker in a voice of their own. Not
// a derivation — nothing lands in a note — so it is not in promptTemplates.

/** The speakers' names are known (the document labels them): a voice's
    gender for each. */
export function speakerGendersPrompt(ctx: { title: string; names: string[] }): string {
  return [
    `A document titled "${ctx.title}" is a conversation. Its speakers, as the document labels them:`,
    ...ctx.names.map((name, i) => `${i}. ${name}`),
    "",
    "A voice will read each speaker aloud. Say which voice fits each speaker: female or male.",
    "1. Decide by the name. A name that says neither is unknown.",
    '2. A role with no name ("Host", "Q", "Interviewer", "Speaker 1") is unknown.',
    "3. Answer every speaker, in the order given.",
    "",
    'Return ONLY JSON: {"genders": ["female" | "male" | "unknown", …]}',
  ].join("\n");
}

/** The document has no labels: the speakers, and who speaks each line.
    `lines` are the document's blocks, each cut to its first words. */
export function speakerLinesPrompt(ctx: { title: string; lines: { index: number; text: string }[] }): string {
  return [
    `A document titled "${ctx.title}" may be a conversation written with no speaker labels: an interview, a podcast, a panel.`,
    "Each line below is one block of the document, cut to its first words.",
    "Say who speaks each line.",
    "1. A line is spoken when it is a speaker's own words: a question the interviewer asks, the answer that follows. The title, a heading, an introduction, and a line that tells about the conversation are not spoken.",
    "2. Tell the speakers apart by the conversation: a question and its answer are two speakers; an answer that runs over several lines is one speaker.",
    "3. Name a speaker only from what the document says: the title, the introduction, one speaker addressing another. A speaker it never names is a role: Interviewer, Guest, Speaker 2.",
    "4. gender is the voice that fits the speaker's name: female or male. A name that says neither, and a role, is unknown.",
    "5. The same speaker keeps the same index everywhere.",
    "6. A document that is not a conversation, or one speaker alone: return no speakers and no lines.",
    "",
    'Return ONLY JSON: {"speakers": [{"name": "…", "gender": "female" | "male" | "unknown"}], "lines": [[<line index>, <speaker index>], …]}',
    "Leave out the lines that are not spoken.",
    "",
    "Lines (index. text):",
    ...ctx.lines.map((line) => `${line.index}. ${line.text}`),
  ].join("\n");
}
