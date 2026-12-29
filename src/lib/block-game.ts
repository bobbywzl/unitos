// The block game under the progress card of a running add (SPEC.md §15):
// pieces of two to five cells fall into a well, a full row clears. Pure
// rules, no drawing: components/reader/block-game.tsx draws them.

export const COLS = 10;
export const ROWS = 14;

export type Cell = [x: number, y: number];
// 0 is empty; 1.. is the piece's color index + 1.
export type Board = number[][];
export type Piece = { cells: Cell[]; x: number; y: number; color: number };

// Unitos' own pieces: sizes two to five, so a row fills in more than one way.
const SHAPES: Cell[][] = [
  [[0, 0], [1, 0]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [1, 0], [0, 1]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [1, 1]],
  [[0, 0], [0, 1], [0, 2], [1, 2]],
  [[1, 0], [2, 0], [0, 1], [1, 1]],
  [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]],
  [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1]],
];

export const COLOR_COUNT = SHAPES.length;

export function emptyBoard(): Board {
  return Array.from({ length: ROWS }, () => Array<number>(COLS).fill(0));
}

function normalize(cells: Cell[]): Cell[] {
  const minX = Math.min(...cells.map((c) => c[0]));
  const minY = Math.min(...cells.map((c) => c[1]));
  return cells.map(([x, y]): Cell => [x - minX, y - minY]);
}

function width(cells: Cell[]): number {
  return Math.max(...cells.map((c) => c[0])) + 1;
}

/** A new piece at the top, centered. random is in [0, 1). */
export function spawnPiece(random: number): Piece {
  const color = Math.min(COLOR_COUNT - 1, Math.floor(random * COLOR_COUNT));
  const cells = SHAPES[color];
  return { cells, x: Math.floor((COLS - width(cells)) / 2), y: 0, color };
}

export function fits(board: Board, piece: Piece): boolean {
  return piece.cells.every(([cx, cy]) => {
    const x = piece.x + cx;
    const y = piece.y + cy;
    return x >= 0 && x < COLS && y >= 0 && y < ROWS && board[y][x] === 0;
  });
}

/** The piece moved by (dx, dy); null when it does not fit there. */
export function moved(board: Board, piece: Piece, dx: number, dy: number): Piece | null {
  const next = { ...piece, x: piece.x + dx, y: piece.y + dy };
  return fits(board, next) ? next : null;
}

/** The piece turned a quarter clockwise, shifted sideways by up to two
    cells when a wall or a block is in the way; null when no place fits. */
export function turned(board: Board, piece: Piece): Piece | null {
  const cells = normalize(piece.cells.map(([x, y]): Cell => [-y, x]));
  for (const shift of [0, -1, 1, -2, 2]) {
    const next = { ...piece, cells, x: piece.x + shift };
    if (fits(board, next)) return next;
  }
  return null;
}

/** Where the piece lands when it falls straight down. */
export function landed(board: Board, piece: Piece): Piece {
  let at = piece;
  for (;;) {
    const next = moved(board, at, 0, 1);
    if (!next) return at;
    at = next;
  }
}

/** The board with the piece's cells set, and the full rows it made. */
export function locked(board: Board, piece: Piece): { board: Board; fullRows: number[] } {
  const next = board.map((row) => [...row]);
  for (const [cx, cy] of piece.cells) next[piece.y + cy][piece.x + cx] = piece.color + 1;
  const fullRows = next.flatMap((row, y) => (row.every((v) => v !== 0) ? [y] : []));
  return { board: next, fullRows };
}

/** The board without the given rows, empty rows added at the top. */
export function cleared(board: Board, rows: number[]): Board {
  const kept = board.filter((_, y) => !rows.includes(y));
  return [...Array.from({ length: rows.length }, () => Array<number>(COLS).fill(0)), ...kept];
}

/** Points for rows cleared at once, times the combo: 1 row 100, 2 rows 300, 3 rows 500, 4+ rows 800. */
export function rowPoints(rows: number, combo: number): number {
  const base = rows >= 4 ? 800 : rows === 3 ? 500 : rows === 2 ? 300 : rows === 1 ? 100 : 0;
  return base * Math.max(1, combo);
}

/** Milliseconds a piece takes to fall one cell: faster every five rows, never under 120. */
export function fallMs(rowsCleared: number): number {
  return Math.max(120, 620 - Math.floor(rowsCleared / 5) * 60);
}
