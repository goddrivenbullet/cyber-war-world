'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { generateMap } = require('../shared/gen');

test('US map generator is deterministic for same size + seed', () => {
  const a = generateMap({ size: 40, seed: 5 }), b = generateMap({ size: 40, seed: 5 });
  assert.deepEqual(a, b);
  assert.equal(a.W, 40); assert.equal(a.landCount, 561);
  assert.equal(a.dcs.length, 17);
  assert.ok(a.dcs.some((d) => /Ashburn/.test(d.name)));
  assert.equal(a.dcs.filter((d) => d.home === 'red').length, 5);
  assert.equal(a.dcs.filter((d) => d.home === 'blue').length, 5);
});
test('US map datacenters sit on land', () => {
  const m = generateMap({});
  for (const d of m.dcs) assert.notEqual(m.terrain[d.t], '.');
});
test('fractal any-size maps: deterministic, seed-dependent, odd DC count', () => {
  const a = generateMap({ kind: 'fractal', size: 60, seed: 9 }), b = generateMap({ kind: 'fractal', size: 60, seed: 9 }), c = generateMap({ kind: 'fractal', size: 60, seed: 10 });
  assert.deepEqual(a, b);
  assert.notEqual(a.terrain, c.terrain);
  assert.equal(a.dcs.length % 2, 1);
  for (const d of a.dcs) assert.ok(d.zero >= 1 && d.zero <= 1000, 'placed on the zero wheel');
  assert.ok(a.wheel && a.wheel.lanes.length > 0);
});
test('fractal map scales up in size', () => {
  const s = generateMap({ kind: 'fractal', size: 120, seed: 2 });
  assert.equal(s.W, 120); assert.ok(s.landCount > 3000); assert.ok(s.dcs.length > 50);
  assert.equal(s.wheel.rings.length, 2);
});
