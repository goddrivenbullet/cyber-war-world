'use strict';
// FORTIFY: walls, tank traps, minefields (hidden traps), gunner nests, SAM sites, bunkers, radar (shared/fortify.js).
const test = require('node:test'), assert = require('node:assert');
const WF = require('../shared/warfront');
const R = WF.R, FX = R.FX;
const AI = require('../shared/ai');
const { validateOrders } = require('../shared/orders');
const { dist } = require('../shared/hex');

function fresh(seed = 5, size = 24) { const m = WF.newWarfront({ seed, size, buildTurns: 2 }); return m; }
// Two adjacent empty plains/forest tiles a -> b on blue's half, both blue-owned, away from datacenters.
function lane(m) {
  const { map, st } = m;
  for (let t = 0; t < map.W * map.H; t++) {
    if (R.halfOf(map, t) !== 'blue' || st.owner[t] !== 2 || !'pf'.includes(map.terrain[t]) || map._prep.dcAt.has(t) || R.groundAt(st, t)) continue;
    for (const v of map._prep.nb[t]) if (R.halfOf(map, v) === 'blue' && st.owner[v] === 2 && 'pf'.includes(map.terrain[v]) && !map._prep.dcAt.has(v) && !R.groundAt(st, v)) return [t, v];
  }
  throw new Error('no lane');
}
const empty = () => ({ moves: [], cyber: [], strikes: [], builds: [] });

test('flag: on by default for new matches, off with fortify:false; orders validated against it', () => {
  const m = fresh(); assert.strictEqual(m.st.fortify, true); assert.deepStrictEqual(m.st.forts, []);
  const t = lane(m)[0];
  assert.deepStrictEqual(validateOrders({ builds: [{ fort: 'wall', t }] }, m.st, m.map, 'blue').orders.builds, [{ fort: 'wall', t }]);
  assert.ok(validateOrders({ builds: [{ fort: 'moat', t }] }, m.st, m.map, 'blue').errors.length);
  assert.ok(validateOrders({ builds: [{ fort: 'wall', t }] }, m.st, m.map, 'red').errors.length, 'not on enemy territory');
  delete m.st.fortify; // a match created before the flag
  assert.ok(validateOrders({ builds: [{ fort: 'wall', t }] }, m.st, m.map, 'blue').errors.length);
  const f = R.frame(m.st, m.map); assert.ok(!('forts' in f));
});

test('placement: own half only, costs credits, build time, per-turn cap', () => {
  const m = fresh(); const { st, map } = m;
  const [a] = lane(m); const c0 = st.sides.blue.credits;
  const red = []; for (let t = 0; t < map.W * map.H && red.length < 1; t++) if (R.halfOf(map, t) === 'red' && st.owner[t] === 1 && map.terrain[t] === 'p' && !map._prep.dcAt.has(t)) red.push(t);
  assert.ok(FX.canPlace(st, map, 'blue', 'wall', red[0], { halfOf: R.halfOf, groundAt: R.groundAt }), 'cannot build on the other half');
  const own = []; for (let t = 0; t < map.W * map.H && own.length < 6; t++) if (!FX.canPlace(st, map, 'blue', 'tanktrap', t, { halfOf: R.halfOf, groundAt: R.groundAt })) own.push(t);
  R.resolveTurn(st, map, { red: empty(), blue: { ...empty(), builds: own.map((t) => ({ fort: 'tanktrap', t })).concat([{ fort: 'sam', t: a }]) } });
  assert.strictEqual(st.forts.length, FX.LIMITS.perTurn, 'at most ' + FX.LIMITS.perTurn + ' new structures per turn');
  assert.ok(st.forts.every((f) => R.halfOf(map, f.t) === 'blue'));
  const twin = fresh(); R.resolveTurn(twin.st, twin.map, { red: empty(), blue: empty() });
  assert.ok(Math.abs(twin.st.sides.blue.credits - st.sides.blue.credits - FX.LIMITS.perTurn * FX.KINDS.tanktrap.cost - FX.LIMITS.perTurn * 0) < 1.01, 'paid for the structures (upkeep rounding aside)');
  const m2 = fresh(); const [s] = lane(m2);
  R.resolveTurn(m2.st, m2.map, { red: empty(), blue: { ...empty(), builds: [{ fort: 'sam', t: s }] } });
  const sam = m2.st.forts[0]; assert.strictEqual(sam.k, 'sam'); assert.ok(sam.left > 0 || sam.hp === FX.KINDS.sam.hp);
  R.resolveTurn(m2.st, m2.map, { red: empty(), blue: empty() }); R.resolveTurn(m2.st, m2.map, { red: empty(), blue: empty() });
  assert.strictEqual(m2.st.forts[0].left, 0); assert.strictEqual(m2.st.forts[0].hp, FX.KINDS.sam.hp);
});

