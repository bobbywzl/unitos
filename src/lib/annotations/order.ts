// The order annotations list in (SPEC.md §6): the order their anchors stand
// in the document, top to bottom. The anchor's block, then its offset in the
// block (its time in a video or an audio), then the older first. An
// annotation anchored nowhere (a sidebar conversation) lists after them.

export type Place = {
  /** The anchor's block's order; NO_PLACE: no block. */
  block: number;
  /** The offset in the block, or the time in a video or an audio. */
  at: number;
  /** When the annotation was made, ms. */
  created: number;
};

export const NO_PLACE = Number.MAX_SAFE_INTEGER;

export function byPlace(a: Place, b: Place): number {
  return a.block - b.block || a.at - b.at || a.created - b.created;
}
