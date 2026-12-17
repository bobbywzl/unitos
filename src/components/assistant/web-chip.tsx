// Web access (SPEC.md §7): the assistant can always search the web. No
// surface carries a switch for it. A browser that turned the web off while
// the switch existed keeps that stored value, unread.

/** Web access for an assistant request: always on. */
export function useWeb(): boolean {
  return true;
}
