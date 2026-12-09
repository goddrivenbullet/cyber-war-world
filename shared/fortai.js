'use strict';
// AI fortification planner (FORTIFY matches, Warfront maps): decides what to build and where on our own half,
// "however it sees fit": the war plan sets a temperament (how much of the budget goes to structures and which
// kinds), the look-ahead search picks a per-turn posture (macro.fort: 'auto' | 'dig' | 'none') by simulating it
// against attacking, what the enemy fields shifts the mix (enemy aircraft -> SAM sites, ground pressure -> nests,
// bunkers, walls), and an optional LLM hint may suggest a defensive layout. Deterministic and colour-symmetric:
// scores use only depth from the wall, distances and mirrored tie-breaks (the Warfront map is point-symmetric).
const R = require('./rules');
const FX = require('./fortify');
const { dist, within, topoOf } = require('./hex');
const SEP = { mines: 2, gunnest: 3, sam: 3, radar: 8 }; // minimum spacing between two of our own of a kind

// Temperament per preset war plan: share = max fraction of this turn's credits spent on structures; weights = kind mix.
const PLANS = {
  'armored-blitz': { share: 0.12, w: { wall: 1, tanktrap: 0.5, mines: 1, gunnest: 0.5, sam: 1, bunker: 0, radar: 0.3 } },
  'artillery-fortress': { share: 0.3, w: { wall: 3, tanktrap: 1.5, mines: 2, gunnest: 2, sam: 1.5, bunker: 1, radar: 1 } },
  'air-dominance': { share: 0.12, w: { wall: 0.5, tanktrap: 0.5, mines: 1, gunnest: 0.5, sam: 1.5, bunker: 0, radar: 1 } },
  'missile-barrage': { share: 0.22, w: { wall: 2, tanktrap: 1, mines: 1.5, gunnest: 1, sam: 2, bunker: 0.5, radar: 1 } },
  'drone-swarm': { share: 0.14, w: { wall: 1, tanktrap: 0.5, mines: 1.5, gunnest: 1, sam: 1, bunker: 0, radar: 0.5 } },
  'cyber-blitz': { share: 0.18, w: { wall: 2, tanktrap: 1, mines: 1, gunnest: 1, sam: 1, bunker: 1, radar: 0.5 } },
  'combined-arms': { share: 0.16, w: { wall: 1.5, tanktrap: 1, mines: 1.5, gunnest: 1, sam: 1.5, bunker: 0.5, radar: 0.5 } },
};
const DEFAULT = PLANS['combined-arms'];
const LAYOUTS = ['line', 'ring', 'checker'], POSTURES = ['none', 'light', 'auto', 'dig'], FOCI = ['air', 'ground', 'balanced'];

