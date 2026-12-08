'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../shared/rules');
const { generateMap, prepareMap } = require('../shared/gen');
const { neighbors } = require('../shared/hex');

function lineMap() { // a straight east-west plains corridor of land, 21 wide
  const W = 21, H = 3; const terrain = [], region = [];
  for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) { terrain.push(r === 1 ? 'p' : '.'); region.push(r === 1 ? 0 : -1); }
  return prepareMap({ kind: 'test', W, H, seed: 1, terrain: terrain.join(''), region, regionNames: ['Lane'], dcs: [{ name: 'R', t: W + 0, home: 'red' }, { name: 'B', t: W + 20, home: 'blue' }], landCount: W, homeRegions: { red: [], blue: [] } });
}
test('engine: a unit keeps fractional progress and it carries into the next turn', () => {
  const map = lineMap(); const st = R.newGame(map, { seed: 1 });
  st.units = [{ id: 99, side: 'blue', type: 'inf', t: map.W + 20, hp: 10 }]; const u = { id: 1, side: 'red', type: 'inf', t: map.W + 1, hp: 10 }; st.units.push(u);
  const goal = map.W + 17;
  const seen = [];
  for (let i = 0; i < 4; i++) { R.resolveTurn(st, map, { red: { moves: [{ id: 1, to: goal }] } }); const uu = st.units.find((x) => x.id === 1); seen.push([uu.t % map.W, +(uu.progress || 0).toFixed(3)]); if (st.winner) break; }
  const cols = seen.map((x) => x[0]);
  for (let i = 1; i < cols.length; i++) assert.ok(cols[i] >= cols[i - 1]);
  assert.ok(seen.some((x) => x[1] > 0), 'some fractional progress recorded: ' + JSON.stringify(seen));
});
