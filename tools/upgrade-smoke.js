#!/usr/bin/env node
'use strict';
// Smoke batch for the merged show upgrades: fortified Warfront games on every MAP_GROWTH stage, plus each historical
// scenario once (FORTIFY on there too). One JSON line per game; exits 1 on any crash, timeout or invariant violation.
//   node tools/upgrade-smoke.js [gamesPerStage=5] [shard=0/1] [depth=1] [stages=1,2,3,4,5] [scenarios=all|none]
const WF = require('../shared/warfront');
const S = require('../shared/scenario');
const SP = require('../shared/scenario-pair');
const [per = 5, shard = '0/1', depth = 1, stagesArg = '1,2,3,4,5', scArg = 'all'] = process.argv.slice(2);
const [k, of] = String(shard).split('/').map(Number);
const jobs = [];
for (const stage of String(stagesArg).split(',').filter(Boolean).map(Number)) for (let i = 0; i < +per; i++) jobs.push({ kind: 'warfront', stage, seed: 100 * stage + i + 1, plan: WF.PRESETS[i % WF.PRESETS.length] });
if (scArg !== 'none') for (const id of S.listScenarios()) jobs.push({ kind: 'scenario', id });
let bad = 0;
jobs.forEach((j, n) => {
  if (n % of !== k) return;
  const t0 = Date.now(), rec = { ...j };
  try {
    if (j.kind === 'warfront') {
      const m = WF.newWarfront({ seed: j.seed, stage: j.stage, buildTurns: WF.buildTurnsFor() });
      m.st.maxTurns = 5000;
      const P = { red: WF.presetPlan(j.plan, m, 'red'), blue: WF.presetPlan(j.plan, m, 'blue') };
      let v = 0;
      while (!m.st.winner) {
        WF.step(m, { red: WF.aiOrders(m, 'red', { plan: P.red, depth: +depth }), blue: WF.aiOrders(m, 'blue', { plan: P.blue, depth: +depth }) });
        v += WF.checkInvariants(m).length;
        if (Date.now() - t0 > 900000) { rec.timeout = true; break; }
      }
      Object.assign(rec, { shape: m.map.topo && m.map.topo.shape, cells: m.map.W * m.map.H, fortify: !!m.st.fortify, forts: (m.st.forts || []).length, built: m.st.nextFid - 1, winner: m.st.winner, reason: m.st.reason, turns: m.st.turn, violations: v });
    } else {
      const g = SP.playGame(S.loadScenario(j.id), { depth: +depth });
      Object.assign(rec, { fortify: !!g.state.fortify, built: (g.state.nextFid || 1) - 1, winner: g.winner, reason: g.reason, turns: g.turns, violations: g.violations.length });
    }
  } catch (e) { rec.crash = String(e && e.stack).split('\n').slice(0, 4).join(' | '); }
  rec.ms = Date.now() - t0;
  if (rec.crash || rec.timeout || rec.violations || !rec.winner) bad++;
  console.log(JSON.stringify(rec));
});
process.exitCode = bad ? 1 : 0;
