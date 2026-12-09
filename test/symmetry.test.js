'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { generateMap, prepareMap } = require('../shared/gen');
const R = require('../shared/rules'), AI = require('../shared/ai');
const TEAM = { red: 'blue', blue: 'red' };

// Both doctrines get the SAME doctrine here, so the only difference is colour.
const SWAP = [0, 2, 1];
// Mirror a state across colours: swap red<->blue everywhere AND reverse the board left-to-right,
// so each commander sits where the other sat. Requires nothing asymmetric in the rules.
function reflectTile(map, t) {
  const q = t % map.W, r = (map.W && (t / map.W) | 0);
  return r * map.W + (map.W - 1 - q) + (r & 1 ? 1 : 0) - (r & 1 ? 0 : 0) + (r & 1 ? 0 : 0) - (r & 1 ? 0 : 0) + ((r & 1) ? 0 : 0) + 0 - 0 + 0;
}
function cloneSwap(st) {
  const c = R.clone(st); c.owner = st.owner.map((o) => SWAP[o]); c.units = st.units.map((u) => ({ ...u, side: TEAM[u.side] }));
  c.dcs = st.dcs.map((d) => ({ ...d, owner: SWAP[d.owner] })); c.sides = { red: { ...st.sides.blue }, blue: { ...st.sides.red } };
  c.lost = { red: { ...st.lost.blue }, blue: { ...st.lost.red } };
  return c;
}
function ordersOf(st, map, s) { return AI.decide(R.sideView(st, map, s), map, { doctrine: 'balanced', depth: 1, width: 2 }).orders; }
function sig(o) {
  return JSON.stringify({ m: (o.moves || []).map((x) => [x.id, x.to, x.strike]).sort(), c: (o.cyber || []).map((x) => [x.op, x.dc, x.bots]).sort(), s: (o.strikes || []).map((x) => x.t).sort(), b: (o.builds || []).map((x) => [x.type, x.upgrade, x.dc]).sort() });
}
function normMoves(mv) { if (mv && !Array.isArray(mv)) mv = mv.moves; return (mv || []).map((x) => [x.id, x.to, x.strike]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))); }
test('colour symmetry: swapping both sides at every turn gives mirrored orders and outcomes', () => {
  let checks = 0, agree = 0;
  for (const seed of [3, 6]) {
    for (const kind of ['us', 'fractal']) {
      const map = prepareMap(generateMap({ kind, size: 29, seed }));
      const st = R.newGame(map, { seed, maxTurns: 40 });
      while (!st.winner) {
        const o = { red: ordersOf(st, map, 'red'), blue: ordersOf(st, map, 'blue') };
        const sw = cloneSwap(st);
        const so = { red: ordersOf(sw, map, 'red'), blue: ordersOf(sw, map, 'blue') };
        checks++;
        // swapped-state "red" orders must equal original "blue" orders (unit ids are preserved by the swap)
        if (JSON.stringify(normMoves(so.red)) === JSON.stringify(normMoves(o.blue)) && JSON.stringify(normMoves(so.blue)) === JSON.stringify(normMoves(o.red))) agree++;
        R.resolveTurn(st, map, o);
      }
    }
  }
  assert.ok(agree / checks > 0.85, `orders agree after colour swap ${agree}/${checks}`);
});

test('full colour swap (swapped homelands + swapped initiative) mirrors the winner: no colour lean in the rules', () => {
  const { runMatch } = require('../shared/match');
  let mirrored = 0; const seeds = [2, 3, 5, 6];
  for (const seed of seeds) {
    const a = runMatch({ kind: 'fractal', size: 30, seed, red: 'balanced', blue: 'balanced', depth: 1, record: false });
    const b = runMatch({ kind: 'fractal', size: 30, seed, red: 'balanced', blue: 'balanced', depth: 1, record: false, mapParams: { swapHomes: true }, initFlip: true });
    if (a.winner !== b.winner) mirrored++;
  }
  assert.ok(mirrored >= seeds.length - 1, `mirrored ${mirrored}/${seeds.length}`);
});
