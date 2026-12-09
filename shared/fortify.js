'use strict';
// FORTIFICATIONS (rule flag FORTIFY, default on for new matches): each side may shape its own half of the
// field with structures: walls, tank traps, minefields (hidden traps), gunner nests, SAM sites, bunkers and
// radar. Pure, deterministic rules over plain JSON (st.forts), used by shared/rules.js. Everything is a
// simulated game mechanic. A match created before this flag existed (no st.fortify) plays exactly as before:
// every hook below returns immediately and draws no random numbers when st.fortify is off or no structures exist.
//
// Fort record: { id, side, k: kind, t: tile, hp, left: build turns remaining (0 = ready), ch: charges (traps), rev: 1 once revealed }
const { dist } = require('./hex');

// cost: credits · hp · build: turns to finish · blocks: enemy ground units must breach it (attack it) to pass ·
// cover: damage divisor for an own unit standing on it · prot: armour (mm RHA) against penetration ·
// max: alive per side · upkeep: credits per turn (structures are not free: turtling costs income).
const KINDS = {
  wall: { name: 'Wall', icon: 'wall', cost: 2, hp: 16, build: 1, blocks: true, cover: 1.2, prot: 120, max: 30, upkeep: 0.06, breach: 4,
    about: 'Blocks enemy ground movement until it is breached (destroyed). Own units pass and get light cover.' },
  tanktrap: { name: 'Tank trap', icon: 'tanktrap', cost: 1.5, hp: 14, build: 1, slows: true, prot: 200, max: 16, upkeep: 0.03, breach: 2,
    about: 'Dragon\'s teeth: an enemy ground unit that enters stops for the turn (armour takes 1 damage).' },
  mines: { name: 'Minefield', icon: 'mines', cost: 2.5, hp: 5, build: 1, hidden: true, trap: true, dmg: 4.5, charges: 2, prot: 0, max: 14, upkeep: 0.03,
    about: 'Hidden trap: invisible to the enemy until triggered. Damages and stops the first enemy ground units that enter (2 charges).' },
  gunnest: { name: 'Gunner nest', icon: 'gunnest', cost: 4.5, hp: 12, build: 2, blocks: true, cover: 1.3, atk: 2.2, pen: 140, range: 2, prot: 60, max: 10, upkeep: 0.18, breach: 4,
    about: 'Static ground defence: fires every turn at the weakest enemy ground unit within 2 hexes.' },
  sam: { name: 'SAM site', icon: 'sam', cost: 5, hp: 11, build: 2, blocks: true, samRange: 3, shots: 2, pk: 0.4, dmg: 5, prot: 25, max: 6, upkeep: 0.18, breach: 4,
    about: 'Air defence: intercepts enemy aircraft, drones and missiles within 3 hexes (2 shots per turn, at most 1 of them at aircraft just loitering).' },
  bunker: { name: 'Bunker', icon: 'bunker', cost: 5, hp: 28, build: 2, blocks: true, cover: 1.5, prot: 300, max: 6, upkeep: 0.08, breach: 5,
    about: 'Hardened position: blocks enemy ground movement; an own unit inside takes much less damage.' },
  radar: { name: 'Radar', icon: 'radar', cost: 3, hp: 7, build: 2, blocks: true, sight: 6, samBonus: 0.15, prot: 10, max: 2, upkeep: 0.08, breach: 3,
    about: 'Sees 6 hexes (traps excepted) and cues nearby SAM sites (+15% intercept chance within 4 hexes).' },
};
// slot: every structure takes half a unit slot of the Warfront unit cap (crews, ammunition, logistics), so structures
// compete with the army instead of adding strength on top of a capped one (beta: dig-in otherwise won 70%+).
const LIMITS = { perTurn: 3, total: 40, radarCue: 4, slot: 0.5 };
const KIND_IDS = Object.keys(KINDS);
const SID = { red: 1, blue: 2 };

