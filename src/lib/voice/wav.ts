// A WAV file of PCM, built the same way in the browser (lib/voice/pcm.ts)
// and on the server (lib/voice/spoken.ts). No browser or Node API beyond
// typed arrays.

/** The bytes of a WAV file of 16-bit mono PCM at `rate`. */
export function wavOf(pcm: Uint8Array, rate: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(44 + pcm.length));
  const header = new DataView(out.buffer);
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
  out.set(pcm, 44);
  return out;
}
