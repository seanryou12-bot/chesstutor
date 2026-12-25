import { Chess } from './vendor/chess.js?v=2';
import { Engine } from './engine.js?v=20';
import { SOUNDS, playSound, previewSound } from './sound.js?v=17';
import { initPaste } from './paste.js?v=22';

const STORAGE_KEY = 'chesstutor';
const FILES = 'abcdefgh';
// U+FE0E: 기호를 이모지가 아닌 글자 모양으로 표시
const FILLED = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const OUTLINE = { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' };
const SHAPES = { k: '✚', q: '★', r: '■', b: '◆', n: '▲', p: '●' };
const HANJA = { w: { k: '王', q: '后', r: '車', b: '象', n: '馬', p: '兵' }, b: { k: '王', q: '后', r: '車', b: '象', n: '馬', p: '卒' } };
// 기물 세트. 색과 글꼴은 style.css의 [data-pieces]가 정한다
const SETS = {
  classic: { name: '기본', text: (t) => FILLED[t] },
  outline: { name: '외곽선', text: (t, c) => (c === 'w' ? OUTLINE[t] : FILLED[t]) },
  gold: { name: '금색·남색', text: (t) => FILLED[t] },
  neon: { name: '네온', text: (t) => FILLED[t] },
  shapes: { name: '도형', text: (t) => SHAPES[t] },
  letters: { name: '글자', text: (t) => t.toUpperCase() },
  hanja: { name: '한자', text: (t, c) => HANJA[c][t] },
};
const BOARDS = { brown: '갈색', blue: '푸른색', red: '붉은색', green: '녹색', gray: '회색', purple: '보라색', night: '밤색' };
const pieceText = (type, color, set = pieceSet) => SETS[set].text(type, color) + '\uFE0E';
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNT = { q: 1, r: 2, b: 2, n: 2, p: 8 }; // 잡힌 기물을 표시하는 순서이기도 하다
const SPEEDS = { off: 0, slow: 600, normal: 300, fast: 150 }; // 기물 이동 시간 (ms)
const NAMES = { k: '킹', q: '퀸', r: '룩', b: '비숍', n: '나이트', p: '폰' };

const $ = (id) => document.getElementById(id);
const boardEl = $('board');

const game = new Chess(); // 지금 화면에 보이는 국면
const engine = new Engine(); // 선택한 레벨의 추천
const analyst = new Engine(); // 최대 강도의 최선 수
let record = []; // 전체 기보 (SAN)
let ply = 0; // 보고 있는 위치 (둔 수의 개수)
let myColor = 'w';
let keepMarks = false; // 수가 넘어가도 우클릭 표시를 유지
let hintOn = false; // 대전 모드에서 힌트(최선의 수)를 보여 주는 중
let bookmarksOpen = false;
const marks = { squares: new Set(), arrows: [] }; // 우클릭으로 그린 표시
let soundName = 'off';
let volume = 70;
let boardTheme = 'brown';
let pieceSet = 'classic';
let startFen = null; // 붙여넣은 체스판 등 처음부터가 아닌 시작 포지션 (FEN)
let mode = 'assist'; // 'assist': 체스 도우미, 'play': 컴퓨터 대전
let stats = {}; // 오프닝 수순 -> { 다음 수: 마스터 대국 횟수 } (vendor/opening-stats.json)
// 대전 모드에서는 내 차례에만 내 기물을 움직일 수 있다
let setup = false; // 포지션 지정 중: 컴퓨터는 두지 않고, 양쪽 수를 직접 둔다
const humanTurn = () => mode !== 'play' || setup || game.turn() === myColor;
const foeName = () => (mode === 'play' ? '컴퓨터' : '상대');
let selected = null; // 선택한 칸
let book = null; // 따라 두는 오프닝의 다음 수 (보라색 화살표)
let hint = null; // 레벨 추천 수 (chess.js move 객체)
let best = null; // 최선의 수 (chess.js move 객체)
let playTimer = null; // 자동 재생 중이면 타이머
let openings = {}; // 포지션 -> [ECO, 이름] (vendor/openings.json)
let lines = []; // 검색용 오프닝 목록 { eco, name, line, key } (vendor/opening-lines.json)
let follow = null; // 따라 두는 오프닝 { eco, name, line }
let bookmarks = []; // 북마크한 오프닝 [{ eco, name, line }]
let animSpeed = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'off' : 'normal';
let dropPoint = null; // 끌어서 놓은 화면 좌표 (이 위치에서 칸으로 미끄러진다)

// ---------- 기보 ----------
function replay(target, moves) {
  if (startFen) target.load(startFen);
  else target.reset();
  for (const san of moves) target.move(san);
  return target;
}

// 직접 이동하면 자동 재생은 멈춘다. 재생 타이머가 부를 때만 keepPlaying으로 유지한다
// source: 두 위치 사이의 수를 알아낼 기보 (무르기에서는 지우기 전의 기보)
function goTo(n, keepPlaying = false, source = record) {
  if (!keepPlaying) stopPlay();
  const old = ply;
  const point = dropPoint;
  dropPoint = null;
  ply = Math.max(0, Math.min(n, record.length));
  replay(game, record.slice(0, ply));
  refresh();
  if (Math.abs(ply - old) !== 1) return; // 한 수씩 움직일 때만 애니메이션
  const move = replay(new Chess(), source.slice(0, Math.max(ply, old))).history({ verbose: true }).at(-1);
  if (move && ply > old) playMoveSound(move);
  if (move) animateMove(move, ply < old, point);
}

function playMoveSound(move) {
  const kind = move.san.endsWith('#') ? 'end' : move.san.endsWith('+') ? 'check' : move.captured ? 'capture' : 'move';
  playSound(soundName, kind, volume / 100);
}

// ---------- 애니메이션 ----------
const squareEl = (square) => boardEl.querySelector(`[data-square=${square}]`);

function centerOf(el) {
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

// square에 놓인 기물이 from 칸(또는 point)에서 미끄러져 온다. 나이트는 살짝 뜨며 넘어간다
function glide(square, from, { knight = false, point = null } = {}) {
  const piece = squareEl(square)?.querySelector('.piece:not(.victim)');
  if (!piece) return;
  const a = point ?? centerOf(squareEl(from));
  const b = centerOf(squareEl(square));
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const frames = [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }];
  if (knight) frames.splice(1, 0, { transform: `translate(${dx / 2}px, ${dy / 2}px) scale(1.3)`, offset: 0.5 });
  piece.style.position = 'relative';
  piece.style.zIndex = 5; // 다른 칸 위로 지나가도록
  const done = () => Object.assign(piece.style, { position: '', zIndex: '' });
  const animation = piece.animate(frames, { duration: SPEEDS[animSpeed], easing: 'ease-in-out' });
  animation.onfinish = animation.oncancel = done;
}

function animateMove(move, reverse, point) {
  const duration = SPEEDS[animSpeed];
  if (!duration) return;
  const [start, end] = reverse ? [move.to, move.from] : [move.from, move.to];
  glide(end, start, { knight: move.piece === 'n', point: reverse ? null : point });

  if (move.flags.includes('k') || move.flags.includes('q')) { // 캐슬링: 룩도 함께 움직인다
    const rank = move.from[1];
    const [from, to] = move.flags.includes('k') ? [`h${rank}`, `f${rank}`] : [`a${rank}`, `d${rank}`];
    if (reverse) glide(from, to);
    else glide(to, from);
  }

  if (move.captured) {
    const square = squareEl(move.flags.includes('e') ? move.to[0] + move.from[1] : move.to);
    if (reverse) {
      square.querySelector('.piece')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration });
    } else {
      // 잡힌 기물은 잡는 기물이 도착할 때까지 남아 있다가 사라진다
      const victim = document.createElement('span');
      victim.className = `piece victim ${move.color === 'w' ? 'b' : 'w'}`;
      victim.textContent = pieceText(move.captured, move.color === 'w' ? 'b' : 'w');
      square.append(victim);
      const fade = victim.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration });
      fade.onfinish = fade.oncancel = () => victim.remove();
    }
  }
}

