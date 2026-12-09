#!/usr/bin/env node
'use strict';
// Mirror-match colour-bias check: both sides play the SAME war plan on the mirrored Warfront map, so a
// fair rule set gives red ~50%. Usage: node tools/mirror.js [games=105] [size=50] [seedBase=1] [shard=0/1]
// Prints JSON {games, red, blue, draw, redPct, byPlan}. Uses the beta harness's playOne (same driver as the phone).
process.env.BETA_GAMES = process.env.BETA_GAMES || '1';
const { playOne } = require('./beta');
const WF = require('../shared/warfront');
const [n = 105, size = 50, base = 1, shard = '0/1'] = process.argv.slice(2);
const [k, of] = String(shard).split('/').map(Number);
const out = { games: 0, red: 0, blue: 0, draw: 0, crash: 0, byPlan: {} };
for (let i = 0; i < +n; i++) {
  if (i % of !== k) continue;
  const plan = WF.PRESETS[i % WF.PRESETS.length];
  const g = playOne({ seed: +base + i, W: +size, H: +size, red: plan, blue: plan });
  out.games++;
  const w = g.crash ? 'crash' : g.winner === 'red' || g.winner === 'blue' ? g.winner : 'draw';
  out[w]++;
  const b = (out.byPlan[plan] ||= { red: 0, blue: 0, other: 0 }); if (w === 'red' || w === 'blue') b[w]++; else b.other++;
}
out.redPct = Math.round((1000 * out.red) / Math.max(1, out.red + out.blue)) / 10;
console.log(JSON.stringify(out));
