// Speech played faster or slower at its own pitch (WSOLA: frames of the
// input, each taken where it best continues the frame before it, overlapped
// and added at a fixed step). A sample rate change alone would raise or
// lower the voice. At 1x the output is the input. Works on a stream: feed
// samples as they come, and change `speed` at any time.

const FRAME_SECONDS = 0.03;
const SEARCH_SECONDS = 0.01;

export class Stretch {
  /** How many times faster than the input the output plays. */
  speed = 1;
  private readonly frame: number;
  private readonly hop: number;
  private readonly search: number;
  private readonly window: Float32Array;
  private input = new Float32Array(0);
  /** Where the next frame is due in `input`, before the search. */
  private due = 0;
  /** Where the last frame was taken; -1 before the first. */
  private last = -1;
  private tail: Float32Array;
  /** Input samples dropped from the front of `input`, and pushed in all. */
  private dropped = 0;
  private pushed = 0;

  constructor(rate: number) {
    this.hop = Math.round((rate * FRAME_SECONDS) / 2);
    this.frame = this.hop * 2;
    this.search = Math.round(rate * SEARCH_SECONDS);
    this.window = new Float32Array(this.frame);
    for (let i = 0; i < this.frame; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.frame);
    this.tail = new Float32Array(this.hop);
  }

  /** Samples not yet played out, in input samples. */
  get pending(): number {
    return Math.max(0, this.input.length - Math.round(this.due));
  }

  /** Where the output stands in the input, in input samples from the first
      one pushed: what has been pulled plays the input up to here. */
  get at(): number {
    return Math.min(this.pushed, this.dropped + Math.round(this.due));
  }

  push(samples: Float32Array): void {
    if (samples.length === 0) return;
    this.pushed += samples.length;
    const next = new Float32Array(this.input.length + samples.length);
    next.set(this.input);
    next.set(samples, this.input.length);
    this.input = next;
  }

  /** At most about `max` output samples, from the input held. With `final`
      (no more input comes) the input's end is played out too. */
  pull(max: number, final: boolean): Float32Array<ArrayBuffer> {
    const out: Float32Array[] = [];
    let n = 0;
    while (n < max) {
      const at = Math.round(this.due);
      // The search needs the input to the end of the farthest frame.
      if (at + this.search + this.frame > this.input.length) {
        if (!final || at + this.frame > this.input.length) break;
      }
      const start = this.best(at);
      const piece = new Float32Array(this.hop);
      for (let i = 0; i < this.hop; i++) {
        piece[i] = this.tail[i] + this.input[start + i] * this.window[i];
        this.tail[i] = this.input[start + this.hop + i] * this.window[this.hop + i];
      }
      // The first frame has no frame before it to fade in over.
      if (this.last < 0) for (let i = 0; i < this.hop; i++) piece[i] = this.input[start + i];
      out.push(piece);
      n += this.hop;
      this.last = start;
      this.due += this.hop * this.speed;
      this.trim();
    }
    if (final && n < max && Math.round(this.due) + this.frame > this.input.length) {
      // The end: the input from where the last frame's first half ended,
      // as it is. An input shorter than one frame plays as it is.
      const end = this.input.slice(this.last < 0 ? 0 : Math.min(this.input.length, this.last + this.hop));
      if (end.length > 0) out.push(end);
      n += end.length;
      this.input = new Float32Array(0);
      this.dropped = this.pushed;
      this.due = 0;
      this.last = -1;
      this.tail = new Float32Array(this.hop);
    }
    const all = new Float32Array(n);
    let k = 0;
    for (const piece of out) {
      all.set(piece, k);
      k += piece.length;
    }
    return all;
  }

  /** The frame start near `at` whose samples differ least from the samples
      that follow the last frame in the input: the voice goes on unbroken. */
  private best(at: number): number {
    if (this.last < 0) return Math.max(0, Math.min(at, this.input.length - this.frame));
    const follow = this.last + this.hop;
    const from = Math.max(0, at - this.search);
    const to = Math.min(this.input.length - this.frame, at + this.search);
    if (follow >= from && follow <= to) return follow;
    if (follow + this.frame > this.input.length) return Math.max(from, Math.min(at, to));
    let best = Math.max(from, Math.min(at, to));
    let least = Infinity;
    for (let s = from; s <= to; s++) {
      let d = 0;
      for (let i = 0; i < this.frame && d < least; i += 2) {
        const e = this.input[s + i] - this.input[follow + i];
        d += e * e;
      }
      if (d < least) {
        least = d;
        best = s;
      }
    }
    return best;
  }

  /** Drop the input no frame reads again. */
  private trim(): void {
    const keep = Math.min(this.last, Math.round(this.due) - this.search);
    if (keep < this.frame * 8) return;
    this.input = this.input.slice(keep);
    this.dropped += keep;
    this.due -= keep;
    this.last -= keep;
  }
}
