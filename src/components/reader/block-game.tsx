"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/components/lang-provider";
import {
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
  type Board,
  type Piece,
} from "@/lib/block-game";

// The block game: a card of its own under the progress card of a running add
// (SPEC.md §15).
// Rules in lib/block-game.ts; this file draws them on a canvas in the theme's
// own colors, with the effects: a glow on the falling piece, a trail on a
// drop, a flash, sparks, a shake, and rising points on a cleared row.

const CELL = 18;
const W = COLS * CELL;
const H = ROWS * CELL;
const CLEAR_MS = 260;
const OVER_MS = 1100;

// One CSS variable per piece, all from the theme (globals.css).
const PIECE_VARS = [
  "--clay",
  "--sage",
  "--clay-400",
  "--kind-link",
  "--sand-500",
  "--sage-400",
  "--clay-700",
  "--sand-400",
  "--clay-500",
];

type Colors = { pieces: string[]; well: string; dot: string; ink: string; clay: string; flash: string };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; color: string };
type Rise = { x: number; y: number; text: string; age: number };
type Trail = { x: number; w: number; y0: number; y1: number; age: number; color: string };

type Game = {
  board: Board;
  piece: Piece;
  fall: number;
  score: number;
  rows: number;
  combo: number;
  // Rows flashing before they clear.
  clearing: { rows: number[]; age: number } | null;
  // The well emptying after the pieces reached the top.
  over: number | null;
  sparks: Spark[];
  rises: Rise[];
  trails: Trail[];
  shake: number;
  // The cells of the piece that just locked, bright for a moment.
  lockGlow: { piece: Piece; age: number } | null;
  pulse: number;
  played: boolean;
};

function newGame(): Game {
  return {
    board: emptyBoard(),
    piece: spawnPiece(Math.random()),
    fall: 0,
    score: 0,
    rows: 0,
    combo: 0,
    clearing: null,
    over: null,
    sparks: [],
    rises: [],
    trails: [],
    shake: 0,
    lockGlow: null,
    pulse: 0,
    played: false,
  };
}

function readColors(): Colors {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    pieces: PIECE_VARS.map((name) => read(name, "#ae6332")),
    well: read("--sand-200", "#eee7db"),
    dot: read("--sand-400", "#c0b6a5"),
    ink: read("--sand-500", "#796f5e"),
    clay: read("--clay", "#ae6332"),
    flash: read("--card", "#ffffff"),
  };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawCell(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, scale = 1) {
  const inset = 1 + ((1 - scale) * (CELL - 2)) / 2;
  const size = CELL - inset * 2;
  if (size <= 0) return;
  ctx.fillStyle = color;
  roundRect(ctx, x * CELL + inset, y * CELL + inset, size, size, 4 * scale);
  ctx.fill();
  // A lighter band along the top edge.
  ctx.save();
  ctx.globalAlpha *= 0.22;
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, x * CELL + inset + 2, y * CELL + inset + 2, size - 4, 3, 1.5);
  ctx.fill();
  ctx.restore();
}

