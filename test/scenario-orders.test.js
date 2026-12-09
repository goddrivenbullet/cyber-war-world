'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../shared/scenario');
const { validateOrders } = require('../shared/orders');
const { OrderSources, sourcesFromEnv } = require('../shared/ordersrc');

test('scenario loader: tiny-corridor example loads, validates and builds a game', () => {
  const sc = S.loadScenario('tiny-corridor'); // name without .json also works
  assert.deepStrictEqual(S.validateScenario(sc), []);
  assert.strictEqual(sc.id, 'tiny-corridor');
  const { map, state } = S.newScenarioGame(sc);
  assert.strictEqual(map.W, 12); assert.strictEqual(map.H, 4);
  assert.strictEqual(state.units.filter((u) => u.side === 'red').length, 2);
  assert.strictEqual(state.units.filter((u) => u.side === 'blue').length, 2);
  assert.deepStrictEqual(state.dcs.map((d) => d.owner), [1, 2]);
  assert.strictEqual(state.maxTurns, 5000); // no turn limit: only the anti-loop ceiling
  assert.strictEqual(state.scenario.id, 'tiny-corridor');
});

test('scenario loader: rejects bad files', () => {
  assert.ok(S.validateScenario({}).length >= 2);
  assert.ok(S.validateScenario({ id: 'x', map: { kind: 'grid', terrain: ['pp', 'p'] } }).some((e) => /equal-length/.test(e)));
  assert.ok(S.validateScenario({ id: 'x', map: { kind: 'grid', terrain: ['pq'] } }).some((e) => /chars/.test(e)));
  assert.ok(S.validateScenario({ id: 'x', map: { kind: 'us' }, forces: { red: [{ type: 'tank', t: 1 }] } }).some((e) => /unknown starting design/.test(e)));
  assert.ok(S.validateScenario({ id: 'x', map: { kind: 'us' }, victory: [{ type: 'points' }] }).some((e) => /victory/.test(e)));
});

test('scenario victory: hold_by_turn fires when the side owns the tiles on or before turn N', () => {
  const sc = S.loadScenario('tiny-corridor');
  const { map, state } = S.newScenarioGame(sc);
  assert.strictEqual(S.checkScenarioVictory(state, map), null);
  state.turn = 10; state.owner[22] = 1;
  assert.deepStrictEqual(S.checkScenarioVictory(state, map), { winner: 'red', reason: 'hold by turn 30' });
  state.turn = 31;
  assert.strictEqual(S.checkScenarioVictory(state, map), null); // too late
});

test('scenario victory: destroy_target fires when the target datacenter changes hands', () => {
  const sc = S.loadScenario('tiny-corridor');
  sc.victory = [{ type: 'elimination' }, { type: 'destroy_target', side: 'red', dc: 1 }];
  const { map, state } = S.newScenarioGame(sc);
  assert.strictEqual(S.checkScenarioVictory(state, map), null);
  state.dcs[1].owner = 1;
  assert.deepStrictEqual(S.checkScenarioVictory(state, map), { winner: 'red', reason: 'target destroyed' });
});

test('order sources: env parsing defaults to ai', () => {
  assert.deepStrictEqual(sourcesFromEnv({}), { red: 'ai', blue: 'ai' });
  assert.deepStrictEqual(sourcesFromEnv({ RED_SOURCE: 'human', BLUE_SOURCE: 'bogus' }), { red: 'human', blue: 'ai' });
});

test('order validation: identical rules for every source (no extra powers)', () => {
  const { map, state } = S.newScenarioGame(S.loadScenario('tiny-corridor'));
  const redUnit = state.units.find((u) => u.side === 'red'), blueUnit = state.units.find((u) => u.side === 'blue');
  const v = validateOrders({ moves: [{ id: redUnit.id, to: 15 }, { id: blueUnit.id, to: 15 }, { id: redUnit.id, to: 16 }], cyber: [{ op: 'hack', dc: 0, bots: 3 }], builds: [{ type: 'inf', dc: 1 }], cheat: 1 }, state, map, 'red');
  assert.strictEqual(v.orders.moves.length, 1);
  assert.ok(v.errors.some((e) => /not yours/.test(e)));
  assert.ok(v.errors.some((e) => /ordered twice/.test(e)));
  assert.ok(v.errors.some((e) => /cannot hack your own/.test(e)));
  assert.ok(v.errors.some((e) => /not yours/.test(e) && /datacenter/.test(e)));
  assert.ok(v.errors.some((e) => /unknown field/.test(e)));
});

test('order source: scripted human orders are used; timeout falls back to hold or AI', async () => {
  const { map, state } = S.newScenarioGame(S.loadScenario('tiny-corridor'));
  const armor = state.units.find((u) => u.side === 'red' && u.type === 'armor');
  const ai = async () => ({ moves: [] });
  const human = new OrderSources({ sources: { red: 'human', blue: 'ai' }, humanTimeout: 300 });
  assert.strictEqual(human.submit('blue', {}, state, map, 'm1').ok, false); // blue is AI-controlled: cannot submit
  const r = human.submit('red', { moves: [{ id: armor.id, to: 22 }, { id: 424242, to: 5 }] }, state, map, 'm1');
  assert.ok(r.ok); assert.ok(r.errors.some((e) => /not yours/.test(e)));
  const got = await human.get('red', state, map, 'm1', ai);
  assert.strictEqual(got.from, 'human');
  assert.deepStrictEqual(got.orders.moves, [{ id: armor.id, to: 22 }]);
  // no submission -> timeout -> fallback
  const hold = new OrderSources({ sources: { red: 'human', blue: 'ai' }, humanTimeout: 100, humanFallback: 'hold' });
  const g2 = await hold.get('red', state, map, 'm1', ai);
  assert.strictEqual(g2.from, 'hold'); assert.deepStrictEqual(g2.orders.moves, []);
  const fb = new OrderSources({ sources: { red: 'human', blue: 'ai' }, humanTimeout: 100, humanFallback: 'ai' });
  let called = 0; const g3 = await fb.get('red', state, map, 'm1', async () => { called++; return { moves: [{ id: armor.id, to: 15 }] }; });
  assert.strictEqual(g3.from, 'ai-fallback'); assert.strictEqual(called, 1); assert.strictEqual(g3.orders.moves.length, 1);
  // stale submission (wrong turn) is ignored
  const stale = new OrderSources({ sources: { red: 'human', blue: 'ai' }, humanTimeout: 100, humanFallback: 'hold' });
  stale.pending.red = { matchId: 'm1', turn: 99, orders: { moves: [] } };
  assert.strictEqual((await stale.get('red', state, map, 'm1', ai)).from, 'hold');
});

test('order source: replay orders come from ordersByTurn', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { map, state } = S.newScenarioGame(S.loadScenario('tiny-corridor'));
  const armor = state.units.find((u) => u.side === 'red' && u.type === 'armor');
  const f = path.join(os.tmpdir(), `cww-replay-orders-${process.pid}.json`);
  fs.writeFileSync(f, JSON.stringify({ ordersByTurn: { 0: { red: { moves: [{ id: armor.id, to: 22 }] } } } }));
  const src = new OrderSources({ sources: { red: 'replay', blue: 'ai' }, replayFile: f });
  const g = await src.get('red', state, map, 'm1', async () => ({}));
  assert.strictEqual(g.from, 'replay'); assert.deepStrictEqual(g.orders.moves, [{ id: armor.id, to: 22 }]);
  fs.unlinkSync(f);
});
