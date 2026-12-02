// PCM for the voice model (Gemini 4 Live, lib/voice/live.ts), in the
// browser. The model hears raw 16-bit PCM at 16 kHz and speaks raw 16-bit
// PCM at 24 kHz; a browser records compressed audio (webm, mp4) and plays
// files. So a recording is decoded here and sent as a WAV file of that PCM,
// and the voice's PCM gets a WAV header here before it plays. Client only.

const INPUT_RATE = 16_000;
/** The route's body limit is 4 MB: a recording longer than this is sent as
    it was recorded, and the transcription ladder writes it out. */
const MAX_WAV_SECONDS = 125;

/** A WAV file of 16-bit mono PCM at `rate`. */
export function wavOf(pcm: Uint8Array, rate: number): Blob {
  const header = new DataView(new ArrayBuffer(44));
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) header.setUint8(at + i, s.charCodeAt(i));
  };
  tag(0, "RIFF");
  header.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, "data");
  header.setUint32(40, pcm.length, true);
  return new Blob([header, pcm as BlobPart], { type: "audio/wav" });
}

/** A recording as the voice model hears it: a WAV file of 16-bit mono PCM
    at 16 kHz. The recording itself when the browser cannot decode it or it
    is too long for one request: the server then writes it out as before. */
export async function recordingForModel(recording: Blob): Promise<Blob> {
  if (recording.size === 0 || typeof OfflineAudioContext === "undefined") return recording;
  try {
    // decodeAudioData resamples to the context's rate.
    const context = new OfflineAudioContext(1, 1, INPUT_RATE);
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    if (audio.sampleRate !== INPUT_RATE || audio.length === 0) return recording;
    if (audio.duration > MAX_WAV_SECONDS) return recording;
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const channel = audio.getChannelData(c);
      for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
    }
    const pcm = new Int16Array(mono.length);
    for (let i = 0; i < mono.length; i++) {
      const s = Math.max(-1, Math.min(1, mono[i]));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return wavOf(new Uint8Array(pcm.buffer), INPUT_RATE);
  } catch {
    return recording;
  }
}

/** The audio of a /api/speech answer as a file the browser plays: the voice
    model's PCM ("audio/pcm;rate=24000") gets its WAV header; any other audio
    (the MP3 of the other voices) is the answer's own bytes. */
export async function speechClip(res: Response): Promise<Blob> {
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("audio/pcm")) return res.blob();
  const rate = Number(/rate=(\d+)/.exec(type)?.[1] ?? 24_000);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // A whole number of samples.
  return wavOf(bytes.subarray(0, bytes.length - (bytes.length % 2)), rate);
}
