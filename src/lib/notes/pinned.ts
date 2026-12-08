// A pinned note or annotation sits at the top of the list it is in (SPEC.md
// §6): its section, its group, its box. The order among the pinned, and
// among the rest, stays as it was.

/** The list with the pinned first. The same list when it already is. */
export function pinnedFirst<T extends { pinned: boolean }>(list: T[]): T[] {
  const firstRest = list.findIndex((x) => !x.pinned);
  if (firstRest === -1 || !list.slice(firstRest).some((x) => x.pinned)) return list;
  return [...list.filter((x) => x.pinned), ...list.filter((x) => !x.pinned)];
}
