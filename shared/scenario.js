'use strict';
// Data-driven scenarios (scenarios/*.json, chosen with SCENARIO=<id|file>). See scenarios/SCHEMA.md.
// v2 (historical scenarios) is additive: hexKm/turnDays, regions, an ownership overlay, per-datacenter
// fortification, starting credits, history blurbs, 'hold_until' victories, colour swapping and the
// SCENARIO / SCENARIO_ROTATION environment helpers used by the live show.
const fs = require('fs'), path = require('path');
const { generateMap, prepareMap } = require('./gen');
const R = require('./rules');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'scenarios');
function resolveScenarioPath(p) { return path.isAbsolute(p) ? p : fs.existsSync(path.join(ROOT, p)) ? path.join(ROOT, p) : path.join(DIR, p); }
const SIDES = ['red', 'blue'], OTHER = { red: 'blue', blue: 'red' };
const tileOf = (m, e) => (e.at ? e.at[1] * m.terrain[0].length + e.at[0] : e.t);

function validateScenario(sc) {
  const errors = [];
  if (!sc || typeof sc !== 'object') return ['scenario must be a JSON object'];
  if (!sc.id || typeof sc.id !== 'string') errors.push('id (string) required');
  const m = sc.map || {};
  if (!['us', 'fractal', 'grid'].includes(m.kind)) errors.push('map.kind must be us | fractal | grid');
  let W = 0, H = 0;
  if (m.kind === 'grid') {
    if (!Array.isArray(m.terrain) || !m.terrain.length) errors.push('grid map needs terrain rows');
    else {
      W = m.terrain[0].length; H = m.terrain.length;
      if (!m.terrain.every((r) => typeof r === 'string' && r.length === W)) errors.push('terrain rows must be equal-length strings');
      if (!m.terrain.every((r) => /^[.pfmdu]+$/.test(r))) errors.push('terrain chars must be . p f m d u');
    }
    for (const k of ['ownership', 'regionGrid']) if (m[k] != null && (!Array.isArray(m[k]) || m[k].length !== H || !m[k].every((r) => typeof r === 'string' && r.length === W))) errors.push('map.' + k + ' must match the terrain grid size');
    if (m.ownership && !m.ownership.every((r) => /^[.rb]+$/.test(r))) errors.push('ownership chars must be . r b');
    if (m.hexKm != null && !(m.hexKm > 0)) errors.push('map.hexKm must be > 0');
    if (m.turnDays != null && !(m.turnDays > 0 && m.turnDays <= 7)) errors.push('map.turnDays must be in (0, 7]');
  }
  const inGrid = (e) => { if (!W) return Number.isInteger(tileOf(m, e)) && tileOf(m, e) >= 0; const t = tileOf(m, e); return Number.isInteger(t) && t >= 0 && t < W * H && m.terrain.join('')[t] !== '.'; };
  for (const d of m.datacenters || []) if (!inGrid(d)) errors.push('datacenter ' + d.name + ' is not on a land tile');
  const seen = new Set();
  for (const s of SIDES) {
    const f = sc.forces && sc.forces[s];
    if (f != null && !Array.isArray(f)) errors.push('forces.' + s + ' must be an array');
    for (const u of f || []) {
      if (!R.UNIT[u.type]) errors.push('forces.' + s + ': unknown starting design ' + u.type + ' (inf | armor | drone | ifv | spg | mlrs | heli | jet | ...)');
      if (!inGrid(u)) errors.push('forces.' + s + ': ' + (u.name || u.type) + ' is not on a land tile');
      else if (W) { const t = tileOf(m, u); if (R.UNIT[u.type] && R.UNIT[u.type].ground) { if (seen.has(t)) errors.push('forces.' + s + ': two ground units on tile ' + t); seen.add(t); } }
    }
  }
  for (const o of sc.objectives || []) if (!['hold', 'destroy', 'capture'].includes(o.type)) errors.push('objective type must be hold | destroy | capture');
  for (const v of sc.victory || []) if (!['elimination', 'hold_by_turn', 'hold_until', 'destroy_target'].includes(v.type)) errors.push('victory type ' + v.type + ' unknown');
  if (sc.turnLimit != null && !(Number.isInteger(sc.turnLimit) && sc.turnLimit > 0)) errors.push('turnLimit must be a positive integer (anti-loop ceiling only)');
  for (const k of ['weakerSide', 'historicalWinner']) if (sc[k] != null && !SIDES.includes(sc[k])) errors.push(k + ' must be red | blue');
  return errors;
}