function raider(m, a) { // a red infantry unit standing on blue's half (wall already down)
  WF.openWall(m); const u = m.st.units.find((x) => x.side === 'red' && R.spec(m.st, x).ground && R.spec(m.st, x).kmPerDay > 0);
  u.t = a; return u;
}
test('walls block enemy ground units until breached', () => {
  const m = fresh(); const [a, b] = lane(m);
  R.resolveTurn(m.st, m.map, { red: empty(), blue: { ...empty(), builds: [{ fort: 'wall', t: b }] } });
  const u = raider(m, a); const w = m.st.forts[0]; assert.strictEqual(w.k, 'wall');
  R.resolveTurn(m.st, m.map, { red: { ...empty(), moves: [{ id: u.id, to: b }] }, blue: empty() });
  assert.strictEqual(u.t, a, 'stopped at the wall'); assert.ok(m.st.events.some((e) => e.k === 'breach'));
  const wall = m.st.forts.find((f) => f.id === w.id); assert.ok(!wall || wall.hp < FX.KINDS.wall.hp, 'the wall took damage');
});

test('minefields are hidden from the enemy until triggered, then damage and stop the unit', () => {
  const m = fresh(); const [a, b] = lane(m);
  R.resolveTurn(m.st, m.map, { red: empty(), blue: { ...empty(), builds: [{ fort: 'mines', t: b }] } });
  const mine = m.st.forts[0]; mine.left = 0;
  const u = raider(m, a); const hp0 = u.hp;
  const seen = R.sideView(m.st, m.map, 'red'); assert.ok(seen.visible[b], 'red can see the tile'); assert.ok(!seen.forts.some((f) => f.t === b), '...but not the mines');
  assert.ok(R.sideView(m.st, m.map, 'blue').forts.some((f) => f.t === b), 'blue knows its own mines');
  R.resolveTurn(m.st, m.map, { red: { ...empty(), moves: [{ id: u.id, to: b }] }, blue: empty() });
  assert.ok(m.st.events.some((e) => e.k === 'trap' && e.first));
  const now = m.st.units.find((x) => x.id === u.id); assert.ok(!now || now.hp < hp0, 'damaged');
  const f = m.st.forts.find((x) => x.id === mine.id); if (f && now) assert.ok(R.sideView(m.st, m.map, 'red').forts.some((x) => x.id === mine.id), 'revealed once triggered');
});

test('SAM sites intercept missiles (deterministic per seed)', () => {
  const run = () => {
    const m = fresh(9); const { st, map } = m;
    const dc = map.dcs.findIndex((d, i) => st.dcs[i].owner === 2);
    const near = []; for (const v of map._prep.nb[map.dcs[dc].t]) if (!FX.canPlace(st, map, 'blue', 'sam', v, { halfOf: R.halfOf, groundAt: R.groundAt })) near.push(v);
    R.resolveTurn(st, map, { red: empty(), blue: { ...empty(), builds: near.slice(0, 2).map((t) => ({ fort: 'sam', t })) } });
    for (const f of st.forts) { f.left = 0; f.hp = FX.KINDS.sam.hp; }
    WF.openWall(m); let n = 0;
    for (let k = 0; k < 12; k++) { st.sides.red.missiles = 1; R.resolveTurn(st, map, { red: { ...empty(), strikes: [{ t: map.dcs[dc].t }] }, blue: empty() }); n += st.events.filter((e) => e.k === 'intercept' && e.what === 'missile').length; }
    return { n, hash: WF.stateHash(m) };
  };
  const a = run(), b = run(); assert.ok(a.n >= 6, 'every missile into the umbrella draws an interception attempt'); assert.deepStrictEqual(a, b);
});