// Validate an LLM-designed temperament ({ share, wall, mines, ... } or { share, w: {...} }); null if unusable.
function normalizeFort(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw.w && typeof raw.w === 'object' ? raw.w : raw, w = {};
  for (const k of FX.KIND_IDS) { const v = +src[k]; if (Number.isFinite(v) && v >= 0) w[k] = Math.min(5, v); }
  if (!Object.keys(w).length) return null;
  const s = +raw.share; return { share: Number.isFinite(s) ? Math.max(0, Math.min(0.5, s)) : DEFAULT.share, w };
}
// LLM defensive-layout hint: { posture, focus, layout } (all optional).
function normalizeDefense(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const o = {};
  if (POSTURES.includes(raw.posture)) o.posture = raw.posture;
  if (FOCI.includes(raw.focus)) o.focus = raw.focus;
  if (LAYOUTS.includes(raw.layout)) o.layout = raw.layout;
  return Object.keys(o).length ? o : null;
}
function planFor(strat, defense) {
  const base = (strat && strat.fort && normalizeFort(strat.fort)) || (strat && PLANS[strat.name]) || DEFAULT;
  const p = { share: base.share, w: { ...DEFAULT.w, ...base.w }, layout: 'line' };
  if (defense) {
    if (defense.focus === 'air') { p.w.sam = (p.w.sam || 0) * 2 + 0.5; p.w.radar = (p.w.radar || 0) * 1.5 + 0.2; }
    if (defense.focus === 'ground') for (const k of ['wall', 'mines', 'gunnest', 'tanktrap']) p.w[k] = (p.w[k] || 0) * 1.5 + 0.2;
    if (defense.posture === 'light') p.share *= 0.5;
    if (defense.layout) p.layout = defense.layout;
  }
  return p;
}
// Depth behind the wall (1 = touching it). Curved maps (band / cylinder / globe, shared/topo.js) use the topology's own
// wall-distance field, so the planner works the same on the seam front of a cylinder and around the globe's equator.
const depthOf = (map, side, t) => { const T = map.topo ? topoOf(map) : null; if (T) return T.front.depth[t]; const q = t % map.W; return side === 'red' ? map.wall.q0 - q : q - map.wall.q1; };
// Maps without a centre wall (historical scenarios, the world map): depth = hex steps from the nearest tile this side does
// not hold (its current front line), by BFS over the land graph. Same meaning as the wall depth: 1 = on the front.
function frontDepth(st, map, side) {
  const N = map.W * map.H, id = R.SIDE_ID[side], nb = map._prep.nb, d = new Int32Array(N).fill(-1); let q = [];
  for (let t = 0; t < N; t++) if (map.terrain[t] !== '.' && st.owner[t] !== id) { d[t] = 0; q.push(t); }
  while (q.length) { const nx = []; for (const t of q) for (const u of nb[t]) if (d[u] < 0) { d[u] = d[t] + 1; nx.push(u); } q = nx; }
  let max = 1; for (let t = 0; t < N; t++) if (d[t] > max) max = d[t];
  return { at: (t) => (d[t] < 0 ? max : d[t]), max };
}
// Position along the front ("row" on the flat map; lane bucket on curved maps) and the distance between two such positions.
const rowOf = (map) => { const T = map.topo ? topoOf(map) : null; if (!T) return { row: (t) => (t / map.W) | 0, gap: (a, b) => Math.abs(a - b) }; const F = T.front, LN = F.laneN;
  return { row: (t) => Math.floor(F.lane[t] * LN), gap: (a, b) => { const d = Math.abs(a - b); return F.laneWrap ? Math.min(d, LN - d) : d; } }; };
const halfDepth = (map) => { const T = map.topo ? topoOf(map) : null; return T ? T.front.maxDepth : map.W / 2 - 1; };

