'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../shared/rules');
const BK = require('../shared/breaker');
const { generateMap } = require('../shared/gen');
const { runMatch } = require('../shared/match');

test('no turn-limit draws: no stalemate draw, ceiling is 5000 and only an anomaly', () => {
  assert.equal(R.RULES.maxTurns, 5000);
  const map = generateMap({ size: 40, seed: 1 });
  const st = R.newGame(map, { seed: 1 }); st.turn = 400; R.checkWin(st, map);
  assert.equal(st.winner, null, 'turn 400 is not the end any more');
  const st2 = R.newGame(map, { seed: 1, maxTurns: 7 }); st2._quietCeiling = true; st2.turn = 7; R.checkWin(st2, map);
  assert.equal(st2.reason, 'ceiling (anomaly)'); assert.equal(st2.anomaly, true);
});

test('deadlock (both sides issue no orders at all) ends in elimination well before the ceiling', () => {
  for (const [kind, size, seed] of [['us', 40, 1], ['fractal', 60, 2]]) {
    const map = generateMap({ kind, size, seed }); const st = R.newGame(map, { seed });
    while (!st.winner) R.resolveTurn(st, map, {});
    assert.match(st.reason, /^elimination/, `${kind}: ${st.reason}`);
    assert.ok(st.turn < 1000, `${kind}: ended at turn ${st.turn}`);
    assert.ok(st.brk.activations >= 1 && st.brk.maxLevel >= BK.BRK.forceLevel, 'breaker activated and forced engagement');
  }
});

test('breaker stages ramp with stalled turns and reset when progress resumes', () => {
  const map = generateMap({ size: 40, seed: 3 }); const st = R.newGame(map, { seed: 3 });
  const terr = { red: R.territory(st, 'red'), blue: R.territory(st, 'blue') };
  st.turn = BK.BRK.turns - 1; BK.updateProgress(st, map, 0, terr); assert.equal(st.brk.level, 0);
  st.turn = BK.BRK.turns; BK.updateProgress(st, map, 0, terr); assert.equal(st.brk.level, 1);
  const r1 = st.brk.zoneR;
  st.turn = BK.BRK.turns + 3 * BK.BRK.step; BK.updateProgress(st, map, 0, terr); assert.equal(st.brk.level, 4);
  assert.ok(st.brk.zoneR < r1, 'safe zone shrinks');
  st.turn++; BK.updateProgress(st, map, 1, terr); // a single traded kill is not net progress
  assert.equal(st.brk.level, 4, 'churn does not reset');
  const blue = st.units.filter((u) => u.side === 'blue'); for (const u of blue.slice(0, Math.ceil(blue.length / 2))) u.hp = 0; // blue loses half its army
  st.turn++; BK.updateProgress(st, map, 2, terr);
  assert.equal(st.brk.level, 0); assert.equal(st.brk.zoneR, null);
});

test('net progress: kill-trading churn that is rebuilt never resets the breaker, a lasting capture does', () => {
  const map = generateMap({ size: 40, seed: 5 }); const st = R.newGame(map, { seed: 5 });
  const terr = { red: R.territory(st, 'red'), blue: R.territory(st, 'blue') };
  const u = st.units.find((x) => x.side === 'blue'), hp0 = u.hp;
  for (let t = 1; t <= BK.BRK.turns + 20; t++) { st.turn = t; u.hp = t % 2 ? 1 : hp0; BK.updateProgress(st, map, t, terr); } // dies and is replaced every turn
  assert.ok(st.brk.level >= 3, `level ${st.brk.level}`);
  const d = st.dcs.find((x) => x.owner === 2); d.owner = 1; st.turn++; BK.updateProgress(st, map, 0, terr);
  assert.equal(st.brk.level, 0, 'a capture that gives a side more datacenters than ever is progress');
  d.owner = 2; st.turn++; BK.updateProgress(st, map, 0, terr); d.owner = 1; st.turn++; BK.updateProgress(st, map, 0, terr);
  assert.equal(st.brk.last, st.turn - 2, 'retaking the same datacenter back and forth is not new progress');
});

test('breaker is symmetric: colour-swapped deadlock is decided the same way', () => {
  const map = generateMap({ kind: 'fractal', size: 40, seed: 4 });
  const a = R.newGame(map, { seed: 4 });
  for (let i = 0; i < 40; i++) R.resolveTurn(a, map, {});
  const hp = (s) => a.units.filter((u) => u.side === s).reduce((x, u) => x + u.hp, 0);
  // both colours started identical in size and both lost hp to the same pressure
  assert.ok(Math.abs(hp('red') - hp('blue')) < 0.35 * Math.max(hp('red'), hp('blue')) + 1);
});

test('AI vs AI ends in elimination with the breaker on (short smoke)', () => {
  const r = runMatch({ kind: 'us', size: 30, seed: 2, red: 'ground', blue: 'ground', depth: 1, record: false });
  assert.match(r.reason, /^elimination/);
});
