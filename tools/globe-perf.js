#!/usr/bin/env node
'use strict';
// Per-turn look-ahead cost on a MAP_GROWTH stage: plays a mirror game with the fast depth-1 AI and, at sampled war turns,
// times the full Overmind search (serial AI.decide depth x width, and the engine's parallel decideAsync on a SimPool
// under the 80% x 1800 ms show budget (TURN_MS overrides)).
// usage: node tools/globe-perf.js [stage=5] [seed=1] [workers=4] [depth=2] [width=8]
const WF = require('../shared/warfront'), AI = require('../shared/ai'), { SimPool } = require('../shared/simpool');
const [stage = 5, seed = 1, workers = 4, depth = 2, width = 8] = process.argv.slice(2).map(Number);
const BUDGET = Math.round(0.8 * (+process.env.TURN_MS || 1800)); // the live show runs TURN_DELAY_MS=1800 with BUDGET_PCT=0.8
(async () => {
  const m = WF.newWarfront({ seed, stage: stage || undefined, size: stage ? undefined : 50 });
  const P = { red: WF.presetPlan('combined-arms', m, 'red'), blue: WF.presetPlan('combined-arms', m, 'blue') };
  const pool = workers > 0 ? new SimPool(workers) : null;
  const ser = [], par = [], reached = [];
  let samples = 0;
  while (!m.st.winner && m.st.turn < 400 && samples < 12) {
    if (!m.st.wall && m.st.turn % 6 === 0) {
      samples++;
      for (const side of ['red', 'blue']) {
        const view = WF.R.sideView(m.st, m.map, side), cfg = { doctrine: 'balanced', depth, width, strategy: P[side] };
        let a = performance.now(); AI.decide(view, m.map, cfg); ser.push(performance.now() - a);
        if (pool) {
          pool.setMap(m.map, 'perf:' + m.map.dcs.length);
          a = performance.now(); const r = await AI.decideAsync(view, m.map, { ...cfg, search: { pool, deadline: Date.now() + BUDGET, maxWidth: width, reserveMs: 100 } });
          par.push(performance.now() - a); if (r.search) reached.push(r.search.depth + 'x' + r.search.width);
        }
      }
    }
    WF.step(m, { red: WF.aiOrders(m, 'red', { plan: P.red }), blue: WF.aiOrders(m, 'blue', { plan: P.blue }) });
  }
  if (pool) pool.close();
  const st = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return { n: s.length, mean: Math.round(s.reduce((x, y) => x + y, 0) / s.length), p50: Math.round(s[s.length >> 1]), max: Math.round(s[s.length - 1]) }; };
  const cnt = {}; for (const r of reached) cnt[r] = (cnt[r] || 0) + 1;
  console.log(JSON.stringify({ stage, cells: m.map.W * m.map.H, units: m.st.units.length, budgetMs: BUDGET, search: depth + 'x' + width, serialMs: st(ser), parallelMs: st(par), workers, rungsReached: cnt }));
})();
