#!/usr/bin/env node
'use strict';
// Fairness diagnosis harness (headless, same rules + validator as the live engine; no clock).
//   node tools/fairness-ab.js om-vs-arena [games=40] [shard=0/1]   evolved Overmind genome (OM_GENOME file, default observer/champion.json) vs the arena commander ('cyber' doctrine + preset war plan, what the remote commanders run minus the LLM)
//   node tools/fairness-ab.js base-vs-arena [games] [shard]        the UNtrained base genome (checkpoint 0) vs the same arena commander
//   node tools/fairness-ab.js hint-ab [games] [shard]              arena (no hint) vs arena given the LLM-style hint {cyberBias:'hack',weight:2,defense:{posture:'light',layout:'ring'}} every turn (set FORTIFY=1: the live show has fortifications on)
//   node tools/fairness-ab.js doctrine-ab [games] [shard]          arena 'balanced' doctrine (a) vs arena 'cyber' doctrine (b), same war plan: what the remote commanders' DOCTRINE=cyber costs
//   node tools/fairness-ab.js mirror [games] [shard]               arena vs arena, same plan both sides; LATE_PCT=<0..1> makes one side miss that share of turns (orders repeat, no builds), as the engine does when a commander is over budget
// Prints one JSON line {mode, games, aWins, bWins, draws, aPct, byColour:{aRed,aBlue}, turns}. "a" = the Overmind (or the late side in mirror).
const R = require('../shared/rules');
const AI = require('../shared/ai');
const { generateMap } = require('../shared/gen');
const { validateOrders } = require('../shared/orders');
const OM = require('../shared/overmind');
const [mode = 'om-vs-arena', N = '40', shard = '0/1'] = process.argv.slice(2);
const [k, of] = shard.split('/').map(Number);
const LATE = +(process.env.LATE_PCT || 0), BUILD_TURNS = +(process.env.BUILD_TURNS || 40), SEED0 = +(process.env.SEED0 || 7000);
const PLANS = Object.keys(AI.STRATEGIES);
let seedRng = 12345; const rnd = () => ((seedRng = (seedRng * 1664525 + 1013904223) >>> 0) / 4294967296);
function commander(spec) {
  if (spec.om) { const c = new OM.OvermindCommander(spec.om); return (v, m) => c.decide(v, m); }
  const cfg = { doctrine: spec.doctrine || 'cyber', depth: 2, hint: spec.hint || null, strategy: { name: spec.plan, ...AI.STRATEGIES[spec.plan], origin: 'preset' } };
  return (v, m) => AI.decide(v, m, cfg);
}
function play(seed, redSpec, blueSpec, lateSide) {
  const map = generateMap({ kind: 'warfront', size: 50, seed });
  const st = R.newGame(map, { seed, maxTurns: 400 });
  const cmd = { red: commander(redSpec), blue: commander(blueSpec) }, last = {};
  while (!st.winner) {
    if (st.wall && st.turn >= BUILD_TURNS) st.wall = false;
    const o = {};
    for (const s of R.SIDES) {
      if (s === lateSide && last[s] && rnd() < LATE) { o[s] = validateOrders({ ...last[s], builds: [] }, st, map, s).orders; } // over budget: repeat last orders, no new builds
      else o[s] = validateOrders(cmd[s](R.sideView(st, map, s), map).orders, st, map, s).orders;
      last[s] = o[s];
    }
    R.resolveTurn(st, map, o);
  }
  return { winner: /anomaly/.test(st.reason || '') ? 'draw' : st.winner, turns: st.turn };
}
const champ = (() => { try { return OM.loadChampion(process.env.OM_GENOME); } catch (e) { return { genome: OM.baseGenome(), counters: {} }; } })();
const omSpec = mode === 'base-vs-arena' ? { genome: OM.baseGenome(), counters: {} } : champ;
const out = { mode, late: LATE, games: 0, aWins: 0, bWins: 0, draws: 0, byColour: { aRed: [0, 0], aBlue: [0, 0] }, turns: 0 };
for (let i = 0; i < +N; i++) {
  if (i % of !== k) continue;
  const plan = PLANS[i % PLANS.length], aRed = i % 2 === 0, seed = SEED0 + i;
  const HINT = { doctrine: 'cyber', cyberBias: 'hack', weight: 2, defense: { posture: 'light', focus: 'ground', layout: 'ring' } };
  const A = mode === 'mirror' ? { plan } : mode === 'hint-ab' ? { plan } : mode === 'doctrine-ab' ? { plan, doctrine: 'balanced' } : { om: omSpec }, B = mode === 'hint-ab' ? { plan, hint: HINT } : { plan };
  const g = play(seed, aRed ? A : B, aRed ? B : A, mode === 'mirror' ? (aRed ? 'red' : 'blue') : null);
  const aSide = aRed ? 'red' : 'blue';
  out.games++; out.turns += g.turns;
  const slot = out.byColour[aRed ? 'aRed' : 'aBlue']; slot[1]++;
  if (g.winner === aSide) { out.aWins++; slot[0]++; } else if (g.winner === 'draw') out.draws++; else out.bWins++;
}
out.aPct = +(100 * out.aWins / Math.max(1, out.games)).toFixed(1);
console.log(JSON.stringify(out));

