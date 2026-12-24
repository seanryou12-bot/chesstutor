// 스크린샷 인식(vision.js)이 비교할 기물 모양 목록을 만든다: vendor/piece-templates.json
// Lichess의 기물 세트(상업적 이용이 가능한 라이선스만)와 앱의 글꼴 기호에서 투명도로 실루엣을 뽑아
// 32x32 비트(16진 256자)로 줄인다. 원본 그림은 저장하지 않는다.
//
// 실행: PW_DIR=<playwright-core가 설치된 폴더> node tools/build-templates.mjs
//   (Edge가 필요하다. 세트별 결과를 따로 보려면 BY_SET=<저장할 json 경로>)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire(`${process.env.PW_DIR}/`);
const { chromium } = require('playwright-core');

const RAW = 'https://raw.githubusercontent.com/lichess-org/lila/master/public';
// 라이선스: cburnett/merida GPLv2+, mpchess GPLv3+, chessnut Apache-2.0, fantasy/spatial/celtic MIT,
//           rhosgfx CC0, firi CC BY 4.0, Staunton(James Clarke) MIT
const SVG_SETS = ['cburnett', 'merida', 'mpchess', 'chessnut', 'fantasy', 'spatial', 'celtic', 'rhosgfx', 'firi'];
const PIECES = ['K', 'Q', 'R', 'B', 'N', 'P'];
const NAMES = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };

const jobs = []; // { set, type, kind: 'svg' | 'img', data }
for (const set of SVG_SETS) {
  for (const color of ['w', 'b']) {
    for (const p of PIECES) {
      const text = await (await fetch(`${RAW}/piece/${set}/${color}${p}.svg`)).text();
      jobs.push({ set, type: p.toLowerCase(), kind: 'svg', data: text });
    }
  }
}
for (const color of ['White', 'Black']) {
  for (const p of PIECES) {
    const bytes = Buffer.from(await (await fetch(`${RAW}/images/staunton/piece/Staunton/${color}-${NAMES[p]}.webp`)).arrayBuffer());
    jobs.push({ set: 'staunton', type: p.toLowerCase(), kind: 'img', data: `data:image/webp;base64,${bytes.toString('base64')}` });
  }
}

const server = spawn('node', ['server.js'], { env: { ...process.env, PORT: '5398' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve) => server.stdout.once('data', resolve));
const browser = await chromium.launch({ channel: 'msedge' });
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:5398/');
  const results = await page.evaluate(async (jobs) => {
    const { normalize, toHex } = await import('./vision.js');
    const SIZE = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const maskOf = () => {
      const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
      const mask = new Uint8Array(SIZE * SIZE);
      for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 128 ? 1 : 0;
      return mask;
    };
    const load = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    const out = [];
    for (const job of jobs) {
      let src = job.data;
      if (job.kind === 'svg') {
        const svg = new DOMParser().parseFromString(job.data, 'image/svg+xml').documentElement;
        if (!svg.getAttribute('viewBox')) {
          svg.setAttribute('viewBox', `0 0 ${parseFloat(svg.getAttribute('width'))} ${parseFloat(svg.getAttribute('height'))}`);
        }
        svg.setAttribute('width', SIZE);
        svg.setAttribute('height', SIZE);
        src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
      }
      const img = await load(src);
      ctx.clearRect(0, 0, SIZE, SIZE);
      const scale = Math.min(SIZE / img.width, SIZE / img.height);
      ctx.drawImage(img, 0, 0, img.width * scale, img.height * scale);
      const shape = normalize(maskOf(), SIZE, SIZE);
      if (shape) out.push({ set: job.set, type: job.type, hex: toHex(shape.bits), bw: shape.bw, bh: shape.bh });
    }
    // 앱의 기본 세트(글꼴 기호). 기물 둘레의 그림자·빛 번짐으로 실루엣이 굵어진 것도 함께 만든다
    const glyphs = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
    for (const font of ['Segoe UI Symbol', 'DejaVu Sans', 'Noto Sans Symbols2']) {
      for (const halo of [0, 4, 8]) {
        for (const [type, ch] of Object.entries(glyphs)) {
          ctx.clearRect(0, 0, SIZE, SIZE);
          ctx.fillStyle = ctx.strokeStyle = '#000';
          ctx.font = `200px "${font}"`;
          ctx.textBaseline = 'alphabetic';
          ctx.lineJoin = 'round';
          ctx.lineWidth = halo * 2;
          if (halo) ctx.strokeText(ch + '\uFE0E', 20, 200);
          ctx.fillText(ch + '\uFE0E', 20, 200);
          const shape = normalize(maskOf(), SIZE, SIZE);
          if (shape) out.push({ set: `glyph-${font}-${halo}`, type, hex: toHex(shape.bits), bw: shape.bw, bh: shape.bh });
        }
      }
    }
    return out;
  }, jobs);

  const merged = { k: [], q: [], r: [], b: [], n: [], p: [] };
  for (const r of results) {
    if (!merged[r.type].includes(r.hex)) merged[r.type].push(r.hex);
  }
  writeFileSync(new URL('../vendor/piece-templates.json', import.meta.url), JSON.stringify(merged));
  if (process.env.BY_SET) writeFileSync(process.env.BY_SET, JSON.stringify(results));
  console.log(Object.entries(merged).map(([t, l]) => `${t}:${l.length}`).join(' '), `(세트 ${new Set(results.map((r) => r.set)).size}개)`);
} finally {
  await browser.close();
  server.kill();
}