// Everything the site scorers need, computed once per call. Look-ahead sims (st._sim) share one context per side and
// simulated turn (the candidate tiles barely change between macro plans); bestSite re-checks occupancy. Real turns always recompute.
function context(st, map, side) {
  if (!st._sim) return context0(st, map, side);
  const P = map._prep, key = side + ':' + st.turn + ':' + st.seed;
  if (P.fortCtx && P.fortCtx.key === key) return P.fortCtx.C;
  const C = context0(st, map, side); P.fortCtx = { key, C }; return C;
}
function context0(st, map, side) {
  const id = R.SIDE_ID[side], N = map.W * map.H, P = map._prep, foe = R.OTHER[side];
  const assets = [];
  const walled = !!map.wall, mineHalf = (t) => !walled || R.halfOf(map, t) === side; // no wall: any land the side holds
  const FD = walled ? null : frontDepth(st, map, side), dOf = FD ? (t) => FD.at(t) : (t) => depthOf(map, side, t);
  map.dcs.forEach((d, i) => { if (st.dcs[i] && st.dcs[i].owner === id && mineHalf(d.t)) assets.push(d.t); });
  const unitAt = new Map(); for (const u of st.units) if (u.hp > 0 && R.spec(st, u).ground) unitAt.set(u.t, u);
  for (const u of st.units) if (u.side === side && u.hp > 0 && R.spec(st, u).factory) assets.push(u.t);
  const cands = [];
  for (let t = 0; t < N; t++) {
    if (st.owner[t] !== id || map.terrain[t] === '.' || !mineHalf(t) || P.dcAt.has(t) || FX.at(st, t)) continue;
    const u = unitAt.get(t); if (u && (u.side !== side || R.spec(st, u).factory)) continue;
    cands.push(t);
  }
  const choke = (t) => { let n = 0; for (const v of P.nb[t]) if (map.terrain[v] === '.' || map.terrain[v] === 'm') n++; return n; };
  let air = 0, ground = 0;
  for (const u of st.units) if (u.side === foe && u.hp > 0) { const S = R.spec(st, u); if (S.air) air++; else if (S.ground && S.atk > 0) ground++; }
  const lib = (st.lib && st.lib[foe]) || {}; for (const d of Object.values(lib)) if (d && d.s && d.s.air && d.id && !['drone', 'heli', 'jet', 'loiter'].includes(d.id)) air += 0.5; // invented aircraft seen
  const foeG = st.units.filter((u) => u.side === foe && u.hp > 0 && R.spec(st, u).ground);
  const threatened = assets.filter((a) => foeG.some((u) => dist(map, u.t, a) <= 5));
  // per-candidate geometry, computed once per call (the site scorers run for every pick)
  const RW = rowOf(map), row = RW.row, aRow = assets.map(row), aDwOf = assets.map((a) => dOf(a));
  const info = new Map();
  for (const t of cands) {
    let near = 1e9, ni = -1; for (let i = 0; i < assets.length; i++) { const d = dist(map, assets[i], t); if (d < near) { near = d; ni = i; } }
    let rowD = 1e9; const r = row(t); for (const ar of aRow) rowD = Math.min(rowD, RW.gap(ar, r));
    info.set(t, { dw: dOf(t), r, near, nearA: ni >= 0 ? assets[ni] : -1, aDw: ni >= 0 ? aDwOf[ni] : FD ? FD.max : halfDepth(map), rowD: assets.length ? rowD : 0, choke: choke(t) });
  }
  return { id, assets, cands, info, air, ground, threatened, half: FD ? FD.max : halfDepth(map), row };
}
function siteScore(k, t, C, st, map, side, layout, mine) {
  const I = C.info.get(t), dw = I.dw, r = I.r, near = I.near, nearA = I.nearA, rowD = I.rowD, aDw = I.aDw, choke = I.choke;
  const spaced = (kind) => !mine.blk[kind].has(t);
  switch (k) {
    case 'wall': case 'tanktrap': {
      if (layout !== 'ring') { // a line just behind the wall / front, in front of what we hold (checker: every other tile of that line)
        const d0 = k === 'wall' ? 2 : 3; if (Math.abs(dw - d0) > 1) return null;
        if (layout === 'checker' && (r + dw) % 2) return null;
        return -3 * Math.abs(dw - d0) - 0.25 * rowD + 1.5 * choke + (mine.blk.line.has(t) ? 1 : 0);
      }
      // battle (or ring layout): close the approach to the most threatened asset
      const tgt = C.threatened.length ? C.threatened : C.assets; let dd = 1e9; for (const a of tgt) dd = Math.min(dd, dist(map, a, t));
      if (dd !== 2) return null;
      return -0.5 * dw + 1.5 * choke;
    }
    case 'mines': {
      if (dw < 2 || dw > 7 || !spaced('mines')) return null;
      return -Math.abs(dw - 4) - 0.3 * rowD + 1.2 * choke;
    }
    case 'gunnest': {
      if (near < 1 || near > 3 || dw > aDw || !spaced('gunnest')) return null;
      return -2 * Math.abs(near - 2) - 0.1 * dw + (C.threatened.includes(nearA) ? 3 : 0);
    }
    case 'sam': {
      if (!spaced('sam') || dw < 2) return null;
      let cov = 0, fresh = 0;
      for (const a of C.assets) if (dist(map, a, t) <= FX.KINDS.sam.samRange) { cov++; if (!mine.blk.covered.has(a)) fresh++; }
      if (!cov) return null;
      return 4 * fresh + cov - 0.05 * dw;
    }
    case 'bunker': {
      if (near !== 1 || dw >= aDw) return null;
      return -aDw - 0.1 * dw + (C.threatened.includes(nearA) ? 4 : 0);
    }
    case 'radar': {
      if (!spaced('radar')) return null;
      return -Math.abs(dw - C.half * 0.5) - 0.3 * Math.abs(r - (map.H - 1) / 2);
    }
  }
  return null;
}
function bestSite(k, C, st, map, side, layout, mine, taken) {
  let best = -1, bv = -1e18;
  for (const t of C.cands) {
    if (taken.has(t)) continue;
    if (st._sim && (FX.at(st, t) || (R.groundAt(st, t) && R.groundAt(st, t).side !== side))) continue; // shared sim context: re-check the tile
    const v = siteScore(k, t, C, st, map, side, layout, mine); if (v == null) continue;
    if (v > bv || (v === bv && (side === 'red' ? t < best : t > best))) { bv = v; best = t; }
  }
  return best;
}
// Adds { fort, t } builds to orders; returns credits left. o = { mode: 'auto'|'dig'|'none', defense, strat }.
function planForts(st, map, side, credits, orders, o = {}) {
  if (!st.fortify || !(map.wall || map.kind === 'grid')) return credits; // Warfront halves, or a historical scenario map (no wall: own front line, see frontDepth)
  const defense = o.defense || null;
  let mode = o.mode || (defense && defense.posture === 'dig' ? 'dig' : defense && defense.posture === 'none' ? 'none' : 'auto');
  if (mode === 'none') return credits;
  const plan = planFor(o.strat, defense);
  const share = Math.min(0.6, plan.share * (mode === 'dig' ? 2.2 : 1));
  const reserve = st.wall ? 0 : 4; // battle: keep some credits for units
  let budget = Math.min(credits * share, credits - reserve);
  const cheapest = Math.min(...FX.KIND_IDS.map((id) => FX.KINDS[id].cost));
  const light = !!(defense && defense.posture === 'light');
  if (budget < cheapest && !light) return credits;
  if (budget < cheapest && credits - reserve < cheapest) return credits;
  const C = context(st, map, side);
  if (!C.assets.length || !C.cands.length) return credits;
  const mine = (st.forts || []).filter((f) => f.side === side && f.hp > 0).map((f) => ({ k: f.k, t: f.t }));
  // spacing / adjacency lookups, kept up to date as we pick (the scorers run for every candidate tile)
  mine.blk = { mines: new Set(), gunnest: new Set(), sam: new Set(), radar: new Set(), line: new Set(), covered: new Set() };
  const note = (f) => {
    const sep = SEP[f.k]; if (sep) for (const v of within(map, f.t, sep - 1)) mine.blk[f.k].add(v);
    if (f.k === 'wall' || f.k === 'tanktrap') for (const v of map._prep.nb[f.t]) mine.blk.line.add(v);
    if (f.k === 'sam') for (const a of C.assets) if (dist(map, a, f.t) <= FX.KINDS.sam.samRange) mine.blk.covered.add(a);
  };
  for (const f of mine) note(f);
  const w = { ...plan.w };
  w.sam = (w.sam || 0) * (1 + Math.min(2, C.air * 0.25)); w.radar = (w.radar || 0) * (C.air > 2 ? 1.5 : 1);
  if (C.threatened.length) { w.gunnest = (w.gunnest || 0) * 1.6 + 0.3; w.bunker = (w.bunker || 0) * 1.5 + 0.3; w.mines = (w.mines || 0) * 0.6; }
  const sumW = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  const T = Math.min(FX.LIMITS.total, Math.round((4 + 2 * C.assets.length) * (plan.share / DEFAULT.share) * (mode === 'dig' ? 1.6 : 1)));
  const have = {}; for (const f of mine) have[f.k] = (have[f.k] || 0) + 1;
  const taken = new Set(); const dead = new Set();
  const picks = st._sim ? 1 : FX.LIMITS.perTurn; // look-ahead sims: one structure per simulated turn (cost; the real turn plans all of them)
  const affordable = () => FX.KIND_IDS.some((id) => w[id] > 0 && !dead.has(id) && FX.KINDS[id].cost <= budget && (have[id] || 0) < FX.KINDS[id].max);
  // 'light' = fewer structures, not none: a small budget (halved share; build phase after sites; low-credit scenarios) may only
  // cover the cheapest kind, and if that kind has no site here (e.g. a checker layout with no tank-trap tile) nothing got built.
  // Allow exactly one structure: raise the budget to the cheapest kind that has a site, never touching the unit reserve.
  const lightFloor = () => {
    if (!light || taken.size || affordable()) return;
    const costs = FX.KIND_IDS.filter((id) => w[id] > 0 && !dead.has(id) && (have[id] || 0) < FX.KINDS[id].max).map((id) => FX.KINDS[id].cost).sort((a, b) => a - b);
    for (const c of costs) { if (c > credits - reserve) break; if (c > budget) { budget = c; if (affordable()) return; } }
  };
  for (let n = 0; n < picks; n++) {
    lightFloor();
    let k = null, kv = -1e9;
    for (const id of FX.KIND_IDS) {
      if (dead.has(id) || !(w[id] > 0)) continue; const K = FX.KINDS[id];
      if ((have[id] || 0) >= K.max || K.cost > budget) continue;
      const want = Math.max(1, Math.round((w[id] / sumW) * T)); const def = (want - (have[id] || 0)) / want;
      if (def <= 0) continue;
      if (def > kv || (def === kv && id < k)) { kv = def; k = id; }
    }
    if (!k) break;
    const t = bestSite(k, C, st, map, side, plan.layout, mine, taken);
    if (t < 0) { dead.add(k); n--; if (dead.size >= FX.KIND_IDS.length) break; continue; }
    orders.builds.push({ fort: k, t }); taken.add(t); mine.push({ k, t }); note({ k, t }); have[k] = (have[k] || 0) + 1;
    budget -= FX.KINDS[k].cost; credits -= FX.KINDS[k].cost;
  }
  return credits;
}
// Material value of the structures a side holds (look-ahead evaluation; a bit below units of the same price,
// so the search only fortifies when the simulated turns show it pays off).
function material(st, side) {
  let v = 0; for (const f of st.forts || []) if (f.side === side && f.hp > 0) { const K = FX.KINDS[f.k]; v += K.cost * (f.hp / K.hp) * (f.left > 0 ? 0.6 : 1); }
  return v * 0.8;
}
// Visible enemy structure worth a ranged strike from tile t within reach (SAM sites first, then nests, radar, others).
const PRIO = { sam: 5, gunnest: 4, radar: 3, bunker: 2, wall: 1, tanktrap: 0.5 };
function strikeTarget(st, map, side, t, reach) {
  let best = null, bv = -1e9;
  for (const f of st.forts || []) {
    if (f.side === side || f.hp <= 0 || (FX.KINDS[f.k].hidden && !f.rev)) continue;
    const d = dist(map, t, f.t); if (d > reach) continue;
    const v = (PRIO[f.k] || 0) * 10 - d - f.hp * 0.1; if (v > bv || (v === bv && best && f.id < best.id)) { bv = v; best = f; }
  }
  return best;
}
module.exports = { PLANS, planFor, normalizeFort, normalizeDefense, planForts, material, strikeTarget, siteScore };
