'use strict';
// Scenario fairness batch: every historical scenario is played as PAIRS of games (colours swapped) with the standard AI on both
// sides, in worker threads. Reports crashes, rule-invariant violations, turn-limit hits and the win split.
// usage: node tools/scenario-balance.js [--ids a,b] [--pairs 10] [--depth 2] [--seed0 1] [--doctrine balanced] [--out results/scenarios/balance.json]
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const os = require('os'), fs = require('fs'), path = require('path');
const S = require('../shared/scenario');
const P = require('../shared/scenario-pair');
if (isMainThread) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? [...a, [x.slice(2), arr[i + 1]]] : a), []));
  const ids = args.ids ? args.ids.split(',') : S.listScenarios(), pairs = +(args.pairs || 10), depth = +(args.depth ?? 2), seed0 = +(args.seed0 || 1), doctrine = args.doctrine || 'balanced';
  const jobs = []; for (const id of ids) for (let i = 0; i < pairs; i++) jobs.push({ id, seed: seed0 + i });
  const res = []; let next = 0, done = 0; const t0 = Date.now();
  const nW = Math.min(os.cpus().length, +(args.workers || 8));
  const report = () => {
    const rows = [];
    for (const id of ids) {
      const sc = S.loadScenario(id), g = res.filter((r) => r.id === id).flatMap((r) => r.games || []), crashes = res.filter((r) => r.id === id && r.crash);
      const n = g.length, wins = (f) => g.filter(f).length;
      // canonical colours: game 1 red = canonical red, game 2 (swapped) blue = canonical red
      const canonRed = wins((x) => (x.swapped ? x.winner === 'blue' : x.winner === 'red')), canonBlue = wins((x) => (x.swapped ? x.winner === 'red' : x.winner === 'blue'));
      const weaker = sc.weakerSide === 'red' ? canonRed : canonBlue, strong = sc.weakerSide === 'red' ? canonBlue : canonRed;
      const reasons = {}; for (const x of g) reasons[x.reason.replace(/\d+/g, 'N')] = (reasons[x.reason.replace(/\d+/g, 'N')] || 0) + 1;
      const vio = {}; for (const x of g) for (const m of x.violations) { const k = m.replace(/^T\d+ /, '').replace(/\d+/g, 'N'); vio[k] = (vio[k] || 0) + 1; }
      const pr = res.filter((r) => r.id === id && r.pair);
      rows.push({ id, name: sc.name, pairs: pr.length, games: n, crashes: crashes.length, crashSample: crashes[0] && crashes[0].crash, canonicalRedWins: canonRed, canonicalBlueWins: canonBlue, weakerSide: sc.weakerSide, historicalWinner: sc.historicalWinner,
        weakerWinPct: +(100 * weaker / Math.max(1, n)).toFixed(0), strongerWinPct: +(100 * strong / Math.max(1, n)).toFixed(0), historicalWinnerPct: +(100 * (sc.historicalWinner === 'red' ? canonRed : canonBlue) / Math.max(1, n)).toFixed(0),
        redSlotWinPct: +(100 * wins((x) => x.winner === 'red') / Math.max(1, n)).toFixed(0), avgTurns: +(g.reduce((a, x) => a + x.turns, 0) / Math.max(1, n)).toFixed(0), maxTurns: Math.max(0, ...g.map((x) => x.turns)),
        ceilingHits: wins((x) => x.anomaly || x.winner === 'draw'), breakerGames: wins((x) => x.breakerLevel > 0), violations: vio, reasons, pairSplits: pr.reduce((o, r) => ((o[r.score.A + '-' + r.score.B] = (o[r.score.A + '-' + r.score.B] || 0) + 1), o), {}),
        sec: +(g.reduce((a, x) => a + x.ms, 0) / 1000).toFixed(0) });
    }
    for (const r of rows) console.log((r.id.padEnd(12)) + ' pairs=' + r.pairs + ' crashes=' + r.crashes + ' weaker(' + r.weakerSide + ')=' + r.weakerWinPct + '% stronger=' + r.strongerWinPct + '% histWinner=' + r.historicalWinnerPct + '% redSlot=' + r.redSlotWinPct + '% avgT=' + r.avgTurns + ' maxT=' + r.maxTurns + ' ceiling=' + r.ceilingHits + ' brk=' + r.breakerGames + ' viol=' + JSON.stringify(r.violations) + ' ' + JSON.stringify(r.reasons));
    console.log('total ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
    if (args.out) { fs.mkdirSync(path.dirname(args.out), { recursive: true }); fs.writeFileSync(args.out, JSON.stringify({ when: new Date().toISOString(), pairsPerScenario: pairs, depth, doctrine, seed0, scenarios: rows }, null, 1)); }
    process.exit(0);
  };
  for (let w = 0; w < nW; w++) {
    const wk = new Worker(__filename, { workerData: { depth, doctrine } });
    const feed = () => { if (next < jobs.length) wk.postMessage(jobs[next++]); else wk.terminate(); };
    wk.on('message', (m) => { res.push(m); if (++done === jobs.length) report(); else feed(); });
    wk.on('error', (e) => { console.error('worker error', e); process.exit(1); });
    feed();
  }
} else {
  parentPort.on('message', ({ id, seed }) => {
    try {
      const sc = { ...S.loadScenario(id), seed };
      const t0 = Date.now(), r = P.playPair(sc, { depth: workerData.depth, A: { doctrine: workerData.doctrine }, B: { doctrine: workerData.doctrine } });
      const ms = Date.now() - t0;
      parentPort.postMessage({ id, seed, pair: true, score: r.score, games: r.games.map((g) => ({ swapped: g.swapped, winner: g.winner, reason: g.reason, turns: g.turns, anomaly: g.anomaly, violations: g.violations.slice(0, 5), breakerLevel: g.breakerLevel, ms: ms / 2 })) });
    } catch (e) { parentPort.postMessage({ id, seed, crash: String(e && e.stack || e).split('\n').slice(0, 3).join(' | ') }); }
  });
}
