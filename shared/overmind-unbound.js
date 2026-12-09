'use strict';
// *** UNBOUND (BOSS / CHALLENGE MODE ONLY) ***
// Designs that ignore real physics, invented for James's "beyond possible" Overmind boss. They skip the physics
// validator on purpose, so they must NEVER enter the fair arena, the engine's order sources, or balance stats.
// Only observer/boss.js calls grant(), and every result it writes is labelled mode:'UNBOUND'.
const DZ = require('./designs');

// Each invention starts from a real design's derived stats and breaks physics by the listed factors.
const INVENTIONS = [
  { id: 'xgrav', from: 'armor', name: 'Graviton Siege Walker', note: 'inertia-cancelling armour; mass-free 2000 t walker',
    mul: { hp: 5, atk: 4, prot: 10, pen: 6, kmPerDay: 3, sensorKm: 6 }, set: { cost: 6, upkeep: 0.1, terrain: { p: 1, f: 1, m: 1, d: 1, u: 1 } } },
  { id: 'xlance', from: 'ssm', name: 'Tachyon Lance Battery', note: 'faster-than-light strike, hits before launch is detected',
    mul: { hp: 6, atk: 6, pen: 4, sensorKm: 10 }, set: { cost: 5, weaponKm: 1500, upkeep: 0.1 } },
  { id: 'xphase', from: 'ifv', name: 'Phase-Shift Infantry Corps', note: 'troops that step half out of normal space',
    mul: { hp: 6, atk: 3, prot: 20, kmPerDay: 2.5 }, set: { cost: 4, upkeep: 0.05, terrain: { p: 1, f: 1, m: 1, d: 1, u: 1 } } },
  { id: 'xaegis', from: 'laser', name: 'Zero-Point Aegis Dome', note: 'vacuum-energy shield, unlimited magazine',
    mul: { hp: 8, atk: 3, ad: 6, sensorKm: 8 }, set: { cost: 5, weaponKm: 120, upkeep: 0 } },
  { id: 'xmind', from: 'cyber', name: 'Quantum Oracle Hack Cell', note: 'breaks any firewall in one cycle (simulated)',
    mul: { bots: 8 }, set: { cost: 4, upkeep: 0 } },
];
function invent(lib) {
  const out = {};
  for (const inv of INVENTIONS) {
    const base = lib[inv.from] || { s: DZ.BASE[inv.from] }; if (!base || !base.s) continue;
    const s = { ...base.s, terrain: { ...(base.s.terrain || {}) } };
    for (const [k, f] of Object.entries(inv.mul)) if (typeof s[k] === 'number') s[k] = +(s[k] * f).toFixed(2);
    Object.assign(s, JSON.parse(JSON.stringify(inv.set))); s.tag = 'UNBOUND'; s.rdTurns = 0;
    out[inv.id] = { id: inv.id, name: inv.name + ' [UNBOUND]', note: inv.note, spec: { unbound: true, from: inv.from }, s, origin: 'unbound', unbound: true };
  }
  return out;
}
// Give one side the beyond-physics library (boss runner only). Returns the ids added.
function grant(st, side) { const add = invent(st.lib[side]); Object.assign(st.lib[side], add); st.unbound = st.unbound || {}; st.unbound[side] = true; return Object.keys(add); }
module.exports = { INVENTIONS, invent, grant, MODE: 'UNBOUND' };
