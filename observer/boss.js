'use strict';
// *** BOSS / CHALLENGE MODE: UNBOUND ***
// The Overmind champion plus beyond-physics inventions (shared/overmind-unbound.js) against an arena commander.
// Separate from the fair arena: results go only to ~/overmind/boss/ and are labelled mode:'UNBOUND'.
async function run(W, { genome, counters, opponent = 'balanced', games = 10, size = 50, buildTurns = 30, seed0 = 800001 }) {
  const om = { kind: 'overmind', genome, counters, unbound: true }, opp = { kind: 'arena', doctrine: opponent }, jobs = [];
  for (let i = 0; i < games; i++) { const red = i % 2 === 0; jobs.push({ seed: seed0 + (i >> 1), size, buildTurns, unbound: red ? 'red' : 'blue', red: red ? om : opp, blue: red ? opp : om, tag: red ? 'red' : 'blue' }); }
  const rs = await W.all(jobs);
  const wins = rs.filter((r) => r.winner === r.tag).length;
  return { mode: 'UNBOUND', t: new Date().toISOString(), opponent, n: rs.length, wins, wr: +(wins / rs.length).toFixed(3), avgTurns: Math.round(rs.reduce((a, r) => a + r.turns, 0) / rs.length) };
}
// CLI: node observer/boss.js [champion.json] [games]  (prints the boss result; writes nothing to fair stats)
if (require.main === module) {
  const fs = require('fs'), { pool } = require('./sim'), OM = require('../shared/overmind');
  const c = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : { genome: OM.baseGenome(), counters: {} };
  const W = pool(Math.max(1, require('os').cpus().length - 2));
  run(W, { genome: c.genome || c, counters: c.counters || {}, games: +(process.argv[3] || 10) }).then((r) => { console.log(JSON.stringify(r)); W.close(); });
}
module.exports = { run };
