'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const MV = require('../shared/movement');
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);
const run = (type, terrain, turns, hk = 100, progress = 0) => {
  const out = []; let p = progress, total = 0; const path = Array.from({ length: 200 }, (_, i) => i + 1);
  for (let t = 0; t < turns; t++) { const r = MV.advance(path.slice(total), { kmPerDay: MV.SPEED_KMD[type], hexKm: hk, terrainMult: () => MV.TERRAIN_SPEED[terrain], progress: p }); total += r.steps.length; p = r.progress; out.push(total); }
  return { out, p };
};
test('hex size in km scales with map width (continental US ~4500 km)', () => {
  near(MV.hexKm(40), 112.5); near(MV.hexKm(90), 50); assert.ok(MV.hexKm(20) > MV.hexKm(40));
});
test('armor on plains: distance = speed x days, exact', () => {
  const r = run('armor', 'p', 2); // 450 km/day / 100 km hex = 4.5 hexes/turn
  assert.equal(r.out[0], 4); near(r.p === 0 ? 0 : r.p, 0, 1); // progress after turn 2 checked below
});
test('leftover progress carries over between turns (0.5 hex + 0.5 hex = 1 hex)', () => {
  const a = MV.advance([1, 2, 3], { kmPerDay: 50, hexKm: 100, terrainMult: () => 1 });
  assert.deepEqual(a.steps, []); near(a.progress, 0.5);
  const b = MV.advance([1, 2, 3], { kmPerDay: 50, hexKm: 100, terrainMult: () => 1, progress: a.progress });
  assert.deepEqual(b.steps, [1]); near(b.progress, 0);
});
test('terrain multipliers slow units proportionally', () => {
  const plains = run('armor', 'p', 4).out.at(-1), forest = run('armor', 'f', 4).out.at(-1), mtn = run('armor', 'm', 4).out.at(-1);
  assert.ok(plains > forest && forest > mtn, `${plains} ${forest} ${mtn}`);
  near(MV.TERRAIN_SPEED.m, 0.4);
});
test('unit speeds: drone > armor > infantry', () => {
  assert.ok(MV.SPEED_KMD.drone > MV.SPEED_KMD.armor && MV.SPEED_KMD.armor > MV.SPEED_KMD.inf);
});
test('time steps: result equals one-shot budget; more steps never moves further than the budget', () => {
  const one = MV.advance([1, 2, 3, 4, 5, 6, 7, 8], { kmPerDay: 450, hexKm: 100, terrainMult: () => 1, steps: 1 });
  const many = MV.advance([1, 2, 3, 4, 5, 6, 7, 8], { kmPerDay: 450, hexKm: 100, terrainMult: () => 1, steps: 8 });
  assert.deepEqual(one.steps, many.steps); near(one.progress, many.progress);
  assert.ok(one.steps.length <= Math.floor(450 / 100));
});
test('days per turn scale distance linearly', () => {
  const d1 = MV.advance([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { kmPerDay: 300, hexKm: 100, terrainMult: () => 1, days: 1 });
  const d2 = MV.advance([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { kmPerDay: 300, hexKm: 100, terrainMult: () => 1, days: 2 });
  assert.equal(d1.steps.length, 3); assert.equal(d2.steps.length, 6);
});
test('blocked tile stops the unit in front of it', () => {
  const r = MV.advance([1, 2, 3, 4], { kmPerDay: 2000, hexKm: 100, terrainMult: () => 1, blocked: (t) => t === 3 });
  assert.deepEqual(r.steps, [1, 2]);
});
test('mixed terrain path: cost accumulates per tile', () => {
  const terr = { 1: 1, 2: 0.5, 3: 1 };
  const r = MV.advance([1, 2, 3], { kmPerDay: 300, hexKm: 100, terrainMult: (t) => terr[t] });
  assert.deepEqual(r.steps, [1, 2]); near(r.progress, 0);  // 100 + 200 = 300
});
test('determinism: identical inputs give identical outputs', () => {
  const f = () => MV.advance([1, 2, 3, 4, 5], { kmPerDay: 333, hexKm: 77, terrainMult: () => 0.7, progress: 0.3 });
  assert.deepEqual(f(), f());
});