const on = (st) => !!(st && st.fortify);
function ensure(st) { if (!st.forts) st.forts = []; if (!st.nextFid) st.nextFid = 1; }
// tile -> fort (one structure per tile). Rebuilt on demand; callers that mutate st.forts call reindex().
function index(st) { const m = new Map(); for (const f of st.forts || []) if (f.hp > 0) m.set(f.t, f); st._fortAt = m; return m; }
function at(st, t) { const m = st._fortAt || index(st); return m.get(t) || null; }
function reindex(st) { delete st._fortAt; }
function ready(f) { return f && f.hp > 0 && !(f.left > 0); }
function capLoad(st, side) { return count(st, side) * LIMITS.slot; }
function count(st, side, k) { let n = 0; for (const f of st.forts || []) if (f.side === side && f.hp > 0 && (!k || f.k === k)) n++; return n; }

// Can side s place kind k on tile t right now? (Same check for the rules, the AI and humans.)
// Own half only on Warfront maps (never in the wall columns), and only on land the side holds.
function canPlace(st, map, s, k, t, R) {
  if (!on(st)) return 'fortifications are off for this match';
  const K = KINDS[k]; if (!K) return 'unknown structure';
  if (!Number.isInteger(t) || t < 0 || t >= map.W * map.H || map.terrain[t] === '.') return 'not on land';
  if (st.owner[t] !== SID[s]) return 'not your territory';
  if (map.wall && R.halfOf(map, t) !== s) return 'not your half';
  if (map._prep.dcAt.has(t)) return 'datacenter tile';
  if (at(st, t)) return 'tile already fortified';
  const g = R.groundAt(st, t); if (g && g.side !== s) return 'enemy on the tile';
  if (count(st, s, k) >= K.max) return 'at most ' + K.max + ' ' + K.name.toLowerCase() + 's';
  if (count(st, s) >= LIMITS.total) return 'at most ' + LIMITS.total + ' structures';
  if (st.sides[s].credits < K.cost) return 'not enough credits';
  const cap = R.capOf ? R.capOf(map) : R.unitCap; // curved maps scale the cap (map.econ, shared/gen.js)
  if (map.wall && cap) { let n = 0; for (const u of st.units) if (u.side === s && u.hp > 0) n++; if (n + capLoad(st, s) + LIMITS.slot > cap) return 'unit cap reached (structures take half a slot)'; }
  return null;
}
function place(st, map, s, b, R, used) {
  if (!on(st)) return false; ensure(st);
  if ((used.get(s) || 0) >= LIMITS.perTurn) return false;
  const why = canPlace(st, map, s, b.fort, b.t, R); if (why) return false;
  const K = KINDS[b.fort];
  st.sides[s].credits -= K.cost; used.set(s, (used.get(s) || 0) + 1);
  const f = { id: st.nextFid++, side: s, k: b.fort, t: b.t, hp: K.hp * (K.build > 1 ? 0.5 : 1), left: K.build };
  if (K.charges) f.ch = K.charges;
  st.forts.push(f); reindex(st);
  st.events.push({ k: 'fort', side: s, kind: b.fort, t: b.t, id: f.id, ...(K.hidden ? { hidden: 1 } : {}) });
  return true;
}

