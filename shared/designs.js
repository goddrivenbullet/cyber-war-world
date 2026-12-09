'use strict';
// Engineering system: design library per side, fielded stats derived from physics (shared/physics.js),
// R&D projects, and heuristic design search (mutation). Both sides get identical rules, budget and validator.
const P = require('./physics');
const { zetaRng } = require('./zeta');

// Starting designs (the old fixed roster). Both sides start with exactly these.
const BASE_SPECS = {
  inf: { name: 'Motorised infantry bn', domain: 'land', mobility: 'wheeled', power: { source: 'diesel', kw: 180, storageJ: 300 * 38e6 },
    armor: { material: 'steel', thicknessMm: 14, coverage: 0.35 }, weapon: { kind: 'explosive', energyPerShotJ: 1e6, shotsPerTurn: 5, rangeKm: 4 },
    sensors: { kw: 0.1 }, crew: 3, payloadKg: 1200, count: 80 },
  armor: { name: 'Armoured bn', domain: 'land', mobility: 'tracked', power: { source: 'turbine', kw: 1100, storageJ: 2500 * 38e6 },
    armor: { material: 'composite', thicknessMm: 550, coverage: 0.25 }, weapon: { kind: 'kinetic', energyPerShotJ: 10e6, shotsPerTurn: 20, rangeKm: 4 },
    sensors: { kw: 0.5 }, crew: 4, autonomy: 0.1, count: 30 },
  drone: { name: 'Strike drone sqn', domain: 'air', liftToDrag: 15, power: { source: 'jet', kw: 75, storageJ: 120 * 38e6 },
    weapon: { kind: 'explosive', energyPerShotJ: 8.4e6, shotsPerTurn: 2, rangeKm: 30 }, sensors: { kw: 0.4 }, autonomy: 0.8, count: 60 },
};
// Exposure: how much of a formation the enemy can actually engage (air/space are hard to hit,
// fortified structures are dug in). Documented in docs-dev/PHYSICS.md.
const EXPOSURE = { land: 1, sea: 1, air: 4, space: 6, structure: 1.6, cyber: 1 };
// A fielded unit is one formation of `count` identical platforms. Every formation carries a fixed
// command/logistics overhead and may cost at most FORMATION_MAX credits (about a brigade).
const FORMATION_OVERHEAD = 0.6, FORMATION_MAX = 15;
let K = null; // calibration constants, fixed once from the baseline armoured battalion
function calib() {
  if (K) return K;
  const a = P.evaluate(BASE_SPECS.armor);
  K = { hp: 14 / (a.count * a.toughness), atk: 7 / (a.count * a.firepower), cost: (6 - FORMATION_OVERHEAD) / (a.count * a.costM), upkeep: 0.2 / (a.count * a.upkeepM) };
  return K;
}
function roleOf(e) {
  if (e.domain === 'land') return e.protMm >= 100 ? 'armor' : 'inf';
  return { air: 'drone', sea: 'ship', space: 'sat', cyber: 'cyber', structure: 'fort' }[e.domain];
}
// Game stats for one design (cached through physics.evaluate).
const statCache = new Map();
function stats(spec) {
  const key = JSON.stringify(spec); const hit = statCache.get(key); if (hit) return hit;
  const e = P.evaluate(spec); if (!e.ok) return null;
  const k = calib(), n = e.count;
  if (FORMATION_OVERHEAD + k.cost * n * e.costM > FORMATION_MAX) return null; // larger than a brigade: split it
  const s = {
    role: roleOf(e), domain: e.domain,
    hp: Math.max(1, +(k.hp * n * e.toughness * EXPOSURE[e.domain]).toFixed(2)),
    atk: +(k.atk * n * e.firepower).toFixed(2),
    cost: +(FORMATION_OVERHEAD + k.cost * n * e.costM).toFixed(2),
    upkeep: +(k.upkeep * n * e.upkeepM).toFixed(3),
    kmPerDay: +e.kmPerDay.toFixed(1), terrain: e.terrain, pen: +e.penMm.toFixed(1), prot: +e.protMm.toFixed(1),
    sensorKm: +e.sensorKm.toFixed(1), weaponKm: +e.weaponRangeKm.toFixed(1), ew: e.ew, autonomy: e.autonomy,
    ad: +(k.atk * n * e.airDefense).toFixed(2), bots: e.cyberBots, rdTurns: e.rdTurns, massKg: Math.round(e.massKg), speedKmh: +(e.speedMs * 3.6).toFixed(1),
    ground: e.domain === 'land' || e.domain === 'structure', air: e.domain === 'air', naval: e.domain === 'sea', orbital: e.domain === 'space', cyber: e.domain === 'cyber',
    canCapture: e.domain === 'land' && (e.troops > 0 || e.crew > 0),
  };
  if (statCache.size > 5000) statCache.clear();
  statCache.set(key, s); return s;
}
const BASE = Object.fromEntries(Object.entries(BASE_SPECS).map(([id, sp]) => [id, stats(sp)]));
// Full verdict for a proposed design (physics + formation size), with reasons.
function check(spec) {
  const e = P.evaluate(spec); if (!e.ok) return { ok: false, reasons: e.reasons };
  const s = stats(spec); if (!s) return { ok: false, reasons: [`formation costs more than ${FORMATION_MAX} credits (larger than a brigade); lower count`] };
  return { ok: true, reasons: [], stats: s };
}
function baseLibrary() { const lib = {}; for (const [id, spec] of Object.entries(BASE_SPECS)) lib[id] = { id, name: spec.name, spec, s: BASE[id], origin: 'starting' }; return lib; }
// R&D price: credits paid up front (identical formula for both sides).
function rdCost(s) { return Math.max(3, Math.round(3 + 0.6 * s.cost + 0.4 * s.rdTurns)); }

