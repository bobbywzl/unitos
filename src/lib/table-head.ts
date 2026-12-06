// A table's header row stays in view while the table scrolls under it, and
// leaves with the table's last row. The header row is the table's thead, the
// page editor's pinned header rows, or the table's first row. This module
// marks each table; the css draws it (globals.css table[data-head],
// components/docs/css/insert.css):
//   data-head="sticky"  the header cells are position: sticky. --head-top is
//                       where they hold: under what holds the top of the
//                       pane over the table's columns.
//   data-head="shift"   the table scrolls sideways in a wrapper, or stands
//                       in a box that clips (a note's card), where sticky
//                       cannot hold: the header cells move down by
//                       --head-shift as the pane scrolls.
//   --head-ground       the color the table stands on, for the header cells.
//   no data-head        the table scrolls as before: fewer than two rows
//                       under the header, or a header taller than a third
//                       of the pane.
//   data-head-fits      on a wrapper that scrolls sideways and has nothing
//                       to scroll: it stops clipping, so sticky holds
//                       against the pane.
// It writes attributes and custom properties only, never the table's words.

/** What holds the top of the pane over the text (the article's band, the
    edit toolbar, the page editor's header and the buttons under it): a header
    row holds under it. */
const COVERS = "[data-article-band], [data-edit-toolbar], .docs-header, .docs-unitos-row :is(button, a)";

const HEAD_ROW = "data-head-row";

/** Header rows past the first hold under the rows before them:
    --head-row-top on a marked row, --head-row-top-N on the table. */
const MAX_HEAD_ROWS = 4;

type Watched = { table: HTMLTableElement; head: HTMLTableRowElement[]; top: number };

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

/** What stands between a table and the pane and stops sticky: the wrappers
    the table scrolls sideways in, which let go once they have nothing to
    scroll (data-head-fits), and whether a box that clips stands there too. */
function wrappersOf(table: HTMLElement, scroller: HTMLElement): { around: HTMLElement[]; clipped: boolean } {
  const around: HTMLElement[] = [];
  let clipped = false;
  for (let node = table.parentElement; node && node !== scroller; node = node.parentElement) {
    if (node.hasAttribute("data-head-fits")) {
      around.push(node);
      continue;
    }
    const style = getComputedStyle(node);
    if (style.overflowX === "auto" || style.overflowX === "scroll") around.push(node);
    else if (style.overflowX === "hidden" || style.overflowY === "hidden") clipped = true;
  }
  return { around, clipped };
}

/** The css zoom a table is drawn at (the page editor's zoom): a box on the
    screen over the same box in the table's own pixels. */
function zoomOf(table: HTMLElement): number {
  const drawn = table.getBoundingClientRect().height;
  return table.offsetHeight > 0 && drawn > 0 ? drawn / table.offsetHeight : 1;
}

/** The color the table stands on: the nearest ancestor's background. The
    header cells take it, so no row shows through them. */
function groundOf(table: HTMLElement): string | null {
  for (let node = table.parentElement; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && !/,\s*0\)$|\/\s*0\)$/.test(color)) return color;
  }
  return null;
}

function headRows(table: HTMLTableElement): HTMLTableRowElement[] {
  if (table.tHead && table.tHead.rows.length > 0) return [...table.tHead.rows];
  // Not a nested table's rows, and not a page's row spacer (css/page.css).
  const rows = [...table.rows].filter(
    (row) => row.parentElement?.parentElement === table && !row.classList.contains("docs-spacer-row"),
  );
  // The page editor's pinned header rows (components/docs/insert/table.ts).
  const pinned = rows.filter((row) => row.dataset.pinned === "true");
  if (pinned.length > 0) return pinned;
  return rows.length > 0 ? [rows[0]] : [];
}

function setProperty(el: HTMLElement, name: string, value: string | null) {
  if (value === null) {
    if (el.style.getPropertyValue(name)) el.style.removeProperty(name);
  } else if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
}

