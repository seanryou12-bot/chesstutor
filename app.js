import { Chess } from './vendor/chess.js';
import { Engine } from './engine.js';

const STORAGE_KEY = 'chesstutor';
const FILES = 'abcdefgh';
// U+FE0E: 기호를 이모지가 아닌 글자 모양으로 표시
const GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const NAMES = { k: '킹', q: '퀸', r: '룩', b: '비숍', n: '나이트', p: '폰' };

const $ = (id) => document.getElementById(id);
const boardEl = $('board');

const game = new Chess();
const engine = new Engine();
let myColor = 'w';
let selected = null; // 선택한 칸
let hint = null; // 현재 추천 수 (chess.js move 객체)

// ---------- 저장 / 복원 ----------
function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ pgn: game.pgn(), color: myColor, elo: $('elo').value }));
}

function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!data) return;
    myColor = data.color;
    $('elo').value = data.elo;
    game.loadPgn(data.pgn);
  } catch {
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
      el.draggable = piece.color === game.turn();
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

function renderArrow() {
  const line = $('arrow-line');
  $('arrow').style.display = hint ? '' : 'none';
  if (!hint) return;
  const order = squaresInViewOrder();
  const center = (square) => {
    const i = order.indexOf(square);
    return [(i % 8) + 0.5, Math.floor(i / 8) + 0.5];
  };
  const [x1, y1] = center(hint.from);
  const [x2, y2] = center(hint.to);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const trim = 0.3 / length; // 화살촉이 칸 중앙에서 끝나도록 줄인다
  line.setAttribute('x1', x1);
  line.setAttribute('y1', y1);
  line.setAttribute('x2', x2 - (x2 - x1) * trim);
  line.setAttribute('y2', y2 - (y2 - y1) * trim);
}

function renderMoves() {
  const history = game.history();
  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    const tr = document.createElement('tr');
    for (const text of [`${i / 2 + 1}.`, history[i], history[i + 1] ?? '']) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    rows.push(tr);
  }
  document.querySelector('#moves tbody').replaceChildren(...rows);
  $('moves').scrollTop = $('moves').scrollHeight;
  $('undo').disabled = history.length === 0;
  $('save').disabled = $('copy').disabled = history.length === 0;
}

function statusText() {
  const side = game.turn() === 'w' ? '백' : '흑';
  if (game.isCheckmate()) return `체크메이트! ${game.turn() === myColor ? '상대' : '나'}의 승리`;
  if (game.isStalemate()) return '스테일메이트 (무승부)';
  if (game.isThreefoldRepetition()) return '3회 동형 반복 (무승부)';
  if (game.isInsufficientMaterial()) return '기물 부족 (무승부)';
  if (game.isDraw()) return '50수 규칙 (무승부)';
  const who = game.turn() === myColor ? '내 차례' : '상대 차례';
  return `${who} (${side})${game.inCheck() ? ' - 체크!' : ''}`;
}

function render() {
  renderBoard();
  renderArrow();
  renderMoves();
  $('status').textContent = statusText();
  $('elo-value').textContent = $('elo').value;
  document.querySelector(`input[name=color][value=${myColor}]`).checked = true;
  $('top-label').textContent = `상대 (${myColor === 'w' ? '흑' : '백'})`;
  $('bottom-label').textContent = `나 (${myColor === 'w' ? '백' : '흑'})`;
}

// ---------- 추천 ----------
function setHint(title, detail = '') {
  const small = document.createElement('small');
  small.textContent = detail;
  $('hint').replaceChildren(title, small);
}

async function updateHint() {
  hint = null;
  renderArrow();
  if (game.isGameOver()) {
    engine.stop();
    setHint('게임 종료');
    return;
  }
  if (game.turn() !== myColor) {
    engine.stop();
    setHint('상대의 수를 두세요', '체스판 위쪽의 상대 기물을 옮기면 추천 수를 알려드립니다.');
    return;
  }
  setHint('생각 중…');
  const fen = game.fen();
  try {
    const uci = await engine.suggest(fen, Number($('elo').value));
    if (!uci || fen !== game.fen()) return;
    const move = game.moves({ verbose: true }).find((m) => m.lan === uci);
    if (!move) return;
    hint = move;
    renderArrow();
    const promotion = move.promotion ? `, ${NAMES[move.promotion]}(으)로 승격` : '';
    setHint(`추천: ${move.san}`, `${NAMES[move.piece]} ${move.from} → ${move.to}${promotion}`);
  } catch (err) {
    setHint('추천을 가져올 수 없습니다', err.message);
  }
}

function refresh() {
  selected = null;
  hint = null;
  save();
  render();
  updateHint();
}

// ---------- 수 두기 ----------
function askPromotion() {
  const dialog = $('promotion');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
  });
}

async function tryMove(from, to) {
  const move = game.moves({ square: from, verbose: true }).find((m) => m.to === to);
  if (!move) return false;
  let promotion;
  if (move.promotion) {
    promotion = await askPromotion();
    if (!promotion) return false; // Esc로 취소
  }
  game.move({ from, to, promotion });
  refresh();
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

boardEl.addEventListener('dragstart', (e) => {
  const square = e.target.closest('.square')?.dataset.square;
  e.dataTransfer.setData('text/plain', square);
});
boardEl.addEventListener('dragover', (e) => e.preventDefault());
boardEl.addEventListener('drop', (e) => {
  e.preventDefault();
  const to = e.target.closest('.square')?.dataset.square;
  if (to) tryMove(e.dataTransfer.getData('text/plain'), to);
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

$('undo').addEventListener('click', () => {
  game.undo();
  refresh();
});

$('new').addEventListener('click', () => {
  if (game.history().length && !confirm('현재 기보를 지우고 새 게임을 시작할까요?')) return;
  game.reset();
  refresh();
});

function pgnText() {
  const today = new Date().toLocaleDateString('sv').replaceAll('-', '.'); // 현지 날짜
  const result = game.isCheckmate() ? (game.turn() === 'w' ? '0-1' : '1-0') : game.isDraw() ? '1/2-1/2' : '*';
  game.setHeader('Date', today);
  game.setHeader('White', myColor === 'w' ? 'Me' : 'Opponent');
  game.setHeader('Black', myColor === 'b' ? 'Me' : 'Opponent');
  game.setHeader('Result', result);
  return game.pgn();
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
