'use strict';
// The three show upgrades together: historical scenarios (SCENARIO_ROTATION), fortifications (FORTIFY) and the growing
// curved field (MAP_GROWTH). Precedence lives in shared/showplan.js; fortifications must work on every topology.
const test = require('node:test'), assert = require('node:assert');
const WF = require('../shared/warfront');
const R = WF.R, FX = R.FX;
const FA = require('../shared/fortai');
const S = require('../shared/scenario');
const AI = require('../shared/ai');
const { planMatch } = require('../shared/showplan');
const { dist, topoOf } = require('../shared/hex');

test('showplan: nothing set = flat; MAP_GROWTH = growth stage by KOTH game; MAP_CURV fixed', () => {
  assert.strictEqual(planMatch({ env: {}, matchNo: 3 }).source, 'flat');
  const g = planMatch({ env: { MAP_GROWTH: '1' }, koth: { round: 4, game: 2, fieldGames: 9 } });
  assert.strictEqual(g.source, 'growth'); assert.strictEqual(g.stage.stage, 3);
  assert.strictEqual(planMatch({ env: { MAP_GROWTH: '1', MAP_STAGE: '5' }, koth: { round: 1, game: 0 } }).stage.stage, 5);
  assert.strictEqual(planMatch({ env: { MAP_CURV: '1' } }).source, 'curv');
  assert.strictEqual(planMatch({ env: { MAP_GROWTH: '1' }, warfront: false }).source, 'flat', 'growth is Warfront only');
});

test('showplan: MAP_GROWTH_BY=show grows across rounds and caps at the full globe', () => {
  const st = (n) => planMatch({ env: { MAP_GROWTH: '1', MAP_GROWTH_BY: 'show' }, koth: { round: 9, game: 0, fieldGames: n } }).stage.stage;
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 40].map(st), [1, 2, 3, 4, 5, 5, 5]);
});

test('showplan: SCENARIO_ROTATION beats MAP_GROWTH; KOTH keeps one scenario per round, unswapped (seats already alternate)', () => {
  const env = { SCENARIO_ROTATION: 'all', MAP_GROWTH: '1' }, ids = S.listScenarios();
  assert.strictEqual(ids.length, 6);
  for (let round = 1; round <= 7; round++) for (let game = 0; game < 3; game++) {
    const p = planMatch({ env, koth: { round, game, fieldGames: 0 } });
    assert.strictEqual(p.source, 'scenario');
    assert.strictEqual(p.pick.id, ids[(round - 1) % ids.length]);
    assert.strictEqual(p.pick.swapped, false); assert.ok(!p.pick.scenario.swapped);
  }
  const r7 = planMatch({ env, koth: { round: 7, game: 0 } }).pick, r1 = planMatch({ env, koth: { round: 1, game: 0 } }).pick;
  assert.strictEqual(r7.id, r1.id); assert.notStrictEqual(r7.scenario.seed, r1.scenario.seed, 'second cycle rolls new dice');
});

test('showplan: without seat swaps a scenario is a colour-swapped pair (scenarioForMatch)', () => {
  const env = { SCENARIO_ROTATION: 'agincourt,normandy' };
  const p = [0, 1, 2, 3].map((matchNo) => planMatch({ env, matchNo }).pick);
  assert.deepStrictEqual(p.map((x) => x.id), ['agincourt', 'agincourt', 'normandy', 'normandy']);
  assert.deepStrictEqual(p.map((x) => x.swapped), [false, true, false, true]);
  const d = [0, 1, 2, 3].map((matchNo) => planMatch({ env, duel: true, matchNo }).pick);
  assert.deepStrictEqual(d.map((x) => x.id + ':' + x.swapped), ['agincourt:false', 'agincourt:false', 'normandy:false', 'normandy:false']);
});

test('showplan: SCENARIO_EVERY=3 makes every third KOTH round historical, the rest grow the field', () => {
  const env = { SCENARIO_ROTATION: 'all', SCENARIO_EVERY: '3', MAP_GROWTH: '1', MAP_GROWTH_BY: 'show' }, ids = S.listScenarios();
  const src = [1, 2, 3, 4, 5, 6].map((round) => planMatch({ env, koth: { round, game: 0, fieldGames: round } }));
  assert.deepStrictEqual(src.map((p) => p.source), ['growth', 'growth', 'scenario', 'growth', 'growth', 'scenario']);
  assert.strictEqual(src[2].pick.id, ids[0]); assert.strictEqual(src[5].pick.id, ids[1]);
  assert.strictEqual(planMatch({ env: { SCENARIO: 'normandy', MAP_GROWTH: '1' } }).source, 'scenario-fixed');
});

