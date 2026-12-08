'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { runMatch } = require('../shared/match');
test('AI vs AI match is deterministic for a seed', () => {
  const a = runMatch({ seed: 4 }), b = runMatch({ seed: 4 });
  assert.ok(a.winner); assert.equal(a.winner, b.winner); assert.equal(a.turns, b.turns);
  assert.deepEqual(a.frames.at(-1), b.frames.at(-1));
});
test('match on a big fractal map finishes', () => {
  const r = runMatch({ kind: 'fractal', size: 60, seed: 2, maxTurns: 40, record: false });
  assert.ok(['red', 'blue', 'draw'].includes(r.winner));
});