function stopPlay() {
  clearInterval(playTimer);
  playTimer = null;
}

// 재생 버튼만 갱신한다. 판 전체를 다시 그리면 진행 중인 기물 애니메이션이 끊긴다
function renderPlay() {
  $('play').classList.toggle('playing', !!playTimer);
  $('play').setAttribute('aria-label', playTimer ? '정지' : '재생');
}

function togglePlay() {
  if (playTimer) {
    stopPlay();
    renderPlay();
    return;
  }
  if (ply === record.length) goTo(0); // 끝에서 누르면 처음부터
  playTimer = setInterval(() => {
    goTo(ply + 1, true);
    if (ply === record.length) stopPlay();
    renderPlay();
  }, 1000);
  renderPlay();
}

// ---------- 저장 / 복원 ----------
function save() {
  const pgn = replay(new Chess(), record).pgn();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ pgn, ply, color: myColor, mode, keepMarks, elo: $('elo').value, anim: animSpeed, start: startFen, sound: soundName, volume, board: boardTheme, pieces: pieceSet }));
}

function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!data) return;
    myColor = data.color;
    keepMarks = !!data.keepMarks;
    if (data.sound in SOUNDS) soundName = data.sound;
    if (Number.isFinite(data.volume)) volume = data.volume;
    if (data.board in BOARDS) boardTheme = data.board;
    if (data.pieces in SETS) pieceSet = data.pieces;
    if (data.mode === 'play' || data.mode === 'assist') mode = data.mode;
    $('elo').value = data.elo;
    if (data.anim in SPEEDS) animSpeed = data.anim;
    startFen = typeof data.start === 'string' ? data.start : null;
    const saved = new Chess();
    saved.loadPgn(data.pgn);
    record = saved.history();
    ply = Math.min(data.ply ?? record.length, record.length);
    replay(game, record.slice(0, ply));
  } catch {
    record = [];
    ply = 0;
    startFen = null;
    game.reset();
  }
}

// ---------- 그리기 ----------
function squaresInViewOrder() {
  const squares = [];
  for (let rank = 8; rank >= 1; rank--) {
    for (const file of FILES) squares.push(file + rank);
  }
  return myColor === 'w' ? squares : squares.reverse(); // 내 색이 항상 아래
}

let fallPly = -1; // 킹이 쓰러지는 애니메이션을 이미 보여 준 수

const CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';

function resultBadge(kind) {
  const el = document.createElement('span');
  el.className = `badge ${kind}`;
  if (kind === 'win') {
    el.innerHTML = CROWN;
    el.title = '승리';
  } else if (kind === 'loss') {
    el.innerHTML = '<span class="fallen-king">♚</span>';
    el.title = '패배';
  } else {
    el.innerHTML = '<span class="half">½</span>';
    el.title = '무승부';
  }
  return el;
}

function renderBoard() {
  const over = game.isGameOver();
  const mated = game.isCheckmate();
  const animateFall = mated && fallPly !== ply && animSpeed !== 'off';
  fallPly = mated ? ply : -1;
  const last = game.history({ verbose: true }).at(-1);
  const targets = selected ? game.moves({ square: selected, verbose: true }) : [];

  boardEl.replaceChildren(...squaresInViewOrder().map((square, i) => {
    const el = document.createElement('button');
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]);
    const piece = game.get(square);
    const target = targets.find((m) => m.to === square);

    el.className = 'square';
    el.dataset.square = square;
    el.setAttribute('aria-label', piece ? `${square} ${piece.color === 'w' ? '백' : '흑'} ${NAMES[piece.type]}` : square);
    el.classList.toggle('dark', (file + rank) % 2 === 1);
    el.classList.toggle('selected', square === selected);
    el.classList.toggle('last', square === last?.from || square === last?.to);
    el.classList.toggle('check', game.inCheck() && piece?.type === 'k' && piece.color === game.turn());
    el.classList.toggle('mark', marks.squares.has(square));
    el.classList.toggle('target', !!target);
    el.classList.toggle('capture', !!target?.captured);

    if (piece) {
      const span = document.createElement('span');
      const fallen = mated && piece.type === 'k' && piece.color === game.turn();
      span.className = `piece ${piece.color}${fallen ? (animateFall ? ' fallen falling' : ' fallen') : ''}`;
      if (fallen && animateFall) span.style.setProperty('--fall-delay', `${SPEEDS[animSpeed]}ms`);
      if (over && piece.type === 'k') el.append(resultBadge(!mated ? 'draw' : fallen ? 'loss' : 'win'));
      span.textContent = pieceText(piece.type, piece.color);
      el.append(span);
      el.classList.toggle('movable', piece.color === game.turn() && humanTurn());
    }
    if (i % 8 === 0) el.append(coord('rank', square[1]));
    if (i >= 56) el.append(coord('file', square[0]));
    return el;
  }));
}

