'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const F = require('../shared/rangefeed');
const { runMatch } = require('../shared/match');

const VALID = new Set(['node', 'link', 'scan', 'attack', 'capture']);
test('engine emits New Bot 14 schema events', () => {
  const r = runMatch({ seed: 2, maxTurns: 15 });
  const ev = F.framesToRange(r.map, r.frames);
  assert.ok(ev.length > 10);
  for (const e of ev) { assert.ok(VALID.has(e.type)); assert.equal(typeof e.t, 'number'); assert.ok(e.id); }
  assert.ok(ev.some((e) => e.type === 'node' && Array.isArray(e.shieldState)));
  for (const e of ev.filter((e) => e.type === 'link')) { assert.equal(e.enc, 'bb84'); if (e.err >= 0.11) assert.equal(e.state, 'aborted'); }
});
test('research-team and Bloch sample feeds follow the schema', () => {
  for (const f of ['data/sample-range-events.jsonl', 'data/bloch/bb84_lane_events.jsonl']) {
    const lines = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').filter(Boolean);
    assert.ok(lines.length > 5, f);
    for (const l of lines) { const e = JSON.parse(l); assert.ok(VALID.has(e.type), `${f}: ${e.type}`); }
  }
});
test('viewer range adapter replays the Bloch feed (links snap, captures flip)', () => {
  global.window = global;
  require('../viewer/public/render.js'); require('../viewer/public/range.js');
  const text = fs.readFileSync(path.join(__dirname, '..', 'data/bloch/bb84_lane_events.jsonl'), 'utf8');
  const scene = global.CWRange.build(global.CWRange.parse(text));
  assert.ok(scene.steps.length > 3);
  const anySnap = scene.steps.some((s) => s.fx.some((x) => x.k === 'snap'));
  assert.ok(anySnap, 'lane-13 should abort and snap');
  const last = scene.steps.at(-1);
  assert.ok(Object.values(last.nodes).some((n) => n.team === 'red'));
});
