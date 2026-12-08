'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const Mem = require('../shared/memory');
const AI = require('../shared/ai');
const R = require('../shared/rules');
const { generateMap, prepareMap } = require('../shared/gen');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cww-mem-'));
test('memory: losses to hacks harden defence, losses to armies add armor and land focus', () => {
  const a = Mem.update(Mem.blank('red'), { doctrine: 'cyber', outcome: 'loss', lost: { hack: 5, seize: 1 }, turns: 50, reason: 'elimination' });
  assert.ok(a.byDoctrine.cyber.weights.upgrades > 0 && a.byDoctrine.cyber.weights.offense < 0);
  const b = Mem.update(Mem.blank('blue'), { doctrine: 'ground', outcome: 'loss', lost: { hack: 0, seize: 6 }, turns: 50 });
  assert.ok(b.byDoctrine.ground.weights.armorShift > 0 && b.byDoctrine.ground.weights.wTerr > 0);
});
test('memory: weights stay inside hard bounds after 500 losses', () => {
  const m = Mem.blank('red');
  for (let i = 0; i < 500; i++) Mem.update(m, { doctrine: 'balanced', outcome: 'loss', lost: { hack: i % 3 ? 4 : 0, seize: i % 3 ? 0 : 4 }, turns: 40 });
  for (const [k, v] of Object.entries(m.byDoctrine.balanced.weights)) assert.ok(Math.abs(v) <= Mem.BOUNDS[k] + 1e-9, k);
  assert.equal(m.matches, 500); assert.ok(m.lessons.length <= 5);
});
test('memory: file round trip via MEMORY_DIR, corrupt files reset, junk is sanitised', () => {
  const d = tmp(); process.env.MEMORY_DIR = d;
  try {
    const m = Mem.load('red'); Mem.update(m, { doctrine: 'cyber', outcome: 'win', turns: 30, reason: 'elimination' }); Mem.save(m);
    assert.equal(Mem.load('red').wins, 1); assert.ok(fs.existsSync(path.join(d, 'red.json')));
    fs.writeFileSync(path.join(d, 'blue.json'), '{not json'); assert.equal(Mem.load('blue').matches, 0);
    const bad = Mem.sanitize({ matches: 'x', byDoctrine: { cyber: { weights: { offense: 99, evil: 1 } } }, lessons: [1, 2] }, 'red');
    assert.equal(bad.byDoctrine.cyber.weights.offense, Mem.BOUNDS.offense); assert.equal(bad.byDoctrine.cyber.weights.evil, undefined);
  } finally { delete process.env.MEMORY_DIR; }
});
test('memory: recordMatch updates both sides; summary is short for a 7b prompt', () => {
  const d = tmp(); const map = generateMap({ size: 40, seed: 1 }); const st = R.newGame(map, { seed: 1 });
  st.winner = 'red'; st.reason = 'elimination'; st.turn = 44; st.lost.blue.hack = 7;
  const out = Mem.recordMatch(st, { red: 'cyber', blue: 'ground' }, d);
  assert.equal(out.red.wins, 1); assert.equal(out.blue.losses, 1);
  assert.ok(out.blue.byDoctrine.ground.weights.upgrades > 0);
  assert.ok(Mem.summary(out.blue, 'ground').length <= 220);
});
test('memory weights change the heuristic deterministically and are bounded by the doctrine band', () => {
  const map = prepareMap(generateMap({ size: 40, seed: 2 })); const v = R.sideView(R.newGame(map, { seed: 2 }), map, 'red');
  const mem = { weights: { offense: 5, upgrades: -5, armorShift: 5, wDc: 5 } };
  const a = AI.decide(v, map, { doctrine: 'balanced', memory: mem }), b = AI.decide(v, map, { doctrine: 'balanced', memory: mem });
  assert.deepEqual(a.orders, b.orders);
  assert.equal(a.doctrine, 'balanced');
});
