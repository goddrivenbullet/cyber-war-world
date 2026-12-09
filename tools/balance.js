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
  // Colours AND starting geography are swapped: a mirror pairing alternates which colour starts on which side of
  // the same world; a mixed pairing plays each seed 4 ways (colour swap x home swap). So red% measures colour
  // lean and homeA% measures geography lean (homeA = the side red starts on in the unswapped map).
  for (const [a, b] of pairs) for (let g = 0; g < N; g++) jobs.push(a === b
    ? { a, b, seed: 1 + Math.floor(g / 2) + (+args.seed0 || 0), swap: false, homes: g % 2 === 1 }
    : { a, b, seed: 1 + Math.floor(g / 4) + (+args.seed0 || 0), swap: g % 2 === 1, homes: (g >> 1) % 2 === 1 });
  // A home swap also hands initiative to the other side (initFlip), so each pair is a full colour swap of one match.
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
        firstPct: a === b ? null : +(100 * aw / Math.max(1, dec)).toFixed(0), redPct: +(100 * red / Math.max(1, dec)).toFixed(0), homeAPct: +(100 * g.filter((r) => (r.winner === 'red') !== !!r.homes && r.winner !== 'draw').length / Math.max(1, dec)).toFixed(0), redNaturalPct: +(100 * g.filter((r) => !r.homes && r.winner === 'red').length / Math.max(1, g.filter((r) => !r.homes).length)).toFixed(0), avgTurns: +(g.reduce((x, r) => x + r.turns, 0) / g.length).toFixed(0), reasons: g.reduce((o, r) => ((o[r.reason] = (o[r.reason] || 0) + 1), o), {}),
        elimPct: +(100 * g.filter((r) => /^elimination/.test(r.reason)).length / g.length).toFixed(0), breakerPct: +(100 * g.filter((r) => r.brk > 0).length / g.length).toFixed(0), msPerTurn: +(g.reduce((x, r) => x + r.ms, 0) / Math.max(1, g.reduce((x, r) => x + r.turns, 0))).toFixed(1) });
    }
    for (const r of rows) console.log(`${r.pair.padEnd(20)} n=${r.games}  ${r.firstPct == null ? 'mirror ' : r.pair.split(' ')[0] + ' ' + r.firstPct + '%'}  red-side ${r.redPct}%  homeA ${r.homeAPct}%  red(as generated) ${r.redNaturalPct}%  draws ${r.draws}  elim ${r.elimPct}%  breaker ${r.breakerPct}%  avgT ${r.avgTurns}  ${r.msPerTurn}ms/turn  ${JSON.stringify(r.reasons)}`);
    const all = res; const tot = { games: all.length, elimPct: +(100 * all.filter((r) => /^elimination/.test(r.reason)).length / all.length).toFixed(1), breakerPct: +(100 * all.filter((r) => r.brk > 0).length / all.length).toFixed(1), avgTurns: +(all.reduce((x, r) => x + r.turns, 0) / all.length).toFixed(0), anomalies: all.filter((r) => /anomaly/.test(r.reason)).length };
    console.log(`ALL n=${tot.games}  elimination ${tot.elimPct}%  breaker activated in ${tot.breakerPct}%  avg turns ${tot.avgTurns}  anomalies ${tot.anomalies}`);
    console.log(`(${((Date.now() - t0) / 1000).toFixed(0)}s)`); rows.push({ total: tot });
    if (args.out) require('fs').writeFileSync(args.out, JSON.stringify({ n: N, depth, kind, size, rows }, null, 2));
    if (args.designs) require('fs').writeFileSync(args.designs, JSON.stringify(res.flatMap((r) => r.inv.map((d) => ({ seed: r.seed, a: r.a, b: r.b, ...d }))), null, 1));
    process.exit(0);
  }
} else {
  const { runMatch } = require('../shared/match'); const AI = require('../shared/ai');
  if (workerData.doctrines) for (const [k, v] of Object.entries(workerData.doctrines)) Object.assign(AI.DOCTRINES[k], v);
  parentPort.on('message', (j) => {
    const red = j.swap ? j.b : j.a, blue = j.swap ? j.a : j.b;
    const t0 = Date.now(); const r = runMatch({ kind: workerData.kind, size: workerData.size, seed: j.seed, red, blue, depth: workerData.depth, record: false, mapParams: j.homes ? { swapHomes: true } : {}, initFlip: !!j.homes }); r.ms = Date.now() - t0;
    // R&D record: designs each side invented (not the starting roster), with how many it fielded.
    const inv = [];
    for (const side of ['red', 'blue']) for (const d of Object.values((r.state.lib || {})[side] || {})) if (d.origin !== 'starting') inv.push({ side, doc: side === 'red' ? red : blue, won: r.winner === side, id: d.id, name: d.name, origin: d.origin, parent: d.parent || null, fielded: ((r.state.built || {})[side] || {})[d.id] || 0, s: d.s && { role: d.s.role, hp: d.s.hp, atk: d.s.atk, cost: d.s.cost, upkeep: d.s.upkeep, kmPerDay: d.s.kmPerDay, prot: d.s.prot, pen: d.s.pen, massKg: d.s.massKg, speedKmh: d.s.speedKmh, weaponKm: d.s.weaponKm, rdTurns: d.s.rdTurns }, spec: d.spec });
    parentPort.postMessage({ a: j.a, b: j.b, seed: j.seed, red, blue, winner: r.winner, winDoc: r.winner === 'red' ? red : r.winner === 'blue' ? blue : 'draw', reason: r.reason, turns: r.turns, brk: r.state.brk ? r.state.brk.activations : 0, brkTurns: r.state.brk ? r.state.brk.activeTurns : 0, ms: r.ms, homes: !!j.homes, inv });
  });
}
