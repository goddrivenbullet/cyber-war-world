#!/usr/bin/env node
'use strict';
// Does a deeper / wider look-ahead actually win? Plays the SAME war plans and doctrine on both sides with colours swapped, the only difference
// being search depth x width, on real Warfront rules (headless, no clock). Usage: node tools/search-ab.js [games=12] [deepDepth=4] [deepWidth=5] [baseDepth=2] [baseWidth=3]
const WF = require('../shared/warfront');
const R = WF.R;
const N = +(process.argv[2] || 12), DD = +(process.argv[3] || 4), DW = +(process.argv[4] || 5), BD = +(process.argv[5] || 2), BW = +(process.argv[6] || 3);
const PLANS = WF.PRESETS;
let deepWins = 0, baseWins = 0, draws = 0, deepMs = 0, baseMs = 0, deepN = 0, baseN = 0;
for (let g = 0; g < N; g++) {
  const seed = 9100 + g, plan = PLANS[g % PLANS.length], deepSide = g % 2 === 0 ? 'red' : 'blue';
  const m = WF.newWarfront({ seed, size: 50, H: 50, buildTurns: WF.buildTurnsFor(30000, 700) }); m.st.maxTurns = 400;
  const P = { red: WF.presetPlan(plan, m, 'red'), blue: WF.presetPlan(plan, m, 'blue') };
  while (!m.st.winner) {
    const o = {};
    for (const s of R.SIDES) {
      const deep = s === deepSide, t = Date.now();
      o[s] = WF.aiOrders(m, s, { plan: P[s], doctrine: 'cyber', depth: deep ? DD : BD, width: deep ? DW : BW });
      if (!m.st.wall) { if (deep) { deepMs += Date.now() - t; deepN++; } else { baseMs += Date.now() - t; baseN++; } }
    }
    WF.step(m, o);
  }
  const w = m.st.winner; if (w === deepSide) deepWins++; else if (w === 'red' || w === 'blue') baseWins++; else draws++;
  console.log('game ' + (g + 1) + ' seed ' + seed + ' plan ' + plan + ' deep=' + deepSide + ' winner=' + w + ' T' + m.st.turn);
}
console.log('deep(' + DD + 'x' + DW + ') ' + deepWins + ' - ' + baseWins + ' base(' + BD + 'x' + BW + ') draws ' + draws + ' | avg decision ms: deep ' + Math.round(deepMs / Math.max(1, deepN)) + ' base ' + Math.round(baseMs / Math.max(1, baseN)));
