// 체스판 스크린샷에서 포지션을 읽는다. 서버나 인공지능 서비스 없이 브라우저 안에서만 계산한다.
//
// 1) detectBoard: 판의 두 칸 색이 8x8로 번갈아 나오는 영역을 찾는다.
// 2) readBoard: 칸마다 배경색을 빼서 기물 모양(실루엣)을 얻고, 색(백/흑)은 기물의 밝기로 정한다.
// 3) 실루엣을 32x32로 맞춰 vendor/piece-templates.json의 여러 기물 세트 모양과 겹침(IoU)으로 비교한다.
//
// 모든 함수는 ImageData(RGBA)만 받으므로 화면 없이도 테스트할 수 있다.

export const N = 32; // 실루엣 비교 해상도

// ---------- 실루엣 ----------

// 히스토그램을 두 무리로 가르는 Otsu 경계(칸 번호)
function otsu(histogram) {
  const total = histogram.reduce((a, v) => a + v, 0);
  let sumAll = 0;
  histogram.forEach((v, i) => (sumAll += v * i));
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < histogram.length; t++) {
    wB += histogram[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += histogram[t] * t;
    const between = wB * wF * (sumB / wB - (sumAll - sumB) / wF) ** 2;
    if (between > bestVar) {
      bestVar = between;
      best = t + 1;
    }
  }
  return best;
}

// 이진 마스크(w*h)를 비율을 유지한 채 N x N 안에 꽉 차게 맞춘다
export function normalize(mask, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const scale = (N - 2) / Math.max(bw, bh);
  const ox = (N - bw * scale) / 2;
  const oy = (N - bh * scale) / 2;
  const bits = new Uint8Array(N * N);
  for (let ty = 0; ty < N; ty++) {
    for (let tx = 0; tx < N; tx++) {
      const sx0 = x0 + (tx - ox) / scale;
      const sx1 = x0 + (tx + 1 - ox) / scale;
      const sy0 = y0 + (ty - oy) / scale;
      const sy1 = y0 + (ty + 1 - oy) / scale;
      let on = 0;
      let all = 0;
      for (let y = Math.floor(sy0); y < Math.ceil(sy1); y++) {
        for (let x = Math.floor(sx0); x < Math.ceil(sx1); x++) {
          all++;
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && mask[y * w + x]) on++;
        }
      }
      bits[ty * N + tx] = all && on / all >= 0.5 ? 1 : 0;
    }
  }
  return { bits, bw, bh };
}

export function toHex(bits) {
  let out = '';
  for (let i = 0; i < bits.length; i += 4) {
    out += ((bits[i] << 3) | (bits[i + 1] << 2) | (bits[i + 2] << 1) | bits[i + 3]).toString(16);
  }
  return out;
}

export function fromHex(hex) {
  const bits = new Uint8Array(hex.length * 4);
  for (let i = 0; i < hex.length; i++) {
    const v = parseInt(hex[i], 16);
    bits[i * 4] = (v >> 3) & 1;
    bits[i * 4 + 1] = (v >> 2) & 1;
    bits[i * 4 + 2] = (v >> 1) & 1;
    bits[i * 4 + 3] = v & 1;
  }
  return bits;
}

export function iou(a, b) {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) both++;
    if (a[i] || b[i]) either++;
  }
  return either ? both / either : 0;
}

