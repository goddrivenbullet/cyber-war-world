'use strict';
// MAP_GROWTH topologies (shared/topo.js): curved band, cylinder and icosahedral globe, plus curved Warfront games.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const T = require('../shared/topo');
const hex = require('../shared/hex');
const WF = require('../shared/warfront');

const topoFor = (s) => { const g = T.stageFor(0, s); return T.build(T.describe({ curv: g.curv, size: g.size, stage: g.stage })); };
const sorted = (a) => [...a].sort((x, y) => x - y);

test('viewer copy of topo.js is identical to shared/topo.js', () => {
  const root = path.join(__dirname, '..');
  assert.equal(fs.readFileSync(path.join(root, 'viewer/public/topo.js'), 'utf8'), fs.readFileSync(path.join(root, 'shared/topo.js'), 'utf8'));
});

test('stage progression grows and is capped', () => {
  let last = 0;
  for (let i = 0; i < 9; i++) { const g = T.stageFor(i); const n = topoFor(g.stage).N; assert.ok(n >= last, 'stage ' + g.stage + ' shrank'); last = n; }
  assert.equal(T.stageFor(99).stage, T.STAGES.length);
  assert.equal(T.stageFor(0, '4').stage, 4);
  assert.deepEqual(T.STAGES.map((s) => T.shapeOf(s.curv)), ['band', 'band', 'cylinder', 'sphere', 'sphere']);
});

for (const s of [1, 3, 4]) {
  test('stage ' + s + ' adjacency is symmetric, unit-distance and mirror-consistent', () => {
    const P = topoFor(s);
    for (let t = 0; t < P.N; t++) {
      const nb = P.nb[t];
      for (const u of nb) { assert.ok(P.nb[u].includes(t), 'asymmetric ' + t + '/' + u); assert.equal(P.dist(t, u), 1); }
      assert.deepEqual(sorted(P.nb[P.mirror(t)]), sorted(nb.map(P.mirror)), 'mirror ' + t);
    }
  });
  test('stage ' + s + ' within() matches brute force and the heuristic is admissible', () => {
    const P = topoFor(s);
    for (const t0 of [0, 7, (P.N / 3) | 0, (P.N / 2) | 0, P.N - 1]) {
      // BFS hop distance from t0
      const hop = new Int32Array(P.N).fill(-1), q = [t0]; hop[t0] = 0;
      for (let i = 0; i < q.length; i++) for (const u of P.nb[q[i]]) if (hop[u] < 0) { hop[u] = hop[q[i]] + 1; q.push(u); }
      for (const r of [1, 3, 6]) {
        const brute = []; for (let t = 0; t < P.N; t++) if (P.dist(t0, t) <= r) brute.push(t);
        assert.deepEqual(sorted(P.within(t0, r)), brute, 'within ' + t0 + ' r' + r);
      }
      for (let t = 0; t < P.N; t += 13) assert.ok(P.h(t0, t) <= hop[t], 'heuristic overestimates ' + t0 + '->' + t);
    }
  });
}

test('globe is a Goldberg grid: 10f^2+2 cells, 12 pentagons, antipode = mirror', () => {
  const P = topoFor(4);
  assert.equal(P.N, 10 * P.f * P.f + 2);
  assert.equal(P.nb.filter((n) => n.length === 5).length, 12);
  assert.ok(P.nb.every((n) => n.length === 5 || n.length === 6));
  for (let t = 0; t < P.N; t += 97) { const m = P.mirror(t); for (let k = 0; k < 3; k++) assert.ok(Math.abs(P.pos[3 * t + k] + P.pos[3 * m + k]) < 1e-9); }
});

test('hex helpers accept a curved map and agree with the topology', () => {
  const m = WF.newWarfront({ seed: 5, stage: 3 }), P = hex.topoOf(m.map);
  assert.equal(hex.dist(m.map, 0, m.map.W - 1), 1, 'cylinder seam wraps');
  assert.deepEqual(sorted(hex.neighbors(m.map, 10)), sorted(P.nb[10]));
});

for (const s of [1, 3, 4]) {
  test('curved warfront stage ' + s + ' is fair, deterministic and keeps the invariants', () => {
    const run = () => {
      const m = WF.newWarfront({ seed: 11, stage: s }), N = m.map.W * m.map.H;
      assert.ok(m.map.topo && m.map.topo.stage === s);
      const hq = m.map.dcs.filter((d) => d.capital); assert.equal(hq.length, 2); assert.equal(hq[0].t + hq[1].t, N - 1, 'HQs mirrored');
      const P = { red: WF.presetPlan('combined-arms', m, 'red'), blue: WF.presetPlan('combined-arms', m, 'blue') };
      for (let i = 0; i < m.buildTurns + 15 && !m.st.winner; i++) {
        WF.step(m, { red: WF.aiOrders(m, 'red', { plan: P.red }), blue: WF.aiOrders(m, 'blue', { plan: P.blue }) });
        assert.deepEqual(WF.checkInvariants(m), []);
      }
      assert.ok(!m.st.wall || m.st.winner, 'wall opened during the test'); return WF.stateHash(m);
    };
    assert.equal(run(), run());
  });
}

test('flat warfront is untouched by MAP_GROWTH', () => {
  const m = WF.newWarfront({ seed: 2 });
  assert.equal(m.map.topo, undefined);
  assert.equal(WF.R.wfOf(m.map).unitCap, WF.R.WF.unitCap);
});
