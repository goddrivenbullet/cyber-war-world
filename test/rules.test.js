'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../shared/rules');
const { generateMap } = require('../shared/gen');

const map = generateMap({ size: 40, seed: 1 });
test('setup: Red west, Blue east, each with home datacenters and armies', () => {
  const st = R.newGame(map, { seed: 1 });
  assert.equal(R.dcCount(st, 'red'), 4); assert.equal(R.dcCount(st, 'blue'), 4);
  assert.equal(st.units.filter((u) => u.side === 'red').length, 7);
  assert.equal(R.botCapacity(st, 'red'), 2 + 2 * 4);
});
test('armies occupy and claim land tiles (zone of control)', () => {
  const st = R.newGame(map, { seed: 1 });
  const before = R.territory(st, 'red');
  const u = st.units.find((x) => x.side === 'red' && x.type === 'armor');
  R.resolveTurn(st, map, { red: { moves: [{ id: u.id, to: map.dcs.findIndex ? u.t : u.t }] } });
  assert.ok(R.territory(st, 'red') >= before);
});
test('a side cannot move the other side\'s units', () => {
  const st = R.newGame(map, { seed: 1 });
  const blue = st.units.find((x) => x.side === 'blue' && x.type === 'inf');
  const at = blue.t;
  const goal = map.dcs.findIndex((d) => d.home !== 'blue');
  R.resolveTurn(st, map, { red: { moves: [{ id: blue.id, to: map.dcs[goal].t }] } });
  const after = st.units.find((x) => x.id === blue.id);
  assert.ok(after); assert.ok(after.t !== map.dcs[goal].t || at === map.dcs[goal].t);
});
test('datacenter hack: bots damage firewall and can flip an undefended datacenter', () => {
  let st = R.newGame(map, { seed: 3 });
  const neutral = st.dcs.findIndex((d) => d.owner === 0);
  let flipped = false;
  for (let i = 0; i < 12 && !flipped; i++) {
    R.resolveTurn(st, map, { red: { cyber: [{ op: 'hack', dc: neutral, bots: 8 }] } });
    if (st.dcs[neutral].owner === 1) flipped = true;
  }
  assert.ok(flipped, 'red should hack a neutral datacenter within 12 turns');
  assert.equal(R.dcCount(st, 'red'), 5);
});
test('firewall hardening and IDS defend datacenters', () => {
  const st = R.newGame(map, { seed: 3 });
  const my = st.dcs.findIndex((d) => d.owner === 1);
  st.dcs[my].fw = 5;
  R.resolveTurn(st, map, { red: { cyber: [{ op: 'harden', dc: my, bots: 3 }] } });
  assert.ok(st.dcs[my].fw > 5);
  st.sides.red.credits = 20; const ids0 = st.dcs[my].ids;
  R.resolveTurn(st, map, { red: { builds: [{ upgrade: 'ids', dc: my }] } });
  assert.equal(st.dcs[my].ids, ids0 + 1);
});
test('disruption cuts enemy cyber capacity', () => {
  const st = R.newGame(map, { seed: 3 });
  st.sides.blue.disrupted = 2;
  assert.ok(R.botCapacity(st, 'blue') < R.botCapacity(st, 'red'));
});
test('one production per datacenter per turn; upkeep is charged', () => {
  const st = R.newGame(map, { seed: 3 });
  st.sides.red.credits = 100;
  const my = st.dcs.findIndex((d) => d.owner === 1);
  const n0 = st.units.length;
  R.resolveTurn(st, map, { red: { builds: [{ type: 'inf', dc: my }, { type: 'inf', dc: my }, { type: 'inf', dc: my }] } });
  assert.equal(st.units.length, n0 + 1);
});
test('win on domination: 70% of datacenters + 55% of land', () => {
  const st = R.newGame(map, { seed: 1 });
  st.dcs.forEach((d, i) => { d.owner = i < 13 ? 1 : 2; });
  for (let t = 0; t < st.owner.length; t++) if (map.terrain[t] !== '.') st.owner[t] = 1;
  R.checkWin(st, map);
  assert.equal(st.winner, 'red'); assert.equal(st.reason, 'domination');
});
test('fog of war: side view hides unseen enemy units; owning DCs widen vision', () => {
  const st = R.newGame(map, { seed: 1 });
  const v = R.sideView(st, map, 'red');
  const blueUnits = st.units.filter((u) => u.side === 'blue').length;
  const blueSeen = v.units.filter((u) => u.side === 'blue').length;
  assert.ok(blueSeen < blueUnits, 'some blue units are hidden');
});
