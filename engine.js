// Stockfish(WASM) Web Worker를 감싼 UCI 클라이언트
const MIN_UCI_ELO = 1320; // Stockfish가 지원하는 최저 UCI_Elo
const THINK_MS = 1000;
const BEST_MS = 1500; // 최대 강도 분석 시간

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
  // elo가 null이면 강도 제한 없이 최선의 수를 찾는다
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

  async search(fen, elo) {
    const full = elo === null;
    const limited = !full && elo >= MIN_UCI_ELO - 20; // 1300은 최저값 1320으로 처리
    const weak = !full && !limited;
    this.set('UCI_LimitStrength', limited);
    if (limited) this.set('UCI_Elo', Math.max(elo, MIN_UCI_ELO));
    this.set('MultiPV', weak ? 6 : 1);
    this.worker.postMessage(`position fen ${fen}`);

    const lines = new Map(); // MultiPV 순번 -> { move, score }
    const best = await this.command(
      weak ? 'go depth 5' : `go movetime ${full ? BEST_MS : THINK_MS}`,
      'bestmove',
      (line) => {
        const m = line.match(/ multipv (\d+) score (cp|mate) (-?\d+).* pv (\S+)/);
        if (!m) return;
        const [, rank, kind, value, move] = m;
        const score = kind === 'cp' ? Number(value) : Math.sign(value) * (100000 - Math.abs(value));
        lines.set(rank, { move, score });
      },
    );
    return weak && lines.size > 0 ? pickWeak([...lines.values()]) : best.split(' ')[1];
  }

  set(name, value) {
    this.worker.postMessage(`setoption name ${name} value ${value}`);
  }
}

// 1200 레벨: 최선보다 2폰 이내로 나쁜 후보 중에서 점수에 비례해 무작위 선택
function pickWeak(candidates) {
  const top = Math.max(...candidates.map((c) => c.score));
  const pool = candidates
    .filter((c) => top - c.score <= 200)
    .map((c) => ({ ...c, weight: Math.exp((c.score - top) / 80) }));
  let r = Math.random() * pool.reduce((sum, c) => sum + c.weight, 0);
  return (pool.find((c) => (r -= c.weight) <= 0) ?? pool[0]).move;
}
