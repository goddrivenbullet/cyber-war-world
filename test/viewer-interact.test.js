'use strict';
// Viewer interaction logic: action log derivation, tooltips, hex picking, filters. No DOM or canvas needed.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
global.window = global;
require('../viewer/public/units.js'); require('../viewer/public/render.js'); const I = require('../viewer/public/interact.js');
const R = global.CWRender;
const rep = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs/matches/rec-us40-seed4.json'), 'utf8'));

test('action log covers moves, attacks, cyber, captures, builds and R&D with highlight data', () => {
  const seen = {};
  for (let k = 0; k < rep.frames.length; k++) for (const e of I.actionsFor(rep, k)) { seen[e.type] = (seen[e.type] || 0) + 1; assert.ok(typeof e.text === 'string' && e.text.length > 3); assert.ok(Array.isArray(e.tiles)); }
  for (const t of ['move', 'attack', 'cyber', 'capture', 'build', 'rd']) assert.ok(seen[t] > 0, 'has ' + t);
  const mv = I.actionsFor(rep, 20).find((e) => e.type === 'move');
  assert.ok(mv && mv.arrow && mv.tiles.length === 2 && mv.ids.length === 1, 'moves carry tiles, an arrow and the unit id');
});
test('filters by side and type', () => {
  const all = I.actionsFor(rep, 60);
  const red = all.filter((e) => I.passes(e, { side: 'red', types: {} }));
  assert.ok(red.length && red.every((e) => e.side === 'red'));
  const onlyAtk = all.filter((e) => I.passes(e, { side: 'all', types: { move: false, build: false, cyber: false, capture: false, rd: false, other: false } }));
  assert.ok(onlyAtk.length && onlyAtk.every((e) => e.type === 'attack'));
});
test('tooltip describes a unit stack and a datacenter with design stats', () => {
  const f = rep.frames[60]; const u = f.units[0];
  const d = I.describeTile(rep, 60, u[3]);
  assert.ok(d && d.items.length >= 1 && d.hex.coord.includes(','));
  const unit = d.items.find((i) => i.kind === 'unit'); const keys = unit.rows.map((r) => r[0]);
  for (const k of ['HP', 'Attack', 'Range', 'Speed', 'Supply (est.)', 'Order (inferred)']) assert.ok(keys.includes(k), k);
  const dc = rep.map.dcs.findIndex((x, i) => f.dcs[i]); assert.ok(I.describeTile(rep, 60, rep.map.dcs[dc].t).items.some((i) => i.kind === 'dc'));
});
test('AI-invented designs show up with their own stats', () => {
  const r2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs/matches/rec-fractal60-seed11.json'), 'utf8'));
  let found = false;
  for (let k = 0; k < r2.frames.length && !found; k++) for (const a of r2.frames[k].units) if (/^x\d+$/.test(a[5])) { const sp = I.specOf(r2, { id: a[0], side: a[1], type: a[2], d: a[5] }); assert.ok(sp.custom && sp.name && sp.atk > 0); found = true; break; }
  assert.ok(found);
});
test('hex picking maps a tile centre back to the same tile, at any zoom', () => {
  const map = rep.map, rect = { x: 8, y: 8, w: 900, h: 600 }, L = R.layout(map, rect);
  for (const t of [0, 5, 123, Math.floor(map.W * map.H / 2), map.W * map.H - 1]) { const [x, y] = R.tileXY(map, L, t); assert.strictEqual(R.pick(map, L, x, y), t); assert.strictEqual(R.pick(map, L, x + L.unit * 0.2, y + L.unit * 0.1), t); }
  assert.strictEqual(R.pick(map, L, -50, -50), -1);
});
test('viewer sources never write data-derived text with innerHTML', () => {
  for (const f of ['app.js', 'interact.js']) { const s = fs.readFileSync(path.join(__dirname, '..', 'viewer/public', f), 'utf8'); assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(s), f + ' must not use innerHTML'); }
  const html = fs.readFileSync(path.join(__dirname, '..', 'viewer/public/index.html'), 'utf8'); assert.ok(!/type="file"/.test(html), 'no file-open input');
});
