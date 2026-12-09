'use strict';
// Data-driven scenarios (scenarios/*.json, chosen with SCENARIO=<file>). See scenarios/SCHEMA.md.
const fs = require('fs'), path = require('path');
const { generateMap, prepareMap } = require('./gen');
const R = require('./rules');

const ROOT = path.join(__dirname, '..');
function resolveScenarioPath(p) { return path.isAbsolute(p) ? p : fs.existsSync(path.join(ROOT, p)) ? path.join(ROOT, p) : path.join(ROOT, 'scenarios', p); }

function validateScenario(sc) {
  const errors = [];
  if (!sc || typeof sc !== 'object') return ['scenario must be a JSON object'];
  if (!sc.id || typeof sc.id !== 'string') errors.push('id (string) required');
  const m = sc.map || {};
  if (!['us', 'fractal', 'grid'].includes(m.kind)) errors.push('map.kind must be us | fractal | grid');
  if (m.kind === 'grid') {
    if (!Array.isArray(m.terrain) || !m.terrain.length) errors.push('grid map needs terrain rows');
    else { const w = m.terrain[0].length; if (!m.terrain.every((r) => typeof r === 'string' && r.length === w)) errors.push('terrain rows must be equal-length strings'); if (!m.terrain.every((r) => /^[.pfmdu]+$/.test(r))) errors.push('terrain chars must be . p f m d u'); }
  }
  for (const s of ['red', 'blue']) {
    const f = sc.forces && sc.forces[s];
    if (f != null && !Array.isArray(f)) errors.push(`forces.${s} must be an array`);
    for (const u of f || []) { if (!R.UNIT[u.type]) errors.push(`forces.${s}: unknown starting design ${u.type} (inf | armor | drone)`); if (!Number.isInteger(u.t) || u.t < 0) errors.push(`forces.${s}: bad tile`); }
  }
  for (const o of sc.objectives || []) if (!['hold', 'destroy'].includes(o.type)) errors.push(`objective type must be hold | destroy`);
  for (const v of sc.victory || []) if (!['elimination', 'hold_by_turn', 'destroy_target'].includes(v.type)) errors.push(`victory type ${v.type} unknown`);
  if (sc.turnLimit != null && !(Number.isInteger(sc.turnLimit) && sc.turnLimit > 0)) errors.push('turnLimit must be a positive integer (anti-loop ceiling only)');
  return errors;
}

function loadScenario(p) {
  let file = resolveScenarioPath(p);
  if (!fs.existsSync(file) && fs.existsSync(file + '.json')) file += '.json';
  const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = validateScenario(sc);
  if (errors.length) throw new Error(`invalid scenario ${p}: ${errors.join('; ')}`);
  return sc;
}

function buildMap(sc) {
  const m = sc.map;
  if (m.kind !== 'grid') return generateMap({ kind: m.kind, size: m.size, seed: m.seed ?? sc.seed ?? 1, dcCount: m.dcCount, landRatio: m.landRatio, roughness: m.roughness, zetaOffset: m.zetaOffset });
  const H = m.terrain.length, W = m.terrain[0].length;
  const terrain = m.terrain.join('');
  const region = [...terrain].map((c) => (c === '.' ? -1 : 0));
  const dcs = (m.datacenters || []).map((d) => ({ name: d.name, t: d.t, home: d.owner || null }));
  const names = m.regionNames || ['Area'];
  return prepareMap({ kind: 'grid', W, H, seed: m.seed ?? 1, terrain, region, regionNames: names, dcs, landCount: [...terrain].filter((c) => c !== '.').length, homeRegions: { red: [], blue: [] } });
}

// Create the initial state: generator/grid map, then scenario force placements replace the default roster.
function newScenarioGame(sc) {
  const map = buildMap(sc);
  if (sc.forces && map.dcs.length && !map.dcs.some((d) => d.home)) { // newGame needs a home datacenter per side
    const byX = map.dcs.map((d, i) => i).sort((a, b) => (map.dcs[a].t % map.W) - (map.dcs[b].t % map.W));
    map.dcs[byX[0]].home = 'red'; map.dcs[byX[byX.length - 1]].home = 'blue';
  }
  const st = R.newGame(map, { seed: sc.seed ?? 1, maxTurns: sc.turnLimit || R.RULES.maxTurns });
  if (sc.forces) {
    st.units = [];
    for (const s of ['red', 'blue']) for (const u of (sc.forces[s] || [])) {
      if (map.terrain[u.t] === '.') continue;
      const unit = { id: st.nextId++, side: s, type: R.UNIT[u.type].role, d: u.type, t: u.t, hp: u.hp ?? R.UNIT[u.type].hp };
      st.units.push(unit);
    }
    if (sc.startOwner) for (const [t, side] of Object.entries(sc.startOwner)) st.owner[+t] = side === 'red' ? 1 : side === 'blue' ? 2 : 0;
  }
  if (sc.datacenterOwners) for (const [i, side] of Object.entries(sc.datacenterOwners)) if (st.dcs[+i]) st.dcs[+i].owner = side === 'red' ? 1 : side === 'blue' ? 2 : 0;
  st.scenario = { id: sc.id, victory: sc.victory || [{ type: 'elimination' }], objectives: sc.objectives || [], notes: sc.notes || null, historicalOutcome: sc.historicalOutcome || null,
    initialDcOwner: st.dcs.map((d) => d.owner) };
  return { map, state: st };
}

// Extra victory conditions layered on elimination (default). Returns { winner, reason } or null.
// hold_by_turn: `side` wins the first turn (turn <= N) on which it owns all listed tiles.
// destroy_target: `side` wins once the target datacenter (`dc` index) changes hands from whoever held it at the start.
function checkScenarioVictory(st, map) {
  const sc = st.scenario; if (!sc) return null;
  const sideId = { red: 1, blue: 2 };
  for (const v of sc.victory) {
    if (!sideId[v.side]) continue;
    if (v.type === 'hold_by_turn') {
      if (st.turn > (v.turn ?? st.maxTurns)) continue;
      const tiles = v.tiles || (v.dc != null && map.dcs[v.dc] ? [map.dcs[v.dc].t] : []);
      if (tiles.length && tiles.every((t) => st.owner[t] === sideId[v.side])) return { winner: v.side, reason: `hold by turn ${v.turn}` };
    } else if (v.type === 'destroy_target') {
      const dc = st.dcs[v.dc]; if (!dc) continue;
      const start = (sc.initialDcOwner || [])[v.dc];
      if (start !== undefined && dc.owner !== start) return { winner: v.side, reason: 'target destroyed' };
    }
  }
  return null;
}
module.exports = { loadScenario, validateScenario, buildMap, newScenarioGame, checkScenarioVictory, resolveScenarioPath };
