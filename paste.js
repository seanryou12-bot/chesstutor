// "체스판 붙여넣기": 스크린샷에서 포지션을 읽어 고칠 수 있는 판으로 보여 주고, 앱에 넘긴다.
import { Chess } from './vendor/chess.js';
import { detectBoard, readBoard, loadTemplates, toHex, fromHex, iou } from './vision.js?v=21';

const $ = (id) => document.getElementById(id);
const FILES = 'abcdefgh';
const TYPES = 'kqrbnp';
const NAMES = { k: '킹', q: '퀸', r: '룩', b: '비숍', n: '나이트', p: '폰' };
const LEARNED_KEY = 'chesstutor-learned'; // 사용자가 확인한 기물 모양. 같은 사이트의 다음 스크린샷은 더 정확히 읽는다
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

let templates = null; // { k: [Uint8Array], ... }
let learned = []; // [[type, hex]]
let image = null; // { data: ImageData, bitmap }
let rect = null; // 스크린샷 안의 판 영역 { x, y, size } (이미지 좌표)
let grid = Array(64).fill(null); // FEN 순서(8랭크부터, a파일부터)의 'wk' | null
let shapes = Array(64).fill(null); // 칸마다 읽은 실루엣 (학습용)
let unsure = new Set(); // 자신 없게 읽은 칸
let tool = null; // 팔레트에서 고른 기물 ('wk' ...) 또는 'erase'
let castle = { K: true, Q: true, k: true, q: true };
let bottom = 'w'; // 스크린샷에서 아래쪽에 있던 색

