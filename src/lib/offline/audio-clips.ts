// Offline audio (SPEC.md §17): the audio of a document's pieces, kept in the
// project's offline copy, so Read aloud reads with no network. Client only.
//
// A piece's audio is kept under an address made from its voice and its
// words, so Read aloud finds it by the piece itself: the same piece in the
// same voice is the same audio. The voice model's PCM (16-bit) is kept as
// IMA ADPCM (4 bits a sample): a quarter of the bytes, about 65 MB for 90
// minutes at 24 kHz. An audio file (MP3) is kept as it came.

export const AUDIO_PATH = "/offline-audio/";
const ADPCM_TYPE = "audio/x-ima-adpcm";

type Speaker = { gender: "female" | "male"; n: number };

/** The address a piece's audio is kept under. */
export async function clipUrl(text: string, voice: string, speaker?: Speaker): Promise<string> {
  const said = `${voice}|${speaker ? `${speaker.gender}${speaker.n}` : ""}|${text}`;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(said));
  const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${AUDIO_PATH}clip/${hex}`;
}

/** The address that says a document's audio is saved, per voice. */
export function savedMarkUrl(documentId: string, voice: string): string {
  return `${AUDIO_PATH}saved/${encodeURIComponent(documentId)}/${voice}`;
}

/** The address a document's speaker voices are kept under. */
export function voicesUrl(documentId: string): string {
  return `${AUDIO_PATH}voices/${encodeURIComponent(documentId)}`;
}

function supported(): boolean {
  return typeof window !== "undefined" && "caches" in window && "crypto" in window && !!crypto.subtle;
}

/** What is kept at `url` in any offline copy; null when nothing is. */
export async function kept(url: string): Promise<Response | null> {
  if (!supported()) return null;
  try {
    return (await caches.match(url)) ?? null;
  } catch {
    return null;
  }
}

/** A piece's saved audio as /api/speech would answer it: PCM, or an audio
    file. Null when the piece has none. */
export async function savedSpeech(text: string, voice: string, speaker?: Speaker): Promise<Response | null> {
  if (!supported()) return null;
  const hit = await kept(await clipUrl(text, voice, speaker));
  if (!hit) return null;
  const type = hit.headers.get("content-type") ?? "";
  if (!type.startsWith(ADPCM_TYPE)) return hit;
  const rate = Number(/rate=(\d+)/.exec(type)?.[1] ?? 24_000);
  const pcm = adpcmDecode(new Uint8Array(await hit.arrayBuffer()));
  return new Response(pcm, { headers: { "Content-Type": `audio/pcm;rate=${rate}` } });
}

/** An answer of /api/speech as it is kept: PCM packed, a file as it came. */
export async function forKeeping(res: Response, pcmRate: number | null): Promise<Response> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0) throw new Error("no audio");
  if (pcmRate === null) return new Response(bytes, { headers: { "Content-Type": res.headers.get("content-type") ?? "audio/mpeg" } });
  return new Response(adpcmEncode(bytes), { headers: { "Content-Type": `${ADPCM_TYPE};rate=${pcmRate}` } });
}

// ── IMA ADPCM, mono ────────────────────────────────────────────────────────
// Four bits a sample. The first four bytes are the sample count; the state
// starts at zero, so the bytes alone give the audio back.

const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const STEP = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552,
  1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

/** 16-bit little-endian PCM as IMA ADPCM. */
export function adpcmEncode(pcm: Uint8Array): Uint8Array<ArrayBuffer> {
  const count = pcm.length >> 1;
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const out = new Uint8Array(4 + ((count + 1) >> 1));
  new DataView(out.buffer).setUint32(0, count, true);
  let predicted = 0;
  let index = 0;
  for (let i = 0; i < count; i++) {
    const sample = view.getInt16(i * 2, true);
    const step = STEP[index];
    let diff = sample - predicted;
    let code = 0;
    if (diff < 0) {
      code = 8;
      diff = -diff;
    }
    let delta = step >> 3;
    if (diff >= step) {
      code |= 4;
      diff -= step;
      delta += step;
    }
    if (diff >= step >> 1) {
      code |= 2;
      diff -= step >> 1;
      delta += step >> 1;
    }
    if (diff >= step >> 2) {
      code |= 1;
      delta += step >> 2;
    }
    predicted = Math.max(-32768, Math.min(32767, code & 8 ? predicted - delta : predicted + delta));
    index = Math.max(0, Math.min(88, index + INDEX[code]));
    out[4 + (i >> 1)] |= i & 1 ? code << 4 : code;
  }
  return out;
}

/** IMA ADPCM, as adpcmEncode wrote it, as 16-bit little-endian PCM. */
export function adpcmDecode(packed: Uint8Array): Uint8Array<ArrayBuffer> {
  if (packed.length < 4) return new Uint8Array(0);
  const count = Math.min(new DataView(packed.buffer, packed.byteOffset, 4).getUint32(0, true), (packed.length - 4) * 2);
  const out = new Uint8Array(count * 2);
  const view = new DataView(out.buffer);
  let predicted = 0;
  let index = 0;
  for (let i = 0; i < count; i++) {
    const byte = packed[4 + (i >> 1)];
    const code = i & 1 ? byte >> 4 : byte & 15;
    const step = STEP[index];
    let delta = step >> 3;
    if (code & 4) delta += step;
    if (code & 2) delta += step >> 1;
    if (code & 1) delta += step >> 2;
    predicted = Math.max(-32768, Math.min(32767, code & 8 ? predicted - delta : predicted + delta));
    index = Math.max(0, Math.min(88, index + INDEX[code]));
    view.setInt16(i * 2, predicted, true);
  }
  return out;
}