// templates: { k: [Uint8Array, ...], q: [...], ... }
export function classify(bits, templates) {
  const scores = {};
  for (const [type, list] of Object.entries(templates)) {
    let best = 0;
    for (const template of list) best = Math.max(best, iou(bits, template));
    scores[type] = best;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  return { type: ranked[0][0], score: ranked[0][1], second: ranked[1]?.[1] ?? 0, scores };
}

export function loadTemplates(json) {
  const out = {};
  for (const [type, list] of Object.entries(json)) out[type] = list.map(fromHex);
  return out;
}

// ---------- 칸 하나 읽기 ----------

const median = (values) => {
  const sorted = Float32Array.from(values).sort();
  return sorted[sorted.length >> 1];
};

// 구멍(윤곽선 안쪽)을 메운다: 테두리에서 닿는 빈 곳을 빼고 나머지는 모두 기물
function fillHoles(mask, w, h) {
  const outside = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * w + x;
    if (mask[i] || outside[i]) return;
    outside[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  for (let i = 0; i < mask.length; i++) if (!outside[i]) mask[i] = 1;
}

// 8방향으로 이어진 덩어리 중 큰 것만 남긴다 (칸 모서리의 좌표 글자 등을 없앤다)
function keepMainBlobs(mask, w, h) {
  const label = new Int32Array(w * h);
  const sizes = [0];
  let count = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    count++;
    let size = 0;
    const stack = [start];
    label[start] = count;
    while (stack.length) {
      const i = stack.pop();
      size++;
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (mask[j] && !label[j]) {
            label[j] = count;
            stack.push(j);
          }
        }
      }
    }
    sizes.push(size);
  }
  const biggest = Math.max(0, ...sizes);
  const keep = sizes.map((s) => s >= biggest * 0.12);
  for (let i = 0; i < mask.length; i++) if (mask[i] && !keep[label[i]]) mask[i] = 0;
  return biggest;
}

// img: ImageData. 칸 영역 (x, y, size)는 이미지 좌표
export function analyzeCell(img, x, y, size) {
  const cx0 = Math.round(x);
  const cy0 = Math.round(y);
  const w = Math.round(x + size) - cx0;
  const h = Math.round(y + size) - cy0;
  const { data, width: W, height: H } = img;
  const px = (i, j) => {
    const gx = Math.min(W - 1, Math.max(0, cx0 + i));
    const gy = Math.min(H - 1, Math.max(0, cy0 + j));
    return (gy * W + gx) * 4;
  };

  // 배경색: 칸 테두리 띠의 중앙값 (마지막 수 표시 등으로 칸 색이 달라도 칸마다 따로 구한다)
  const band = Math.max(2, Math.round(w * 0.06));
  const ring = [[], [], []];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (i >= band && i < w - band && j >= band && j < h - band) continue;
      const p = px(i, j);
      ring[0].push(data[p]);
      ring[1].push(data[p + 1]);
      ring[2].push(data[p + 2]);
    }
  }
  const bg = ring.map(median);

  const mask = new Uint8Array(w * h);
  const inset = Math.max(1, Math.round(w * 0.03));
  const dist = new Float32Array(w * h);
  const histogram = new Float64Array(64); // 배경과의 색 거리 분포 (거리 442를 64칸으로)
  for (let j = inset; j < h - inset; j++) {
    for (let i = inset; i < w - inset; i++) {
      const p = px(i, j);
      const d = Math.hypot(data[p] - bg[0], data[p + 1] - bg[1], data[p + 2] - bg[2]);
      dist[j * w + i] = d;
      histogram[Math.min(63, Math.floor(d / 7))]++;
    }
  }
  // 기물 둘레의 그림자·빛 번짐은 배경과 조금만 다르다. 번짐과 기물 본체를 가르는 경계를 찾되 너무 높지는 않게 한다
  const threshold = Math.min(60, Math.max(32, otsu(histogram) * 7));
  for (let k = 0; k < mask.length; k++) if (dist[k] > threshold) mask[k] = 1;
  fillHoles(mask, w, h);
  const biggest = keepMainBlobs(mask, w, h);
  if (biggest < w * h * 0.05) return { empty: true };

  // 색: 윤곽선을 빼고 안쪽 면의 밝기로 정한다 (흰 기물도 윤곽선은 어둡다)
  const r = Math.max(2, Math.round(w * 0.05));
  const inside = (i, j) => {
    for (let dy = -r; dy <= r; dy += r) {
      for (let dx = -r; dx <= r; dx += r) {
        const x = i + dx;
        const y = j + dy;
        if (x < 0 || y < 0 || x >= w || y >= h || !mask[y * w + x]) return false;
      }
    }
    return true;
  };
  const lumAt = (i, j) => {
    const p = px(i, j);
    return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  };
  let lums = [];
  const all = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!mask[j * w + i]) continue;
      all.push(lumAt(i, j));
      if (inside(i, j)) lums.push(lumAt(i, j));
    }
  }
  if (lums.length < 20) lums = all;
  const lum = median(lums);
  const shape = normalize(mask, w, h);
  return { empty: false, color: lum >= 128 ? 'w' : 'b', lum, shape, area: biggest / (w * h) };
}