// Play a few turns of a fortified Warfront on a curved stage with the real AI on both sides.
function playStage(stage, seed, turns) {
  const m = WF.newWarfront({ seed, stage, buildTurns: 3 });
  assert.strictEqual(m.st.fortify, true);
  const P = { red: WF.presetPlan(WF.PRESETS[0], m, 'red'), blue: WF.presetPlan(WF.PRESETS[0], m, 'blue') };
  for (let i = 0; i < turns && !m.st.winner; i++) {
    WF.step(m, { red: WF.aiOrders(m, 'red', { plan: P.red, depth: 1, fortMode: 'dig' }), blue: WF.aiOrders(m, 'blue', { plan: P.blue, depth: 1, fortMode: 'dig' }) });
    assert.deepStrictEqual(WF.checkInvariants(m), []);
  }
  return m;
}

for (const stage of [3, 4]) test('fortify on a curved stage ' + stage + ': AI builds on its own half, structures use the topology', () => {
  const m = playStage(stage, 11, 6), { st, map } = m, T = topoOf(map);
  assert.ok(T, 'curved map');
  assert.ok(st.forts.length > 0, 'both planners placed structures');
  for (const f of st.forts) {
    assert.strictEqual(R.halfOf(map, f.t), f.side, 'own half only');
    assert.ok(Number.isFinite(T.front.depth[f.t]) && T.front.depth[f.t] >= 1);
  }
  for (const s of ['red', 'blue']) assert.ok(st.forts.some((f) => f.side === s), s + ' fortified');
  // ranges are measured on the curved surface (great circle / wrapped columns), not on the flat grid
  const sam = { t: st.forts[0].t }; const far = map.W * map.H - 1 - sam.t;
  assert.strictEqual(dist(map, sam.t, far), T.dist(sam.t, far));
  // unit cap: the curved economy cap (map.econ) is what structures count against
  assert.ok(R.wfOf(map).unitCap >= R.WF.unitCap);
});

test('fortify on the globe: both colours get the same structure budget and kinds', () => {
  const m = playStage(4, 7, 4), { st } = m;
  const kinds = (s) => [...new Set(st.forts.filter((f) => f.side === s).map((f) => f.k))].sort();
  const n = (s) => st.forts.filter((f) => f.side === s).length;
  assert.ok(n('red') > 0 && Math.abs(n('red') - n('blue')) <= 1, n('red') + ' vs ' + n('blue'));
  assert.deepStrictEqual(kinds('red'), kinds('blue'));
});

test('scenario maps (no centre wall): fortify still applies and the planner uses the front line', () => {
  const sc = S.loadScenario('agincourt');
  const { map, state: st } = S.newScenarioGame(sc);
  assert.ok(!map.wall); assert.strictEqual(st.fortify, true, 'FORTIFY defaults on for scenarios too');
  for (const s of ['red', 'blue']) st.sides[s].credits += 30;
  const orders = { red: AI.decide(R.sideView(st, map, 'red'), map, { doctrine: 'balanced', depth: 1 }).orders, blue: AI.decide(R.sideView(st, map, 'blue'), map, { doctrine: 'balanced', depth: 1 }).orders };
  const built = { red: [], blue: [] }; const o = { moves: [], cyber: [], strikes: [], builds: [] };
  for (const s of ['red', 'blue']) FA.planForts(st, map, s, 30, (built[s] = { ...o, builds: [] }), { mode: 'dig' });
  assert.ok(built.red.builds.length + built.blue.builds.length > 0, 'planner places structures without a wall');
  for (const s of ['red', 'blue']) for (const b of built[s].builds) assert.strictEqual(FX.canPlace(st, map, s, b.fort, b.t, { halfOf: R.halfOf, groundAt: R.groundAt }), null);
  R.resolveTurn(st, map, orders); // and a full AI turn resolves
});
