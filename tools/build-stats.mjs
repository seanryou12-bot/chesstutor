// 오프닝 수순 트리에서 갈림길(다음 수가 둘 이상)마다 Lichess 마스터 대국 통계를 내려받아
// vendor/opening-stats.json에 저장한다: { "e4 c5": { "Nf3": 12345, "Nc3": 2345, ... }, ... }
// 마스터 대국(고수들의 실제 대국)에서 그 수가 나온 횟수다. 실행: node tools/build-stats.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Chess } from '../vendor/chess.js';

const lines = JSON.parse(readFileSync(new URL('../vendor/opening-lines.json', import.meta.url)));
const OUT = new URL('../vendor/opening-stats.json', import.meta.url);
const children = new Map();
for (const [, , line] of lines) {
  const moves = line.split(' ');
  for (let i = 0; i < moves.length; i++) {
    const prefix = moves.slice(0, i).join(' ');
    if (!children.has(prefix)) children.set(prefix, new Set());
    children.get(prefix).add(moves[i]);
  }
}
const forks = [...children].filter(([, next]) => next.size > 1);
const stats = existsSync(OUT) ? JSON.parse(readFileSync(OUT)) : {}; // 이어받기

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let done = 0;
for (const [prefix, next] of forks) {
  done++;
  if (prefix in stats) continue;
  const chess = new Chess();
  const uci = prefix ? prefix.split(' ').map((san) => { const m = chess.move(san); return m.lan; }) : [];
  const url = `https://explorer.lichess.ovh/masters?topGames=0&moves=30&play=${uci.join(',')}`;
  let data;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url);
    if (res.ok) { data = await res.json(); break; }
    console.log(`  ${res.status}, 60초 대기`);
    await sleep(60000);
  }
  if (!data) throw new Error('가져오지 못함: ' + prefix);
  const counts = {};
  for (const san of next) counts[san] = 0;
  for (const m of data.moves) if (m.san in counts) counts[m.san] = m.white + m.draws + m.black;
  stats[prefix] = counts;
  if (done % 25 === 0) {
    writeFileSync(OUT, JSON.stringify(stats));
    console.log(`${done}/${forks.length}`);
  }
  await sleep(1100);
}
writeFileSync(OUT, JSON.stringify(stats));
console.log(`완료: ${Object.keys(stats).length}개 갈림길`);
