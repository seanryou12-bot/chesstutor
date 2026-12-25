// Stockfish가 받아주지 않는 포지션(기물 33개 이상, 1·8번째 줄의 폰)용 간이 엔진.
// 알파-베타 탐색 + 물질·위치 평가. Stockfish보다 훨씬 약하지만 어떤 포지션이든 분석한다.
import { Chess } from './vendor/chess.js?v=2';

const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE = 100000;
let deadline = 0;
let nodes = 0;
let timeUp = false;

function evaluate(game) {
  let score = 0;
  const board = game.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      let v = VALUE[p.type];
      const center = 3.5 - Math.max(Math.abs(c - 3.5), Math.abs(r - 3.5)) / 1; // 가운데일수록 큼
      if (p.type === 'p') v += (p.color === 'w' ? 7 - r : r) * 6 + center * 2;
      else if (p.type === 'n' || p.type === 'b') v += center * 8;
      else if (p.type === 'q') v += center * 2;
      score += p.color === 'w' ? v : -v;
    }
  }
  return game.turn() === 'w' ? score : -score;
}

function ordered(moves) {
  return moves
    .map((m) => ({ m, s: (m.captured ? 10 * VALUE[m.captured] - VALUE[m.piece] : 0) + (m.promotion ? 800 : 0) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.m);
}

function quiesce(game, alpha, beta, depth) {
  if (++nodes % 256 === 0 && performance.now() > deadline) timeUp = true;
  if (timeUp) return 0;
  const stand = evaluate(game);
  if (depth <= 0 || stand >= beta) return stand;
  alpha = Math.max(alpha, stand);
  for (const m of ordered(game.moves({ verbose: true }).filter((x) => x.captured || x.promotion))) {
    game.move(m);
    const score = -quiesce(game, -beta, -alpha, depth - 1);
    game.undo();
    if (timeUp) return 0;
    if (score >= beta) return score;
    alpha = Math.max(alpha, score);
  }
  return alpha;
}

function search(game, depth, alpha, beta, ply) {
  if (++nodes % 256 === 0 && performance.now() > deadline) timeUp = true;
  if (timeUp) return 0;
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) return game.inCheck() ? -(MATE - ply) : 0;
  if (depth <= 0) return quiesce(game, alpha, beta, 3);
  for (const m of ordered(moves)) {
    game.move(m);
    const score = -search(game, depth - 1, -beta, -alpha, ply + 1);
    game.undo();
    if (timeUp) return 0;
    if (score >= beta) return score;
    alpha = Math.max(alpha, score);
  }
  return alpha;
}

// full이면 최선의 수 하나만 필요하므로 가지치기를 하고, 아니면 모든 수에 점수를 매긴다
function analyse(fen, ms, full) {
  const game = new Chess(fen);
  deadline = performance.now() + ms;
  timeUp = false;
  nodes = 0;
  const root = ordered(game.moves({ verbose: true }));
  let result = root.map((m) => ({ move: m.lan, score: 0 }));
  for (let depth = 1; depth <= 8; depth++) {
    const scores = [];
    let alpha = -Infinity;
    for (const m of root) {
      game.move(m);
      const score = -search(game, depth - 1, -Infinity, full ? -alpha : Infinity, 1);
      game.undo();
      if (timeUp) break;
      scores.push({ move: m.lan, score });
      alpha = Math.max(alpha, score);
    }
    if (timeUp) break;
    result = scores;
    root.sort((a, b) => scores.find((s) => s.move === b.lan).score - scores.find((s) => s.move === a.lan).score);
    if (result.some((r) => Math.abs(r.score) > MATE - 100)) break;
  }
  return result;
}

self.onmessage = (e) => {
  const { fen, ms, full } = e.data;
  try {
    self.postMessage({ lines: analyse(fen, ms, full) });
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
