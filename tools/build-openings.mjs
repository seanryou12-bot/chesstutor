// 오프닝 데이터베이스(lichess-org/chess-openings, CC0)를 내려받아
// 포지션(FEN의 앞 4칸) -> [ECO, 이름] 표로 변환해 vendor/openings.json에 저장한다.
// 실행: node tools/build-openings.mjs
import { writeFileSync } from 'node:fs';
import { Chess } from '../vendor/chess.js';
import famous from './famous-openings.mjs';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const table = {};
const lines = []; // 검색과 따라 두기용: [ECO, 이름, 'e4 e5 Nf3 ...']
let total = 0;
let duplicates = 0;

for (const file of ['a', 'b', 'c', 'd', 'e']) {
  const text = await (await fetch(`${BASE}/${file}.tsv`)).text();
  for (const line of text.trim().split('\n').slice(1)) {
    const [eco, name, pgn] = line.split('\t');
    const chess = new Chess();
    chess.loadPgn(pgn);
    const key = chess.fen().split(' ').slice(0, 4).join(' ');
    total++;
    lines.push([eco, name, chess.history().join(' ')]);
    if (table[key]) duplicates++; // 같은 포지션에 이름이 여럿이면 먼저 나온 것을 쓴다
    else table[key] = [eco, name];
  }
}

// 유명한 오프닝 추가 (이름이 이미 있으면 건너뜀)
const names = new Set(lines.map((l) => l[1].toLowerCase()));
for (const [eco, name, line] of famous) {
  if (names.has(name.toLowerCase())) continue;
  const chess = new Chess();
  for (const san of line.split(' ')) chess.move(san); // 불법 수가 있으면 여기서 오류
  const key = chess.fen().split(' ').slice(0, 4).join(' ');
  lines.push([eco, name, line]);
  if (!table[key]) table[key] = [eco, name];
  total++;
}

writeFileSync(new URL('../vendor/openings.json', import.meta.url), JSON.stringify(table));
writeFileSync(new URL('../vendor/opening-lines.json', import.meta.url), JSON.stringify(lines));
console.log(`${total}개 오프닝 -> ${Object.keys(table).length}개 포지션 (겹침 ${duplicates})`);
