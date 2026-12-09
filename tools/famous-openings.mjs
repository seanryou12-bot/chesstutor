// Lichess 목록에 없는 유명한 오프닝 · 함정 · 별명. [ECO, 이름, 수순(SAN)]
// 같은 이름이 이미 있으면 build-openings.mjs가 건너뛴다. 수순은 chess.js로 합법성을 검사한다.
export default [
  ['A06', 'Tennison Gambit: ICBM Gambit', 'e4 d5 Nf3 dxe4 Ng5'],
  ['A06', 'Tennison Gambit: ICBM Gambit, Réti Move Order', 'Nf3 d5 e4 dxe4 Ng5'],
  ['C20', "Scholar's Mate", 'e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#'],
  ['A02', "Fool's Mate", 'f3 e5 g4 Qh4#'],
  ['C57', 'Italian Game: Two Knights Defense, Fried Liver Attack', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7'],
  ['C41', "Philidor Defense: Légal Trap (Légal's Mate)", 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1 Bxf7+ Ke7 Nd5#'],
  ['C44', 'Italian Game: Blackburne Shilling Gambit', 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#'],
  ['D52', "Queen's Gambit Declined: Elephant Trap", 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 cxd5 exd5 Nxd5 Nxd5 Bxd8 Bb4+ Qd2 Bxd2+ Kxd2 Kxd8'],
];