// ---- movement hooks ----
// Extra path cost for a ground unit entering tile v (A* stays admissible: costs only go up). Unrevealed enemy
// traps cost nothing: the mover does not know they are there.
const live = (st) => st._fortAt || (st.forts && st.forts.length ? index(st) : null);
function pathCost(st, side, v) {
  const m = live(st); if (!m) return 0; const f = m.get(v); if (!f || f.side === side) return 0;
  const K = KINDS[f.k]; if (K.hidden && !f.rev) return 0;
  return K.breach || (K.hidden ? 3 : 0);
}
// Blocking enemy structure on the tile (walls, nests, SAMs, bunkers, radar: they must be breached first).
function blockerAt(st, side, t) { const m = live(st); if (!m) return null; const f = m.get(t); return f && f.side !== side && KINDS[f.k].blocks ? f : null; }
// Damage a structure. Returns true if it was destroyed.
function hit(st, map, f, dmg, by, R) {
  if (!(dmg > 0) || f.hp <= 0) return false;
  f.hp -= dmg;
  if (f.hp <= 0) {
    f.hp = 0; reindex(st); st.prog = (st.prog || 0) + 1;
    st.events.push({ k: 'fortdown', side: by, kind: f.k, t: f.t, id: f.id, owner: f.side });
    return true;
  }
  return false;
}
// A ground unit attacks a blocking structure in its way (melee breach).
function breach(st, map, unit, f, S, rng, R) {
  const K = KINDS[f.k];
  const pw = S.atk * (0.5 + 0.5 * Math.max(0, unit.hp) / S.hp);
  const dmg = pw * R.penFactor(S, { prot: K.prot, autonomy: 0 }) * 1.6 * (0.85 + rng() * 0.3);
  st.events.push({ k: 'breach', t: f.t, from: unit.t, side: unit.side, kind: f.k });
  if (K.atk) unit.hp -= K.atk * 0.5 * R.penFactor({ pen: K.pen }, S) * (0.85 + rng() * 0.3); // the nest shoots back
  return hit(st, map, f, dmg, unit.side, R);
}
// A ground unit has just entered tile t: traps and tank traps. Returns true if the unit must stop.
function enter(st, map, unit, t, S, R) {
  const m = live(st); if (!m) return false; const f = m.get(t); if (!f || f.side === unit.side || !ready(f)) return false;
  const K = KINDS[f.k];
  if (K.trap) {
    const dmg = K.dmg * (S.prot > 150 ? 0.7 : 1);
    unit.hp -= dmg; const first = !f.rev; f.rev = 1; f.ch = (f.ch || 1) - 1;
    st.events.push({ k: 'trap', side: f.side, kind: f.k, t, id: f.id, victim: unit.id, first: first ? 1 : 0 });
    if (f.ch <= 0) { f.hp = 0; reindex(st); }
    return true;
  }
  if (K.slows) { if (S.prot > 150) unit.hp -= 1; st.events.push({ k: 'trap', side: f.side, kind: f.k, t, id: f.id, victim: unit.id }); return true; }
  return false;
}
// Damage divisor for a unit standing on its own (finished) structure.
function cover(st, u) { const m = live(st); if (!m) return 1; const f = m.get(u.t); return f && f.side === u.side && ready(f) ? KINDS[f.k].cover || 1 : 1; }

// ---- air defence ----
// SAM sites of side s whose umbrella covers tile t and that still have shots this turn (shots: Map fort.id -> used).
function samsCovering(st, map, s, t, shots) {
  const out = [];
  for (const f of st.forts) if (f.side === s && f.k === 'sam' && ready(f) && (shots.get(f.id) || 0) < KINDS.sam.shots && dist(map, f.t, t) <= KINDS.sam.samRange) out.push(f);
  return out.sort((a, b) => dist(map, a.t, t) - dist(map, b.t, t) || a.id - b.id);
}
function pk(st, map, sam) {
  let p = KINDS.sam.pk;
  for (const f of st.forts) if (f.side === sam.side && f.k === 'radar' && ready(f) && dist(map, f.t, sam.t) <= LIMITS.radarCue) { p += KINDS.radar.samBonus; break; }
  return Math.min(0.85, p);
}
// One interception attempt by side s's air defence at tile t. Returns the SAM that hit, or null.
function intercept(st, map, s, t, shots, rng, what) {
  if (!st.forts || !st.forts.length) return null;
  const c = samsCovering(st, map, s, t, shots); if (!c.length) return null;
  const sam = c[0]; shots.set(sam.id, (shots.get(sam.id) || 0) + 1);
  const ok = rng() < pk(st, map, sam);
  st.events.push({ k: 'intercept', side: s, from: sam.t, t, ok: ok ? 1 : 0, what });
  return ok ? sam : null;
}

