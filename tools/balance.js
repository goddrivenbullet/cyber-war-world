'use strict';
// Fairness check (heuristics only, no LLM, no memory): every doctrine pairing, both colour
// assignments swapped, run in parallel worker threads.
// usage: node tools/balance.js [--n 20] [--depth 2] [--kind us] [--size 40] [--out results/balance.json] [--doctrines '{"cyber":{"offense":0.7}}']
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const os = require('os');
if (isMainThread) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? [...a, [x.slice(2), arr[i + 1]]] : a), []));
  const N = +(args.n || 20), depth = +(args.depth ?? 2), kind = args.kind || 'us', size = +(args.size || 40);
  const D = ['cyber', 'ground', 'balanced'], pairs = [];
  for (let i = 0; i < D.length; i++) for (let j = args.nomirror ? i + 1 : i; j < D.length; j++) pairs.push([D[i], D[j]]);
  const jobs = [];
  for (const [a, b] of pairs) for (let g = 0; g < N; g++) jobs.push({ a, b, seed: 1 + Math.floor(g / 2) + (+args.seed0 || 0), swap: g % 2 === 1 });
  const res = [], t0 = Date.now(); let next = 0, done = 0;
  const nW = Math.min(os.cpus().length, 8);
  for (let w = 0; w < nW; w++) {
    const wk = new Worker(__filename, { workerData: { depth, kind, size, doctrines: args.doctrines ? JSON.parse(args.doctrines) : null } });
    const feed = () => { if (next < jobs.length) wk.postMessage(jobs[next++]); else wk.terminate(); };
    wk.on('message', (m) => { res.push(m); if (++done === jobs.length) report(); else feed(); });
    feed();
  }
  function report() {
    const rows = [];
    for (const [a, b] of pairs) {
      const g = res.filter((r) => r.a === a && r.b === b); const aw = g.filter((r) => r.winDoc === a && a !== b || (a === b && false)).length;
      const bw = g.filter((r) => r.winDoc === b && a !== b).length, dr = g.filter((r) => r.winner === 'draw').length;
      const red = g.filter((r) => r.winner === 'red').length, blue = g.filter((r) => r.winner === 'blue').length;
      const dec = g.length - dr;
      rows.push({ pair: `${a} vs ${b}`, games: g.length, [`${a}_wins`]: aw, [`${b}_wins`]: a === b ? undefined : bw, draws: dr, redWins: red, blueWins: blue,
        firstPct: a === b ? null : +(100 * aw / Math.max(1, dec)).toFixed(0), redPct: +(100 * red / Math.max(1, dec)).toFixed(0), avgTurns: +(g.reduce((x, r) => x + r.turns, 0) / g.length).toFixed(0), reasons: g.reduce((o, r) => ((o[r.reason] = (o[r.reason] || 0) + 1), o), {}) });
    }
    for (const r of rows) console.log(`${r.pair.padEnd(20)} n=${r.games}  ${r.firstPct == null ? 'mirror ' : r.pair.split(' ')[0] + ' ' + r.firstPct + '%'}  red-side ${r.redPct}%  draws ${r.draws}  avgT ${r.avgTurns}  ${JSON.stringify(r.reasons)}`);
    console.log(`(${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    if (args.out) require('fs').writeFileSync(args.out, JSON.stringify({ n: N, depth, kind, size, rows }, null, 2));
    process.exit(0);
  }
} else {
  const { runMatch } = require('../shared/match'); const AI = require('../shared/ai');
  if (workerData.doctrines) for (const [k, v] of Object.entries(workerData.doctrines)) Object.assign(AI.DOCTRINES[k], v);
  parentPort.on('message', (j) => {
    const red = j.swap ? j.b : j.a, blue = j.swap ? j.a : j.b;
    const r = runMatch({ kind: workerData.kind, size: workerData.size, seed: j.seed, red, blue, depth: workerData.depth, record: false });
    parentPort.postMessage({ a: j.a, b: j.b, red, blue, winner: r.winner, winDoc: r.winner === 'red' ? red : r.winner === 'blue' ? blue : 'draw', reason: r.reason, turns: r.turns });
  });
}