function coord(kind, text) {
  const el = document.createElement('span');
  el.className = `coord ${kind}`;
  el.textContent = text;
  return el;
}

function renderArrows() {
  drawArrow($('book-line'), book);
  drawArrow($('arrow-line'), hint);
  drawArrow($('best-line'), best);
  $('mark-arrows').replaceChildren(...marks.arrows.map(({ from, to }) => markPath(from, to)));
}

// 우클릭으로 그린 화살표 한 개. 나이트 이동(1x2, 2x1)이면 L자
function markPath(from, to, preview = false) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const df = Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0]));
  const dr = Math.abs(Number(from[1]) - Number(to[1]));
  path.setAttribute('d', arrowPath(from, to, df * dr === 2));
  path.setAttribute('marker-end', 'url(#mark-head)');
  if (preview) path.classList.add('preview');
  return path;
}

function drawArrow(line, move) {
  line.style.display = move ? '' : 'none';
  if (!move) return;
  line.setAttribute('d', arrowPath(move.from, move.to, move.piece === 'n'));
}

function arrowPath(from, to, knight) {
  const order = squaresInViewOrder();
  const center = (square) => {
    const i = order.indexOf(square);
    return [(i % 8) + 0.5, Math.floor(i / 8) + 0.5];
  };
  const [x1, y1] = center(from);
  const [x2, y2] = center(to);
  const points = [[x1, y1]];
  // 나이트는 L자: 두 칸 방향으로 먼저 간 뒤 한 칸 꺾는다
  if (knight) {
    points.push(Math.abs(x2 - x1) > Math.abs(y2 - y1) ? [x2, y1] : [x1, y2]);
  }
  const [px, py] = points.at(-1);
  const trim = 0.3 / Math.hypot(x2 - px, y2 - py); // 화살촉이 칸 중앙에서 끝나도록 줄인다
  points.push([x2 - (x2 - px) * trim, y2 - (y2 - py) * trim]);
  return `M${points.join(' L')}`;
}

function moveCell(index) {
  const td = document.createElement('td');
  if (index < 0 || index >= record.length) return td;
  const button = document.createElement('button');
  button.textContent = record[index];
  button.classList.toggle('current', index === ply - 1);
  button.addEventListener('click', () => goTo(index + 1));
  td.append(button);
  return td;
}

function renderMoves() {
  // 흑이 먼저 두는 시작 포지션이면 첫 줄의 백 칸을 비운다
  const offset = startFen?.split(' ')[1] === 'b' ? 1 : 0;
  const firstNumber = Number(startFen?.split(' ')[5]) || 1;
  const rows = [];
  for (let slot = 0; slot < record.length + offset; slot += 2) {
    const tr = document.createElement('tr');
    const number = document.createElement('td');
    number.textContent = `${slot / 2 + firstNumber}.`;
    tr.append(number, moveCell(slot - offset), moveCell(slot + 1 - offset));
    rows.push(tr);
  }
  document.querySelector('#moves tbody').replaceChildren(...rows);
  scrollToCurrent();
  $('first').disabled = $('prev').disabled = ply === 0;
  $('next').disabled = $('last').disabled = ply === record.length;
  $('play').disabled = record.length === 0;
  renderPlay();
  // 지난 국면을 보는 중에는 무르기를 막아 기보가 실수로 지워지지 않게 한다
  $('undo').disabled = ply === 0 || ply !== record.length;
  $('save').disabled = $('copy').disabled = record.length === 0;
}

// 페이지 전체가 아니라 기보 상자 안에서만 스크롤한다
function scrollToCurrent() {
  const box = $('moves');
  const current = box.querySelector('.current');
  if (!current) {
    box.scrollTop = 0;
    return;
  }
  const outer = box.getBoundingClientRect();
  const inner = current.getBoundingClientRect();
  if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom;
  if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top;
}

// 게임이 끝났으면 { title, detail }, 아니면 null
function gameResult() {
  if (game.isCheckmate()) return { title: '체크메이트!', detail: `${game.turn() === 'w' ? '흑' : '백'} 승리` };
  if (game.isStalemate()) return { title: '스테일메이트', detail: '무승부' };
  if (game.isThreefoldRepetition()) return { title: '3회 동형 반복', detail: '무승부' };
  if (game.isInsufficientMaterial()) return { title: '기물 부족', detail: '무승부' };
  if (game.isDraw()) return { title: '50수 규칙', detail: '무승부' };
  return null;
}

// 체스판 위에 크게 띄운다. 누르면 닫혀서 마지막 국면을 볼 수 있다
function renderResult() {
  const result = gameResult();
  $('result').hidden = !result;
  if (!result) return;
  $('result-title').textContent = result.title;
  $('result-detail').textContent = result.detail;
}

function statusText() {
  const side = game.turn() === 'w' ? '백' : '흑';
  const result = gameResult();
  if (result) return `${result.title} (${result.detail})`;
  if (mode === 'play' && setup) return `포지션 지정 중 · ${side} 차례 (양쪽 수를 직접 두세요)`;
  const who = game.turn() === myColor ? '내 차례' : `${foeName()} 차례`;
  return `${who} (${side})${game.inCheck() ? ' - 체크!' : ''}`;
}

const ORDER = 'qrbnp'; // 잡은 기물을 표시하는 순서

