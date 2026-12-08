'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const B = require('../shared/mapbuilder');
const { generateMap } = require('../shared/gen');

test('map builder: doctrine tastes differ and stay inside safe bounds', () => {
  const c = B.chooseParams({ doctrine: 'cyber', index: 1 }), g = B.chooseParams({ doctrine: 'ground', index: 1 });
  assert.ok(c.dcCount > g.dcCount, 'cyber builds datacenter-dense maps'); assert.ok(g.roughness > c.roughness, 'ground builds rugged maps');
  for (const p of [c, g]) for (const k of Object.keys(B.BOUNDS)) assert.ok(p[k] >= B.BOUNDS[k][0] && p[k] <= B.BOUNDS[k][1], k);
  assert.equal(c.dcCount % 2, 1);
});
test('map builder: deterministic; LLM suggestion is clamped and only blended halfway', () => {
  const a = B.chooseParams({ doctrine: 'balanced', prev: { seed: 5 }, index: 3 }), b = B.chooseParams({ doctrine: 'balanced', prev: { seed: 5 }, index: 3 });
  assert.deepEqual(a, b);
  const wild = B.chooseParams({ doctrine: 'balanced', prev: { seed: 5 }, index: 3, llm: { size: 100000, landRatio: -5, dcCount: 9999, roughness: 50, zetaOffset: -3, evil: 1 } });
  for (const k of Object.keys(B.BOUNDS)) assert.ok(wild[k] >= B.BOUNDS[k][0] && wild[k] <= B.BOUNDS[k][1], k);
  assert.ok(wild.size < B.BOUNDS.size[1] && wild.size > a.size - 1); assert.equal(wild.evil, undefined);
  assert.equal(B.validate('nope'), null);
});
test('map builder: winner builds, alternate on draw', () => {
  assert.equal(B.pickBuilder('blue', 'blue'), 'blue'); assert.equal(B.pickBuilder('red', null), 'red');
  assert.equal(B.pickBuilder('draw', 'red'), 'blue'); assert.equal(B.pickBuilder('draw', 'blue'), 'red'); assert.equal(B.pickBuilder('draw', null), 'red');
});
test('generator is deterministic from builder params and responds to them', () => {
  const p = B.chooseParams({ doctrine: 'ground', index: 2 });
  const a = generateMap({ kind: 'fractal', ...p }), b = generateMap({ kind: 'fractal', ...p });
  assert.deepEqual(a, b); assert.equal(a.dcs.length, p.dcCount);
  const wet = generateMap({ kind: 'fractal', ...p, landRatio: 0.38 }), dry = generateMap({ kind: 'fractal', ...p, landRatio: 0.72 });
  assert.ok(dry.landCount > wet.landCount);
  const rough = generateMap({ kind: 'fractal', size: 48, seed: 9, roughness: 1.6 }), flat = generateMap({ kind: 'fractal', size: 48, seed: 9, roughness: 0.3 });
  const mt = (m) => [...m.terrain].filter((c) => c === 'm').length; assert.ok(mt(rough) > mt(flat));
  const z0 = generateMap({ kind: 'fractal', size: 48, seed: 9, zetaOffset: 0 }), z1 = generateMap({ kind: 'fractal', size: 48, seed: 9, zetaOffset: 400 });
  assert.notEqual(z0.terrain, z1.terrain);
  assert.equal(generateMap({ kind: 'fractal', size: 40, seed: 7, landRatio: 9 }).params.landRatio, 0.75);
});
test('npm run loop: bounded by MAX_MATCHES, writes replay + range feed + memory, builds next map', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cww-loop-'));
  const r = cp.spawnSync('node', [path.join(__dirname, '..', 'tools', 'loop.js')], { env: { ...process.env, NODE_NO_WARNINGS: '1', MAX_MATCHES: '1', FIRST_MAP: 'us', MAX_TURNS: '25', LOOKAHEAD: '1', MEMORY_DIR: path.join(d, 'mem'), OUT_DIR: path.join(d, 'replays'), OLLAMA_URL: '', AI_MODEL: '' }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const files = fs.readdirSync(path.join(d, 'replays'));
  assert.ok(files.some((f) => f.endsWith('.json')) && files.some((f) => f.endsWith('.range.jsonl')));
  const rep = JSON.parse(fs.readFileSync(path.join(d, 'replays', files.find((f) => f.endsWith('.json'))), 'utf8'));
  assert.equal(rep.format, 'cyber-war-replay/1'); assert.ok(['draw', 'red', 'blue'].includes(rep.meta.winner));
  assert.ok(fs.existsSync(path.join(d, 'mem', 'red.json')) && fs.existsSync(path.join(d, 'mem', 'blue.json')));
  assert.match(r.stdout, /builds next/);
});
