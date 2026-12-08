'use strict';
// Order schema shared by AI, humans and replays. Everything submitted is validated identically,
// so a human gets no extra powers: only own units, only own datacenters, bounded bot counts.
// {
//   moves:   [{ id: <unit id>, to: <tile index>, strike?: <tile index> }],   // strike = drone target
//   cyber:   [{ op: 'hack'|'harden'|'disrupt'|'recon', dc?: <datacenter index>, bots: <int >= 0> }],
//   strikes: [{ t: <tile index> }],                                          // missile strikes (stockpile)
//   builds:  [{ type: 'inf'|'armor'|'drone', dc: <i> } | { upgrade: 'ids'|'firewall', dc: <i> }]
// }
const { UNIT, SIDE_ID } = require('./rules');
const CYBER_OPS = ['hack', 'harden', 'disrupt', 'recon'];
const isInt = (v) => Number.isInteger(v);

function validateOrders(raw, st, map, side) {
  const errors = [], out = { moves: [], cyber: [], strikes: [], builds: [] };
  if (raw == null) return { orders: out, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { orders: out, errors: ['orders must be an object'] };
  const N = map.W * map.H, own = SIDE_ID[side];
  const tileOk = (t) => isInt(t) && t >= 0 && t < N && map.terrain[t] !== '.';
  for (const k of Object.keys(raw)) if (!['moves', 'cyber', 'strikes', 'builds'].includes(k)) errors.push(`unknown field ${k}`);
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
    if (!b || !isInt(b.dc) || !st.dcs[b.dc]) { errors.push('build: bad datacenter'); continue; }
    if (st.dcs[b.dc].owner !== own) { errors.push('build: datacenter is not yours'); continue; }
    if (b.upgrade != null) { if (!['ids', 'firewall'].includes(b.upgrade)) { errors.push('build: bad upgrade'); continue; } out.builds.push({ upgrade: b.upgrade, dc: b.dc }); }
    else { if (!UNIT[b.type]) { errors.push('build: bad unit type'); continue; } out.builds.push({ type: b.type, dc: b.dc }); }
  }
  return { orders: out, errors };
}
module.exports = { validateOrders };