// 각 진영에 그 편이 잡은 기물, 승진한 기물, 기물 점수 우세를 표시한다
function renderCaptures() {
  const captured = { w: [], b: [] }; // 그 색이 잡은 기물 종류
  const promoted = { w: [], b: [] }; // 그 색이 승진해서 얻은 기물 종류
  for (const move of game.history({ verbose: true })) {
    if (move.captured) captured[move.color].push(move.captured);
    if (move.promotion) promoted[move.color].push(move.promotion);
  }
  const points = { w: 0, b: 0 };
  for (const row of game.board()) {
    for (const piece of row) if (piece) points[piece.color] += VALUES[piece.type] ?? 0;
  }

  const strip = (types, pieceColor, className, title = '') => {
    const el = document.createElement('span');
    el.className = `captured ${className}`;
    if (title) el.append(Object.assign(document.createElement('small'), { textContent: title }));
    for (const type of types) {
      const piece = document.createElement('span');
      piece.className = `piece ${pieceColor}`;
      piece.textContent = pieceText(type, pieceColor);
      el.append(piece);
    }
    return el;
  };

  const show = (id, color, name) => {
    const victim = color === 'w' ? 'b' : 'w'; // color가 잡은 기물은 상대 색
    const lead = document.createElement('span');
    lead.className = 'lead';
    lead.textContent = points[color] > points[victim] ? `+${points[color] - points[victim]}` : '';
    const label = document.createElement('span');
    label.textContent = name;
    const taken = [...captured[color]].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    $(id).replaceChildren(
      label,
      strip(taken, victim, 'taken'),
      ...(promoted[color].length ? [strip(promoted[color], color, 'promoted', '승진')] : []), // 승진이 있을 때만
      lead,
    );
  };
  const opponent = myColor === 'w' ? 'b' : 'w';
  show('top-label', opponent, `${foeName()} (${opponent === 'w' ? '백' : '흑'})`);
  show('bottom-label', myColor, `나 (${myColor === 'w' ? '백' : '흑'})`);
}

// ---------- 오프닝 ----------
const positionKey = (fen) => fen.split(' ').slice(0, 4).join(' '); // 수 번호를 뺀 포지션

// 지금까지 나온 포지션 중 가장 최근에 오프닝으로 등록된 것. 이름이 계속 구체적으로 바뀐다
function findOpening(moves) {
  for (let i = moves.length - 1; i >= 0; i--) {
    const hit = openings[positionKey(moves[i].after)];
    if (hit) return { eco: hit[0], name: hit[1] };
  }
  return null;
}

function renderOpening() {
  const opening = findOpening(game.history({ verbose: true }));
  $('opening-name').textContent = opening ? `${opening.eco} · ${opening.name}` : '-';
}

fetch('vendor/openings.json?v=10')
  .then((response) => response.json())
  .then((data) => {
    openings = data;
    renderOpening();
  })
  .catch(() => {}); // 없어도 앱은 동작한다

