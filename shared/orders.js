'use strict';
// Order schema shared by AI, humans and replays. Everything submitted is validated identically,
// so a human gets no extra powers: only own units, only own datacenters, bounded bot counts.
// {
//   moves:   [{ id: <unit id>, to: <tile index>, strike?: <tile index> }],   // strike = drone target
//   cyber:   [{ op: 'hack'|'harden'|'disrupt'|'recon', dc?: <datacenter index>, bots: <int >= 0> }],
//   strikes: [{ t: <tile index> }],                                          // missile strikes (stockpile)
//   builds:  [{ design: <design id in your library, e.g. 'armor' or 'x3'>, dc: <i> } | { type: <same>, dc } | { upgrade: 'ids'|'firewall', dc: <i> }
//             | { fort: 'wall'|'tanktrap'|'mines'|'gunnest'|'sam'|'bunker'|'radar', t: <tile> }]   // FORTIFY matches only
//   research:[{ spec: <design spec, see docs-dev/PHYSICS.md>, parent?: <design id> }]   // at most one per turn
// }
const { SIDE_ID } = require('./rules');
const DZ = require('./designs');
const FX = require('./fortify');
const CYBER_OPS = ['hack', 'harden', 'disrupt', 'recon'];
const isInt = (v) => Number.isInteger(v);

function validateOrders(raw, st, map, side) {
  const errors = [], out = { moves: [], cyber: [], strikes: [], builds: [], research: [] };
  if (raw == null) return { orders: out, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { orders: out, errors: ['orders must be an object'] };
  const N = map.W * map.H, own = SIDE_ID[side];
  const tileOk = (t) => isInt(t) && t >= 0 && t < N && map.terrain[t] !== '.';
  for (const k of Object.keys(raw)) if (!['moves', 'cyber', 'strikes', 'builds', 'research'].includes(k)) errors.push(`unknown field ${k}`);
  const arr = (k) => (Array.isArray(raw[k]) ? raw[k] : (raw[k] == null ? [] : (errors.push(`${k} must be an array`), [])));
  const movedIds = new Set();
  for (const m of arr('moves').slice(0, 500)) {
    if (!m || !isInt(m.id)) { errors.push('move: bad id'); continue; }
    const u = st.units.find((x) => x.id === m.id);
    if (!u || u.side !== side) { errors.push(`move: unit ${m.id} is not yours`); continue; }
    if (movedIds.has(m.id)) { errors.push(`move: unit ${m.id} ordered twice`); continue; }
    if (m.to != null && !tileOk(m.to)) { errors.push(`move: bad tile ${m.to}`); continue; }
    if (m.strike != null && !tileOk(m.strike)) { errors.push(`move: bad strike tile ${m.strike}`); continue; }
    movedIds.add(m.id);
    const o = { id: m.id }; if (m.to != null) o.to = m.to; if (m.strike != null) o.strike = m.strike;
    out.moves.push(o);
  }
  for (const c of arr('cyber').slice(0, 100)) {
    if (!c || !CYBER_OPS.includes(c.op)) { errors.push('cyber: bad op'); continue; }
    const bots = isInt(c.bots) ? c.bots : NaN;
    if (!(bots >= 0 && bots <= 50)) { errors.push('cyber: bots must be an integer 0..50'); continue; }
    const o = { op: c.op, bots };
    if (c.op === 'hack' || c.op === 'harden') {
      if (!isInt(c.dc) || !st.dcs[c.dc]) { errors.push(`cyber: bad datacenter ${c.dc}`); continue; }
      if (c.op === 'harden' && st.dcs[c.dc].owner !== own) { errors.push('cyber: can only harden your own datacenter'); continue; }
      if (c.op === 'hack' && st.dcs[c.dc].owner === own) { errors.push('cyber: cannot hack your own datacenter'); continue; }
      o.dc = c.dc;
    }
    out.cyber.push(o);
  }
  for (const s of arr('strikes').slice(0, 20)) {
    if (!s || !tileOk(s.t)) { errors.push('strike: bad tile'); continue; }
    out.strikes.push({ t: s.t });
  }
  for (const b of arr('builds').slice(0, 100)) {
    if (b && (b.place === 'dc' || b.place === 'factory')) { // warfront: place a datacenter / war factory on your own half
      if (!map.wall) { errors.push('build: placement only in warfront mode'); continue; }
      if (!tileOk(b.t) || st.owner[b.t] !== own) { errors.push(`build: cannot place on tile ${b.t}`); continue; }
      out.builds.push({ place: b.place, t: b.t }); continue;
    }
    if (b && b.fort != null) { // fortification on your own half / territory (shared/fortify.js; the rules re-check everything)
      if (!st.fortify) { errors.push('build: fortifications are off for this match'); continue; }
      if (!FX.KINDS[b.fort]) { errors.push(`build: unknown structure ${b.fort}`); continue; }
      if (!tileOk(b.t) || st.owner[b.t] !== own) { errors.push(`build: cannot fortify tile ${b.t}`); continue; }
      out.builds.push({ fort: b.fort, t: b.t }); continue;
    }
    if (b && b.factory != null) { // production at one of your war factories
      const f = isInt(b.factory) && st.units.find((u) => u.id === b.factory && u.side === side && u.type === 'factory');
      const id = b.design ?? b.type; const lib = (st.lib && st.lib[side]) || DZ.baseLibrary();
      if (!f) { errors.push(`build: ${b.factory} is not your war factory`); continue; }
      if (typeof id !== 'string' || !lib[id]) { errors.push(`build: design ${id} is not in your library`); continue; }
      out.builds.push({ design: id, factory: b.factory }); continue;
    }
    if (!b || !isInt(b.dc) || !st.dcs[b.dc]) { errors.push('build: bad datacenter'); continue; }
    if (st.dcs[b.dc].owner !== own) { errors.push('build: datacenter is not yours'); continue; }
    if (b.upgrade != null) { if (!['ids', 'firewall'].includes(b.upgrade)) { errors.push('build: bad upgrade'); continue; } out.builds.push({ upgrade: b.upgrade, dc: b.dc }); }
    else { const id = b.design ?? b.type; const lib = (st.lib && st.lib[side]) || DZ.baseLibrary(); if (typeof id !== 'string' || !lib[id]) { errors.push(`build: design ${id} is not in your library`); continue; } out.builds.push({ design: id, dc: b.dc }); }
  }
  for (const r of arr('research').slice(0, 5)) {
    if (out.research.length) { errors.push('research: one new project per turn'); break; }
    if (!r || typeof r.spec !== 'object' || r.spec === null) { errors.push('research: spec object required'); continue; }
    if (JSON.stringify(r.spec).length > 4000) { errors.push('research: spec too large'); continue; }
    const v = DZ.check(r.spec);
    if (!v.ok) { errors.push(`research rejected: ${v.reasons.join('; ')}`); continue; }
    out.research.push({ spec: r.spec, ...(typeof r.parent === 'string' ? { parent: r.parent.slice(0, 16) } : {}), ...(typeof r.origin === 'string' ? { origin: r.origin.slice(0, 16) } : {}) });
  }
  return { orders: out, errors };
}
module.exports = { validateOrders };
