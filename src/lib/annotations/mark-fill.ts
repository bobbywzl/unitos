// Where annotations overlap, every one's color shows (SPEC.md §6): one
// annotation names the words' mark, and each other annotation on the same
// words paints its fill under the words too, so a highlight's color goes on
// through the words another annotation marks.

type Filled = {
  kind: string;
  color?: string | null;
  annotation?: boolean;
  comment?: boolean;
  tool?: string;
  open?: boolean;
  running?: boolean;
  leaving?: boolean;
};

/** The fill an anchor paints on its words (globals.css --fill-*), or null
    when it paints none: a stored AI annotation with its card closed. */
export function anchorFill(h: Filled): string | null {
  if (h.kind !== "anchor" || h.leaving) return null;
  if (h.color === "sage" || h.color === "gold" || h.color === "plum") return `var(--fill-${h.color})`;
  if (h.annotation && h.tool) return h.open && !h.running ? `var(--fill-${h.tool})` : null;
  if (h.annotation && h.comment && !h.color) return "var(--fill-comment)";
  return "var(--fill-clay)";
}

/** The fills of every anchor on the words but the one that names the mark,
    as one box-shadow value; undefined when there is none. */
export function underFill<H extends Filled>(covering: H[], named: H | undefined): string | undefined {
  const fills = covering.flatMap((h) => {
    const fill = h === named ? null : anchorFill(h);
    return fill ? [fill] : [];
  });
  if (fills.length === 0) return undefined;
  return fills
    .slice(0, 3)
    .map((fill) => `inset 0 0 0 99px ${fill}`)
    .join(", ");
}

/** Two stretches of words side by side share a filled anchor: the fill runs
    on from one to the other, so the corners between them stay square. */
export function fillRunsOn<H extends Filled>(a: H[], b: H[]): boolean {
  return a.some((h) => b.includes(h) && anchorFill(h) !== null);
}

/** The classes that square a stretch's corners toward a neighbor the fill runs on to. */
export function joinClass<H extends Filled>(before: H[], covering: H[], after: H[]): string {
  return `${fillRunsOn(before, covering) ? " mark-join-start" : ""}${fillRunsOn(covering, after) ? " mark-join-end" : ""}`;
}
