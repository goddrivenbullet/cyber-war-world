#!/usr/bin/env node
'use strict';
// Fortification balance runner (FORTIFY rules, Warfront maps). Prints one JSON line per game.
//   node tools/fortbal.js <mode> <games> [size=50] [seedBase=1] [shard=0/1] [depth=1]
//   mode mirror : same war plan both sides, fortifications on, both AIs plan structures freely (search picks dig/none/auto)
//        turtle : one side always digs in (mode 'dig'), the other never builds structures; colours alternate by game
//        digauto: one side always digs in, the other plays the normal AI (search picks per turn)
//        noneauto: one side never builds structures, the other plays the normal AI ('turtle' field = the no-structure side)
//   FORT_ONLY=wall,mines restricts the planners to those kinds (ablation)
//        off    : FORTIFY=0 (the rules exactly as before this feature), same war plan both sides
// Each line: {seed, plan, winner, reason, turns, battleTurns, breaker, forts:{red,blue}, kinds, ev, spent, violations, turtle?}
const WF = require('../shared/warfront');
const R = WF.R;
const [mode = 'mirror', n = 14, size = 50, base = 1, shard = '0/1', depth = 1] = process.argv.slice(2);
const [k, of] = String(shard).split('/').map(Number);
const BUILD_TURNS = WF.buildTurnsFor();
// FORT_ONLY=wall,mines: ablation, the planners may only build these kinds
if (process.env.FORT_ONLY) { const keep = process.env.FORT_ONLY.split(','); for (const p of Object.values(require('../shared/fortai').PLANS)) for (const k of Object.keys(p.w)) if (!keep.includes(k)) p.w[k] = 0; }
for (let i = 0; i < +n; i++) {
  if (i % of !== k) continue;
  const plan = WF.PRESETS[i % WF.PRESETS.length], seed = +base + i;
  const m = WF.newWarfront({ seed, size: +size, buildTurns: BUILD_TURNS });
  if (mode === 'off') { delete m.st.fortify; delete m.st.forts; delete m.st.nextFid; }
  m.st.maxTurns = 5000;
  const turtle = ['turtle', 'digauto', 'noneauto'].includes(mode) ? (i % 2 ? 'blue' : 'red') : null;
  const other = mode === 'turtle' ? 'none' : 'auto', mine = mode === 'noneauto' ? 'none' : 'dig';
  const P = { red: WF.presetPlan(plan, m, 'red'), blue: WF.presetPlan(plan, m, 'blue') };
  const rec = { seed, plan, mode, turtle, forts: { red: 0, blue: 0 }, kinds: {}, ev: {}, spent: { red: 0, blue: 0 }, violations: 0 };
  let wallTurn = null; const t0 = Date.now();
  try {
    while (!m.st.winner) {
      const fm = (s) => (turtle ? (s === turtle ? mine : other === 'auto' ? undefined : other) : undefined);
      const orders = { red: WF.aiOrders(m, 'red', { plan: P.red, depth: +depth, fortMode: fm('red') }), blue: WF.aiOrders(m, 'blue', { plan: P.blue, depth: +depth, fortMode: fm('blue') }) };
      const wasWall = m.st.wall; WF.step(m, orders); if (wasWall && !m.st.wall) wallTurn = m.st.turn;
      for (const e of m.st.events) {
        if (e.k === 'fort') { rec.forts[e.side]++; rec.kinds[e.kind] = (rec.kinds[e.kind] || 0) + 1; rec.spent[e.side] += R.FX.KINDS[e.kind].cost; }
        if (['trap', 'intercept', 'breach', 'fortfire', 'fortdown'].includes(e.k)) { const key = e.k + (e.k === 'intercept' ? ':' + e.what + (e.ok ? ':hit' : ':miss') : e.k === 'trap' ? ':' + e.kind : ''); rec.ev[key] = (rec.ev[key] || 0) + 1; }
      }
      rec.violations += WF.checkInvariants(m).length;
      if (Date.now() - t0 > 600000) { rec.timeout = true; break; }
    }
  } catch (e) { rec.crash = String(e && e.stack).split('\n').slice(0, 3).join(' | '); }
  Object.assign(rec, { winner: m.st.winner, reason: m.st.reason, turns: m.st.turn, battleTurns: wallTurn != null ? m.st.turn - wallTurn : 0, breaker: m.st.brk ? m.st.brk.level : 0, hash: WF.stateHash(m), ms: Date.now() - t0 });
  console.log(JSON.stringify(rec));
}
