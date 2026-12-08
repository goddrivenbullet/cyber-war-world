'use strict';
// In-process match runner (headless batch + recording). Same API the containers use:
// each AI only ever sees rules.sideView() for its side.
const R = require('./rules');
const AI = require('./ai');
const { generateMap } = require('./gen');

function runMatch(opts = {}) {
  const map = generateMap({ kind: opts.kind || 'us', size: opts.size, seed: opts.seed ?? 1, dcCount: opts.dcCount });
  const st = R.newGame(map, { seed: opts.seed ?? 1, maxTurns: opts.maxTurns });
  const cfg = { red: { doctrine: opts.red || 'cyber', depth: opts.depth ?? 2 }, blue: { doctrine: opts.blue || 'ground', depth: opts.depth ?? 2 } };
  const frames = [R.frame(st, map)];
  const plans = [];
  while (!st.winner) {
    const orders = {};
    for (const s of R.SIDES) { const d = AI.decide(R.sideView(st, map, s), map, cfg[s]); orders[s] = d.orders; plans.push(d.macro); }
    R.resolveTurn(st, map, orders);
    if (opts.record !== false) frames.push(R.frame(st, map));
  }
  return { map, state: st, frames, winner: st.winner, reason: st.reason, turns: st.turn, cfg };
}
function replayOf(res, extra = {}) {
  const m = res.map;
  return { format: 'cyber-war-replay/1', meta: { seed: m.seed, kind: m.kind, size: m.W, red: res.cfg.red.doctrine, blue: res.cfg.blue.doctrine,
    winner: res.winner, reason: res.reason, turns: res.turns, created: new Date().toISOString(), ...extra },
    map: { kind: m.kind, W: m.W, H: m.H, seed: m.seed, terrain: m.terrain, region: m.region, regionNames: m.regionNames, dcs: m.dcs, landCount: m.landCount, homeRegions: m.homeRegions, wheel: m.wheel || null },
    frames: res.frames };
}
module.exports = { runMatch, replayOf };