// ---------- 오프닝 검색 / 따라 두기 / 북마크 ----------
const OPENINGS_KEY = 'chesstutor-openings';
const normalize = (text) => text.toLowerCase().replace(/['’]/g, '');

fetch('vendor/opening-stats.json?v=10')
  .then((response) => response.json())
  .then((data) => (stats = data))
  .catch(() => {}); // 없으면 하위 변형이 많은 쪽을 고른다

// 수순의 다음 수를, 마스터 대국에서 가장 많이 나온 것(자료가 없으면 변형이 많은 것)으로 이어 가며 끝까지 간다
function completeLine(start) {
  let line = start;
  for (;;) {
    const prefix = line ? `${line} ` : '';
    const next = new Map(); // 다음 수 -> 그 수로 이어지는 오프닝 수
    for (const entry of lines) {
      if (entry.line.length <= prefix.length || !entry.line.startsWith(prefix)) continue;
      const san = entry.line.slice(prefix.length).split(' ')[0];
      next.set(san, (next.get(san) ?? 0) + 1);
    }
    if (!next.size) return line;
    const counts = stats[line] ?? {};
    const [pick] = [...next].sort((a, b) => (counts[b[0]] ?? 0) - (counts[a[0]] ?? 0) || b[1] - a[1])[0];
    line = prefix + pick;
  }
}

fetch('vendor/opening-lines.json?v=10')
  .then((response) => response.json())
  .then((data) => {
    lines = data.map(([eco, name, line]) => ({ eco, name, line, key: normalize(name), code: eco.toLowerCase() }));
  })
  .catch(() => {});

function loadOpenings() {
  try {
    const data = JSON.parse(localStorage.getItem(OPENINGS_KEY));
    follow = data?.follow ?? null;
    bookmarks = data?.bookmarks ?? [];
  } catch {
    follow = null;
    bookmarks = [];
  }
}

function saveOpenings() {
  localStorage.setItem(OPENINGS_KEY, JSON.stringify({ follow, bookmarks }));
}

// 앞 글자(이름의 첫 글자 또는 각 단어의 첫 글자) 일치를 먼저 보여준다
function searchOpenings(query) {
  const q = normalize(query.trim());
  if (!q) return [];
  const scored = [];
  for (const entry of lines) {
    let score;
    if (entry.key.startsWith(q)) score = 0;
    else if (entry.key.split(/[^a-z0-9]+/).some((word) => word.startsWith(q))) score = 1;
    else if (entry.code.startsWith(q)) score = 2;
    else if (entry.key.includes(q)) score = 3;
    else continue;
    scored.push({ entry, score });
  }
  scored.sort((a, b) => a.score - b.score || a.entry.name.length - b.entry.name.length || a.entry.name.localeCompare(b.entry.name));
  return scored.slice(0, 8).map((s) => s.entry);
}

const sameOpening = (a, b) => a && b && a.name === b.name && a.line === b.line;
const lineMoves = (opening) => (opening.line ? opening.line.split(' ') : []);

// 지금 보이는 국면이 따라 두는 오프닝의 수순 위에 있으면 true
function onLine() {
  if (!follow || startFen) return false;
  const moves = lineMoves(follow);
  const history = game.history();
  return history.length <= moves.length && history.every((san, i) => san === moves[i]);
}

function numbered(moves, done) {
  const frag = document.createDocumentFragment();
  moves.forEach((san, i) => {
    if (i % 2 === 0) {
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = `${i / 2 + 1}.`;
      frag.append(num, ' ');
    }
    const span = document.createElement('span');
    span.className = i < done ? 'done' : '';
    span.textContent = san;
    frag.append(span, ' ');
  });
  return frag;
}

function followState() {
  if (startFen) return '붙여넣은 포지션에서는 오프닝을 따라 둘 수 없습니다. 새 게임을 시작하면 다시 쓸 수 있습니다.';
  const moves = lineMoves(follow);
  const history = game.history();
  if (onLine()) {
    if (history.length === moves.length) return '오프닝을 모두 따라왔습니다. 이제부터 일반 추천을 합니다.';
    const mine = game.turn() === myColor;
    return `${history.length}/${moves.length}수 진행 · 다음: ${moves[history.length]} (${mine ? '내 수' : '상대의 예상 수'})`;
  }
  const at = history.findIndex((san, i) => san !== moves[i]);
  const who = at % 2 === 0 ? '백' : '흑';
  return `${at + 1}번째 수(${who})에서 오프닝을 벗어났습니다. 일반 추천으로 전환합니다.`;
}

function renderFollow() {
  $('follow').hidden = !follow;
  if (follow) {
    $('follow-name').textContent = `${follow.eco} · ${follow.name}`;
    $('follow-line').replaceChildren(numbered(lineMoves(follow), onLine() ? game.history().length : 0));
    $('follow-state').textContent = followState();
    $('follow-note').textContent = follow.base
      ? `선택한 오프닝: ${follow.base.name} → 마스터 대국에서 가장 많이 둔 수로 ${lineMoves(follow).length - lineMoves(follow.base).length}수를 더 이어 완성`
      : '';
    $('follow-complete').textContent = follow.base ? '원래 오프닝으로 되돌리기' : '통계로 끝까지 완성';
    const marked = bookmarks.some((b) => sameOpening(b, follow));
    $('bookmark').textContent = marked ? '★' : '☆';
    $('bookmark').classList.toggle('on', marked);
    $('bookmark').setAttribute('aria-label', marked ? '북마크 해제' : '북마크');
  }
  $('bookmarks').hidden = !bookmarksOpen;
  $('bookmarks-toggle').classList.toggle('open', bookmarksOpen);
  $('bookmarks-toggle').setAttribute('aria-expanded', bookmarksOpen);
  $('bookmarks-toggle').textContent = `★ 북마크${bookmarks.length ? ` (${bookmarks.length})` : ''}`;
  $('bookmarks').replaceChildren(
    ...bookmarks.map((opening) => {
      const chip = document.createElement('span');
      chip.className = `chip${sameOpening(opening, follow) ? ' current' : ''}`;
      const pick = document.createElement('button');
      pick.className = 'pick';
      pick.textContent = opening.name;
      pick.title = `${opening.eco} · ${opening.name}`;
      pick.addEventListener('click', () => chooseOpening(opening));
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `${opening.name} 북마크 삭제`);
      remove.addEventListener('click', () => {
        bookmarks = bookmarks.filter((b) => !sameOpening(b, opening));
        saveOpenings();
        renderFollow();
      });
      chip.append(pick, remove);
      return chip;
    }),
  );
  if (!bookmarks.length) $('bookmarks').textContent = '북마크한 오프닝이 없습니다. 오프닝을 고른 뒤 ☆를 눌러 추가하세요.';
}

document.addEventListener('pointerdown', (e) => {
  if (bookmarksOpen && !e.target.closest('.search-row')) {
    bookmarksOpen = false;
    renderFollow();
  }
});

$('bookmarks-toggle').addEventListener('click', () => {
  bookmarksOpen = !bookmarksOpen;
  renderFollow();
});

function chooseOpening(opening) {
  follow = { eco: opening.eco, name: opening.name, line: opening.line };
  saveOpenings();
  $('search').value = '';
  closeSuggest();
  bookmarksOpen = false;
  refresh(); // 추천을 오프닝 기준으로 다시 계산한다
}

// 자동 완성 목록
let suggestions = [];
let activeSuggestion = -1;

function closeSuggest() {
  $('suggest').hidden = true;
  $('search').setAttribute('aria-expanded', 'false');
  suggestions = [];
  activeSuggestion = -1;
}

function paintSuggest() {
  [...$('suggest').children].forEach((li, i) => li.classList.toggle('active', i === activeSuggestion));
  $('suggest').children[activeSuggestion]?.scrollIntoView({ block: 'nearest' });
}

function renderSuggest() {
  const query = $('search').value;
  if (!query.trim()) return closeSuggest();
  suggestions = searchOpenings(query);
  activeSuggestion = suggestions.length ? 0 : -1;
  $('suggest').replaceChildren(
    ...(suggestions.length
      ? suggestions.map((entry, i) => {
          const li = document.createElement('li');
          li.setAttribute('role', 'option');
          const eco = document.createElement('span');
          eco.className = 'eco';
          eco.textContent = entry.eco;
          const small = document.createElement('small');
          small.textContent = entry.line;
          li.append(eco, entry.name, small);
          li.addEventListener('mousedown', (e) => {
            e.preventDefault(); // 입력창이 포커스를 잃어 목록이 닫히지 않도록
            chooseOpening(entry);
          });
          li.addEventListener('mousemove', () => {
            activeSuggestion = i;
            paintSuggest();
          });
          return li;
        })
      : [Object.assign(document.createElement('li'), { className: 'none', textContent: lines.length ? '검색 결과가 없습니다' : '오프닝 목록을 불러오는 중…' })]),
  );
  $('suggest').hidden = false;
  $('search').setAttribute('aria-expanded', 'true');
  paintSuggest();
}

$('search').addEventListener('input', renderSuggest);
$('search').addEventListener('focus', renderSuggest);
$('search').addEventListener('blur', closeSuggest);
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSuggest();
    $('search').blur();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if ($('suggest').hidden) renderSuggest();
    if (!suggestions.length) return;
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    activeSuggestion = (activeSuggestion + step + suggestions.length) % suggestions.length;
    paintSuggest();
  } else if (e.key === 'Enter' && suggestions[activeSuggestion]) {
    e.preventDefault();
    chooseOpening(suggestions[activeSuggestion]);
  }
});

$('bookmark').addEventListener('click', () => {
  if (!follow) return;
  bookmarks = bookmarks.some((b) => sameOpening(b, follow))
    ? bookmarks.filter((b) => !sameOpening(b, follow))
    : [...bookmarks, { eco: follow.eco, name: follow.name, line: follow.line }];
  saveOpenings();
  renderFollow();
});

