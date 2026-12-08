'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Z = require('../shared/zeta');
const W = require('../shared/wheel');

test('zeta zeros: 1,000 zeros loaded from the research-team file', () => {
  assert.match(Z.ZETA_SOURCE, /data\/zeta_zeros\.json$/);
  assert.equal(Z.ZETA_ZEROS.length, 1000);
});
test('zeta zeros: spot-check against Odlyzko table values', () => {
  const ref = { 1: 14.134725141734693790, 2: 21.022039638771554993, 3: 25.010857580145688763,
    10: 49.773832477672302182, 100: 236.524229665816205802, 1000: 1419.4224809459956865 };
  for (const [n, v] of Object.entries(ref)) assert.ok(Math.abs(Z.ZETA_ZEROS[n - 1] - v) < 1e-9, `zero ${n}`);
});
test('zeta RNG is deterministic and seed-dependent', () => {
  const take = (seed) => { const r = Z.zetaRng(seed); return [r(), r(), r()]; };
  assert.deepEqual(take(42), take(42));
  assert.notDeepEqual(take(42), take(43));
  for (const v of take(7)) assert.ok(v >= 0 && v < 1);
});
test('zero wheel layout (research team) puts nodes on prime spokes', () => {
  const [x, y] = Z.zeroToXY(1, Z.ZETA_ZEROS, 1, 1);
  const ang = ((Math.atan2(0.5 - y, x - 0.5) * 180) / Math.PI + 360) % 360;
  const r = Math.hypot(x - 0.5, y - 0.5) * 2;
  const target = (Z.ZETA_ZEROS[0] % 1) * 360;
  const nearest = W.WHEEL.primes_below_360.reduce((p, q) => (Math.min(Math.abs(q - target), 360 - Math.abs(q - target)) < Math.min(Math.abs(p - target), 360 - Math.abs(p - target)) ? q : p));
  assert.ok(Math.abs(ang - nearest) < 0.01 || Math.abs(ang - nearest - 360) < 0.01 || Math.abs(ang - nearest + 360) < 0.01, `angle ${ang} vs spoke ${nearest}`);
  assert.ok(Math.abs(r - Z.ZETA_ZEROS[0] / Z.ZETA_ZEROS[Z.ZETA_ZEROS.length - 1]) < 1e-9);
});
test('phase lab wheel: 96 live spokes, 72 prime spokes, rings 360/2520/27720', () => {
  assert.equal(W.WHEEL.live_spokes_coprime_to_360.length, 96);
  assert.equal(W.WHEEL.primes_below_360.length, 72);
  assert.deepEqual(W.WHEEL.levels.map((l) => l.wheel), [360, 2520, 27720]);
  assert.equal(W.ringsForSize(40), 1); assert.equal(W.ringsForSize(200), 3);
});
