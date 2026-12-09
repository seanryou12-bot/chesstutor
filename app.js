import { Chess } from './vendor/chess.js';
import { Engine } from './engine.js?v=6';

const STORAGE_KEY = 'chesstutor';
const FILES = 'abcdefgh';
// U+FE0E: 기호를 이모지가 아닌 글자 모양으로 표시
const GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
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
let selected = null; // 선택한 칸
let hint = null; // 레벨 추천 수 (chess.js move 객체)
let best = null; // 최선의 수 (chess.js move 객체)
let playTimer = null; // 자동 재생 중이면 타이머
let openings = {}; // 포지션 -> [ECO, 이름] (vendor/openings.json)
let animSpeed = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'off' : 'normal';
let dropPoint = null; // 끌어서 놓은 화면 좌표 (이 위치에서 칸으로 미끄러진다)

// ---------- 기보 ----------
function replay(target, moves) {
  target.reset();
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
  if (move) animateMove(move, ply < old, point);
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
      victim.textContent = GLYPHS[move.captured] + '\uFE0E';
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
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ pgn, ply, color: myColor, elo: $('elo').value, anim: animSpeed }));
}

function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!data) return;
    myColor = data.color;
    $('elo').value = data.elo;
    if (data.anim in SPEEDS) animSpeed = data.anim;
    const saved = new Chess();
    saved.loadPgn(data.pgn);
    record = saved.history();
    ply = Math.min(data.ply ?? record.length, record.length);
    replay(game, record.slice(0, ply));
  } catch {
    record = [];
    ply = 0;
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

function renderBoard() {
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
    el.classList.toggle('target', !!target);
    el.classList.toggle('capture', !!target?.captured);

    if (piece) {
      const span = document.createElement('span');
      span.className = `piece ${piece.color}`;
      span.textContent = GLYPHS[piece.type] + '︎';
      el.append(span);
      el.classList.toggle('movable', piece.color === game.turn());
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
  drawArrow($('arrow-line'), hint);
  drawArrow($('best-line'), best);
}

function drawArrow(line, move) {
  line.style.display = move ? '' : 'none';
  if (!move) return;
  const order = squaresInViewOrder();
  const center = (square) => {
    const i = order.indexOf(square);
    return [(i % 8) + 0.5, Math.floor(i / 8) + 0.5];
  };
  const [x1, y1] = center(move.from);
  const [x2, y2] = center(move.to);
  const points = [[x1, y1]];
  // 나이트는 L자: 두 칸 방향으로 먼저 간 뒤 한 칸 꺾는다
  if (move.piece === 'n') {
    points.push(Math.abs(x2 - x1) > Math.abs(y2 - y1) ? [x2, y1] : [x1, y2]);
  }
  const [px, py] = points.at(-1);
  const trim = 0.3 / Math.hypot(x2 - px, y2 - py); // 화살촉이 칸 중앙에서 끝나도록 줄인다
  points.push([x2 - (x2 - px) * trim, y2 - (y2 - py) * trim]);
  line.setAttribute('d', `M${points.join(' L')}`);
}

function moveCell(index) {
  const td = document.createElement('td');
  if (index >= record.length) return td;
  const button = document.createElement('button');
  button.textContent = record[index];
  button.classList.toggle('current', index === ply - 1);
  button.addEventListener('click', () => goTo(index + 1));
  td.append(button);
  return td;
}

function renderMoves() {
  const rows = [];
  for (let i = 0; i < record.length; i += 2) {
    const tr = document.createElement('tr');
    const number = document.createElement('td');
    number.textContent = `${i / 2 + 1}.`;
    tr.append(number, moveCell(i), moveCell(i + 1));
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
  if (game.isCheckmate()) return { title: '체크메이트!', detail: `${game.turn() === myColor ? '상대' : '나'}의 승리` };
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
  const who = game.turn() === myColor ? '내 차례' : '상대 차례';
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
      piece.textContent = GLYPHS[type] + '\uFE0E';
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
  show('top-label', opponent, `상대 (${opponent === 'w' ? '백' : '흑'})`);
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

fetch('vendor/openings.json?v=6')
  .then((response) => response.json())
  .then((data) => {
    openings = data;
    renderOpening();
  })
  .catch(() => {}); // 없어도 앱은 동작한다

function render() {
  renderBoard();
  renderArrows();
  renderMoves();
  renderResult();
  renderOpening();
  $('status').textContent = statusText();
  $('elo-value').textContent = $('elo').value;
  $('anim').value = animSpeed;
  document.querySelector(`input[name=color][value=${myColor}]`).checked = true;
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

async function updateHint() {
  if (game.isGameOver() || game.turn() !== myColor) {
    engine.stop();
    if (game.isGameOver()) setBox('hint', '게임 종료');
    else setBox('hint', '상대의 수를 두세요', '체스판 위쪽의 상대 기물을 옮기면 추천 수를 알려드립니다.');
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
  hint = null;
  best = null;
  save();
  render();
  updateHint();
  updateBest();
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
    piece.textContent = GLYPHS[button.value] + '\uFE0E';
  }
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
  });
}

async function tryMove(from, to) {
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
  selected = piece?.color === game.turn() && square !== selected ? square : null;
  renderBoard();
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
  const { fontFamily, fontSize } = getComputedStyle(square);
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
  if (e.button !== 0 || drag || !square || game.get(square)?.color !== game.turn()) return;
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
for (const radio of document.querySelectorAll('input[name=color]')) {
  radio.addEventListener('change', () => {
    myColor = radio.value;
    refresh();
  });
}
$('elo').addEventListener('input', () => ($('elo-value').textContent = $('elo').value));
$('elo').addEventListener('change', refresh);
$('anim').addEventListener('change', () => {
  animSpeed = $('anim').value;
  save();
});

$('result').addEventListener('click', () => ($('result').hidden = true));

$('play').addEventListener('click', togglePlay);
$('first').addEventListener('click', () => goTo(0));
$('prev').addEventListener('click', () => goTo(ply - 1));
$('next').addEventListener('click', () => goTo(ply + 1));
$('last').addEventListener('click', () => goTo(record.length));
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input') || $('promotion').open || $('confirm').open) return;
  if (e.key === 'ArrowLeft') goTo(ply - 1);
  if (e.key === 'ArrowRight') goTo(ply + 1);
});

$('undo').addEventListener('click', () => {
  const before = [...record];
  record.pop();
  goTo(record.length, false, before);
});

$('new').addEventListener('click', async () => {
  const proceed = record.length === 0 || (await confirmDialog({
    title: '새 게임을 시작할까요?',
    detail: `현재 기보 ${record.length}수가 지워집니다.`,
    ok: '새 게임',
  }));
  if (!proceed) return;
  record = [];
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

restore();
refresh();