function loadScenario(p) {
  let file = resolveScenarioPath(p);
  if (!fs.existsSync(file) && fs.existsSync(file + '.json')) file += '.json';
  const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = validateScenario(sc);
  if (errors.length) throw new Error('invalid scenario ' + p + ': ' + errors.join('; '));
  return sc;
}

function buildMap(sc) {
  const m = sc.map;
  if (m.kind !== 'grid') return generateMap({ kind: m.kind, size: m.size, seed: m.seed ?? sc.seed ?? 1, dcCount: m.dcCount, landRatio: m.landRatio, roughness: m.roughness, zetaOffset: m.zetaOffset });
  const H = m.terrain.length, W = m.terrain[0].length;
  const terrain = m.terrain.join('');
  let names = m.regionNames || ['Area'], region;
  if (m.regionGrid) { const flat = m.regionGrid.join(''); region = [...flat].map((c) => (c === '.' ? -1 : Math.min(names.length - 1, c.charCodeAt(0) - 97))); }
  else region = [...terrain].map((c) => (c === '.' ? -1 : 0));
  const dcs = (m.datacenters || []).map((d) => ({ name: d.name, t: tileOf(m, d), home: d.owner || null, ...(d.capital ? { capital: true } : {}) }));
  const map = prepareMap({ kind: 'grid', W, H, seed: m.seed ?? 1, terrain, region, regionNames: names, dcs, landCount: [...terrain].filter((c) => c !== '.').length, homeRegions: { red: [], blue: [] },
    ...(m.hexKm ? { hexKm: m.hexKm } : {}), ...(m.turnDays ? { turnDays: m.turnDays } : {}) });
  return map;
}

// Create the initial state: generator/grid map, then scenario force placements replace the default roster.
function newScenarioGame(sc) {
  const map = buildMap(sc);
  if (sc.forces && map.dcs.length && !map.dcs.some((d) => d.home)) { // newGame needs a home datacenter per side
    const byX = map.dcs.map((d, i) => i).sort((a, b) => (map.dcs[a].t % map.W) - (map.dcs[b].t % map.W));
    map.dcs[byX[0]].home = 'red'; map.dcs[byX[byX.length - 1]].home = 'blue';
  }
  const st = R.newGame(map, { seed: sc.seed ?? 1, maxTurns: sc.turnLimit || R.RULES.maxTurns, initFlip: !!sc.initFlip });
  if (sc.forces) {
    st.units = [];
    for (const s of SIDES) for (const u of (sc.forces[s] || [])) {
      const t = tileOf(sc.map, u);
      if (map.terrain[t] === '.') continue;
      const sp = R.UNIT[u.type];
      st.units.push({ id: st.nextId++, side: s, type: sp.role, d: u.type, t, hp: u.hp ?? sp.hp, ...(u.name ? { name: u.name } : {}) });
    }
  }
  if (sc.startOwner) for (const [t, side] of Object.entries(sc.startOwner)) st.owner[+t] = side === 'red' ? 1 : side === 'blue' ? 2 : 0;
  if (sc.map.ownership) { // painted starting territory (supply and income follow it)
    const flat = sc.map.ownership.join('');
    for (let t = 0; t < flat.length; t++) if (map.terrain[t] !== '.') st.owner[t] = flat[t] === 'r' ? 1 : flat[t] === 'b' ? 2 : 0;
  }
  if (sc.datacenterOwners) for (const [i, side] of Object.entries(sc.datacenterOwners)) if (st.dcs[+i]) st.dcs[+i].owner = side === 'red' ? 1 : side === 'blue' ? 2 : 0;
  (sc.map.datacenters || []).forEach((d, i) => { // fortification: firewall, intrusion detection
    const sd = st.dcs[i]; if (!sd) return;
    if (d.fw != null) { sd.fw = d.fw; sd.fwMax = Math.max(sd.fwMax, d.fw); }
    if (d.fwMax != null) sd.fwMax = d.fwMax;
    if (d.ids != null) sd.ids = d.ids;
    if (d.owner) st.owner[map.dcs[i].t] = d.owner === 'red' ? 1 : 2;
  });
  if (sc.credits) for (const s of SIDES) if (sc.credits[s] != null) st.sides[s].credits = sc.credits[s];
  if (sc.reinforce) st.reinforce = { red: sc.reinforce.red || null, blue: sc.reinforce.blue || null }; // { perTurn, until? } credits per turn from off the map
  st.scenario = { id: sc.id, name: sc.name || sc.id, swapped: !!sc.swapped, victory: sc.victory || [{ type: 'elimination' }], objectives: sc.objectives || [], notes: sc.notes || null, historicalOutcome: sc.historicalOutcome || null,
    hist: sc.hist || null, weakerSide: sc.weakerSide || null, historicalWinner: sc.historicalWinner || null, initialDcOwner: st.dcs.map((d) => d.owner) };
  return { map, state: st };
}

