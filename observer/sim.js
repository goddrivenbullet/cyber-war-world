'use strict';
// Headless WARFRONT matches for Overmind self-play (same rules, same validator as the live engine).
// The live engine runs a 30 s real-clock build phase; headless we run a fixed number of build turns
// (buildTurns, learned from the live replays the observer reads).
const R = require('../shared/rules');
const AI = require('../shared/ai');
const { generateMap } = require('../shared/gen');
const { validateOrders } = require('../shared/orders');
const { OvermindCommander } = require('../shared/overmind');

// Commander spec: { kind: 'arena', doctrine } (arena commander: doctrine + seeded preset war plan, as on the desktop
// when the LLM plan is unavailable) | { kind: 'preset', doctrine, plan } | { kind: 'overmind', genome, counters, unbound }
function makeCommander(spec) {
  if (spec.kind === 'overmind') { const c = new OvermindCommander(spec); return (v, m) => c.decide(v, m); }
  const cfg = { doctrine: spec.doctrine || 'balanced', depth: spec.depth ?? 2 };
  if (spec.kind === 'preset' && AI.STRATEGIES[spec.plan]) cfg.strategy = { name: spec.plan, ...AI.STRATEGIES[spec.plan], origin: 'preset' };
  return (v, m) => AI.decide(v, m, cfg);
}
// Per-side opening summary at the moment the wall drops: what each side built and where.
function openingOf(st, map, side) {
  const by = {}; for (const u of st.units) if (u.side === side && u.hp > 0) by[u.d] = (by[u.d] || 0) + 1;
  const own = R.SIDE_ID[side], depths = [];
  map.dcs.forEach((d, i) => { if (st.dcs[i].owner === own) { const q = d.t % map.W; depths.push(side === 'red' ? map.wall.q0 - q : q - map.wall.q1); } });
  const factories = by.factory || 0; delete by.factory;
  return { mix: by, units: Object.values(by).reduce((a, b) => a + b, 0), dcs: depths.length, factories, dcDepth: depths.length ? +(depths.reduce((a, b) => a + b, 0) / depths.length).toFixed(1) : 0 };
}
function runWarfront(job) {
  const size = job.size || 50, seed = job.seed || 1, buildTurns = job.buildTurns || 30, ceiling = job.ceiling || 3000;
  const map = generateMap({ kind: 'warfront', size, seed });
  const st = R.newGame(map, { seed, maxTurns: ceiling });
  if (job.unbound) require('../shared/overmind-unbound').grant(st, job.unbound); // BOSS MODE ONLY (observer/boss.js)
  const cmd = { red: makeCommander(job.red), blue: makeCommander(job.blue) };
  const opening = {};
  while (!st.winner) {
    if (st.wall && st.turn >= buildTurns) { st.wall = false; for (const s of R.SIDES) opening[s] = openingOf(st, map, s); }
    const o = {};
    for (const s of R.SIDES) o[s] = validateOrders(cmd[s](R.sideView(st, map, s), map).orders, st, map, s).orders;
    R.resolveTurn(st, map, o);
  }
  if (!opening.red) for (const s of R.SIDES) opening[s] = openingOf(st, map, s);
  const winner = /anomaly/.test(st.reason || '') ? 'draw' : st.winner;
  return { seed, size, winner, reason: st.reason, turns: st.turn, opening, kills: { red: st.sides.red.kills, blue: st.sides.blue.kills } };
}

// Worker pool (worker_threads). Each worker is memory-capped so the Mac stays responsive.
function pool(n, memMb = 384) {
  const { Worker } = require('worker_threads');
  const ws = [], queue = []; let busy = 0;
  for (let i = 0; i < n; i++) {
    const w = new Worker(__filename, { workerData: { worker: true }, resourceLimits: { maxOldGenerationSizeMb: memMb } });
    w.job = null; w.on('message', (m) => { const j = w.job; w.job = null; busy--; j.res(m); next(); });
    w.on('error', (e) => { const j = w.job; w.job = null; busy--; if (j) j.res({ error: String(e && e.message || e), seed: j.job.seed, winner: 'draw' }); ws[ws.indexOf(w)] = spawn(); next(); });
    ws.push(w);
  }
  function spawn() { const w = new Worker(__filename, { workerData: { worker: true }, resourceLimits: { maxOldGenerationSizeMb: memMb } }); w.job = null;
    w.on('message', (m) => { const j = w.job; w.job = null; busy--; j.res(m); next(); }); return w; }
  function next() { for (const w of ws) { if (!queue.length) return; if (!w.job) { const j = queue.shift(); w.job = j; busy++; w.postMessage(j.job); } } }
  return {
    run(job) { return new Promise((res) => { queue.push({ job, res }); next(); }); },
    all(jobs) { return Promise.all(jobs.map((j) => this.run(j))); },
    close() { for (const w of ws) w.terminate(); },
  };
}
const wt = require('worker_threads');
if (!wt.isMainThread && wt.workerData && wt.workerData.worker) {
  wt.parentPort.on('message', (job) => { let r; try { r = runWarfront(job); } catch (e) { r = { error: String(e && e.stack || e).slice(0, 400), seed: job.seed, winner: 'draw' }; } r.tag = job.tag; wt.parentPort.postMessage(r); });
}
module.exports = { runWarfront, makeCommander, openingOf, pool };