$('follow-complete').addEventListener('click', () => {
  if (!follow) return;
  if (follow.base) {
    follow = follow.base;
  } else {
    const line = completeLine(follow.line);
    const final = lines.find((entry) => entry.line === line);
    if (!final || line === follow.line) {
      $('follow-note').textContent = '이미 가장 구체적인 오프닝이라 더 이을 수가 없습니다.';
      return;
    }
    follow = { eco: final.eco, name: final.name, line, base: { eco: follow.eco, name: follow.name, line: follow.line } };
  }
  saveOpenings();
  refresh();
});

$('follow-stop').addEventListener('click', () => {
  follow = null;
  saveOpenings();
  refresh();
});

// 오프닝의 수순을 판에 펼쳐 놓는다
$('follow-show').addEventListener('click', async () => {
  if (!follow) return;
  const moves = lineMoves(follow);
  const extends_ = !startFen && record.length <= moves.length && record.every((san, i) => san === moves[i]);
  const proceed = extends_ || (await confirmDialog({
    title: '오프닝을 판에 펼칠까요?',
    detail: `현재 기보 ${record.length}수가 오프닝 수순으로 바뀝니다.`,
    ok: '펼치기',
  }));
  if (!proceed) return;
  startFen = null;
  record = moves;
  goTo(record.length);
});

function applyLook() {
  document.body.dataset.board = boardTheme;
  document.body.dataset.pieces = pieceSet;
}

function render() {
  applyLook();
  renderBoard();
  renderArrows();
  renderMoves();
  renderResult();
  renderOpening();
  renderFollow();
  $('status').textContent = statusText();
  $('elo-value').textContent = $('elo').value;
  $('anim').value = animSpeed;
  document.querySelector(`input[name=color][value=${myColor}]`).checked = true;
  document.querySelector(`input[name=mode][value=${mode}]`).checked = true;
  $('elo-label').textContent = mode === 'play' ? '컴퓨터 레벨' : '추천 레벨';
  $('hint').hidden = mode === 'play';
  $('best').hidden = mode === 'play' && !hintOn;
  $('hint-btn').hidden = mode !== 'play';
  $('setup-btn').hidden = mode !== 'play';
  $('setup-btn').textContent = `포지션 지정: ${setup ? '켜짐' : '꺼짐'}`;
  $('setup-btn').setAttribute('aria-pressed', setup);
  $('hint-btn').disabled = !humanTurn() || game.isGameOver();
  $('hint-btn').textContent = hintOn ? '힌트 숨기기' : '힌트';
  $('keep-marks').textContent = `표시 유지: ${keepMarks ? '켜짐' : '꺼짐'}`;
  $('keep-marks').setAttribute('aria-pressed', keepMarks);
  renderCaptures();
}

// ---------- 추천 ----------
function setBox(id, title, detail = '') {
  const small = document.createElement('small');
  small.textContent = detail;
  $(id).replaceChildren(title, small);
}

function describe(move) {
  const promotion = move.promotion ? `, ${NAMES[move.promotion]}(으)로 승격` : '';
  return `${NAMES[move.piece]} ${move.from} → ${move.to}${promotion}`;
}

// 엔진에 물어보고 현재 국면의 수로 바꾼다. 국면이 바뀌었으면 null
async function askEngine(source, elo) {
  const fen = game.fen();
  const uci = await source.suggest(fen, elo);
  if (!uci || fen !== game.fen()) return null;
  return game.moves({ verbose: true }).find((m) => m.lan === uci) ?? null;
}

// 오프닝을 따라 두는 중이면, 그 수순의 다음 수를 알려준다. 알려줬으면 true
function openingMove() {
  if (!follow || !onLine()) return null;
  const san = lineMoves(follow)[game.history().length];
  return (san && game.moves({ verbose: true }).find((m) => m.san === san)) || null;
}

async function updateHint() {
  if (mode === 'play') return;
  if (game.isGameOver() || game.turn() !== myColor) {
    engine.stop();
    if (game.isGameOver()) setBox('hint', '게임 종료');
    else setBox('hint', '상대의 수를 두세요', '위쪽의 상대 기물을 옮기세요.');
    return;
  }
  setBox('hint', '생각 중…');
  try {
    const move = await askEngine(engine, Number($('elo').value));
    if (!move) return;
    hint = move;
    renderArrows();
    setBox('hint', `추천: ${move.san}`, `레벨 ${$('elo').value} · ${describe(move)}`);
  } catch (err) {
    setBox('hint', '추천을 가져올 수 없습니다', err.message);
  }
}

// 최선의 수는 레벨, 차례와 관계없이 항상 표시한다
async function updateBest() {
  if (mode === 'play' && !hintOn) return;
  if (game.isGameOver()) {
    analyst.stop();
    setBox('best', '게임 종료');
    return;
  }
  const label = game.turn() === myColor ? '최선' : '상대의 최선';
  setBox('best', `${label}: 분석 중…`);
  try {
    const move = await askEngine(analyst, null);
    if (!move) return;
    best = move;
    renderArrows();
    setBox('best', `${label}: ${move.san}`, describe(move));
  } catch (err) {
    setBox('best', '분석할 수 없습니다', err.message);
  }
}

function refresh() {
  selected = null;
  hintOn = false;
  book = mode === 'assist' && !game.isGameOver() ? openingMove() : null;
  if (!keepMarks) clearMarks();
  hint = null;
  best = null;
  save();
  render();
  if (mode === 'play') {
    analyst.stop();
    engine.stop();
    computerMove();
  } else {
    updateHint();
    updateBest();
  }
}

// ---------- 컴퓨터 대전 ----------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 컴퓨터 차례면 수를 둔다. 오프닝을 따라 두는 중이면 그 수순대로, 아니면 레벨에 맞는 수를 둔다
async function computerMove() {
  if (mode !== 'play' || setup || game.isGameOver() || game.turn() === myColor || ply !== record.length) return;
  const fen = game.fen();
  let move = openingMove();
  if (move) {
    await sleep(400);
  } else {
    try {
      const uci = await engine.suggest(fen, Number($('elo').value));
      move = uci && game.moves({ verbose: true }).find((m) => m.lan === uci);
    } catch (err) {
      $('status').textContent = err.message;
      return;
    }
  }
  if (!move || mode !== 'play' || fen !== game.fen() || ply !== record.length) return; // 그 사이 국면이 바뀜
  record = [...record, move.san];
  goTo(ply + 1);
}