test('AI: both commanders fortify their own half on their own and the match stays deterministic', () => {
  const play = () => {
    const m = WF.newWarfront({ seed: 3, size: 30, buildTurns: 12 }); m.st.maxTurns = 400;
    const P = { red: WF.presetPlan('artillery-fortress', m, 'red'), blue: WF.presetPlan('artillery-fortress', m, 'blue') };
    let built = { red: 0, blue: 0 }, v = [];
    for (let k = 0; k < 40 && !m.st.winner; k++) { WF.step(m, { red: WF.aiOrders(m, 'red', { plan: P.red }), blue: WF.aiOrders(m, 'blue', { plan: P.blue }) }); for (const e of m.st.events) if (e.k === 'fort') built[e.side]++; v = v.concat(WF.checkInvariants(m)); }
    return { built, v, hash: WF.stateHash(m) };
  };
  const a = play(), b = play();
  assert.ok(a.built.red > 0 && a.built.blue > 0, JSON.stringify(a.built)); assert.deepStrictEqual(a.v, []); assert.deepStrictEqual(a, b);
});

test('LLM hint may suggest a defensive layout; junk is dropped', () => {
  const L = require('../shared/llm'); const map = { dcs: [1, 2] };
  assert.deepStrictEqual(L.validate({ defense: { posture: 'dig', focus: 'air', layout: 'ring' } }, map).defense, { posture: 'dig', focus: 'air', layout: 'ring' });
  assert.strictEqual(L.validate({ defense: { posture: 'nuke' } }, map), null);
  const m = WF.newWarfront({ seed: 4, size: 24, buildTurns: 2 });
  const d = AI.decide(R.sideView(m.st, m.map, 'red'), m.map, { depth: 1, hint: { defense: { posture: 'dig', focus: 'air' } }, strategy: WF.presetPlan('combined-arms', m, 'red') });
  assert.ok(d.orders.builds.some((b) => b.fort), 'build phase with a dig-in hint lays structures');
});

test('viewer: structures in the action log and tooltips; unrevealed traps only in their owner\'s view', () => {
  global.window = global; require('../viewer/public/forts.js'); require('../viewer/public/units.js'); const I = require('../viewer/public/interact.js');
  const m = fresh(); const [a, b] = lane(m);
  const frames = [R.frame(m.st, m.map)];
  R.resolveTurn(m.st, m.map, { red: empty(), blue: { ...empty(), builds: [{ fort: 'mines', t: b }, { fort: 'gunnest', t: a }] } }); frames.push(R.frame(m.st, m.map));
  const rep = { map: m.map, frames, meta: {} };
  const es = I.actionsFor(rep, 1).filter((e) => e.type === 'fort' && / starts /.test(e.text)); assert.strictEqual(es.length, 2);
  const mineE = es.find((e) => e.fort === 'mines'); assert.strictEqual(mineE.secret, 'blue');
  assert.ok(!I.passes(mineE, { side: 'all', types: {}, trapView: 'hidden' }) && I.passes(mineE, { side: 'all', types: {}, trapView: 'blue' }));
  assert.ok(!I.describeTile(rep, 1, b, { trapView: 'hidden' }).items.some((i) => i.kind === 'fort'));
  assert.ok(!I.describeTile(rep, 1, b, { trapView: 'red' }).items.some((i) => i.kind === 'fort'));
  const tip = I.describeTile(rep, 1, b, { trapView: 'blue' }).items.find((i) => i.kind === 'fort'); assert.ok(tip && tip.rows.some((r) => r[0] === 'Trap'));
  const nest = I.describeTile(rep, 1, a, {}).items.find((i) => i.kind === 'fort'); assert.ok(nest && nest.rows.some((r) => r[0] === 'Attack'));
});
