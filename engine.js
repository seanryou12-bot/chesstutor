// Stockfish(WASM) Web Worker를 감싼 UCI 클라이언트
const THINK_MS = 800; // 레벨 추천 분석 시간
const BEST_MS = 1500; // 최대 강도 분석 시간
const CANDIDATES = 8; // 레벨 추천에서 비교할 후보 수
const WEAK_CANDIDATES = 60; // 1200 미만은 블런더도 후보에 들어가도록 모든 수를 비교한다

export class Engine {
  constructor() {
    this.worker = new Worker('vendor/stockfish-19-lite-single.js');
    this.listener = null;
    this.searching = false;
    this.ticket = 0;
    this.worker.onmessage = (e) => this.listener?.(String(e.data));
    this.ready = this.command('uci', 'uciok');
    this.chain = this.ready.catch(() => {});
  }

  // 명령을 보내고, until로 시작하는 줄이 올 때까지 기다린다
  command(cmd, until, onLine) {
    return new Promise((resolve, reject) => {
      this.worker.onerror = () => reject(new Error('엔진을 불러오지 못했습니다'));
      this.listener = (line) => {
        onLine?.(line);
        if (line.startsWith(until)) resolve(line);
      };
      this.worker.postMessage(cmd);
    });
  }

  stop() {
    this.ticket++;
    if (this.searching) this.worker.postMessage('stop');
  }

  // 추천 수(UCI 표기, 예: e2e4)를 돌려준다. 그 사이 새 요청이 오면 null
  // elo가 null이면 최선의 수, 숫자면 그 레벨에 맞춰 고른 수
  suggest(fen, elo) {
    this.stop();
    const ticket = this.ticket;
    const job = this.chain.then(async () => {
      await this.ready;
      if (ticket !== this.ticket) return null;
      this.searching = true;
      try {
        const move = await this.search(fen, elo);
        return ticket === this.ticket ? move : null;
      } finally {
        this.searching = false;
      }
    });
    this.chain = job.catch(() => {});
    return job;
  }

  // 항상 최대 강도로 분석하고, 레벨은 고르는 수의 허용 오차로만 조절한다.
  // (Stockfish 내장 레벨 제한은 기물을 공짜로 주는 수도 무작위로 고른다)
  async search(fen, elo) {
    const board = fen.split(' ')[0];
    if (board.replace(/[^A-Za-z]/g, '').length > 32 || /[Pp]/.test(board.split('/')[0] + board.split('/')[7])) {
      throw new Error('엔진이 분석할 수 없는 포지션입니다 (기물 33개 이상, 또는 맨 윗줄·아랫줄의 폰)');
    }
    const full = elo === null;
    this.set('UCI_LimitStrength', false);
    this.set('MultiPV', full ? 1 : elo < 1200 ? WEAK_CANDIDATES : CANDIDATES);
    this.worker.postMessage(`position fen ${fen}`);

    let depth = 0;
    let lines = new Map(); // MultiPV 순번 -> { move, score } (가장 깊은 탐색 결과만)
    const best = await this.command(`go movetime ${full ? BEST_MS : THINK_MS}`, 'bestmove', (line) => {
      const m = line.match(/ depth (\d+) .* multipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).* pv (\S+)/);
      if (!m) return;
      const [, d, rank, kind, value, move] = m;
      if (Number(d) > depth) {
        depth = Number(d);
        lines = new Map();
      }
      if (Number(d) < depth) return;
      const score = kind === 'cp' ? Number(value) : Math.sign(value) * (100000 - Math.abs(value));
      lines.set(rank, { move, score });
    });
    const bestMove = best.split(' ')[1];
    return full || lines.size === 0 ? bestMove : pickMove([...lines.values()], elo);
  }

  set(name, value) {
    this.worker.postMessage(`setoption name ${name} value ${value}`);
  }
}

// 최선보다 얼마나 나쁜 수까지 허용할지(센티폰).
// 50은 8폰(게다가 아래 무작위 블런더), 600은 2.5폰, 1200은 1.5폰, 2000은 0.25폰, 2400 이상은 0(항상 최선의 수).
// 기물 하나(약 300)를 공짜로 주는 수는 어느 레벨에서도 후보에서 빠진다.
export function allowedLoss(elo) {
  if (elo <= 600) return 250 + ((600 - Math.max(elo, 50)) / 550) * 550; // 50이면 8폰
  if (elo <= 1200) return 150 + ((1200 - Math.max(elo, 600)) / 600) * 100;
  if (elo <= 2000) return 150 - ((elo - 1200) / 800) * 125;
  return Math.max(0, 25 - ((elo - 2000) / 400) * 25);
}

// 허용 범위 안의 후보 중에서, 나쁜 수일수록 덜 뽑히도록 무작위로 고른다
export function pickMove(candidates, elo) {
  const window = allowedLoss(elo);
  const top = Math.max(...candidates.map((c) => c.score));
  if (window <= 0) return candidates.find((c) => c.score === top).move;
  // 1200 미만은 합법 수 중 아무 수나 두는 블런더가 섞인다 (50이면 95%, 600이면 49%, 900이면 25%, 1200이면 0%)
  if (elo < 1200 && Math.random() < ((1200 - Math.max(elo, 50)) / 1150) * 0.95) {
    return candidates[Math.floor(Math.random() * candidates.length)].move;
  }
  const pool = candidates
    .filter((c) => top - c.score <= window)
    .map((c) => ({ ...c, weight: Math.exp((c.score - top) / (window / 2)) }));
  let r = Math.random() * pool.reduce((sum, c) => sum + c.weight, 0);
  return (pool.find((c) => (r -= c.weight) <= 0) ?? pool[0]).move;
}
