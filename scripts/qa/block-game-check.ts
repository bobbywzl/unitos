// The block game's rules (SPEC.md §15): npx tsx scripts/qa/block-game-check.ts
import assert from "node:assert/strict";
import {
  COLOR_COUNT,
  COLS,
  ROWS,
  cleared,
  emptyBoard,
  fallMs,
  fits,
  landed,
  locked,
  moved,
  rowPoints,
  spawnPiece,
  turned,
} from "../../src/lib/block-game";

function main() {
  // Every piece spawns inside the well and turns four times back to its shape.
  for (let i = 0; i < COLOR_COUNT; i++) {
    const piece = spawnPiece(i / COLOR_COUNT);
    assert.equal(piece.color, i);
    assert.ok(fits(emptyBoard(), piece), `piece ${i} fits at the top`);
    let at = { ...piece, y: 5 };
    for (let n = 0; n < 4; n++) {
      const next = turned(emptyBoard(), at);
      assert.ok(next, `piece ${i} turns`);
      at = { ...next, x: at.x };
    }
    assert.deepEqual([...at.cells].sort(), [...piece.cells].sort(), `piece ${i} is back after four turns`);
  }
  assert.equal(spawnPiece(0.999999).color, COLOR_COUNT - 1);

  // The walls and the floor stop a piece.
  const two = spawnPiece(0);
  assert.equal(moved(emptyBoard(), { ...two, x: 0 }, -1, 0), null);
  assert.equal(moved(emptyBoard(), { ...two, x: COLS - 2 }, 1, 0), null);
  assert.equal(landed(emptyBoard(), two).y, ROWS - 1);

  // A full row clears; the rows above move down.
  let board = emptyBoard();
  for (let x = 0; x < COLS - 2; x++) board[ROWS - 1][x] = 1;
  board[ROWS - 2][0] = 2;
  const end = landed(board, { ...two, x: COLS - 2 });
  const result = locked(board, end);
  assert.deepEqual(result.fullRows, [ROWS - 1]);
  board = cleared(result.board, result.fullRows);
  assert.equal(board.length, ROWS);
  assert.equal(board[ROWS - 1][0], 2);
  assert.equal(board.flat().filter((v) => v !== 0).length, 1);

  // A piece that lands on a block rests on it.
  assert.equal(landed(board, { ...two, x: 0 }).y, ROWS - 2);

  assert.equal(rowPoints(1, 1), 100);
  assert.equal(rowPoints(2, 2), 600);
  assert.equal(rowPoints(5, 0), 800);
  assert.equal(fallMs(0), 620);
  assert.equal(fallMs(5), 560);
  assert.equal(fallMs(1000), 120);
  console.log("block game: ok");
}

main();
