'use strict';
// Warfront driver (shared/warfront.js): the code path the phone app and the AI beta testers share.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const WF = require('../shared/warfront');
const R = WF.R;

test('portable core: warfront.js and everything it requires use no Node APIs (host.js is the only adapter)', () => {
  const dir = path.join(__dirname, '..', 'shared'), seen = new Set(), queue = ['warfront.js'];
  while (queue.length) {
    const f = queue.pop(); if (seen.has(f)) continue; seen.add(f);
    const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
    for (const m of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const dep = m[1];
      if (f === 'host.js') continue;
      assert.ok(dep.startsWith('./') || dep.startsWith('../data/'), f + ' requires ' + dep);
      if (dep.startsWith('./')) queue.push(dep.slice(2).replace(/\.js$/, '') + '.js');
    }
    if (f !== 'host.js') for (const bad of ['process.', '__dirname', 'Buffer.', "require('fs')"]) assert.ok(!src.includes(bad), f + ' uses ' + bad);
  }
  for (const h of ['host.native.js', 'host.web.js']) assert.ok(!fs.readFileSync(path.join(dir, h), 'utf8').includes('require('), h + ' must not require anything');
  assert.ok(seen.has('rules.js') && seen.has('ai.js') && seen.has('gen.js'));
});

test('map size is a parameter: any even W x H in 20..200, wall in the centre, mirrored halves', () => {
  for (const [size, H] of [[50], [20, 20], [30, 64], [121, 80], [200, 200], [8]]) {
    const m = WF.newWarfront({ seed: 4, size, H });
    const { W, H: h, terrain, wall } = m.map;
    assert.ok(W % 2 === 0 && h % 2 === 0 && W >= 20 && W <= 200 && h >= 20 && h <= 200);
    assert.deepStrictEqual(wall, { q0: W / 2 - 1, q1: W / 2 });
    const N = W * h; for (let t = 0; t < N; t++) assert.strictEqual(terrain[t], terrain[N - 1 - t]);
    assert.deepStrictEqual(WF.checkInvariants(m), []);
  }
  assert.strictEqual(WF.newWarfront({ seed: 1 }).map.W, 50);
});

test('build phase: wall closed for the build turns, nothing crosses, then a fight to elimination', () => {
  for (const seed of [3, 8]) {
    const m = WF.newWarfront({ seed, size: 40 });
    assert.strictEqual(m.buildTurns, 43);
    const plans = { red: WF.presetPlan('combined-arms', m, 'red'), blue: WF.presetPlan('drone-swarm', m, 'blue') };
    while (!m.st.winner) {
      const wall = m.st.wall;
      WF.step(m, { red: WF.aiOrders(m, 'red', { plan: plans.red }), blue: WF.aiOrders(m, 'blue', { plan: plans.blue }) });
      assert.deepStrictEqual(WF.checkInvariants(m), [], 'turn ' + m.st.turn);
      if (m.st.turn <= m.buildTurns) assert.ok(m.st.wall && wall, 'wall up through turn ' + m.buildTurns);
    }
    assert.ok(['red', 'blue'].includes(m.st.winner)); assert.strictEqual(m.st.reason, 'elimination');
  }
});

test('deterministic: same seed and plans give the same match', () => {
  const run = () => { const m = WF.newWarfront({ seed: 12, size: 30 }); for (let i = 0; i < 60 && !m.st.winner; i++) WF.step(m, { red: WF.aiOrders(m, 'red'), blue: WF.aiOrders(m, 'blue') }); return WF.stateHash(m); };
  assert.strictEqual(run(), run());
});