// ---- end of the movement phase: gunner nests and leftover SAM shots fire ----
function defensiveFire(st, map, rng, R, shots, occ) {
  if (!st.forts || !st.forts.length) return;
  const kill = (u, by) => { if (u.hp <= 0) { st.sides[u.side].losses++; st.sides[by].kills++; st.prog = (st.prog || 0) + 1; if (occ && occ.get(u.t) === u) occ.delete(u.t); } };
  for (const f of st.forts) {
    if (!ready(f)) continue; const K = KINDS[f.k];
    if (K.atk) {
      let tgt = null;
      for (const u of st.units) if (u.side !== f.side && u.hp > 0 && R.spec(st, u).ground && dist(map, f.t, u.t) <= K.range && (!tgt || u.hp < tgt.hp || (u.hp === tgt.hp && u.id < tgt.id))) tgt = u;
      if (tgt) { const D = R.spec(st, tgt); tgt.hp -= K.atk * R.penFactor({ pen: K.pen }, D) * (0.85 + rng() * 0.3) / cover(st, tgt); st.events.push({ k: 'fortfire', side: f.side, from: f.t, t: tgt.t, kind: f.k }); kill(tgt, f.side); }
    } else if (f.k === 'sam') {
      while ((shots.get(f.id) || 0) < 1) { // leftover fire: one shot at aircraft that did not attack under the umbrella
        let tgt = null;
        for (const u of st.units) { if (u.side === f.side || u.hp <= 0) continue; const S = R.spec(st, u); if (!S.air || dist(map, f.t, u.t) > K.samRange) continue; if (!tgt || u.hp < tgt.hp || (u.hp === tgt.hp && u.id < tgt.id)) tgt = u; }
        if (!tgt) break;
        shots.set(f.id, (shots.get(f.id) || 0) + 1);
        const ok = rng() < pk(st, map, f); st.events.push({ k: 'intercept', side: f.side, from: f.t, t: tgt.t, ok: ok ? 1 : 0, what: 'air' });
        if (ok) { tgt.hp -= K.dmg; kill(tgt, f.side); }
      }
    }
  }
}

// ---- end of turn: construction, upkeep, stalemate-breaker damage, clean-up ----
function upkeepOf(st, side) { let u = 0; for (const f of st.forts || []) if (f.side === side && f.hp > 0) u += KINDS[f.k].upkeep; return u; }
function endTurn(st, map, R, BK) {
  if (!st.forts || !st.forts.length) return;
  const L = st.brk ? st.brk.level : 0;
  for (const f of st.forts) {
    if (f.hp <= 0) continue; const K = KINDS[f.k];
    if (f.left > 0) { f.left--; f.hp = Math.min(K.hp, f.hp + K.hp * 0.5 / Math.max(1, K.build - 1)); if (!f.left) { f.hp = K.hp; st.events.push({ k: 'fortready', side: f.side, kind: f.k, t: f.t, id: f.id, ...(K.hidden ? { hidden: 1 } : {}) }); } }
    else if (f.hp < K.hp) f.hp = Math.min(K.hp, f.hp + 0.25); // engineers patch it up
    if (L) { f.hp -= BK.BRK.attrition * L * 2; if (!BK.inZone(st, map, f.t)) f.hp -= BK.BRK.zoneOutsideDmg * L * 2; }
  }
  st.forts = st.forts.filter((f) => f.hp > 0); reindex(st);
}

// ---- views / frames ----
// What side s may know: all of its own structures; enemy structures on tiles it can see, except unrevealed traps.
function viewFor(st, side, vis) {
  if (!on(st)) return undefined;
  return (st.forts || []).filter((f) => f.hp > 0 && (f.side === side || (vis[f.t] && !(KINDS[f.k].hidden && !f.rev)))).map((f) => ({ ...f }));
}
// Frame rows: [id, sideId, kind, tile, hp, buildTurnsLeft, revealed]. Spectator viewers hide unrevealed traps themselves.
function frameRows(st) { return (st.forts || []).filter((f) => f.hp > 0).map((f) => [f.id, SID[f.side], f.k, f.t, Math.round(f.hp * 10) / 10, f.left | 0, f.rev ? 1 : 0]); }
function cloneList(l) { return l ? l.map((f) => ({ ...f })) : l; }
// Default for NEW matches: on unless FORTIFY=0 (a running match keeps whatever its state was created with).
function defaultOn(env) { return String((env && env.FORTIFY) ?? '1') !== '0'; }

module.exports = { KINDS, KIND_IDS, LIMITS, capLoad, on, ensure, index, at, reindex, ready, count, canPlace, place, pathCost, blockerAt, hit, breach, enter, cover,
  intercept, samsCovering, defensiveFire, upkeepOf, endTurn, viewFor, frameRows, cloneList, defaultOn };