// Extra victory conditions layered on elimination (default). Returns { winner, reason } or null.
// hold_by_turn: 'side' wins the first turn (turn <= N) on which it owns all listed tiles / dcs / dc.
// hold_until:   'side' wins at turn N if it still owns all listed tiles / dcs / dc (the defender's deadline win).
// destroy_target: 'side' wins once the target datacenter ('dc' index) changes hands from whoever held it at the start.
function victoryTiles(v, map) {
  if (v.tiles) return v.tiles;
  const idx = v.dcs || (v.dc != null ? [v.dc] : []);
  return idx.filter((i) => map.dcs[i]).map((i) => map.dcs[i].t);
}
function checkScenarioVictory(st, map) {
  const sc = st.scenario; if (!sc) return null;
  const sideId = { red: 1, blue: 2 };
  for (const v of sc.victory) {
    if (!sideId[v.side]) continue;
    if (v.type === 'hold_by_turn') {
      if (st.turn > (v.turn ?? st.maxTurns)) continue;
      const tiles = victoryTiles(v, map);
      if (tiles.length && tiles.every((t) => st.owner[t] === sideId[v.side])) return { winner: v.side, reason: v.turn < 300 ? 'hold by turn ' + v.turn : 'objectives captured' };
    } else if (v.type === 'hold_until') {
      if (st.turn < v.turn) continue;
      const tiles = victoryTiles(v, map);
      if (tiles.length && tiles.every((t) => st.owner[t] === sideId[v.side])) return { winner: v.side, reason: 'held until turn ' + v.turn };
    } else if (v.type === 'destroy_target') {
      const dc = st.dcs[v.dc]; if (!dc) continue;
      const start = (sc.initialDcOwner || [])[v.dc];
      if (start !== undefined && dc.owner !== start) return { winner: v.side, reason: 'target destroyed' };
    }
  }
  return null;
}