export function BlockGame() {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [score, setScore] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const game = newGame();
    gameRef.current = game;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    let colors = readColors();
    let colorsAge = 0;

    const burst = (cx: number, cy: number, color: string, count: number, power: number) => {
      if (calm) return;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = power * (0.35 + Math.random() * 0.65);
        game.sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - power * 0.4,
          life: 420 + Math.random() * 380,
          age: 0,
          size: 2 + Math.random() * 3,
          color,
        });
      }
    };

    const lock = () => {
      const { board, fullRows } = locked(game.board, game.piece);
      game.board = board;
      game.lockGlow = { piece: game.piece, age: 0 };
      game.fall = 0;
      if (fullRows.length > 0) {
        game.combo += 1;
        const points = rowPoints(fullRows.length, game.combo);
        game.score += points;
        const before = fallMs(game.rows);
        game.rows += fullRows.length;
        if (fallMs(game.rows) < before) game.pulse = 1;
        game.clearing = { rows: fullRows, age: 0 };
        game.shake = calm ? 0 : 3 + fullRows.length * 2;
        for (const y of fullRows) {
          for (let x = 0; x < COLS; x++) {
            burst((x + 0.5) * CELL, (y + 0.5) * CELL, colors.pieces[board[y][x] - 1], 5, 0.22);
          }
        }
        const mid = fullRows.reduce((a, b) => a + b, 0) / fullRows.length;
        game.rises.push({
          x: W / 2,
          y: (mid + 0.5) * CELL,
          text: game.combo > 1 ? `+${points} ×${game.combo}` : `+${points}`,
          age: 0,
        });
        setScore(game.score);
        return;
      }
      game.combo = 0;
      next();
    };

    const next = () => {
      game.piece = spawnPiece(Math.random());
      if (fits(game.board, game.piece)) return;
      // The pieces reached the top: every block bursts, then a new game.
      game.over = 0;
      game.shake = calm ? 0 : 6;
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          if (game.board[y][x]) burst((x + 0.5) * CELL, (y + 0.5) * CELL, colors.pieces[game.board[y][x] - 1], 3, 0.3);
        }
      }
      game.board = emptyBoard();
    };

    const busy = () => game.clearing !== null || game.over !== null;

    const act = (action: "left" | "right" | "turn" | "down" | "drop") => {
      if (busy()) return;
      game.played = true;
      if (action === "left" || action === "right") {
        game.piece = moved(game.board, game.piece, action === "left" ? -1 : 1, 0) ?? game.piece;
      } else if (action === "turn") {
        game.piece = turned(game.board, game.piece) ?? game.piece;
      } else if (action === "down") {
        const down = moved(game.board, game.piece, 0, 1);
        if (down) {
          game.piece = down;
          game.fall = 0;
        } else lock();
      } else {
        const end = landed(game.board, game.piece);
        const xs = game.piece.cells.map((c) => c[0]);
        if (end.y > game.piece.y && !calm) {
          game.trails.push({
            x: (game.piece.x + Math.min(...xs)) * CELL,
            w: (Math.max(...xs) - Math.min(...xs) + 1) * CELL,
            y0: game.piece.y * CELL,
            y1: (end.y + 1) * CELL,
            age: 0,
            color: colors.pieces[game.piece.color],
          });
          game.shake = Math.max(game.shake, 2);
          for (const [cx, cy] of end.cells) {
            burst((end.x + cx + 0.5) * CELL, (end.y + cy + 1) * CELL, colors.pieces[end.color], 2, 0.12);
          }
        }
        game.score += (end.y - game.piece.y) * 2;
        setScore(game.score);
        game.piece = end;
        lock();
      }
    };

    const step = (dt: number) => {
      colorsAge += dt;
      if (colorsAge > 1000) {
        colors = readColors();
        colorsAge = 0;
      }
      for (const s of game.sparks) {
        s.age += dt;
        s.vy += 0.0009 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
      }
      game.sparks = game.sparks.filter((s) => s.age < s.life);
      for (const r of game.rises) r.age += dt;
      game.rises = game.rises.filter((r) => r.age < 900);
      for (const tr of game.trails) tr.age += dt;
      game.trails = game.trails.filter((tr) => tr.age < 220);
      game.shake = Math.max(0, game.shake - dt * 0.03);
      game.pulse = Math.max(0, game.pulse - dt / 700);
      if (game.lockGlow) {
        game.lockGlow.age += dt;
        if (game.lockGlow.age > 160) game.lockGlow = null;
      }
      if (game.over !== null) {
        game.over += dt;
        if (game.over > OVER_MS) {
          const played = game.played;
          Object.assign(game, newGame(), { played, sparks: game.sparks });
          setScore(0);
        }
        return;
      }
      if (game.clearing) {
        game.clearing.age += dt;
        if (game.clearing.age >= CLEAR_MS) {
          game.board = cleared(game.board, game.clearing.rows);
          game.clearing = null;
          next();
        }
        return;
      }
      game.fall += dt;
      const every = fallMs(game.rows);
      while (game.fall >= every && !busy()) {
        game.fall -= every;
        const down = moved(game.board, game.piece, 0, 1);
        if (down) game.piece = down;
        else lock();
      }
    };

    const draw = () => {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      if (game.shake > 0) {
        ctx.translate((Math.random() - 0.5) * game.shake, (Math.random() - 0.5) * game.shake);
      }
      ctx.fillStyle = colors.well;
      roundRect(ctx, 0, 0, W, H, 12);
      ctx.fill();
      ctx.save();
      roundRect(ctx, 0, 0, W, H, 12);
      ctx.clip();
      ctx.fillStyle = colors.dot;
      for (let y = 1; y < ROWS; y++) {
        for (let x = 1; x < COLS; x++) ctx.fillRect(x * CELL - 0.5, y * CELL - 0.5, 1, 1);
      }
      for (const tr of game.trails) {
        const fade = 1 - tr.age / 220;
        const gradient = ctx.createLinearGradient(0, tr.y0, 0, tr.y1);
        gradient.addColorStop(0, "transparent");
        gradient.addColorStop(1, tr.color);
        ctx.globalAlpha = 0.45 * fade;
        ctx.fillStyle = gradient;
        ctx.fillRect(tr.x, tr.y0, tr.w, tr.y1 - tr.y0);
        ctx.globalAlpha = 1;
      }
      const clearing = game.clearing;
      const clearT = clearing ? Math.min(1, clearing.age / CLEAR_MS) : 0;
      for (let y = 0; y < ROWS; y++) {
        const going = clearing?.rows.includes(y) ?? false;
        for (let x = 0; x < COLS; x++) {
          const v = game.board[y][x];
          if (!v) continue;
          drawCell(ctx, x, y, colors.pieces[v - 1], going ? 1 - clearT * 0.7 : 1);
        }
        if (going) {
          ctx.globalAlpha = 0.9 * (1 - clearT);
          ctx.fillStyle = colors.flash;
          ctx.fillRect(0, y * CELL, W, CELL);
          ctx.globalAlpha = 1;
        }
      }
      if (game.lockGlow) {
        ctx.globalAlpha = 0.6 * (1 - game.lockGlow.age / 160);
        for (const [cx, cy] of game.lockGlow.piece.cells) {
          drawCell(ctx, game.lockGlow.piece.x + cx, game.lockGlow.piece.y + cy, colors.flash);
        }
        ctx.globalAlpha = 1;
      }
      if (!clearing && game.over === null) {
        const color = colors.pieces[game.piece.color];
        const ghost = landed(game.board, game.piece);
        if (ghost.y > game.piece.y) {
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 1.5;
          for (const [cx, cy] of ghost.cells) {
            roundRect(ctx, (ghost.x + cx) * CELL + 2, (ghost.y + cy) * CELL + 2, CELL - 4, CELL - 4, 3);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = calm ? 0 : 10;
        for (const [cx, cy] of game.piece.cells) drawCell(ctx, game.piece.x + cx, game.piece.y + cy, color);
        ctx.restore();
      }
      for (const s of game.sparks) {
        ctx.globalAlpha = 1 - s.age / s.life;
        ctx.fillStyle = s.color;
        ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const r of game.rises) {
        const p = r.age / 900;
        const pop = 1 + Math.max(0, 0.5 - p * 4);
        ctx.globalAlpha = 1 - p * p;
        ctx.font = `800 ${15 * pop}px system-ui, sans-serif`;
        const y = Math.max(14, r.y - p * 34);
        ctx.lineWidth = 3;
        ctx.strokeStyle = colors.flash;
        ctx.strokeText(r.text, r.x, y);
        ctx.fillStyle = colors.clay;
        ctx.fillText(r.text, r.x, y);
      }
      ctx.globalAlpha = 1;
      // The keys, until the first one is pressed.
      if (!game.played) {
        ctx.font = "600 13px system-ui, sans-serif";
        ctx.fillStyle = colors.ink;
        ctx.globalAlpha = 0.8;
        ctx.fillText("←  ↑  →  ␣", W / 2, H - 16);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      // The well's edge lights when the pieces start to fall faster.
      if (game.pulse > 0) {
        ctx.globalAlpha = game.pulse;
        ctx.strokeStyle = colors.clay;
        ctx.lineWidth = 3;
        roundRect(ctx, 1.5, 1.5, W - 3, H - 3, 11);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    };

    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      // A hidden tab stops the frames; the game goes on from where it stood.
      step(Math.min(50, now - last));
      last = now;
      draw();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    const KEYS: Record<string, "left" | "right" | "turn" | "down" | "drop"> = {
      ArrowLeft: "left",
      ArrowRight: "right",
      ArrowUp: "turn",
      ArrowDown: "down",
      " ": "drop",
    };
    const onKey = (e: KeyboardEvent) => {
      const action = KEYS[e.key];
      if (!action || e.metaKey || e.ctrlKey || e.altKey) return;
      // Typing and a focused button keep their keys.
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (el && action === "drop" && /^(BUTTON|A)$/.test(el.tagName)) return;
      e.preventDefault();
      act(action);
    };
    window.addEventListener("keydown", onKey);

    // Touch and mouse: a press on the left or right third moves, a press on
    // the middle turns, a swipe down drops.
    let downAt: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      downAt = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (!downAt) return;
      const dy = e.clientY - downAt.y;
      const rect = canvas.getBoundingClientRect();
      const at = (downAt.x - rect.left) / rect.width;
      downAt = null;
      if (dy > 28) act("drop");
      else act(at < 1 / 3 ? "left" : at > 2 / 3 ? "right" : "turn");
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, []);

  return (
    <div className="flex w-[380px] max-w-full flex-col items-center gap-2 rounded-[24px] bg-card p-4 shadow-float">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t("panes.blockGame")}
        data-block-game
        style={{ width: W, height: H }}
        className="touch-none select-none rounded-[12px]"
      />
      <p className="flex w-full items-baseline justify-center gap-2 text-xs text-sand-500">
        <span className="italic">{t("panes.blockGameLine")}</span>
        {score > 0 && <span className="font-semibold tabular-nums text-clay">{score}</span>}
      </p>
    </div>
  );
}
