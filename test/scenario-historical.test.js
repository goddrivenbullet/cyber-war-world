'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../shared/scenario');
const P = require('../shared/scenario-pair');
const R = require('../shared/rules');

const IDS = S.listScenarios();

test('historical scenarios: at least six ship, across eras', () => {
  assert.ok(IDS.length >= 6, 'found ' + IDS.join(','));
  for (const id of ['thermopylae', 'austerlitz', 'gettysburg', 'stalingrad', 'normandy', 'agincourt']) assert.ok(IDS.includes(id), id);
  const eras = new Set(IDS.map((id) => S.loadScenario(id).hist.era)); assert.ok(eras.size >= 5, [...eras].join(','));
  assert.ok(!IDS.includes('tiny-corridor'), 'the example scenario never rotates');
});

test('historical scenarios: every file validates and carries its history, scale and balance labels', () => {
  for (const id of IDS) {
    const sc = S.loadScenario(id);
    assert.deepStrictEqual(S.validateScenario(sc), [], id);
    assert.strictEqual(sc.id, id);
    assert.ok(sc.map.hexKm > 0 && sc.map.turnDays > 0 && sc.map.turnDays <= 1, id + ' scale');
    assert.ok(['red', 'blue'].includes(sc.weakerSide) && ['red', 'blue'].includes(sc.historicalWinner), id + ' sides');
    const h = sc.hist;
    for (const k of ['era', 'date', 'location', 'outcome', 'blurb']) assert.ok(typeof h[k] === 'string' && h[k].length > 4, id + ' hist.' + k);
    assert.ok(h.blurb.length < 400, id + ' blurb is short enough for the viewer');
    for (const s of ['red', 'blue']) for (const k of ['commanders', 'strength', 'casualties']) assert.ok(h[k] && h[k][s], id + ' ' + k + '.' + s);
    assert.ok(h.sides.red.short && h.sides.blue.short);
    assert.ok(Array.isArray(h.translation) && h.translation.length >= 3, id + ' unit translation');
    assert.ok(h.sources.every((u) => /^https:\/\//.test(u)) && h.sources.length >= 1);
    assert.ok(sc.victory.some((v) => v.type === 'elimination'));
    assert.ok(sc.objectives.length >= 1);
  }
});

test('historical scenarios: the opening position is legal and asymmetric', () => {
  for (const id of IDS) {
    const sc = S.loadScenario(id), { map, state: st } = S.newScenarioGame(sc);
    assert.deepStrictEqual(P.checkInvariants(st, map), [], id);
    assert.ok(map.dcs.length >= 6, id + ' sites');
    for (const s of ['red', 'blue']) {
      assert.ok(map.dcs.some((d) => d.home === s), id + ' ' + s + ' home site');
      assert.ok(st.units.filter((u) => u.side === s).length >= 6, id + ' ' + s + ' forces');
      assert.ok(R.territory(st, s) >= 6, id + ' ' + s + ' territory');
    }
    map.dcs.forEach((d, i) => { assert.ok(map.terrain[d.t] !== '.', id + ' site on land'); assert.strictEqual(st.owner[d.t], st.dcs[i].owner, id + ' ' + d.name + ' tile colour matches its owner'); });
    const nr = st.units.filter((u) => u.side === 'red').length, nb = st.units.filter((u) => u.side === 'blue').length;
    assert.ok(nr !== nb || sc.credits || sc.reinforce, id + ' must start asymmetric');
    assert.ok(R.hexKmOf(map) === sc.map.hexKm && R.turnDaysOf(map) === sc.map.turnDays);
    assert.strictEqual(st.scenario.hist.date, sc.hist.date);
  }
});

test('swapSides: exchanges colours everywhere, flips initiative, and is an involution', () => {
  for (const id of IDS) {
    const sc = S.loadScenario(id), sw = S.swapSides(sc);
    assert.deepStrictEqual(S.validateScenario(sw), [], id);
    assert.strictEqual(sw.swapped, true); assert.strictEqual(sw.initFlip, 1);
    assert.deepStrictEqual(sw.forces.red, sc.forces.blue); assert.deepStrictEqual(sw.forces.blue, sc.forces.red);
    assert.strictEqual(sw.weakerSide, sc.weakerSide === 'red' ? 'blue' : 'red');
    assert.strictEqual(sw.hist.commanders.red, sc.hist.commanders.blue);
    sc.map.datacenters.forEach((d, i) => assert.strictEqual(sw.map.datacenters[i].owner, d.owner ? (d.owner === 'red' ? 'blue' : 'red') : d.owner));
    sc.victory.forEach((v, i) => { if (v.side) assert.strictEqual(sw.victory[i].side, v.side === 'red' ? 'blue' : 'red'); });
    const a = S.newScenarioGame(sc).state, b = S.newScenarioGame(sw).state;
    assert.strictEqual(R.territory(a, 'red'), R.territory(b, 'blue')); assert.strictEqual(R.territory(a, 'blue'), R.territory(b, 'red'));
    assert.strictEqual(a.sides.red.credits, b.sides.blue.credits);
    assert.strictEqual(R.firstSide(a) === 'red', R.firstSide(b) === 'blue', id + ' initiative moves with the historical side');
    assert.deepStrictEqual(S.swapSides(sw), { ...sc, swapped: false, initFlip: 0 }, id + ' involution');
  }
});

test('scenario turnDays: the same unit covers proportionally more ground in a longer turn', () => {
  const mk = (td) => ({ id: 'td', seed: 2, map: { kind: 'grid', hexKm: 3, turnDays: td, terrain: ['pppppppppppppppppppppppppppppp', 'pppppppppppppppppppppppppppppp', 'pppppppppppppppppppppppppppppp'], datacenters: [{ name: 'W', at: [0, 1], owner: 'red' }, { name: 'E', at: [29, 1], owner: 'blue' }] },
    forces: { red: [{ type: 'inf', at: [2, 1] }], blue: [{ type: 'inf', at: [28, 1] }] }, victory: [{ type: 'elimination' }] });
  const run = (td) => { const { map, state } = S.newScenarioGame(mk(td)); const u = state.units.find((x) => x.side === 'red'); const t0 = u.t; R.resolveTurn(state, map, { red: { moves: [{ id: u.id, to: 20 + 29 + 1 }] }, blue: {} }); return Math.abs((state.units.find((x) => x.id === u.id).t % 30) - (t0 % 30)); };
  const a = run(0.03), b = run(0.06);
  assert.ok(a >= 2 && a <= 4, 'inf at 300 km/day, 3 km hex, 0.03 day = 3 hexes, got ' + a);
  assert.ok(b >= 2 * a - 1 && b <= 2 * a + 1, 'twice the time, twice the distance: ' + a + ' vs ' + b);
});

test('scenario reinforce and credits: the off-map stream adds exactly perTurn until it ends', () => {
  const base = { id: 'rf', seed: 3, map: { kind: 'grid', terrain: ['pppppppp', 'pppppppp'], datacenters: [{ name: 'W', at: [0, 0], owner: 'red' }, { name: 'E', at: [7, 1], owner: 'blue' }] }, forces: { red: [{ type: 'inf', at: [1, 0] }], blue: [{ type: 'inf', at: [6, 1] }] }, victory: [{ type: 'elimination' }] };
  const credit = (sc, turns) => { const { map, state } = S.newScenarioGame(sc); for (let i = 0; i < turns; i++) R.resolveTurn(state, map, {}); return state.sides.red.credits; };
  const plain = credit(base, 1), boosted = credit({ ...base, reinforce: { red: { perTurn: 7, until: 2 } } }, 1);
  assert.ok(Math.abs(boosted - plain - 7) < 1e-9, plain + ' -> ' + boosted);
  assert.ok(Math.abs(credit({ ...base, reinforce: { red: { perTurn: 7, until: 1 } } }, 2) - credit(base, 2) - 7) < 1e-9, 'the stream stops after "until"');
  assert.strictEqual(S.newScenarioGame({ ...base, credits: { red: 33 } }).state.sides.red.credits, 33);
  assert.deepStrictEqual(S.swapSides({ ...base, reinforce: { red: { perTurn: 7 } } }).reinforce, { blue: { perTurn: 7 } });
});

test('scenario victory: hold_until wins at the deadline only if the side still holds the target', () => {
  const sc = S.loadScenario('thermopylae'), { map, state } = S.newScenarioGame(sc);
  const v = sc.victory.find((x) => x.type === 'hold_until'); assert.ok(v);
  state.turn = v.turn - 1; assert.strictEqual(S.checkScenarioVictory(state, map), null);
  state.turn = v.turn; assert.deepStrictEqual(S.checkScenarioVictory(state, map), { winner: v.side, reason: 'held until turn ' + v.turn });
  for (const i of v.dcs) { state.owner[map.dcs[i].t] = v.side === 'red' ? 2 : 1; }
  assert.strictEqual(S.checkScenarioVictory(state, map), null, 'a lost objective is no deadline win');
});

test('SCENARIO / SCENARIO_ROTATION: one scenario or a rotation, played as swapped pairs', () => {
  assert.strictEqual(S.scenarioForMatch({}, 0), null);
  const one = S.scenarioForMatch({ SCENARIO: 'midway-does-not-exist-yet'.replace('midway-does-not-exist-yet', 'gettysburg') }, 0);
  assert.strictEqual(one.id, 'gettysburg'); assert.strictEqual(one.swapped, false);
  const rot = (i) => S.scenarioForMatch({ SCENARIO_ROTATION: 'all' }, i);
  assert.deepStrictEqual([0, 1, 2, 3].map((i) => [rot(i).id, rot(i).swapped]), [[IDS[0], false], [IDS[0], true], [IDS[1], false], [IDS[1], true]]);
  assert.strictEqual(rot(0).round, 0); assert.strictEqual(rot(3).round, 1);
  assert.strictEqual(rot(1).scenario.initFlip, 1); assert.strictEqual(rot(0).scenario.swapped, undefined);
  const cycle = IDS.length * 2;
  assert.strictEqual(rot(cycle).id, IDS[0]); assert.notStrictEqual(rot(cycle).scenario.seed, rot(0).scenario.seed, 'new dice on the next cycle');
  const some = S.scenarioForMatch({ SCENARIO_ROTATION: 'normandy, stalingrad' }, 2);
  assert.strictEqual(some.id, 'stalingrad');
  assert.throws(() => S.scenarioForMatch({ SCENARIO: 'nope' }, 0));
  // SCENARIO also accepts a path or file name, exactly like engine/server.js passes it to loadScenario
  assert.strictEqual(S.loadScenario('thermopylae.json').id, 'thermopylae');
});

test('pair scoring: wins decide, a 1-1 split falls back to the summed margin, then to a tie', () => {
  const g = (winner, margin) => ({ winner, margin });
  assert.strictEqual(P.scorePair({ id: 'x' }, g('red', 0.1), g('red', 0.2)).pairWinner, 'A');
  assert.strictEqual(P.scorePair({ id: 'x' }, g('blue', -0.1), g('blue', -0.2)).pairWinner, 'B');
  const split = P.scorePair({ id: 'x' }, g('red', 0.5), g('blue', -0.2)); assert.deepStrictEqual(split.score, { A: 1, B: 1 }); assert.strictEqual(split.pairWinner, 'A'); assert.strictEqual(split.decidedBy, 'tiebreak margin');
  assert.strictEqual(P.scorePair({ id: 'x' }, g('red', 0.2), g('blue', -0.5)).pairWinner, 'B');
  assert.strictEqual(P.scorePair({ id: 'x' }, g('red', 0.3), g('blue', -0.3)).pairWinner, 'tie');
});

for (const id of IDS) {
  test('pair play: ' + id + ' finishes both colour-swapped games cleanly with the standard AI', { timeout: 120000 }, () => {
    const sc = { ...S.loadScenario(id), seed: 7 };
    const r = P.playPair(sc, { depth: 1 });
    assert.strictEqual(r.games.length, 2);
    assert.strictEqual(r.games[0].swapped, false); assert.strictEqual(r.games[1].swapped, true);
    for (const g of r.games) {
      assert.deepStrictEqual(g.violations, [], id + ' rule invariants');
      assert.ok(g.winner === 'red' || g.winner === 'blue', id + ' winner ' + g.winner);
      assert.ok(!g.anomaly && g.turns < P.DEFAULT_CEILING, id + ' never reaches the turn limit');
      assert.ok(g.turns > 2, id + ' is not decided on the first turns');
    }
    assert.strictEqual(r.score.A + r.score.B, 2);
    assert.ok(['A', 'B', 'tie'].includes(r.pairWinner));
  });
}

test('pair play is deterministic for a seed', { timeout: 120000 }, () => {
  const sc = { ...S.loadScenario('agincourt'), seed: 11 };
  const a = P.playPair(sc, { depth: 1 }), b = P.playPair(sc, { depth: 1 });
  assert.deepStrictEqual(a.games.map((g) => [g.winner, g.turns, g.reason]), b.games.map((g) => [g.winner, g.turns, g.reason]));
});

test('scenarioCard follows the colour swap and gameMargin is a number', () => {
  const S = require('../shared/scenario'), P = require('../shared/scenario-pair');
  const sc = S.loadScenario('agincourt'), sw = S.swapSides(sc);
  const a = S.scenarioCard(sc), b = S.scenarioCard(sw);
  assert.equal(a.red.short, b.blue.short);
  assert.equal(a.blue.short, b.red.short);
  assert.equal(a.swapped, false); assert.equal(b.swapped, true);
  assert.ok(a.blurb && a.sources.length);
  const { map, state } = S.newScenarioGame(sc);
  assert.equal(typeof P.gameMargin(state, map), 'number');
});
