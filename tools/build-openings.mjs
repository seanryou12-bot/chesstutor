// 오프닝 데이터베이스(lichess-org/chess-openings, CC0)를 내려받아
// 포지션(FEN의 앞 4칸) -> [ECO, 이름] 표로 변환해 vendor/openings.json에 저장한다.
// 실행: node tools/build-openings.mjs
import { writeFileSync } from 'node:fs';
import { Chess } from '../vendor/chess.js';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const table = {};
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
    if (table[key]) duplicates++; // 같은 포지션에 이름이 여럿이면 먼저 나온 것을 쓴다
    else table[key] = [eco, name];
  }
}

writeFileSync(new URL('../vendor/openings.json', import.meta.url), JSON.stringify(table));
console.log(`${total}개 오프닝 -> ${Object.keys(table).length}개 포지션 (겹침 ${duplicates})`);
