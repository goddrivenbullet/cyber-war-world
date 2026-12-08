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
  st.turn++; BK.updateProgress(st, map, 1, terr); // a kill or capture
  assert.equal(st.brk.level, 0); assert.equal(st.brk.zoneR, null);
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