// ---------- 판 전체 읽기 ----------

// 밝기 목록을 Otsu 방법으로 둘로 나눌 경계값. 두 무리가 뚜렷하지 않으면 128
function twoGroups(values) {
  if (values.length < 2) return 128;
  const sorted = [...values].sort((a, b) => a - b);
  let bestGap = 0;
  let cut = 128;
  let bestScore = -1;
  for (let i = 1; i < sorted.length; i++) {
    const lo = sorted.slice(0, i);
    const hi = sorted.slice(i);
    const mLo = lo.reduce((a, v) => a + v, 0) / lo.length;
    const mHi = hi.reduce((a, v) => a + v, 0) / hi.length;
    const score = lo.length * hi.length * (mHi - mLo) ** 2;
    if (score > bestScore) {
      bestScore = score;
      bestGap = mHi - mLo;
      cut = (sorted[i - 1] + sorted[i]) / 2;
    }
  }
  return bestGap > 45 ? cut : 128;
}

// rect: { x, y, size } 판 전체. 결과는 화면 위에서 아래, 왼쪽에서 오른쪽 순서의 64칸:
// { piece: 'wk' | null, confidence, shape(학습용 실루엣 비트) }
// 체스 규칙으로 보정한다: 킹은 색마다 정확히 한 개, 폰은 첫째·마지막 줄에 없고 8개 이하
export function readBoard(img, rect, templates) {
  const cell = rect.size / 8;
  const cells = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const a = analyzeCell(img, rect.x + col * cell, rect.y + row * cell, cell);
      if (a.empty || !a.shape) {
        cells.push({ piece: null, confidence: 1 });
        continue;
      }
      const c = classify(a.shape.bits, templates);
      cells.push({ row, lum: a.lum, color: a.color, scores: c.scores, shape: a.shape.bits, type: c.type, confidence: c.score });
    }
  }
  // 백/흑 구분: 판 위 기물들의 밝기를 두 무리로 나눈다 (금색·나무색 세트도 백이 더 밝다)
  const lums = cells.filter((c) => c.lum !== undefined).map((c) => c.lum);
  const split = twoGroups(lums);
  for (const c of cells) if (c.lum !== undefined) c.color = c.lum >= split ? 'w' : 'b';

  const best = (scores, banned = []) => Object.entries(scores).filter(([t]) => !banned.includes(t)).sort((x, y) => y[1] - x[1])[0];
  for (const color of ['w', 'b']) {
    const mine = cells.filter((c) => c.color === color);
    for (const c of mine) {
      c.banned = [];
      if (c.row === 0 || c.row === 7) c.banned.push('p');
    }
    // 킹은 "킹다움"이 가장 큰 칸 하나
    if (mine.length) {
      const king = mine.reduce((m, c) => {
        const gain = (x) => x.scores.k - Math.max(...Object.entries(x.scores).filter(([t]) => t !== 'k').map(([, v]) => v));
        return gain(c) > gain(m) ? c : m;
      });
      for (const c of mine) {
        if (c === king) c.banned.push('q', 'r', 'b', 'n', 'p');
        else c.banned.push('k');
      }
    }
    for (const c of mine) [c.type, c.confidence] = best(c.scores, c.banned);
    // 폰이 8개를 넘으면 가장 폰 같지 않은 것부터 다른 기물로 바꾼다
    const pawns = mine.filter((c) => c.type === 'p');
    pawns
      .sort((x, y) => x.scores.p - best(x.scores, [...x.banned, 'p'])[1] - (y.scores.p - best(y.scores, [...y.banned, 'p'])[1]))
      .slice(0, Math.max(0, pawns.length - 8))
      .forEach((c) => {
        c.banned.push('p');
        [c.type, c.confidence] = best(c.scores, c.banned);
      });
  }
  return cells.map((c) => (c.piece === null ? { piece: null, confidence: 1 } : { piece: c.color + c.type, confidence: c.confidence, shape: c.shape }));
}

// ---------- 판 위치 찾기 ----------