// ---------- 수 두기 ----------
// 브라우저 기본 confirm() 대신 쓰는 확인 창. 확인하면 true
function confirmDialog({ title, detail = '', ok = '확인' }) {
  const dialog = $('confirm');
  $('confirm-title').textContent = title;
  $('confirm-detail').textContent = detail;
  $('confirm-ok').textContent = ok;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

function askPromotion(color) {
  const dialog = $('promotion');
  for (const button of dialog.querySelectorAll('button')) {
    const piece = button.querySelector('.piece');
    piece.className = `piece ${color}`;
    piece.textContent = pieceText(button.value, color);
  }
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
  });
}

async function tryMove(from, to) {
  if (!humanTurn()) return false;
  const candidates = game.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (candidates.length === 0) return false;
  let move = candidates[0];
  if (move.promotion) {
    const piece = await askPromotion(game.turn());
    if (!piece) return false; // Esc로 취소
    move = candidates.find((m) => m.promotion === piece);
  }
  // 지난 국면에서 기보와 다른 수를 두면 그 뒤의 기보가 바뀐다
  if (record[ply] !== move.san) {
    const lost = record.length - ply;
    const proceed = lost === 0 || (await confirmDialog({
      title: `이후 기보 ${lost}수가 지워집니다`,
      detail: '지난 국면에서 다른 수를 두면 뒤의 기록이 새 수로 바뀝니다.',
      ok: '계속',
    }));
    if (!proceed) return false;
    record = [...record.slice(0, ply), move.san];
  }
  goTo(ply + 1);
  return true;
}

boardEl.addEventListener('click', async (e) => {
  const square = e.target.closest('.square')?.dataset.square;
  if (!square) return;
  if (selected && (await tryMove(selected, square))) return;
  const piece = game.get(square);
  selected = piece?.color === game.turn() && humanTurn() && square !== selected ? square : null;
  if (!keepMarks || !selected) clearMarks(); // 표시 유지 중에는 기물을 고르는 클릭으로는 지우지 않는다
  renderBoard();
  renderArrows();
});

// ---------- 끌어다 놓기 ----------
// 브라우저 기본 드래그는 칸 배경까지 끌고 가므로, 기물 글자만 따로 띄워 움직인다
let drag = null; // { from, x, y, pointerId, ghost }

function startGhost() {
  selected = drag.from;
  renderBoard(); // 갈 수 있는 칸 표시
  const square = boardEl.querySelector(`[data-square=${drag.from}]`);
  const piece = square.querySelector('.piece');
  const ghost = piece.cloneNode(true);
  const { fontFamily, fontSize } = getComputedStyle(piece); // 세트에 따라 기물 자체의 크기가 다르다
  Object.assign(ghost.style, { fontFamily, fontSize });
  ghost.classList.add('ghost');
  document.body.append(ghost);
  piece.style.visibility = 'hidden';
  drag.ghost = ghost;
  boardEl.setPointerCapture(drag.pointerId);
}

function endDrag() {
  drag?.ghost?.remove();
  drag = null;
}

boardEl.addEventListener('pointerdown', (e) => {
  const square = e.target.closest('.square')?.dataset.square;
  if (e.button !== 0 || drag || !square || game.get(square)?.color !== game.turn() || !humanTurn()) return;
  drag = { from: square, x: e.clientX, y: e.clientY, pointerId: e.pointerId, ghost: null };
});

document.addEventListener('pointermove', (e) => {
  if (e.pointerId !== drag?.pointerId) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; // 단순 클릭
    startGhost();
  }
  drag.ghost.style.left = `${e.clientX}px`;
  drag.ghost.style.top = `${e.clientY}px`;
});

document.addEventListener('pointerup', async (e) => {
  if (e.pointerId !== drag?.pointerId) return;
  const { from, ghost } = drag;
  endDrag();
  if (!ghost) return; // 클릭은 click 이벤트에서 처리
  const to = document.elementFromPoint(e.clientX, e.clientY)?.closest('.square')?.dataset.square;
  dropPoint = { x: e.clientX, y: e.clientY };
  if (to && (await tryMove(from, to))) return;
  dropPoint = null;
  selected = null;
  renderBoard();
});

document.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== drag?.pointerId) return;
  endDrag();
  selected = null;
  renderBoard();
});

// ---------- 설정 / 버튼 ----------
for (const radio of document.querySelectorAll('input[name=mode]')) {
  radio.addEventListener('change', () => {
    mode = radio.value;
    setup = false;
    refresh();
  });
}

for (const radio of document.querySelectorAll('input[name=color]')) {
  radio.addEventListener('change', () => {
    myColor = radio.value;
    refresh();
  });
}
$('elo').addEventListener('input', () => ($('elo-value').textContent = $('elo').value));
$('elo').addEventListener('change', refresh);
// ---------- 설정 창 ----------
function renderSettings() {
  $('sound').value = soundName;
  $('volume').value = volume;
  $('anim').value = animSpeed;
  $('board-choices').replaceChildren(
    ...Object.entries(BOARDS).map(([key, label]) => {
      const button = choiceButton(label, boardTheme === key, () => {
        boardTheme = key;
        save();
        render();
        renderSettings();
      });
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.dataset.board = key;
      swatch.append(...Array.from({ length: 8 }, () => document.createElement('i')));
      button.prepend(swatch);
      return button;
    }),
  );
  $('piece-choices').replaceChildren(
    ...Object.entries(SETS).map(([key, set]) => {
      const button = choiceButton(set.name, pieceSet === key, () => {
        pieceSet = key;
        save();
        render();
        renderSettings();
      });
      const preview = document.createElement('span');
      preview.className = 'preview';
      preview.dataset.pieces = key;
      for (const [color, type] of [['w', 'n'], ['b', 'q']]) {
        const piece = document.createElement('span');
        piece.className = `piece ${color}`;
        piece.textContent = pieceText(type, color, key);
        preview.append(piece);
      }
      button.prepend(preview);
      return button;
    }),
  );
}

