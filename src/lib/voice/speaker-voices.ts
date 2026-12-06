import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  SPEAKER_VOICES_EFFORT,
  SPEAKER_VOICES_LINE_CHARS,
  SPEAKER_VOICES_MAX_LINES,
  SPEAKER_VOICES_MAX_OUTPUT_TOKENS,
} from "@/lib/derive/config";
import { callForJson } from "@/lib/derive/json-call";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { speakerGendersPrompt, speakerLinesPrompt } from "@/lib/prompts/speaker-voices";
import type { UsageMeta } from "@/lib/usage";
import {
  conversationLikely,
  labeledSpeakers,
  MAX_SPEAKERS,
  NO_SPEAKERS,
  readText,
  type DocumentSpeaker,
  type Gender,
  type SpeakerVoices,
} from "@/lib/voice/speakers";

// A document's speaker voices, found and stored (SPEC.md §6, Voice;
// Document.speakerVoices). Found once per document, when Read aloud first
// reads it, and again only when its words have changed:
// 1. The document's own labels (labeledSpeakers): no model call for who
//    speaks. One call of the cheapest model reads the names alone and says
//    each one's gender, so a woman is read in a woman's voice. A name the
//    stored answer already has is not asked again.
// 2. No labels, and the title or the questions say it may be a conversation
//    (conversationLikely): one call of the cheapest model reads the first
//    words of each block and says the speakers and who speaks each block.
// 3. Else no speakers, and no call.
// A failed call stores nothing: the labels still give each speaker a voice,
// and the next reading asks again.

const VERSION = 1;
const READ_TYPES = new Set(["PARAGRAPH", "HEADING", "LIST"]);

type TextBlock = { id: string; type: string; text: string };

const storedSchema = z.object({
  v: z.literal(VERSION),
  hash: z.string(),
  speakers: z.array(z.object({ name: z.string(), gender: z.enum(["female", "male"]).nullable() })),
  blocks: z.record(z.string(), z.tuple([z.number().int().min(0), z.number().int().min(0)])),
});

const genderSchema = z.enum(["female", "male", "unknown"]).catch("unknown");
const gendersAnswer = z.object({ genders: z.array(genderSchema) });
const linesAnswer = z.object({
  speakers: z.array(z.object({ name: z.string().trim().min(1).max(60), gender: genderSchema })),
  lines: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])),
});

const genderOf = (g: "female" | "male" | "unknown"): Gender | null => (g === "unknown" ? null : g);

function textHash(blocks: TextBlock[]): string {
  const hash = createHash("md5");
  for (const block of blocks) hash.update(`${block.id}\n${block.text}\n`);
  return hash.digest("hex").slice(0, 16);
}

/** The document's speaker voices: the stored ones while the words they were
    found in stand, else found now and stored. Null when the document is gone. */
export async function documentSpeakerVoices(
  documentId: string,
  userId: string | null,
  abortSignal?: AbortSignal,
): Promise<SpeakerVoices | null> {
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: {
      title: true,
      speakerVoices: true,
      video: { select: { id: true } },
      blocks: { orderBy: { order: "asc" }, select: { id: true, type: true, text: true } },
    },
  });
  if (!document) return null;
  // A recording is played, not read aloud.
  if (document.video) return NO_SPEAKERS;
  const blocks = document.blocks.filter((b) => READ_TYPES.has(b.type) && b.text.trim());
  const hash = textHash(blocks);
  const parsed = storedSchema.safeParse(document.speakerVoices);
  const stored = parsed.success ? parsed.data : null;
  if (stored?.hash === hash) return { speakers: stored.speakers, blocks: stored.blocks };

  const usage = { userId, feature: "speaker-voices" } as const;
  const store = async (found: SpeakerVoices) => {
    await db.document.update({
      where: { id: documentId },
      data: { speakerVoices: { v: VERSION, hash, speakers: found.speakers, blocks: found.blocks } },
    });
    return found;
  };

  const labeled = labeledSpeakers(blocks);
  if (labeled) {
    // The genders the stored answer has, by name: an edit to the document's
    // words asks for none of them again.
    const known = new Map((stored?.speakers ?? []).map((s) => [s.name, s.gender]));
    let genders: (Gender | null)[] | null = labeled.names.every((n) => known.has(n))
      ? labeled.names.map((n) => known.get(n) ?? null)
      : null;
    if (!genders && (await featureConfigured("speaker-voices"))) {
      const call = await featureCall("speaker-voices", SPEAKER_VOICES_EFFORT);
      const result = await callForJson({
        model: call.model,
        messages: [{ role: "user", content: speakerGendersPrompt({ title: document.title, names: labeled.names }) }],
        maxOutputTokens: 512,
        providerOptions: call.providerOptions,
        schema: gendersAnswer,
        label: "SPEAKER_VOICES",
        abortSignal,
        usage: { ...usage, model: call.modelId } satisfies UsageMeta,
      });
      if (result.ok && result.data.genders.length === labeled.names.length) genders = result.data.genders.map(genderOf);
      else if (!result.ok) console.error(`[speaker-voices] ${result.error}`);
    }
    const speakers: DocumentSpeaker[] = labeled.names.map((name, i) => ({ name, gender: genders?.[i] ?? null }));
    const found = { speakers, blocks: labeled.blocks };
    // No answer on the genders: the labels are read in voices now, and the
    // next reading asks again.
    return genders ? store(found) : found;
  }

  if (!conversationLikely(document.title, blocks)) return store(NO_SPEAKERS);
  if (!(await featureConfigured("speaker-voices"))) return NO_SPEAKERS;
  const lines = blocks.slice(0, SPEAKER_VOICES_MAX_LINES);
  const call = await featureCall("speaker-voices", SPEAKER_VOICES_EFFORT);
  const result = await callForJson({
    model: call.model,
    messages: [
      {
        role: "user",
        content: speakerLinesPrompt({
          title: document.title,
          lines: lines.map((b, index) => ({ index, text: readText(b.text).slice(0, SPEAKER_VOICES_LINE_CHARS) })),
        }),
      },
    ],
    maxOutputTokens: SPEAKER_VOICES_MAX_OUTPUT_TOKENS,
    providerOptions: call.providerOptions,
    schema: linesAnswer,
    label: "SPEAKER_VOICES",
    abortSignal,
    usage: { ...usage, model: call.modelId } satisfies UsageMeta,
  });
  if (!result.ok) {
    console.error(`[speaker-voices] ${result.error}`);
    return NO_SPEAKERS;
  }
  const { speakers, lines: spoken } = result.data;
  // One speaker alone, or too many to tell apart by voice: one voice reads.
  if (speakers.length < 2 || speakers.length > MAX_SPEAKERS) return store(NO_SPEAKERS);
  const found: SpeakerVoices = { speakers: speakers.map((s) => ({ name: s.name, gender: genderOf(s.gender) })), blocks: {} };
  for (const [line, speaker] of spoken) {
    const block = lines[line];
    // A heading is never a speaker's words.
    if (block && block.type !== "HEADING" && speaker < speakers.length) found.blocks[block.id] = [speaker, 0];
  }
  if (Object.keys(found.blocks).length === 0) return store(NO_SPEAKERS);
  // An answer cut at the output budget is read now and not stored: the next
  // reading asks again.
  return result.truncated ? found : store(found);
}
