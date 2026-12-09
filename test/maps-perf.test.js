'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../shared/rules');
const { generateMap } = require('../shared/gen');
const { dist } = require('../shared/hex');

test('planet map: whole-world hexes (40,075 km / width), fixed land share, capped strategic datacenters', () => {
  const m = generateMap({ kind: 'planet', size: 160, seed: 3 });
  assert.equal(m.kind, 'planet'); assert.equal(m.hexKm, +(40075 / 160).toFixed(1));
  assert.ok(m.landCount / (m.W * m.H) > 0.4, 'land share');
  assert.ok(m.dcs.length >= 7 && m.dcs.length <= 31);
  assert.ok(m.dcs.some((d) => d.home === 'red') && m.dcs.some((d) => d.home === 'blue'));
  assert.deepEqual(generateMap({ kind: 'planet', size: 160, seed: 3 }).terrain, m.terrain, 'deterministic');
  assert.equal(R.hexKmOf(m), m.hexKm);
});

test('swapHomes: same world, red and blue start on each other\'s side', () => {
  const a = generateMap({ kind: 'us', size: 40, seed: 2 }), b = generateMap({ kind: 'us', size: 40, seed: 2, swapHomes: true });
  assert.equal(a.terrain, b.terrain);
  a.dcs.forEach((d, i) => assert.equal(b.dcs[i].home, d.home ? (d.home === 'red' ? 'blue' : 'red') : d.home));
  const st = R.newGame(b, { seed: 2 });
  assert.ok(st.units.filter((u) => u.side === 'red').every((u) => a.dcs.some((d) => d.home === 'blue' && dist(a.W, d.t, u.t) <= 3)));
});

test('A* pathfinding returns shortest-cost paths (same cost as exhaustive Dijkstra) and avoids enemies', () => {
  const map = generateMap({ kind: 'fractal', size: 50, seed: 7 }); const st = R.newGame(map, { seed: 7 });
  const cost = { p: 1, f: 1, m: 2, d: 1, u: 1 }, T = map.terrain, nb = map._prep.nb;
  const dijkstra = (s, g) => { const c = new Map([[s, 0]]), q = [[0, s]]; while (q.length) { q.sort((a, b) => a[0] - b[0]); const [d, t] = q.shift(); if (t === g) return d; if (d > c.get(t)) continue; for (const v of nb[t]) { if (T[v] === '.') continue; const nd = d + cost[T[v]]; if (!c.has(v) || nd < c.get(v)) { c.set(v, nd); q.push([nd, v]); } } } return null; };
  const land = []; for (let t = 0; t < T.length; t++) if (T[t] !== '.') land.push(t);
  const u = { id: 1, side: 'red', type: 'inf', d: 'inf', t: land[3] };
  for (let i = 0; i < 25; i++) {
    const g = land[(i * 97 + 11) % land.length]; const p = R.pathTo(st, map, u, g, null);
    const pc = p.reduce((a, t) => a + cost[T[t]], 0);
    assert.equal(pc, dijkstra(u.t, g), `path ${u.t}->${g}`);
    for (let k = 1; k < p.length; k++) assert.equal(dist(map.W, p[k - 1], p[k]), 1);
  }
  const g = land[(5 * 97 + 11) % land.length]; const p = R.pathTo(st, map, u, g, null);
  if (p.length > 3) { const occ = new Map([[p[1], { side: 'blue' }]]); const q = R.pathTo(st, map, u, g, occ); assert.ok(q && !q.slice(0, -1).includes(p[1])); }
});

test('turn time stays bounded on a large map (fractal 120, depth 1)', () => {
  const { runMatch } = require('../shared/match');
  const t = Date.now(); const r = runMatch({ kind: 'fractal', size: 120, seed: 2, red: 'balanced', blue: 'ground', depth: 1, record: false, maxTurns: 15 });
  const ms = (Date.now() - t) / r.turns; assert.ok(ms < 1500, `${ms.toFixed(0)} ms/turn`);
});