test('human side: queued sites are validated, built in order, then pruned; rally redirects the army', () => {
  const m = WF.newWarfront({ seed: 6, size: 50 });
  const own = []; for (let t = 0; t < m.map.W * m.map.H; t++) if (R.halfOf(m.map, t) === 'red' && m.map.terrain[t] !== '.' && (t / m.map.W | 0) === 10) own.push(t);
  const sites = [];
  assert.ok(WF.canQueueSite(m, 'red', 'dc', own[2], sites).ok); sites.push({ place: 'dc', t: own[2] });
  assert.strictEqual(WF.canQueueSite(m, 'red', 'dc', own[3], sites).ok, false, 'spacing');
  assert.ok(WF.canQueueSite(m, 'red', 'factory', own[3], sites).ok); sites.push({ place: 'factory', t: own[3] });
  const enemy = m.map.W * 10 + m.map.W - 3;
  assert.strictEqual(WF.canQueueSite(m, 'red', 'dc', enemy, sites).ok, false, 'enemy half');
  const h = { plan: WF.presetPlan('artillery-fortress', m, 'red'), sites };
  WF.step(m, { red: WF.humanOrders(m, 'red', h), blue: WF.aiOrders(m, 'blue') });
  assert.ok(m.map._prep.dcAt.has(own[2]), 'datacenter built');
  assert.ok(m.st.units.some((u) => u.t === own[3] && R.spec(m.st, u).factory), 'factory built');
  assert.deepStrictEqual(WF.pruneSites(m, 'red', sites), []);
  for (let i = 0; i < 45; i++) WF.step(m, { red: WF.aiOrders(m, 'red'), blue: WF.aiOrders(m, 'blue') });
  assert.strictEqual(m.st.wall, false);
  const rally = m.map.W * 25 + 30;
  const o = WF.humanOrders(m, 'red', { plan: h.plan, rally });
  const mobile = m.st.units.filter((u) => u.side === 'red' && R.spec(m.st, u).kmPerDay > 0 && !R.spec(m.st, u).orbital && !R.spec(m.st, u).cyber);
  assert.ok(mobile.length > 0 && mobile.every((u) => o.moves.some((mv) => mv.id === u.id && (mv.to === rally || mv.strike != null))));
});

test('beta-tester fixes: satellites stay over their own half while the wall is up; staging slots never collide', () => {
  const m = WF.newWarfront({ seed: 5, size: 24 });
  const plans = { red: WF.presetPlan('air-dominance', m, 'red'), blue: WF.presetPlan('combined-arms', m, 'blue') };
  for (let i = 0; i < 40; i++) {
    const o = { red: WF.aiOrders(m, 'red', { plan: plans.red }), blue: WF.aiOrders(m, 'blue', { plan: plans.blue }) };
    for (const s of R.SIDES) { const to = o[s].moves.filter((mv) => mv.to != null).map((mv) => mv.to); assert.strictEqual(new Set(to).size, to.length, 'duplicate staging tile'); }
    WF.step(m, o);
    for (const u of m.st.units) assert.strictEqual(R.halfOf(m.map, u.t), u.side, u.d + ' crossed the wall at turn ' + m.st.turn);
  }
});

test('protocol: hidden build commit/reveal, message validation', () => {
  const build = { plan: 'drone-swarm', sites: [{ place: 'factory', t: 300 }, { place: 'dc', t: 120 }] };
  const hash = WF.commitBuild(build, 's4lt');
  assert.ok(WF.verifyReveal({ build: { plan: 'drone-swarm', sites: build.sites.slice().reverse() }, salt: 's4lt' }, hash), 'order-independent');
  assert.strictEqual(WF.verifyReveal({ build: { ...build, plan: 'cyber-blitz' }, salt: 's4lt' }, hash), false);
  assert.deepStrictEqual(WF.validateMessage({ v: 1, t: 'orders', side: 'red', turn: 4, orders: {} }), []);
  assert.ok(WF.validateMessage({ v: 1, t: 'nope' }).length);
});

test('a war factory counts against the unit cap (beta: seed 84 120x120 reached 151)', () => {
  const m = WF.newWarfront({ seed: 7, size: 30 });
  const st = m.st, s = 'blue';
  const site = [];
  for (let t = 0; t < m.map.W * m.map.H; t++) if (R.halfOf(m.map, t) === s && m.map.terrain[t] !== '.' && st.owner[t] === R.SIDE_ID[s] && !st.units.some((u) => u.t === t)) site.push(t);
  const filler = st.units.find((u) => u.side === s && u.d !== 'factory');
  while (st.units.filter((u) => u.side === s).length < R.WF.unitCap) st.units.push({ ...filler, id: 100000 + st.units.length, t: site.pop() });
  st.sides[s].credits = 999;
  const empty = { moves: [], cyber: [], strikes: [], builds: [] };
  WF.step(m, { red: empty, blue: { ...empty, builds: [{ place: 'factory', t: site[0] }] } });
  assert.ok(st.units.filter((u) => u.side === s).length <= R.WF.unitCap);
});
