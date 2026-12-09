'use strict';
const test = require('node:test'), assert = require('node:assert');
const OM = require('../shared/overmind');
const { runWarfront } = require('../observer/sim');
const { summarizeReplay, get } = require('../observer/feed');
const { StrategyDB } = require('../observer/strategydb');
const EV = require('../observer/evolve');
const AN = require('../observer/analyst');
const { OrderSources } = require('../shared/ordersrc');

test('genomes are clamped into the legal space', () => {
  const g = OM.sanitizeGenome({ plan: { mix: { armor: 99, nonsense: 3 }, dcs: 50, factories: -4, posture: 'teleport' }, doc: { offense: 9 }, adapt: 7 });
  assert.equal(g.plan.mix.armor, 5); assert.ok(!g.plan.mix.nonsense); assert.equal(g.plan.dcs, 8); assert.equal(g.plan.factories, 0);
  assert.equal(g.plan.posture, 'forward'); assert.equal(g.doc.offense, 0.95); assert.equal(g.adapt, 1);
  const r = EV.rngFrom(3); for (let i = 0; i < 50; i++) { const m = EV.mutate(g, r); assert.deepEqual(OM.sanitizeGenome(m), m); }
});
test('normal-mode overmind plays a fair warfront match to elimination, no unbound designs', () => {
  const r = runWarfront({ seed: 5, size: 30, buildTurns: 12, red: { kind: 'overmind', genome: OM.baseGenome() }, blue: { kind: 'arena', doctrine: 'cyber' } });
  assert.ok(['red', 'blue'].includes(r.winner)); assert.ok(r.opening.red.units > 0);
  assert.ok(!Object.keys(r.opening.red.mix).some((k) => k.startsWith('x')), 'no unbound designs in normal mode');
});
test('unbound designs exist only when the boss runner grants them', () => {
  const r = runWarfront({ seed: 5, size: 30, buildTurns: 12, unbound: 'red', red: { kind: 'overmind', genome: OM.baseGenome(), unbound: true }, blue: { kind: 'arena', doctrine: 'cyber' } });
  assert.ok(Object.keys(r.opening.red.mix).some((k) => k.startsWith('x')));
  assert.ok(!Object.keys(r.opening.blue.mix).some((k) => k.startsWith('x')));
});
test('engine order source "overmind" is normal mode only', async () => {
  const R = require('../shared/rules'), { generateMap } = require('../shared/gen');
  const map = generateMap({ kind: 'warfront', size: 30, seed: 2 }), st = R.newGame(map, { seed: 2 });
  const src = new OrderSources({ sources: { red: 'overmind', blue: 'ai' } });
  const got = await src.get('red', st, map, 'm1', () => ({}));
  assert.equal(got.from, 'overmind'); assert.equal(src.overmind.red.c.unbound, false);
});
test('feed is GET-only on an allowlist', async () => {
  await assert.rejects(get('http://127.0.0.1:9', '/api/orders'), /allowlist/);
  await assert.rejects(get('http://127.0.0.1:9', '/ws'), /allowlist/);
  assert.equal(AN.localOnly('http://127.0.0.1:11434'), true); assert.equal(AN.localOnly('https://api.example.com'), false);
});
test('live replay summary and strategy db counters', () => {
  const map = { kind: 'warfront', W: 10, H: 4, wall: { q0: 4, q1: 5 }, dcs: [{ t: 1 }, { t: 8 }] };
  const fr = (wall) => ({ turn: 7, wall, units: [[1, 1, 'armor', 2, 5, 'armor'], [2, 2, 'ifv', 7, 5, 'ifv'], [3, 1, 'armor', 3, 5, 'jet']], dcs: [[1], [2]] });
  const rec = summarizeReplay({ meta: { winner: 'red', red: 'cyber', blue: 'balanced', seed: 1 }, map, frames: [fr(1), fr(0)] }, 'f.json');
  assert.equal(rec.buildTurns, 7); assert.equal(rec.sides.red.opening.mix.armor, 1); assert.equal(rec.sides.red.opening.dcs, 1);
  const os = require('os'), path = require('path'), fs = require('fs'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omdb'));
  const db = new StrategyDB(dir); for (let i = 0; i < 9; i++) db.add(JSON.parse(JSON.stringify(rec)));
  assert.equal(db.a.live.n, 9); assert.ok(Object.keys(db.counters()).length >= 1); db.save();
});
