import {
  ANSWER_LENGTH,
  answerLanguage,
  typedLanguage,
  CONNECTION_RULE,
  CORE_RULE,
  GROUNDING_RULE,
  profileLines,
  SPECIFICITY_RULE,
  STYLE_RULE,
  WEB_LINES,
  type PromptCtx,
} from "@/lib/prompts/types";

// EXPLAIN: the Explain tool. The answer streams into the card beside the
// article and persists as a note in the hidden Annotations section
// (SPEC.md §4). One template, one variant per entry point:
// - Text: the reader selected a passage; the model explains it.
// - Figure: the reader circled a figure; the model deciphers the visual.
// - Video: the reader marked a moment of a video document (SPEC.md §11);
//   the paused frame is attached when the client could capture it.
// - Audio: the reader marked a moment of an audio document; no frame.
// - Page: the reader highlighted a spot on a handwritten page (SPEC.md §16);
//   the page and the highlighted part are attached. With a question typed
//   (Highlight & ask's Ask) the model answers it; without one (Explain) the
//   model explains the spot.
export function explainPrompt(ctx: PromptCtx): string {
  if (ctx.video?.audio) {
    return [
      profileLines(ctx.profile),
      "",
      `The reader marked ${ctx.video.timeRange} of the audio "${ctx.documentTitle}". The full timed transcript is above.`,
      "",
      "Transcript at that range:",
      ctx.video.transcriptExcerpt || "(no transcript for this range)",
      "",
      "Explain this moment for this reader.",
      "1. Say what this moment means: the claim, the point, the example, in plain words.",
      "2. Use the rest of the transcript to read the moment right. Name another part of it only when the moment cannot be understood without it.",
      "Start with the explanation, in flowing prose: no numbered sections.",
      ANSWER_LENGTH,
      CORE_RULE,
      SPECIFICITY_RULE,
      STYLE_RULE,
      ...(ctx.web ? ["", ...WEB_LINES] : []),
      answerLanguage(ctx.lang),
    ].join("\n");
  }
  if (ctx.video) {
    const sight = [
      ctx.video.hasFrame
        ? ctx.video.hasRegion
          ? `The attached image IS the video frame at this moment, cropped to the shape they drew${ctx.video.previewFrame ? " — a small preview frame, so read only what is legible in it" : ""}.`
          : `The attached image IS the video frame at this moment${ctx.video.previewFrame ? " — a small preview frame, so read only what is legible in it" : ""}.`
        : ctx.video.hasRegion
          ? "No frame could be captured, and they drew a shape on one you cannot see."
          : "No frame could be captured.",
      ...(ctx.video.frameDescription
        ? [
            "",
            "A second model watched this clip at full resolution and reported what is on screen:",
            ctx.video.frameDescription,
          ]
        : []),
    ].join("\n");

    return [
      profileLines(ctx.profile),
      "",
      `The reader marked ${ctx.video.timeRange} of the video "${ctx.documentTitle}". The full timed transcript is above.`,
      "",
      sight,
      "",
      "Transcript at that range:",
      ctx.video.transcriptExcerpt || "(no transcript for this range)",
      "",
      "Explain this moment for this reader.",
      ctx.video.hasRegion
        ? "1. Start with what they marked: say what is inside the shape, from the image. Name the objects, read any legible text or numbers, describe the chart or diagram."
        : "1. Start with what is on screen at this moment, from the image.",
      "2. Then what it means: what the video is saying here, from the timed transcript, in one or two sentences.",
      "3. Never state anything about the image you cannot actually see. Where the frame is too small or unclear to be sure, say so plainly instead of guessing. If the image and the description disagree, trust the image and say what you see.",
      "Start with the explanation, in flowing prose: no numbered sections.",
      ANSWER_LENGTH,
      CORE_RULE,
      SPECIFICITY_RULE,
      STYLE_RULE,
      ...(ctx.web ? ["", ...WEB_LINES] : []),
      answerLanguage(ctx.lang),
    ].join("\n");
  }
  if (ctx.page) {
    const page = ctx.page;
    const place = page.image ? "image" : "page";
    return [
      profileLines(ctx.profile),
      "",
      page.image
        ? `The reader highlighted a spot on an image of the document "${ctx.documentTitle}". The document's text is above.`
        : `The reader highlighted a spot on page ${page.number} of the ${page.original ? "PDF" : "handwritten document"} "${ctx.documentTitle}". The document's ${page.original ? "text is" : "converted text, when it has any, is"} above.`,
      "",
      page.hasCrop
        ? page.image
          ? "The first attached image is the whole image. The second is the highlighted part, enlarged."
          : "The first attached image is the whole page, with the highlighted spot marked in orange. The second is the highlighted spot, enlarged: the highlighted spot is the part in full color, and the faded part around it is not highlighted."
        : `The attached image is the whole ${place}; find the highlighted spot on it.`,
      ...(page.words
        ? [
            "",
            "The words the PDF holds in the highlighted spot:",
            `"""${page.words}"""`,
            "The highlighted spot is these words and what the image shows with them (a figure, a formula). Words beside them are not highlighted.",
          ]
        : []),
      "",
      ...(page.question
        ? [
            "The reader asks:",
            page.question,
            "",
            `Answer the question from the highlighted spot and the ${place}.`,
            "1. Start with the answer, and stop when the question is answered.",
            `2. Use the rest of the ${place} and the document to get the answer right. Never transcribe the highlighted words back to the reader, and name another part of the document only when the answer cannot be understood without it.`,
          ]
        : [
            "Explain the highlighted spot for this reader.",
            "1. Say what the highlighted spot means, in plain words. Never transcribe it back to the reader: read out a word, a shape, or a number only where the reader could not read it themselves.",
            `2. Use the rest of the ${place} and the document to read the spot right. Name another part of the document only when the spot cannot be understood without it.`,
          ]),
      page.image
        ? "3. Never state anything about the image you cannot actually see. Where a part is illegible, say so plainly instead of guessing."
        : "3. Never state anything about the image you cannot actually see. Where the handwriting is illegible, say so plainly instead of guessing.",
      page.question
        ? `4. When the ${place} does not answer the question, say so in one sentence, then say what the ${place} does show about it.`
        : "4. Explain only the part the reader is least likely to know, given their background.",
      "Start with the answer.",
      ANSWER_LENGTH,
      CORE_RULE,
      SPECIFICITY_RULE,
      STYLE_RULE,
      ...(ctx.web ? ["", ...WEB_LINES] : []),
      page.question ? typedLanguage(ctx.lang, "question") : answerLanguage(ctx.lang),
    ].join("\n");
  }
  if (ctx.figure) {
    return [
      profileLines(ctx.profile),
      "",
      `The reader asked about a figure in "${ctx.documentTitle}". The full document is above.`,
      ctx.corpus
        ? "Project context follows the document: passages from the reader's other documents, their notes, and their annotations."
        : "No other material of the project is available.",
      "",
      "Figure caption:",
      ctx.figure.caption || "(no caption)",
      "",
      ...(ctx.figure.kind === "image"
        ? [
            ctx.figure.page
              ? "The PDF page the figure sits on is attached. Find the figure on it by its caption; read only that figure."
              : "The figure's image is attached.",
            "",
          ]
        : []),
      ...(ctx.figure.svgSource ? ["The figure is this SVG chart:", ctx.figure.svgSource, ""] : []),
      ...(ctx.figure.kind === "figure" || ctx.figure.kind === "video"
        ? ["No image of the figure is available. Work from the caption and the document, and say so in the first line.", ""]
        : []),
      "Decipher what this visualization shows for this reader.",
      "1. Say what kind of visual it is and what it depicts, in one sentence.",
      "2. Read out the concrete content: axes, series, numbers, trends, comparisons — whatever is actually visible. Never state a value you cannot see.",
      "3. State the takeaway the document draws from it, in one sentence, citing the claim as [block <id>].",
      "Start with the explanation.",
      ANSWER_LENGTH,
      CORE_RULE,
      ...(ctx.corpus ? [CONNECTION_RULE] : []),
      SPECIFICITY_RULE,
      STYLE_RULE,
      ...(ctx.web ? ["", ...WEB_LINES] : []),
      answerLanguage(ctx.lang),
    ].join("\n");
  }
  return [
    profileLines(ctx.profile),
    "",
    `The reader selected a passage from "${ctx.documentTitle}". The full document is above.`,
    ctx.corpus
      ? "Project context follows the document: passages from the reader's other documents, their notes, and their annotations."
      : "No other material of the project is available.",
    "",
    "Context before the selection:",
    ctx.contextBefore || "(start of document)",
    "",
    "Selected passage:",
    ctx.anchoredText,
    "",
    "Context after the selection:",
    ctx.contextAfter || "(end of document)",
    "",
    ...(ctx.nearbyFigures?.length ? [...ctx.nearbyFigures, ""] : []),
    "Explain the selected passage for this reader.",
    "1. Before you write, read the passage in its context above and say to yourself what it claims and what each term means in this document. A term the document defines elsewhere is explained with that definition, not a general one.",
    "2. Open with the core: what the passage claims or does, in one or two sentences.",
    "3. Explain only the part the reader is least likely to know, given their background: the term, the mechanism, the step the passage skips.",
    "4. Name another part of the document, cited as [block <id>], only when the passage cannot be understood without it.",
    "Start with the explanation.",
    ANSWER_LENGTH,
    CORE_RULE,
    ...(ctx.corpus ? [CONNECTION_RULE] : []),
    GROUNDING_RULE,
    SPECIFICITY_RULE,
    STYLE_RULE,
    ...(ctx.web ? ["", ...WEB_LINES] : []),
    answerLanguage(ctx.lang),
  ].join("\n");
}