function choiceButton(label, pressed, onClick) {
  const button = document.createElement('button');
  button.append(label);
  button.setAttribute('aria-pressed', pressed);
  button.addEventListener('click', onClick);
  return button;
}

$('sound').replaceChildren(...Object.entries(SOUNDS).map(([key, label]) => new Option(label, key)));
$('sound').addEventListener('change', () => {
  soundName = $('sound').value;
  save();
  previewSound(soundName, volume / 100);
});
$('volume').addEventListener('input', () => (volume = Number($('volume').value)));
$('volume').addEventListener('change', () => {
  save();
  previewSound(soundName, volume / 100);
});
$('open-settings').addEventListener('click', () => {
  renderSettings();
  $('settings').showModal();
});

$('anim').addEventListener('change', () => {
  animSpeed = $('anim').value;
  save();
});

$('setup-btn').addEventListener('click', () => {
  setup = !setup;
  refresh(); // 끄면 그 포지션부터 컴퓨터가 둔다
});

$('hint-btn').addEventListener('click', () => {
  hintOn = !hintOn;
  best = null;
  render();
  if (hintOn) updateBest();
  else {
    analyst.stop();
    renderArrows();
  }
});

$('keep-marks').addEventListener('click', () => {
  keepMarks = !keepMarks;
  save();
  render();
});

// ---------- 우클릭 표시 ----------
// 칸을 우클릭: 색 표시(다시 하면 해제). 우클릭하고 끌기: 화살표(같은 화살표를 다시 그리면 해제)
function clearMarks() {
  marks.squares.clear();
  marks.arrows.length = 0;
}

let rdrag = null; // { from, pointerId }
let menuBlockedUntil = 0;
const squareAt = (x, y) => document.elementFromPoint(x, y)?.closest('#board .square')?.dataset.square ?? null;

document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('#board') || Date.now() < menuBlockedUntil) e.preventDefault();
});

boardEl.addEventListener('pointerdown', (e) => {
  const from = e.button === 2 ? squareAt(e.clientX, e.clientY) : null;
  if (from) rdrag = { from, pointerId: e.pointerId };
});

document.addEventListener('pointermove', (e) => {
  if (e.pointerId !== rdrag?.pointerId) return;
  $('mark-arrows').querySelector('.preview')?.remove();
  const to = squareAt(e.clientX, e.clientY);
  if (to && to !== rdrag.from) $('mark-arrows').append(markPath(rdrag.from, to, true));
});

document.addEventListener('pointerup', (e) => {
  if (e.button !== 2 || e.pointerId !== rdrag?.pointerId) return;
  const { from } = rdrag;
  rdrag = null;
  menuBlockedUntil = Date.now() + 400;
  const to = squareAt(e.clientX, e.clientY);
  if (to === from) {
    if (!marks.squares.delete(from)) marks.squares.add(from);
  } else if (to) {
    const i = marks.arrows.findIndex((a) => a.from === from && a.to === to);
    if (i >= 0) marks.arrows.splice(i, 1);
    else marks.arrows.push({ from, to });
  }
  renderBoard();
  renderArrows();
});

document.addEventListener('pointercancel', () => {
  rdrag = null;
  renderArrows();
});

$('result').addEventListener('click', () => ($('result').hidden = true));

$('play').addEventListener('click', togglePlay);
$('first').addEventListener('click', () => goTo(0));
$('prev').addEventListener('click', () => goTo(ply - 1));
$('next').addEventListener('click', () => goTo(ply + 1));
$('last').addEventListener('click', () => goTo(record.length));
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input') || $('promotion').open || $('confirm').open || $('settings').open || $('paste').open) return;
  if (e.key === 'ArrowLeft') goTo(ply - 1);
  if (e.key === 'ArrowRight') goTo(ply + 1);
});

$('undo').addEventListener('click', () => {
  const before = [...record];
  record.pop();
  // 대전 모드에서는 컴퓨터의 수까지 함께 물러서 내 차례로 돌아온다
  if (mode === 'play' && !setup && record.length && replay(new Chess(), record).turn() !== myColor) record.pop();
  goTo(record.length, false, before);
});

$('new').addEventListener('click', async () => {
  const proceed = (record.length === 0 && !startFen) || (await confirmDialog({
    title: '새 게임을 시작할까요?',
    detail: `현재 기보 ${record.length}수가 지워집니다.`,
    ok: '새 게임',
  }));
  if (!proceed) return;
  record = [];
  startFen = null;
  clearMarks();
  goTo(0);
});

function pgnText() {
  const full = replay(new Chess(), record); // 지난 국면을 보고 있어도 전체 기보를 내보낸다
  const today = new Date().toLocaleDateString('sv').replaceAll('-', '.'); // 현지 날짜
  const result = full.isCheckmate() ? (full.turn() === 'w' ? '0-1' : '1-0') : full.isDraw() ? '1/2-1/2' : '*';
  full.setHeader('Date', today);
  full.setHeader('White', myColor === 'w' ? 'Me' : 'Opponent');
  full.setHeader('Black', myColor === 'b' ? 'Me' : 'Opponent');
  full.setHeader('Result', result);
  const opening = findOpening(full.history({ verbose: true }));
  if (opening) {
    full.setHeader('ECO', opening.eco);
    full.setHeader('Opening', opening.name);
  }
  return full.pgn();
}

$('save').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([pgnText() + '\n'], { type: 'application/x-chess-pgn' }));
  a.download = `chess-${new Date().toLocaleString('sv').replace(/\D/g, '')}.pgn`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(pgnText());
  $('copy').textContent = '복사됨!';
  setTimeout(() => ($('copy').textContent = '기보 복사'), 1200);
});

// 붙여넣은 체스판(또는 직접 만든 포지션)으로 새 게임을 시작한다
function startFromFen(fen, { mode: nextMode, color }) {
  stopPlay();
  startFen = fen === new Chess().fen() ? null : fen;
  record = [];
  ply = 0;
  myColor = color;
  mode = nextMode;
  setup = nextMode === 'play'; // 대전 모드로 가져오면 먼저 포지션 지정 상태로 둔다
  clearMarks();
  goTo(0);
}

initPaste({ pieceText: (type, color) => pieceText(type, color), onUse: (use) => startFromFen(use.fen, use) });

loadOpenings();
restore();
refresh();
