// The thorough window of a URL import's model passes (SPEC.md §2). The
// reader waits for the passes with the progress card open. A pass starts at
// the parse effort (PARSE_EFFORT), the thorough call. When the window ends
// and the thorough call has not answered, the same pass starts again at low
// effort, the quick call, and both run: the first that answers is the pass's
// answer and the other is aborted. A page the thorough call reads inside the
// window gets the thorough answer; a long page gets the quick one, so the
// add stays near a minute. A call that fails leaves the pass to the other
// call. The pass's own time budget (modelPassSignal) still aborts both.

export type Hedged<T> = { value: T; by: "thorough" | "quick" } | null;

/** One abort signal out of the pass's budget and this call's own stop. */
function joined(budget: AbortSignal | undefined, own: AbortSignal): AbortSignal {
  return budget ? AbortSignal.any([budget, own]) : own;
}

/** Run a pass with a thorough window. run answers null when its call failed.
    thoroughUntil: epoch ms; past it the quick call starts beside the
    thorough one. Null when both calls failed. */
export async function hedgedPass<T>(input: {
  run: (speed: "thorough" | "quick", signal: AbortSignal) => Promise<T | null>;
  thoroughUntil: number;
  // The pass's time budget: aborts both calls.
  signal?: AbortSignal;
  label: string;
}): Promise<Hedged<T>> {
  const { run, thoroughUntil, signal, label } = input;
  const stopThorough = new AbortController();
  const stopQuick = new AbortController();
  const settle = (speed: "thorough" | "quick", stop: AbortController) =>
    run(speed, joined(signal, stop.signal)).then(
      (value) => ({ speed, value }),
      () => ({ speed, value: null }),
    );
  const thorough = settle("thorough", stopThorough);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const windowEnd = new Promise<"window">((resolve) => {
    timer = setTimeout(() => resolve("window"), Math.max(0, thoroughUntil - Date.now()));
  });
  const first = await Promise.race([thorough, windowEnd]);
  clearTimeout(timer);
  if (first !== "window") return first.value === null ? null : { value: first.value, by: "thorough" };
  if (signal?.aborted) return null;

  console.log(`[ingest] ${label}: the thorough call has not answered, the quick call starts`);
  const quick = settle("quick", stopQuick);
  const winner = await Promise.race([thorough, quick]);
  const other = winner.speed === "thorough" ? quick : thorough;
  if (winner.value !== null) {
    (winner.speed === "thorough" ? stopQuick : stopThorough).abort();
    return { value: winner.value, by: winner.speed };
  }
  // The first call to end failed: the pass is the other call's.
  const last = await other;
  return last.value === null ? null : { value: last.value, by: last.speed };
}