function setAttribute(el: HTMLElement, name: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export function watchTableHeads(
  root: HTMLElement,
  {
    select = "table",
    markRows = true,
    live = false,
  }: {
    /** The tables under root to watch. */
    select?: string;
    /** Mark each header row (data-head-row). An editor owns its rows: false
        there, and the css names the rows itself. */
    markRows?: boolean;
    /** Tables come and go under root (an editor). */
    live?: boolean;
  } = {},
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  let scroller: HTMLElement | null = null;
  let watched: Watched[] = [];
  let shifting: Watched[] = [];
  let wrappers = new Set<HTMLElement>();
  let frame = 0;
  let shiftFrame = 0;

  const clear = (table: HTMLTableElement) => {
    setAttribute(table, "data-head", null);
    setProperty(table, "--head-top", null);
    setProperty(table, "--head-shift", null);
    setProperty(table, "--head-ground", null);
    for (let i = 2; i <= MAX_HEAD_ROWS; i++) setProperty(table, `--head-row-top-${i}`, null);
    if (!markRows) return;
    for (const row of table.querySelectorAll<HTMLElement>(`tr[${HEAD_ROW}]`)) {
      row.removeAttribute(HEAD_ROW);
      row.style.removeProperty("--head-row-top");
    }
  };

  const shift = () => {
    shiftFrame = 0;
    if (!scroller) return;
    const paneTop = scroller.getBoundingClientRect().top;
    const moves = shifting.map(({ table, head, top }) => {
      const box = table.getBoundingClientRect();
      const zoom = zoomOf(table);
      const headHeight = head.reduce((sum, row) => sum + row.offsetHeight, 0);
      const last = table.rows[table.rows.length - 1];
      const room = table.offsetHeight - headHeight - (last ? last.offsetHeight : 0);
      return Math.max(0, Math.min((paneTop + top - box.top) / zoom, room));
    });
    shifting.forEach(({ table }, i) => setProperty(table, "--head-shift", `${Math.round(moves[i])}px`));
  };
  const onScroll = () => {
    if (shifting.length > 0 && !shiftFrame) shiftFrame = requestAnimationFrame(shift);
  };

  const measure = () => {
    frame = 0;
    scroller ??= scrollerOf(root);
    if (!scroller) return;
    const pane = scroller.getBoundingClientRect();
    const tables = [...root.querySelectorAll<HTMLTableElement>(select)].filter(
      (table) => !table.parentElement?.closest("table"),
    );
    for (const { table } of watched) if (!tables.includes(table)) observer.unobserve(table);
    const covers = [...scroller.querySelectorAll<HTMLElement>(COVERS)].map((el) => el.getBoundingClientRect());
    // Read every table, then write: one layout for the pass.
    const seen = new Set<HTMLElement>();
    const plans = tables.map((table) => {
      if (!watched.some((w) => w.table === table)) observer.observe(table);
      const head = headRows(table);
      const zoom = zoomOf(table);
      const heights = head.map((row) => row.offsetHeight);
      const headHeight = heights.reduce((sum, h) => sum + h, 0);
      const { around, clipped } = wrappersOf(table, scroller!);
      const fit = around.map((w) => w.scrollWidth <= w.clientWidth + 1);
      around.forEach((w) => seen.add(w));
      const holds =
        head.length > 0 &&
        head.length <= MAX_HEAD_ROWS &&
        table.rows.length - head.length >= 2 &&
        headHeight * zoom <= pane.height / 3;
      // The part of the table's width in view: the table inside its wrappers.
      const boxes = [table, ...around].map((el) => el.getBoundingClientRect());
      const left = Math.max(...boxes.map((r) => r.left));
      const right = Math.min(...boxes.map((r) => r.right));
      const over = covers.filter((c) => c.width > 0 && c.left < right && c.right > left);
      // One pixel under the cover's edge, so no row shows in between.
      const top = Math.max(0, ...over.map((c) => Math.round(c.bottom - pane.top) - 1));
      return { table, head, zoom, heights, around, fit, clipped, holds, top, ground: holds ? groundOf(table) : null };
    });
    for (const w of wrappers) if (!seen.has(w)) w.removeAttribute("data-head-fits");
    wrappers = seen;
    const next: Watched[] = [];
    shifting = [];
    for (const { table, head, zoom, heights, around, fit, clipped, holds, top, ground } of plans) {
      around.forEach((w, i) => w.toggleAttribute("data-head-fits", fit[i]));
      const entry = { table, head, top };
      next.push(entry);
      if (!holds) {
        clear(table);
        continue;
      }
      if (markRows) {
        for (const row of table.querySelectorAll<HTMLElement>(`tr[${HEAD_ROW}]`)) {
          if (!head.includes(row as HTMLTableRowElement)) row.removeAttribute(HEAD_ROW);
        }
      }
      setProperty(table, "--head-ground", ground);
      let rowTop = 0;
      head.forEach((row, i) => {
        if (markRows) {
          setAttribute(row, HEAD_ROW, "");
          setProperty(row, "--head-row-top", `${rowTop}px`);
        } else if (i > 0) setProperty(table, `--head-row-top-${i + 1}`, `${rowTop}px`);
        rowTop += heights[i];
      });
      for (let i = head.length + 1; i <= MAX_HEAD_ROWS; i++) setProperty(table, `--head-row-top-${i}`, null);
      if (!clipped && fit.every(Boolean)) {
        setProperty(table, "--head-top", `${Math.round(top / zoom)}px`);
        setProperty(table, "--head-shift", null);
        setAttribute(table, "data-head", "sticky");
      } else {
        setProperty(table, "--head-top", null);
        setAttribute(table, "data-head", "shift");
        shifting.push(entry);
      }
    }
    watched = next;
    scroller.removeEventListener("scroll", onScroll);
    if (shifting.length > 0) {
      scroller.addEventListener("scroll", onScroll, { passive: true });
      shift();
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };

  const observer = new ResizeObserver(schedule);
  observer.observe(root);
  const mutations = live ? new MutationObserver(schedule) : null;
  mutations?.observe(root, { childList: true, subtree: true });
  window.addEventListener("resize", schedule);
  schedule();

  return () => {
    if (frame) cancelAnimationFrame(frame);
    if (shiftFrame) cancelAnimationFrame(shiftFrame);
    observer.disconnect();
    mutations?.disconnect();
    window.removeEventListener("resize", schedule);
    scroller?.removeEventListener("scroll", onScroll);
    for (const { table } of watched) clear(table);
    for (const w of wrappers) w.removeAttribute("data-head-fits");
  };
}
