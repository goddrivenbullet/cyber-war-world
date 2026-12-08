'use strict';
// Staged stalemate-breaker. There are no turn-limit draws: a match ends only by elimination.
// If neither side makes net progress (combat kills, datacenter captures, territory swing) for
// BREAKER_TURNS turns, pressure ramps up in stages until the fronts collide:
//   level L = 1 + floor((stalled - N) / STEP), capped at MAX_LEVEL
//   - attrition: every unit loses ATTRITION * L hp per turn
//   - upkeep damage: unit upkeep rises by 25% per level; unpaid upkeep becomes hp damage
//   - resource decay: credits shrink by DECAY * L per turn
//   - shrinking safe zone around the midpoint between the two sides' home datacenters;
//     units outside take damage, datacenters outside lose firewall and finally collapse to neutral
//   - forced engagement: from FORCE_LEVEL, units without orders advance on the nearest enemy
//     (or the zone centre), and commanders see `breaker.level` and switch to all-out offence
// Everything is symmetric (same numbers for both colours, no doctrine input). Any progress
// resets the counter and lifts all effects. Repeat stalls re-arm after N, N/2, N/4 (min 8) turns.
const { dist, center } = require('./hex');

const BRK = {
  turns: +(process.env.BREAKER_TURNS || 25), step: +(process.env.BREAKER_STEP || 6), maxLevel: 12,
  attrition: 0.25, decay: 0.08, upkeepRise: 0.25, zoneOutsideDmg: 1, forceLevel: 2, terrSwing: 0.02,
};
// Anti-infinite-loop ceiling only (not a game rule). Hitting it logs an anomaly.
const CEILING = +(process.env.TURN_CEILING || 5000);

function zoneCenter(map) {
  if (map._prep.zoneC != null) return map._prep.zoneC;
  const homes = { red: [], blue: [] };
  map.dcs.forEach((d) => { if (d.home) homes[d.home].push(center(map.W, d.t)); });
  const mean = (a) => a.reduce((s, p) => [s[0] + p[0] / a.length, s[1] + p[1] / a.length], [0, 0]);
  let cx, cy;
  if (homes.red.length && homes.blue.length) { const a = mean(homes.red), b = mean(homes.blue); cx = (a[0] + b[0]) / 2; cy = (a[1] + b[1]) / 2; }
  else { cx = map.W / 2; cy = map.H * 0.433; }
  let best = -1, bd = 1e18;
  for (let t = 0; t < map.W * map.H; t++) { if (map.terrain[t] === '.') continue; const [x, y] = center(map.W, t); const d = (x - cx) ** 2 + (y - cy) ** 2; if (d < bd || (d === bd && t < best)) { bd = d; best = t; } }
  let r0 = 0; for (let t = 0; t < map.W * map.H; t++) if (map.terrain[t] !== '.') r0 = Math.max(r0, dist(map.W, best, t));
  map._prep.zoneC = best; map._prep.zoneR0 = r0;
  return best;
}
function initBreaker(st, map, terr) {
  st.brk = { last: st.turn, act: 0, terr: { ...terr }, level: 0, zoneR: null, activations: 0, maxLevel: 0, activeTurns: 0 };
}
// Call once per turn after combat/captures and before upkeep. `act` = combat kills + captures so far.
function updateProgress(st, map, act, terr) {
  const b = st.brk; if (!b) return;
  const swing = Math.max(3, Math.ceil(BRK.terrSwing * map.landCount));
  const progressed = act !== b.act || Math.abs(terr.red - b.terr.red) >= swing || Math.abs(terr.blue - b.terr.blue) >= swing;
  if (progressed) { b.last = st.turn; b.act = act; b.terr = { ...terr }; if (b.level) st.log.push('Fighting resumes: stalemate pressure lifted'); b.level = 0; b.zoneR = null; return; }
  const stalled = st.turn - b.last;
  // Repeat stalls re-arm faster (N, N/2, N/4, min 8): the reset is immediate, but a match that keeps
  // stalling gets less slack each time. Same numbers for both sides.
  const N = b.level ? b.armN : Math.max(8, BRK.turns >> Math.min(2, b.activations));
  const lvl = stalled < N ? 0 : Math.min(BRK.maxLevel, 1 + Math.floor((stalled - N) / BRK.step));
  if (lvl && !b.level) { b.activations++; b.armN = N; st.log.push(`Stalemate: no progress for ${stalled} turns, pressure stage 1`); }
  else if (lvl > b.level) st.log.push(`Stalemate pressure stage ${lvl}`);
  b.level = lvl; b.maxLevel = Math.max(b.maxLevel, lvl);
  if (lvl) { b.activeTurns++; zoneCenter(map); b.zoneR = Math.max(1, Math.round(map._prep.zoneR0 * Math.max(0, 1 - lvl / 9))); }
}
function inZone(st, map, t) { const b = st.brk; return !b || !b.level || dist(map.W, map._prep.zoneC, t) <= b.zoneR; }
// Forced engagement: synthesize a move for every unit that has no order.
function forcedMoves(st, map, side, orders, nearestEnemy) {
  const b = st.brk; if (!b || b.level < BRK.forceLevel) return orders;
  const has = new Set((orders.moves || []).map((m) => m.id));
  const extra = [];
  for (const u of st.units) if (u.side === side && !has.has(u.id)) { const e = nearestEnemy(u); extra.push({ id: u.id, to: e != null ? e : map._prep.zoneC }); }
  return extra.length ? { ...orders, moves: [...(orders.moves || []), ...extra] } : orders;
}
module.exports = { BRK, CEILING, initBreaker, updateProgress, inZone, forcedMoves, zoneCenter };
