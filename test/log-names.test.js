'use strict';
// Commander-written design names must not leak arbitrary text into frame.log (the public feed): the R&D project stores a
// whitelisted, length-capped name, so the "<SIDE> engineers field <name> (...)" line and the design event are safe.
const test = require('node:test'), assert = require('node:assert');
const R = require('../shared/rules');
const DZ = require('../shared/designs');
const { generateMap } = require('../shared/gen');
const { validateOrders } = require('../shared/orders');

function fieldDesign(name) {
  const map = generateMap({ size: 40, seed: 1 }); const st = R.newGame(map, { seed: 1 });
  const spec = { name, domain: 'land', mobility: 'wheeled', power: { source: 'battery', kw: 300, storageJ: 6e9 },
    armor: { material: 'ceramic', thicknessMm: 40, coverage: 0.35 }, weapon: { kind: 'explosive', energyPerShotJ: 3e6, shotsPerTurn: 6, rangeKm: 8 }, sensors: { kw: 0.5 }, crew: 2, autonomy: 0.5, count: 40 };
  const v = DZ.check(spec); assert.ok(v.ok, v.reasons.join());
  const o = validateOrders({ research: [{ spec }] }, st, map, 'red'); assert.equal(o.orders.research.length, 1, o.errors.join());
  st.sides.red.credits = 100;
  R.resolveTurn(st, map, { red: o.orders });
  const stored = st.rd.red[0] && st.rd.red[0].name;
  const logs = [], events = [];
  for (let i = 1; i < v.stats.rdTurns; i++) { R.resolveTurn(st, map, {}); logs.push(...st.log); events.push(...st.events.filter((e) => e.k === 'design')); }
  const lib = Object.values(st.lib.red).map((d) => d.name);
  return { stored, line: logs.find((l) => /engineers field/.test(l)), events, lib };
}

test('hostile design names are reduced to [A-Za-z0-9 _-] and 32 characters before they reach the log', () => {
  const evil = '<img src=x onerror=alert(1)>\n\u001b[31mhttps://evil.example/?q=1 RED wins';
  const r = fieldDesign(evil);
  assert.ok(r.line, 'the design-fielded log line exists');
  assert.match(r.stored, /^[A-Za-z0-9 _-]{1,32}$/);
  assert.equal(r.stored, 'img srcx onerroralert131mhttpsev');
  assert.doesNotMatch(r.line.slice(0, r.line.indexOf(' (')), /[^A-Za-z0-9 _-]/);
  assert.match(r.line, /^RED engineers field img srcx onerroralert131mhttpsev \(/);
  assert.ok(r.events.length >= 1); for (const e of r.events) assert.equal(e.name, r.stored);
  assert.ok(r.lib.includes(r.stored));
});

test('long names are capped at 32 characters; names with nothing safe become "design"; ordinary names are unchanged', () => {
  const long = fieldDesign('A'.repeat(60)); assert.equal(long.stored, 'A'.repeat(32));
  const none = fieldDesign('<<>>~~'); assert.equal(none.stored, 'design');
  const ok = fieldDesign('Hover ATGM carrier Mk-2'); assert.equal(ok.stored, 'Hover ATGM carrier Mk-2');
});