// Value per credit of a design for a role (used by the AI search, not by the rules).
function value(s, hexKm = 112.5) {
  if (!s) return 0;
  if (s.cyber) return (s.bots * 3) / s.cost;
  const mob = s.orbital ? 1 : Math.pow(Math.max(0.2, s.kmPerDay / 300), 0.3);
  const reach = 1 + Math.min(3, s.weaponKm / hexKm) * 0.25;
  return (Math.sqrt(Math.max(0.01, s.atk) * s.hp) * mob * reach * (1 + Math.min(1, s.prot / 300) * 0.3)) / (s.cost + 4 * s.upkeep);
}
// Mutable parameters for heuristic design search.
const KNOBS = ['powerKw', 'storageJ', 'armor.thicknessMm', 'armor.coverage', 'weapon.energyPerShotJ', 'weapon.shotsPerTurn', 'weapon.rangeKm', 'sensors.kw', 'count', 'payloadKg', 'autonomy', 'crew', 'liftToDrag', 'cyber.computeKw', 'cyber.bandwidthGbps'];
const PATH = { powerKw: 'power.kw', storageJ: 'power.storageJ' };
function mutate(spec, rng, steps = 2) {
  const s = JSON.parse(JSON.stringify(spec));
  for (let i = 0; i < steps; i++) {
    const knob = KNOBS[Math.floor(rng() * KNOBS.length)], p = PATH[knob] || knob;
    const v = P.getPath(s, p); if (typeof v !== 'number') continue;
    const f = Math.exp((rng() - 0.5) * 0.9); // x0.64 .. x1.57
    P.setPath(s, p, knob === 'autonomy' || knob === 'armor.coverage' ? Math.max(0, Math.min(1, v * f)) : v * f);
  }
  if (rng() < 0.15 && s.armor) { const mats = ['steel', 'aluminum', 'titanium', 'ceramic', 'composite']; s.armor.material = mats[Math.floor(rng() * mats.length)]; }
  if (rng() < 0.08 && s.domain === 'land') s.mobility = s.mobility === 'wheeled' ? 'tracked' : 'wheeled';
  const c = P.clampSpec(s); c.count = Math.max(1, Math.round(c.count || 1));
  return c;
}
// Search: try N mutations of each parent; return the best valid design that beats its parent by margin.
function search(lib, opts) {
  const { seed, turn, salt = 0, tries = 24, roles = null, hexKm = 112.5, extra = [] } = opts;
  const rng = zetaRng(seed >>> 0, 50000 + turn * 7 + salt);
  let best = null;
  const parents = Object.values(lib).filter((d) => d.s && (!roles || roles.includes(d.s.role)));
  for (const cand of extra) { const s = stats(cand.spec); if (s && (!roles || roles.includes(s.role))) { const v = value(s, hexKm); if (!best || v > best.v) best = { spec: cand.spec, s, v, parent: cand.parent || null, origin: cand.origin || 'memory' }; } }
  for (const par of parents.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const pv = value(par.s, hexKm);
    for (let i = 0; i < tries; i++) {
      const spec = mutate(par.spec, rng, 1 + Math.floor(rng() * 3)); spec.name = `${par.name.split(' mk')[0]} mk${turn}`;
      const s = stats(spec); if (!s) continue;
      const v = value(s, hexKm);
      if (v > pv * 1.05 && (!best || v > best.v)) best = { spec, s, v, parent: par.id, origin: 'mutation' };
    }
  }
  return best;
}
module.exports = { check, FORMATION_OVERHEAD, FORMATION_MAX, BASE_SPECS, BASE, EXPOSURE, stats, baseLibrary, rdCost, value, mutate, search, roleOf, calib, KNOBS };
