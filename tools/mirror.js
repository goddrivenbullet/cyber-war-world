#!/usr/bin/env node
'use strict';
// Mirror-match colour-bias check: both sides play the SAME war plan on the mirrored Warfront map, so a
// fair rule set gives red ~50%. Usage: node tools/mirror.js [games=105] [size=50] [seedBase=1] [shard=0/1]
// STAGE=1..5 plays the curved MAP_GROWTH stage instead (size comes from the stage; shared/topo.js STAGES).
// Prints JSON {games, red, blue, draw, redPct, byPlan, turns, tickMs}. Uses the beta harness's playOne (same driver as the phone).
process.env.BETA_GAMES = process.env.BETA_GAMES || '1';
const { playOne } = require('./beta');
const WF = require('../shared/warfront');
const [n = 105, size = 50, base = 1, shard = '0/1'] = process.argv.slice(2);
const [k, of] = String(shard).split('/').map(Number);
const STAGE = +(process.env.STAGE || 0) || null;
const out = { games: 0, red: 0, blue: 0, draw: 0, crash: 0, byPlan: {}, stage: STAGE, turns: 0, battleTurns: 0, tickMs: 0, tickMax: 0, viol: 0, cells: 0, crashes: [] };
for (let i = 0; i < +n; i++) {
  if (i % of !== k) continue;
  const plan = WF.PRESETS[i % WF.PRESETS.length];
  const g = playOne({ seed: +base + i, W: +size, H: +size, red: plan, blue: plan, stage: STAGE });
  out.games++; out.turns += g.turns || 0; out.battleTurns += g.battleTurns || 0; out.tickMs += (g.tickMsAvg || 0); out.tickMax = Math.max(out.tickMax, g.tickMsMax || 0); out.cells = (g.W || 0) * (g.H || 0);
  out.viol += Object.values(g.violations || {}).reduce((a, b) => a + b, 0); if (g.crash) out.crashes.push({ seed: +base + i, plan, crash: g.crash });
  const w = g.crash ? 'crash' : g.winner === 'red' || g.winner === 'blue' ? g.winner : 'draw';
  out[w]++;
  const b = (out.byPlan[plan] ||= { red: 0, blue: 0, other: 0 }); if (w === 'red' || w === 'blue') b[w]++; else b.other++;
}
out.redPct = Math.round((1000 * out.red) / Math.max(1, out.red + out.blue)) / 10;
console.log(JSON.stringify(out));