export function initPaste({ pieceText, onUse }) {
  const dialog = $('paste');
  const canvas = $('paste-canvas');
  const ctx = canvas.getContext('2d');

  async function ensureTemplates() {
    if (templates) return;
    const base = await (await fetch('vendor/piece-templates.json?v=21')).json();
    try {
      learned = JSON.parse(localStorage.getItem(LEARNED_KEY)) ?? [];
    } catch {
      learned = [];
    }
    for (const [type, hex] of learned) base[type]?.push(hex);
    templates = loadTemplates(base);
  }

  // ---------- 이미지 불러오기 ----------
  async function loadImage(blob, auto = false) {
    try {
      await ensureTemplates();
      const bitmap = await createImageBitmap(blob);
      const off = document.createElement('canvas');
      off.width = bitmap.width;
      off.height = bitmap.height;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(bitmap, 0, 0);
      image = { data: octx.getImageData(0, 0, off.width, off.height), bitmap };
      const found = detectBoard(image.data);
      const side = Math.min(bitmap.width, bitmap.height);
      rect = found ?? { x: (bitmap.width - side) / 2, y: (bitmap.height - side) / 2, size: side };
      $('paste-stage').hidden = false;
      $('paste-status').textContent = found ? '판을 자동으로 찾았습니다. 어긋나면 모서리를 끌어 맞추세요.' : '판을 자동으로 찾지 못했습니다. 네모를 판에 맞춰 주세요.';
      drawStage();
      if (auto) return autoApply(found);
    } catch (err) {
      if (auto) open();
      $('paste-status').textContent = `이미지를 읽을 수 없습니다: ${err.message}`;
    }
  }

  // 붙여넣자마자: 판 찾기 → 인식 → 검사 → 문제없으면 곧바로 시작. 아니면 편집 창을 연다
  function autoApply(found) {
    if (!found) return openWith('판을 자동으로 찾지 못했습니다. 네모를 판에 맞춰 주세요.');
    const { read, moverColor } = recognize();
    const pieces = grid.filter(Boolean).length;
    const turns = moverColor ? [moverColor === 'w' ? 'b' : 'w', moverColor] : [bottom, bottom === 'w' ? 'b' : 'w'];
    let fen = null;
    for (const turn of turns) {
      document.querySelector(`input[name=ed-turn][value=${turn}]`).checked = true;
      const candidate = buildFen();
      if (!validate(candidate)) {
        fen = candidate;
        break;
      }
    }
    const confident = pieces >= 2 && unsure.size <= Math.max(1, pieces * 0.08);
    if (!fen || !confident) {
      showEditor();
      return openWith(fen ? '자신 없는 칸이 있어 확인이 필요합니다. 주황색 테두리 칸을 확인하세요.' : '인식 결과가 올바른 포지션이 아닙니다. 고쳐 주세요.', true);
    }
    const snapshot = { fen, color: bottom };
    onUse({ ...snapshot, mode: 'assist' });
    toast(`붙여넣은 포지션(${pieces}개 기물)으로 시작했습니다.`, [
      ['수정', () => { showEditor(); openWith('필요하면 고친 뒤 아래 버튼으로 다시 시작하세요.', true); }],
      ['포지션 지정으로', () => onUse({ ...snapshot, mode: 'play' })],
    ]);
  }

  function openWith(text, withEditor = false) {
    open();
    $('paste-stage').hidden = false;
    $('paste-editor').hidden = !withEditor;
    $('paste-status').textContent = text;
    drawStage();
  }

  function toast(text, actions) {
    document.querySelector('.paste-toast')?.remove();
    const box = document.createElement('div');
    box.className = 'paste-toast';
    box.setAttribute('role', 'status');
    box.append(text);
    for (const [label, fn] of actions) {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', () => {
        box.remove();
        fn();
      });
      box.append(b);
    }
    document.body.append(box);
    setTimeout(() => box.remove(), 12000);
  }

  const scaleOf = () => Math.min(480 / image.bitmap.width, 400 / image.bitmap.height, 1);

  function drawStage() {
    const s = scaleOf();
    canvas.width = Math.round(image.bitmap.width * s);
    canvas.height = Math.round(image.bitmap.height * s);
    ctx.drawImage(image.bitmap, 0, 0, canvas.width, canvas.height);
    const { x, y, size } = rect;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image.bitmap, x, y, size, size, x * s, y * s, size * s, size * s);
    ctx.strokeStyle = '#ffb21c';
    ctx.lineWidth = 2;
    ctx.strokeRect(x * s, y * s, size * s, size * s);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 178, 28, 0.55)';
    for (let i = 1; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo((x + (size * i) / 8) * s, y * s);
      ctx.lineTo((x + (size * i) / 8) * s, (y + size) * s);
      ctx.moveTo(x * s, (y + (size * i) / 8) * s);
      ctx.lineTo((x + size) * s, (y + (size * i) / 8) * s);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffb21c';
    for (const [cx, cy] of corners()) {
      ctx.beginPath();
      ctx.arc(cx * s, cy * s, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const corners = () => [
    [rect.x, rect.y],
    [rect.x + rect.size, rect.y],
    [rect.x, rect.y + rect.size],
    [rect.x + rect.size, rect.y + rect.size],
  ];

  // 네모 끌기: 모서리는 크기 조절(정사각형 유지), 안쪽은 이동
  let dragging = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!image) return;
    const s = scaleOf();
    const box = canvas.getBoundingClientRect();
    const px = (e.clientX - box.left) / s;
    const py = (e.clientY - box.top) / s;
    const handle = corners().findIndex(([cx, cy]) => Math.hypot(cx - px, cy - py) * s < 14);
    if (handle >= 0) {
      const anchor = corners()[3 - handle]; // 맞은편 모서리
      dragging = { kind: 'resize', anchor };
    } else if (px >= rect.x && px <= rect.x + rect.size && py >= rect.y && py <= rect.y + rect.size) {
      dragging = { kind: 'move', dx: px - rect.x, dy: py - rect.y };
    } else {
      return;
    }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    const s = scaleOf();
    const box = canvas.getBoundingClientRect();
    const px = (e.clientX - box.left) / s;
    const py = (e.clientY - box.top) / s;
    if (!dragging) {
      if (image) canvas.style.cursor = corners().some(([cx, cy]) => Math.hypot(cx - px, cy - py) * s < 14) ? 'nwse-resize' : 'move';
      return;
    }
    const { width, height } = image.bitmap;
    if (dragging.kind === 'move') {
      rect.x = Math.min(Math.max(0, px - dragging.dx), width - rect.size);
      rect.y = Math.min(Math.max(0, py - dragging.dy), height - rect.size);
    } else {
      const [ax, ay] = dragging.anchor;
      const sx = px >= ax ? 1 : -1;
      const sy = py >= ay ? 1 : -1;
      const maxSize = Math.min(sx > 0 ? width - ax : ax, sy > 0 ? height - ay : ay);
      const size = Math.min(Math.max(40, Math.max(Math.abs(px - ax), Math.abs(py - ay))), maxSize);
      rect = { x: sx > 0 ? ax : ax - size, y: sy > 0 ? ay : ay - size, size };
    }
    drawStage();
  });
  canvas.addEventListener('pointerup', () => (dragging = null));

  // ---------- 인식 ----------
  function recognize() {
    const read = readBoard(image.data, rect, templates);
    const rows = { w: [], b: [] };
    read.forEach((c, i) => c.piece && rows[c.piece[0]].push(Math.floor(i / 8)));
    const mean = (list) => list.reduce((a, v) => a + v, 0) / list.length;
    // 백 기물이 평균적으로 더 아래에 있으면 백이 아래쪽
    bottom = rows.w.length && rows.b.length && mean(rows.w) < mean(rows.b) ? 'b' : 'w';
    const place = (i) => (bottom === 'w' ? i : 63 - i); // 흑이 아래면 180도 돌려 FEN 순서로
    grid = Array(64).fill(null);
    shapes = Array(64).fill(null);
    unsure = new Set();
    read.forEach((c, i) => {
      const j = place(i);
      grid[j] = c.piece;
      shapes[j] = c.shape ?? null;
      if (c.piece && c.confidence < 0.72) unsure.add(j);
    });
    initOptions(bottom);
    const lm = read.lastMover;
    return { read, moverColor: lm ? lm : null };
  }

  $('paste-recognize').addEventListener('click', () => {
    recognize();
    $('paste-status').textContent = `${grid.filter(Boolean).length}개의 기물을 읽었습니다. 주황색 테두리는 자신 없는 칸이니 확인하세요.`;
    showEditor();
  });

  // ---------- 편집기 ----------
  function initOptions(me) {
    const guessed = guessCastling();
    castle = { ...guessed };
    // 차례: 내 색(아래쪽)의 차례라고 가정한다
    document.querySelector(`input[name=ed-turn][value=${me}]`).checked = true;
    document.querySelector(`input[name=ed-me][value=${me}]`).checked = true;
  }

  function possibleCastling() {
    return {
      K: grid[60] === 'wk' && grid[63] === 'wr',
      Q: grid[60] === 'wk' && grid[56] === 'wr',
      k: grid[4] === 'bk' && grid[7] === 'br',
      q: grid[4] === 'bk' && grid[0] === 'br',
    };
  }
  const guessCastling = possibleCastling;

  function buildFen() {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let row = '';
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = grid[r * 8 + c];
        if (!p) {
          empty++;
          continue;
        }
        if (empty) row += empty;
        empty = 0;
        row += p[0] === 'w' ? p[1].toUpperCase() : p[1];
      }
      rows.push(row + (empty || ''));
    }
    const turn = document.querySelector('input[name=ed-turn]:checked').value;
    const possible = possibleCastling();
    const rights = ['K', 'Q', 'k', 'q'].filter((k) => castle[k] && possible[k]).join('') || '-';
    return `${rows.join('/')} ${turn} ${rights} - 0 1`;
  }

  // 오류 문구, 문제가 없으면 null
  function validate(fen) {
    const count = (piece) => grid.filter((p) => p === piece).length;
    if (count('wk') !== 1 || count('bk') !== 1) return '킹이 백과 흑에 하나씩 있어야 합니다.';
    if (grid.slice(0, 8).concat(grid.slice(56)).some((p) => p?.[1] === 'p')) return '폰은 맨 윗줄이나 맨 아랫줄에 놓을 수 없습니다.';
    for (const color of ['w', 'b']) {
      if (grid.filter((p) => p?.[0] === color && p[1] === 'p').length > 8) return '폰이 8개를 넘습니다.';
      if (grid.filter((p) => p?.[0] === color).length > 16) return '기물이 16개를 넘습니다.';
    }
    try {
      new Chess(fen);
      const parts = fen.split(' ');
      parts[1] = parts[1] === 'w' ? 'b' : 'w';
      parts[3] = '-';
      if (new Chess(parts.join(' ')).isCheck()) return '차례가 아닌 쪽의 킹이 이미 체크 상태입니다. 차례를 바꿔 보세요.';
    } catch (err) {
      return `올바른 포지션이 아닙니다: ${err.message}`;
    }
    return null;
  }

  function showEditor() {
    $('paste-editor').hidden = false;
    renderEditor();
  }

  function renderEditor() {
    const board = $('editor-board');
    board.replaceChildren(
      ...grid.map((piece, i) => {
        const el = document.createElement('button');
        const row = Math.floor(i / 8);
        const col = i % 8;
        el.className = `square${(row + col) % 2 ? ' dark' : ''}${unsure.has(i) ? ' unsure' : ''}`;
        el.dataset.index = i;
        el.setAttribute('aria-label', `${FILES[col]}${8 - row}${piece ? ` ${piece[0] === 'w' ? '백' : '흑'} ${NAMES[piece[1]]}` : ''}`);
        if (piece) {
          const span = document.createElement('span');
          span.className = `piece ${piece[0]}`;
          span.textContent = pieceText(piece[1], piece[0]);
          el.append(span);
        }
        return el;
      }),
    );

    const possible = possibleCastling();
    for (const key of ['K', 'Q', 'k', 'q']) {
      const box = document.querySelector(`input[name=ed-castle][value=${key}]`);
      box.disabled = !possible[key];
      box.checked = castle[key] && possible[key];
    }

    const palette = $('palette');
    palette.replaceChildren(
      ...['w', 'b'].flatMap((color) => TYPES.split('').map((type) => paletteButton(`${color}${type}`, pieceText(type, color), `${color === 'w' ? '백' : '흑'} ${NAMES[type]}`, color))),
      paletteButton('erase', '✕', '지우개', ''),
    );

    const fen = buildFen();
    const error = validate(fen);
    $('ed-fen').textContent = fen;
    $('ed-error').textContent = error ?? '';
    $('paste-assist').disabled = $('paste-setup').disabled = !!error;
  }

  function paletteButton(key, text, label, color) {
    const button = document.createElement('button');
    button.className = `tool${tool === key ? ' on' : ''}`;
    button.setAttribute('aria-label', label);
    button.title = label;
    const span = document.createElement('span');
    span.className = `piece ${color}`;
    span.textContent = text;
    button.append(span);
    button.addEventListener('click', () => {
      tool = tool === key ? null : key;
      renderEditor();
    });
    return button;
  }

  function edit(i, erase = false) {
    const next = erase || tool === 'erase' ? null : tool;
    if (!erase && !tool) return;
    grid[i] = grid[i] === next ? null : next;
    shapes[i] = null; // 직접 고친 칸은 학습하지 않는다 (모양이 바뀌었을 수 있다)
    unsure.delete(i);
    renderEditor();
  }

  $('editor-board').addEventListener('click', (e) => {
    const i = e.target.closest('.square')?.dataset.index;
    if (i !== undefined) edit(Number(i));
  });
  $('editor-board').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const i = e.target.closest('.square')?.dataset.index;
    if (i !== undefined) edit(Number(i), true);
  });
  for (const input of document.querySelectorAll('input[name=ed-turn], input[name=ed-castle]')) {
    input.addEventListener('change', () => {
      if (input.name === 'ed-castle') castle[input.value] = input.checked;
      renderEditor();
    });
  }

  $('ed-flip').addEventListener('click', () => {
    grid.reverse();
    shapes.reverse();
    unsure = new Set([...unsure].map((i) => 63 - i));
    castle = possibleCastling();
    renderEditor();
  });
  $('ed-clear').addEventListener('click', () => setGrid(null));
  $('ed-start').addEventListener('click', () => setGrid(START));

  function setGrid(fen) {
    grid = Array(64).fill(null);
    if (fen) {
      new Chess(fen).board().forEach((row, r) => row.forEach((p, c) => p && (grid[r * 8 + c] = p.color + p.type)));
    }
    shapes = Array(64).fill(null);
    unsure = new Set();
    castle = possibleCastling();
    if (fen) document.querySelector('input[name=ed-turn][value=w]').checked = true;
    showEditor();
  }

  // ---------- 쓰기 ----------
  function use(mode) {
    const fen = buildFen();
    if (validate(fen)) return;
    learn();
    dialog.close();
    onUse({ fen, mode, color: document.querySelector('input[name=ed-me]:checked').value });
  }

  // 확인한 기물 모양을 기억해 다음부터 같은 모양을 더 잘 알아본다
  function learn() {
    let changed = false;
    grid.forEach((piece, i) => {
      if (!piece || !shapes[i]) return;
      const type = piece[1];
      const hex = toHex(shapes[i]);
      if (templates[type].some((t) => iou(t, shapes[i]) > 0.92)) return;
      templates[type].push(fromHex(hex));
      learned.push([type, hex]);
      changed = true;
    });
    if (changed) {
      learned = learned.slice(-400);
      localStorage.setItem(LEARNED_KEY, JSON.stringify(learned));
    }
  }

  $('paste-assist').addEventListener('click', () => use('assist'));
  $('paste-setup').addEventListener('click', () => use('play'));
  $('paste-cancel').addEventListener('click', () => dialog.close());

  // ---------- 입구: 단추, Ctrl+V, 파일 ----------
  function open() {
    if (!dialog.open) dialog.showModal();
    ensureTemplates();
  }

  $('paste-btn').addEventListener('click', open);
  $('paste-file-btn').addEventListener('click', () => $('paste-file').click());
  $('paste-file').addEventListener('change', () => {
    const file = $('paste-file').files[0];
    if (file) loadImage(file);
    $('paste-file').value = '';
  });
  $('paste-blank').addEventListener('click', () => {
    bottom = 'w';
    initOptions('w');
    setGrid(START);
    document.querySelector('input[name=ed-me][value=w]').checked = true;
  });
  $('paste-read').addEventListener('click', async () => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return loadImage(await item.getType(type));
      }
      $('paste-status').textContent = '클립보드에 이미지가 없습니다. 먼저 스크린샷을 복사하세요.';
      $('paste-stage').hidden = false;
    } catch {
      $('paste-status').textContent = '클립보드를 읽을 수 없습니다. 이 창을 누른 채 Ctrl+V로 붙여넣어 보세요.';
      $('paste-stage').hidden = false;
    }
  });
  document.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    if (dialog.open) loadImage(item.getAsFile());
    else loadImage(item.getAsFile(), true);
  });
}
