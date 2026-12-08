// A box that takes the focus when it opens, as autoFocus does, without the
// browser scrolling a pane to it. The browser's own focus scrolls every
// scroller around the box until the box shows: a box that opens under the
// pane's edge moved the article, and the reader lost the words they asked
// about. The surface that opens the box places it in view itself.

/** A ref: the box takes the focus as it mounts, and no pane scrolls. */
export function focusQuietly(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}
