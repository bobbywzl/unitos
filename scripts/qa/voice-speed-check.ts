// The time stretch behind the Read aloud speed (lib/voice/stretch.ts):
// at 1x the output is the input; at every speed the output is the input's
// length over the speed, its pitch is the input's, and it has no clicks.
// Run: npx tsx scripts/qa/voice-speed-check.ts
import { Stretch } from "../../src/lib/voice/stretch";
import { VOICE_SPEEDS } from "../../src/lib/voice/speed";

const RATE = 24_000;
const SECONDS = 6;
const PITCH = 140;

// A voiced sound: a 140 Hz pulse train with harmonics, its loudness moving
// like syllables.
const input = new Float32Array(RATE * SECONDS);
for (let i = 0; i < input.length; i++) {
  const t = i / RATE;
  let v = 0;
  for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * PITCH * h * t) / h;
  input[i] = 0.2 * v * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t));
}

/** The pitch of `x` by autocorrelation, in Hz. */
function pitchOf(x: Float32Array): number {
  const from = Math.floor(x.length / 2);
  let best = 0;
  let lag = 0;
  for (let l = Math.round(RATE / 400); l <= Math.round(RATE / 60); l++) {
    let c = 0;
    for (let i = 0; i < 4000; i++) c += x[from + i] * x[from + i + l];
    if (c > best) {
      best = c;
      lag = l;
    }
  }
  return RATE / lag;
}

let failed = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
  if (!ok) failed += 1;
};

for (const speed of VOICE_SPEEDS) {
  const stretch = new Stretch(RATE);
  stretch.speed = speed;
  const out: number[] = [];
  // The stream comes in chunks of uneven size, as the voice model's does.
  let at = 0;
  let n = 0;
  while (at < input.length) {
    const size = 500 + ((n++ * 7919) % 4000);
    stretch.push(input.slice(at, at + size));
    at += size;
    for (;;) {
      const got = stretch.pull(RATE / 2, false);
      if (got.length === 0) break;
      out.push(...got);
    }
  }
  for (;;) {
    const got = stretch.pull(RATE / 2, true);
    if (got.length === 0) break;
    out.push(...got);
  }
  const samples = Float32Array.from(out);
  const ratio = input.length / samples.length;
  // The input's end, under a tenth of a second, plays as it is.
  const off = Math.abs(samples.length - input.length / speed) / RATE;
  check(`${speed}x length`, off < 0.1, `input/output = ${ratio.toFixed(3)}, ${off.toFixed(3)} s off`);
  const pitch = pitchOf(samples);
  check(`${speed}x pitch`, Math.abs(pitch - PITCH) < 4, `${pitch.toFixed(1)} Hz`);
  let jump = 0;
  for (let i = 1; i < samples.length; i++) jump = Math.max(jump, Math.abs(samples[i] - samples[i - 1]));
  let inputJump = 0;
  for (let i = 1; i < input.length; i++) inputJump = Math.max(inputJump, Math.abs(input[i] - input[i - 1]));
  check(`${speed}x no click`, jump < inputJump * 2, `largest step ${jump.toFixed(4)}, the input's ${inputJump.toFixed(4)}`);
  if (speed === 1) {
    let same = samples.length === input.length;
    for (let i = 0; same && i < input.length; i++) same = Math.abs(samples[i] - input[i]) < 1e-6;
    check("1x is the input", same, `${samples.length} of ${input.length} samples`);
  }
}
process.exit(failed ? 1 : 0);