// Colour swap: the same scenario with red and blue exchanged (forces, ownership, datacenters, victory and
// objective sides, history labels) and initiative handed to the other colour. A fair "pair" is a scenario
// plus its swapped copy played by the same two commanders.
function swapSides(sc) {
  const sw = (s) => (s === 'red' ? 'blue' : s === 'blue' ? 'red' : s);
  const c = JSON.parse(JSON.stringify(sc));
  const flip = (o) => { if (!o) return o; const r = {}; if (o.blue !== undefined) r.red = o.blue; if (o.red !== undefined) r.blue = o.red; return r; };
  if (c.forces) c.forces = flip(c.forces);
  if (c.credits) c.credits = flip(c.credits);
  if (c.reinforce) c.reinforce = flip(c.reinforce);
  for (const d of (c.map && c.map.datacenters) || []) if (d.owner) d.owner = sw(d.owner);
  if (c.map && c.map.ownership) c.map.ownership = c.map.ownership.map((r) => r.replace(/[rb]/g, (x) => (x === 'r' ? 'b' : 'r')));
  if (c.startOwner) for (const k of Object.keys(c.startOwner)) c.startOwner[k] = sw(c.startOwner[k]);
  if (c.datacenterOwners) for (const k of Object.keys(c.datacenterOwners)) c.datacenterOwners[k] = sw(c.datacenterOwners[k]);
  for (const o of c.objectives || []) if (o.side) o.side = sw(o.side);
  for (const v of c.victory || []) if (v.side) v.side = sw(v.side);
  if (c.hist) { if (c.hist.sides) c.hist.sides = flip(c.hist.sides); if (c.hist.commanders) c.hist.commanders = flip(c.hist.commanders); if (c.hist.strength) c.hist.strength = flip(c.hist.strength); }
  for (const k of ['weakerSide', 'historicalWinner']) if (c[k]) c[k] = sw(c[k]);
  c.initFlip = c.initFlip ? 0 : 1;
  c.swapped = !sc.swapped;
  return c;
}

// ---- catalogue + environment helpers (the live show) -----------------------------------------------------
function listScenarios() {
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((id) => {
    try { return !!loadScenario(id).hist; } catch { return false; } // only historical scenarios rotate; tiny-corridor is an example
  }).sort();
}
// SCENARIO=<id|file>            one scenario every match
// SCENARIO_ROTATION=all|a,b,c   rotate (alphabetical for 'all'); each scenario is played as a PAIR of games, the
//                               second with colours swapped, so the pair score decides the round
// Returns null when neither variable is set. 'matchIndex' counts games from 0.
function scenarioForMatch(env = process.env, matchIndex = 0) {
  const rot = env.SCENARIO_ROTATION, one = env.SCENARIO;
  if (!rot && !one) return null;
  const ids = rot ? (rot === 'all' ? listScenarios() : rot.split(',').map((s) => s.trim()).filter(Boolean)) : [one];
  if (!ids.length) return null;
  const round = Math.floor(matchIndex / 2), game = matchIndex % 2;
  const id = ids[round % ids.length];
  const base = loadScenario(id);
  const seed = (base.seed ?? 1) + Math.floor(round / ids.length) * 7919; // new dice every full cycle
  const sc = { ...base, seed };
  return { id, round, game, swapped: game === 1, scenario: game === 1 ? swapSides(sc) : sc, base: sc };
}
// Compact card for the viewer / show overlay: what to print about the scenario, with the labels of whichever colour holds which side.
function scenarioCard(sc) {
  const h = sc.hist || {};
  return { id: sc.id, name: sc.name, swapped: !!sc.swapped, era: h.era, date: h.date, location: h.location, blurb: h.blurb, outcome: h.outcome,
    red: { name: h.sides && h.sides.red.name, short: h.sides && h.sides.red.short, commanders: h.commanders && h.commanders.red, strength: h.strength && h.strength.red },
    blue: { name: h.sides && h.sides.blue.name, short: h.sides && h.sides.blue.short, commanders: h.commanders && h.commanders.blue, strength: h.strength && h.strength.blue },
    weakerSide: sc.weakerSide, historicalWinner: sc.historicalWinner, hexKm: sc.map && sc.map.hexKm, turnDays: sc.map && sc.map.turnDays,
    objectives: (sc.objectives || []).map((o) => ({ side: o.side, note: o.note })), sources: h.sources || [] };
}
module.exports = { scenarioCard, loadScenario, validateScenario, buildMap, newScenarioGame, checkScenarioVictory, resolveScenarioPath, swapSides, listScenarios, scenarioForMatch, tileOf, DIR };