// 두 칸 색이 8x8로 번갈아 나타나는 정사각형을 찾는다. 못 찾으면 null
export function detectBoard(img) {
  const { data, width: W, height: H } = img;
  const step = Math.max(1, Math.floor(Math.max(W, H) / 600));
  const w = Math.floor(W / step);
  const h = Math.floor(H / step);
  const rgb = new Uint8Array(w * h * 3);
  const exact = new Map(); // 정확히 같은 색의 개수 (판의 칸은 단색이다)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = ((y * step) * W + x * step) * 4;
      const o = (y * w + x) * 3;
      rgb[o] = data[p];
      rgb[o + 1] = data[p + 1];
      rgb[o + 2] = data[p + 2];
      const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
      exact.set(key, (exact.get(key) ?? 0) + 1);
    }
  }
  const top = [];
  for (const [key, n] of [...exact].sort((u, v) => v[1] - u[1])) {
    if (n < w * h * 0.004 || top.length >= 16) break;
    const color = [key >> 16, (key >> 8) & 255, key & 255];
    if (top.every((t) => Math.hypot(t[0] - color[0], t[1] - color[1], t[2] - color[2]) > 12)) top.push(color);
  }

  const near = (o, c, tol) => {
    const dr = rgb[o] - c[0];
    const dg = rgb[o + 1] - c[1];
    const db = rgb[o + 2] - c[2];
    return dr * dr + dg * dg + db * db < tol * tol;
  };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  let best = null;
  for (let i = 0; i < top.length; i++) {
    for (let j = i + 1; j < top.length; j++) {
      const a = top[i];
      const b = top[j];
      if (dist(a, b) < 25) continue;
      const rows = new Int32Array(h);
      const cols = new Int32Array(w);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = (y * w + x) * 3;
          if (near(o, a, 14) || near(o, b, 14)) {
            rows[y]++;
            cols[x]++;
          }
        }
      }
      const run = (counts) => {
        const max = Math.max(...counts);
        let bestRun = [0, -1];
        let start = -1;
        for (let k = 0; k <= counts.length; k++) {
          const on = k < counts.length && counts[k] >= max * 0.2;
          if (on && start < 0) start = k;
          if (!on && start >= 0) {
            if (k - 1 - start > bestRun[1] - bestRun[0]) bestRun = [start, k - 1];
            start = -1;
          }
        }
        return bestRun;
      };
      const [y0, y1] = run(rows);
      const [x0, x1] = run(cols);
      const bw = x1 - x0 + 1;
      const bh = y1 - y0 + 1;
      if (bw < Math.min(w, h) * 0.2 || bh < Math.min(w, h) * 0.2 || Math.min(bw, bh) / Math.max(bw, bh) < 0.85) continue;
      const size = (bw + bh) / 2;
      const cellSize = size / 8;

      // 칸마다 우세한 색을 구하고, 이웃 칸과 색이 엇갈리는지 본다
      const owner = [];
      let valid = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          let ca = 0;
          let cb = 0;
          const sx = Math.round(x0 + c * cellSize + cellSize * 0.1);
          const ex = Math.round(x0 + (c + 1) * cellSize - cellSize * 0.1);
          const sy = Math.round(y0 + r * cellSize + cellSize * 0.1);
          const ey = Math.round(y0 + (r + 1) * cellSize - cellSize * 0.1);
          for (let y = sy; y < ey && y < h; y++) {
            for (let x = sx; x < ex && x < w; x++) {
              const o = (y * w + x) * 3;
              if (near(o, a, 14)) ca++;
              else if (near(o, b, 14)) cb++;
            }
          }
          const area = Math.max(1, (ex - sx) * (ey - sy));
          if (Math.max(ca, cb) > area * 0.06) valid++;
          owner.push(ca >= cb ? 0 : 1);
        }
      }
      let alternate = 0;
      let pairs = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (c < 7) {
            pairs++;
            if (owner[r * 8 + c] !== owner[r * 8 + c + 1]) alternate++;
          }
          if (r < 7) {
            pairs++;
            if (owner[r * 8 + c] !== owner[(r + 1) * 8 + c]) alternate++;
          }
        }
      }
      const score = (alternate / pairs) * (valid / 64);
      
      if (!best || score > best.score || (score === best.score && size > best.size)) best = { score, size, x: x0, y: y0 };
    }
  }
  if (!best || best.score < 0.8) return null;
  return { x: best.x * step, y: best.y * step, size: best.size * step };
}
