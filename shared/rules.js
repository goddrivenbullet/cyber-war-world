'use strict';
const MV = require('./movement');
// Authoritative turn rules. Pure functions over a plain JSON state, deterministic
// for a given seed. ALL "hacking" here is a simulated game mechanic.
const { zetaRng } = require('./zeta');
const { prepareMap } = require('./gen');
const { dist, cube, within, topoOf } = require('./hex');
const BK = require('./breaker');
const FX = require('./fortify'); // FORTIFY=1: walls, traps, gunner nests, SAM sites, bunkers, radar (shared/fortify.js)
const { env: ENV } = require('./host'); // portable: no process.env in the core

const SIDES = ['red', 'blue'];
const SIDE_ID = { red: 1, blue: 2 };
const OTHER = { red: 'blue', blue: 'red' };
// Units are fielded DESIGNS (shared/designs.js + shared/physics.js). UNIT = the starting designs' derived stats.
const DZ = require('./designs');
const UNIT = DZ.BASE;
// Stats of a unit's design: the owning side's library, else a starting design.
function spec(st, u) { const l = st.lib && st.lib[u.side]; const d = l && l[u.d]; return (d && d.s) || DZ.BASE[u.d] || DZ.BASE[u.type] || DZ.BASE.inf; }
const hexKmOf = (map) => map.hexKm || MV.hexKm(map.W);
// Days per turn: 1 unless a scenario map sets map.turnDays (historical scenarios shorten the turn so modern speeds suit a battlefield-sized map).
const turnDaysOf = (map) => (map && map.turnDays > 0 ? map.turnDays : MV.daysPerTurn);
const TERRAIN = { p: { def: 1, cost: 1 }, f: { def: 1.25, cost: 1 }, m: { def: 1.5, cost: 2 }, d: { def: 0.9, cost: 1 }, u: { def: 1.4, cost: 1 } };
const DC_FW = 20, DC_FW_STEP = 10, IDS_MAX = 3;
// Win only by TOTAL ELIMINATION (no units, no datacenters; this world has no separate cities).
// No turn-limit draws: stalls are broken by the staged stalemate-breaker (shared/breaker.js).
// maxTurns is only an anti-infinite-loop ceiling (TURN_CEILING, default 5000) that logs an anomaly.
// WARFRONT mode (map.kind 'warfront'): while st.wall is set (the timed build phase) nothing crosses the centre wall,
// fog stops at the wall, and only harden/recon cyber ops are allowed. Sides may place datacenters (build phase only)
// and war factories on their own half, and produce from both. The engine lowers the wall after BUILD_MS.
const WF = { dcCost: 8, maxDcs: 8, dcSpacing: 3, factoryCost: 6, maxFactories: 6, unitCap: +(ENV.UNIT_CAP || 150), startCredits: 40 };
const wallOf = (map) => (map && map.wall) || null;
// Curved maps (map.topo, MAP_GROWTH): the wall, the halves and the depth behind the wall come from the topology (shared/topo.js).
const HALF_NAME = [null, 'red', 'blue'];
function inWall(map, t) { const w = wallOf(map); if (!w) return false; if (map.topo) return topoOf(map).front.half[t] === 0; const q = t % map.W; return q >= w.q0 && q <= w.q1; }
function halfOf(map, t) { const w = wallOf(map); if (!w) return null; if (map.topo) return HALF_NAME[topoOf(map).front.half[t]]; const q = t % map.W; return q < w.q0 ? 'red' : q > w.q1 ? 'blue' : null; }
// Warfront economy for this map: the classic numbers on flat maps; growing maps scale the unit cap, the opening purse and the
// territory income with the battlefield (map.econ, set by the generator) so a bigger world is not just emptier.
function wfOf(map) { return map && map.econ ? (map._wf || setHidden(map, '_wf', { ...WF, ...map.econ })) : WF; }
function setHidden(o, k, v) { Object.defineProperty(o, k, { value: v, enumerable: false, configurable: true }); return v; }
const RULES = { maxTurns: BK.CEILING, breaker: BK.BRK, missileEvery: 4, missileCap: 3, botBase: 4, botSqrt: 2.5, botCap: 14, cyberCellCap: 4, maxProjects: 1, orbitDecay: 0.15 };

// Initiative alternates every turn; the seed's parity picks who starts, `initFlip` hands it to the other side
// (a full colour swap of a match = swapHomes map + initFlip).
function firstSide(st) { return (st.turn + (st.seed & 1) + (st.initFlip | 0)) % 2 ? 'red' : 'blue'; }
function newGame(map, opts = {}) {
  prepareMap(map);
  const owner = new Array(map.W * map.H).fill(0);
  for (const s of SIDES) for (const r of map.homeRegions[s]) for (const t of map._prep.regionTiles[r] || []) owner[t] = SIDE_ID[s];
  const st = {
    seed: (opts.seed ?? map.seed) >>> 0, turn: 0, maxTurns: opts.maxTurns || RULES.maxTurns, prog: 0, initFlip: opts.initFlip ? 1 : 0,
    owner, units: [], nextId: 1, winner: null, reason: null, lastAct: 0, act: 0, lost: { red: { hack: 0, seize: 0 }, blue: { hack: 0, seize: 0 } },
    dcs: map.dcs.map((d) => { const fw = d.home ? DC_FW : d.capital ? 20 : 12; return { owner: d.home ? SIDE_ID[d.home] : 0, fw, fwMax: fw + (d.capital ? 10 : 0), ids: (d.home ? 1 : 0) + (d.capital ? 1 : 0), blackout: 0 }; }),
    sides: {}, events: [], log: [],
    lib: { red: DZ.baseLibrary(!!map.wall), blue: DZ.baseLibrary(!!map.wall) }, rd: { red: [], blue: [] }, seq: { red: 0, blue: 0 }, built: { red: {}, blue: {} },
  };
  if (map.wall) { st.wall = true; st.mapRev = 0; }
  if (opts.fortify ?? FX.defaultOn(ENV)) { st.fortify = true; st.forts = []; st.nextFid = 1; }
  // Mirror the opening: both sides start with the same number of land tiles
  // (the larger side gives up its tiles farthest from its home datacenters).
  const cnt = (id) => owner.reduce((a, o) => a + (o === id ? 1 : 0), 0);
  const big = cnt(1) > cnt(2) ? 1 : 2, diff = Math.abs(cnt(1) - cnt(2));
  if (diff) {
    const homeT = map.dcs.filter((d) => d.home && SIDE_ID[d.home] === big).map((d) => d.t);
    const tiles = []; owner.forEach((o, t) => { if (o === big && !map._prep.dcAt.has(t)) tiles.push([homeT.length ? Math.min(...homeT.map((h) => dist(map, h, t))) : 0, t]); });
    tiles.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let i = 0; i < diff && i < tiles.length; i++) owner[tiles[i][1]] = 0;
  }
  for (const s of SIDES) {
    st.sides[s] = { credits: map.wall ? wfOf(map).startCredits : 12, missiles: 1, disrupted: 0, recon: 0, kills: 0, losses: 0 };
    map.dcs.forEach((d, i) => { if (d.home === s) owner[d.t] = SIDE_ID[s]; });
    const homes = map.dcs.map((d, i) => i).filter((i) => map.dcs[i].home === s);
    const roster = map.wall ? ['inf', 'inf'] : ['armor', 'inf', 'inf', 'armor', 'inf', 'drone', 'inf']; // warfront: they build their own army
    roster.forEach((type, k) => { const t = freeTileNear(st, map, map.dcs[homes[k % homes.length]].t, s); if (t >= 0) spawn(st, s, type, t); });
  }
  BK.initBreaker(st, map, { red: territory(st, 'red'), blue: territory(st, 'blue') });
  return st;
}

function spawn(st, side, design, t) {
  const sp = spec(st, { side, d: design, type: design });
  const u = { id: st.nextId++, side, type: sp.role, d: design, t, hp: sp.hp };
  st.units.push(u); return u;
}
function groundAt(st, t) { return st.units.find((u) => u.t === t && u.hp > 0 && spec(st, u).ground); }
function freeTileNear(st, map, t0, side) {
  const seen = new Set([t0]), q = [t0];
  while (q.length) {
    const t = q.shift();
    if (!groundAt(st, t) && (st.owner[t] === SIDE_ID[side] || t === t0)) return t;
    if (dist(map, t0, t) > 2) continue;
    for (const v of map._prep.nb[t]) if (!seen.has(v)) { seen.add(v); q.push(v); }
  }
  return -1;
}
function dcCount(st, side) { return st.dcs.filter((d) => d.owner === SIDE_ID[side]).length; }
function activeDcs(st, side) { return st.dcs.filter((d) => d.owner === SIDE_ID[side] && d.blackout <= 0).length; }
function botCapacity(st, side) {
  // Diminishing returns: sqrt in owned datacenters, hard cap (kills the DC snowball).
  // Cyber-cell designs add compute, bounded by physics (compute/bandwidth) and a shared cap.
  let cells = 0; for (const u of st.units) if (u.side === side && u.hp > 0 && u.type === 'cyber') cells += spec(st, u).bots || 0;
  const b = Math.min(RULES.botCap, Math.round(RULES.botBase + RULES.botSqrt * Math.sqrt(activeDcs(st, side)))) + Math.min(RULES.cyberCellCap, cells);
  return st.sides[side].disrupted > 0 ? Math.floor(b * 0.6) : b;
}
function territory(st, side) { let n = 0; for (const o of st.owner) if (o === SIDE_ID[side]) n++; return n; }

// Supply: tiles connected through own territory to an active own datacenter.
function supplyMap(st, map, side) {
  const id = SIDE_ID[side], ok = new Uint8Array(map.W * map.H), q = [];
  map.dcs.forEach((d, i) => { if (st.dcs[i].owner === id && st.dcs[i].blackout <= 0) { ok[d.t] = 1; q.push(d.t); } });
  while (q.length) { const t = q.pop(); for (const v of map._prep.nb[t]) if (!ok[v] && st.owner[v] === id) { ok[v] = 1; q.push(v); } }
  return ok;
}

// Vision / fog of war. Owning datacenters boosts intel (wider radius).
function visibility(st, map, side) {
  const vis = new Uint8Array(map.W * map.H);
  const bonus = Math.floor(dcCount(st, side) / 3) + (st.sides[side].recon > 0 ? 2 : 0);
  const mark = (t0, r) => { for (const v of within(map, t0, r)) vis[v] = 1; }; // hex ball of radius r (same set as the old grid BFS)
  const hk = hexKmOf(map), T = map.topo ? topoOf(map) : null, hz = T ? T.horizon : Infinity; // curved maps: ground sensors stop at the horizon
  for (const u of st.units) if (u.side === side && u.hp > 0) { const sp = spec(st, u); const r = sp.orbital ? Math.floor(sp.sensorKm / hk) : 2 + Math.floor(sp.sensorKm / hk) + (sp.air ? 2 : 0); mark(u.t, (sp.orbital || sp.air ? r : Math.min(r, hz)) + bonus); }
  map.dcs.forEach((d, i) => { if (st.dcs[i].owner === SIDE_ID[side]) mark(d.t, 3 + bonus); });
  if (st.fortify && st.forts) for (const f of st.forts) if (f.side === side && f.hp > 0) mark(f.t, FX.ready(f) && FX.KINDS[f.k].sight ? FX.KINDS[f.k].sight : 1);
  if (st.wall && map.wall) for (let t = 0; t < vis.length; t++) if (vis[t] && halfOf(map, t) !== side) vis[t] = 0; // the wall blocks sight too
  return vis;
}

// What one commander is allowed to see (sent to AI containers).
function sideView(st, map, side) {
  const vis = visibility(st, map, side);
  return {
    side, turn: st.turn, maxTurns: st.maxTurns, seed: st.seed, initFlip: st.initFlip | 0, owner: st.owner.slice(), winner: st.winner, breaker: st.brk ? { ...st.brk, terr: { ...st.brk.terr } } : null, prog: st.prog || 0,
    units: st.units.filter((u) => u.hp > 0 && (u.side === side || vis[u.t])).map((u) => ({ ...u })),
    dcs: st.dcs.map((d, i) => (d.owner === SIDE_ID[side] || vis[map.dcs[i].t] ? { ...d } : { owner: d.owner, fw: null, fwMax: null, ids: null, blackout: 0 })),
    me: { ...st.sides[side], bots: botCapacity(st, side) },
    lib: libView(st, side, vis), rd: (st.rd && st.rd[side] || []).map((p) => ({ ...p })), seq: st.seq ? st.seq[side] : 0,
    enemy: { dcs: dcCount(st, OTHER[side]), territory: territory(st, OTHER[side]) },
    visible: Array.from(vis), wall: !!st.wall, mapRev: st.mapRev | 0, mode: map.kind,
    ...(st.fortify ? { fortify: true, forts: FX.viewFor(st, side, vis) } : {}),
  };
}
// Turn a side view back into a (belief) state the rules can simulate.
// Own library in full; for the enemy only the designs of units currently in sight (intel).
function libView(st, side, vis) {
  const foe = OTHER[side], seen = {};
  if (st.lib) for (const u of st.units) if (u.side === foe && u.hp > 0 && vis[u.t] && st.lib[foe][u.d]) seen[u.d] = st.lib[foe][u.d];
  return { [side]: st.lib ? st.lib[side] : DZ.baseLibrary(), [foe]: { ...DZ.baseLibrary(true), ...seen } };
}
function stateFromView(view) {
  const st = { seed: view.seed, initFlip: view.initFlip | 0, turn: view.turn, maxTurns: view.maxTurns, prog: view.prog || 0, brk: view.breaker ? { ...view.breaker, terr: { ...view.breaker.terr } } : null, owner: view.owner.slice(), units: view.units.map((u) => ({ ...u })),
    nextId: 1e6, winner: null, reason: null, events: [], log: [], sides: {}, lastAct: view.turn, act: 0, lost: { red: { hack: 0, seize: 0 }, blue: { hack: 0, seize: 0 } },
    dcs: view.dcs.map((d) => ({ owner: d.owner, fw: d.fw ?? 15, fwMax: d.fwMax ?? 20, ids: d.ids ?? 1, blackout: d.blackout || 0 })) };
  st.sides[view.side] = { ...view.me };
  st.lib = view.lib || { red: DZ.baseLibrary(), blue: DZ.baseLibrary() }; st.rd = { red: [], blue: [] }; st.rd[view.side] = (view.rd || []).map((p) => ({ ...p })); st.seq = { red: 0, blue: 0 }; st.seq[view.side] = view.seq || 0;
  st.sides[OTHER[view.side]] = { credits: 10, missiles: 1, disrupted: 0, recon: 0, kills: 0, losses: 0 };
  st.act = actCount(st);
  if (view.wall) st.wall = true;
  if (view.fortify) { st.fortify = true; st.forts = (view.forts || []).map((f) => ({ ...f })); st.nextFid = 1e6; }
  return st;
}
function actCount(st) { return st.sides.red.kills + st.sides.blue.kills + st.sides.red.losses + st.sides.blue.losses + (st.lost.red.hack + st.lost.red.seize + st.lost.blue.hack + st.lost.blue.seize); }
function clone(st) {
  return { ...st, built: st.built ? { red: { ...st.built.red }, blue: { ...st.built.blue } } : st.built, rd: st.rd ? { red: st.rd.red.map((p) => ({ ...p })), blue: st.rd.blue.map((p) => ({ ...p })) } : st.rd, lib: st.lib ? { red: st.lib.red, blue: st.lib.blue } : st.lib, seq: st.seq ? { ...st.seq } : st.seq, brk: st.brk ? { ...st.brk, terr: { ...st.brk.terr } } : null, lost: { red: { ...st.lost.red }, blue: { ...st.lost.blue } }, owner: st.owner.slice(), units: st.units.map((u) => ({ ...u })), dcs: st.dcs.map((d) => ({ ...d })),
    sides: { red: { ...st.sides.red }, blue: { ...st.sides.blue } }, events: [], log: [], ...(st.forts ? { forts: FX.cloneList(st.forts), _fortAt: undefined } : {}) };
}

// Shortest path: A* over a bucket queue (integer terrain costs, admissible hex-distance heuristic, so
// the path cost equals Dijkstra's). Search arrays are reused per map (generation stamps), so a turn
// with hundreds of moves does not allocate. Enemy ground units block except at the goal.
function pathPrep(map) {
  const P = map._prep; if (P.cubeQ) return P;
  const N = map.W * map.H; P.cubeQ = new Int32Array(N); P.cubeR = new Int32Array(N);
  for (let t = 0; t < N; t++) { const c = cube(map.W, t); P.cubeQ[t] = c[0]; P.cubeR[t] = c[2]; }
  P.pPrev = new Int32Array(N); P.pCost = new Int32Array(N); P.pStamp = new Int32Array(N); P.pGen = 0;
  return P;
}
function hexDist(P, a, b) { const dq = P.cubeQ[a] - P.cubeQ[b], dr = P.cubeR[a] - P.cubeR[b]; return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)); }
// AI look-ahead states (st._sim) reuse paths found earlier for the same start, goal, movement mode and
// side, as long as no enemy ground unit now sits on the path; real turns always search exactly.
function pathTo(st, map, unit, goal, occ) {
  if (unit.t === goal) return [];
  if (!st._sim) return pathSearch(st, map, unit, goal, occ);
  const sp = spec(st, unit), mode = sp.air || sp.orbital ? 'a' : sp.naval ? 'n' : 'g';
  const P = map._prep, cache = P.pathCache || (P.pathCache = new Map());
  // numeric key (same fields as the old string key: start, goal, movement mode, side when it matters, wall): no string building per lookup
  const key = ((((unit.t * map.W * map.H + goal) * 3 + (mode === 'a' ? 0 : mode === 'n' ? 1 : 2)) * 3 + (mode === 'g' || st.wall ? (unit.side === 'red' ? 1 : 2) : 0)) * 2 + (st.wall ? 1 : 0));
  const hit = cache.get(key);
  if (hit !== undefined) {
    if (mode !== 'g' || !occ) return hit.slice();
    let ok = true; for (let i = 0; i < hit.length - 1; i++) { const o = occ.get(hit[i]); if (o && o.side !== unit.side) { ok = false; break; } }
    if (ok) return hit.slice();
  }
  const p = pathSearch(st, map, unit, goal, occ);
  if (cache.size > 50000) cache.clear();
  if (p) cache.set(key, p.slice()); return p; // no-path results are not cached (blockers move)
}
const FRIEND_JAM = +(ENV.FRIEND_JAM ?? 3); // Warfront maps only (150-unit armies on a split map), real moves only: look-ahead sims keep the occupancy-free cached paths
function pathSearch(st, map, unit, goal, occ) {
  const P = pathPrep(map), prev = P.pPrev, cost = P.pCost, stamp = P.pStamp;
  const gen = ++P.pGen; if (gen > 2e9) { stamp.fill(0); P.pGen = 1; }
  const sp = spec(st, unit), air = sp.air || sp.orbital, naval = sp.naval;
  if (naval && map.terrain[goal] !== '.') return null;
  const T = map.terrain, nb = P.nb, start = unit.t;
  const fx = st.fortify && st.forts && st.forts.length > 0;
  const lock = st.wall && map.wall ? unit.side : null; // build phase: stay on your own half (all domains)
  if (lock && halfOf(map, goal) !== lock) return null;
  const TH = map.topo ? topoOf(map).h : null; // curved maps: the topology's admissible distance (wraps, great circles)
  const buckets = []; const h0 = TH ? TH(start, goal) : hexDist(P, start, goal); buckets[h0] = [start]; stamp[start] = P.pGen; cost[start] = 0;
  for (let f = h0; f < buckets.length; f++) {
    const bk = buckets[f]; if (!bk) continue;
    for (let i = 0; i < bk.length; i++) {
      const t = bk[i], c = cost[t];
      if (c + (TH ? TH(t, goal) : hexDist(P, t, goal)) !== f) continue; // stale entry
      if (t === goal) { const p = []; let x = goal; while (x !== start) { p.push(x); x = prev[x]; } return p.reverse(); }
      if (c > 400) continue;
      for (const v of nb[t]) {
        if (naval ? T[v] !== '.' : (!air && T[v] === '.')) continue;
        if (lock && halfOf(map, v) !== lock) continue;
        let jam = 0; // a friendly ground unit on the tile blocks this turn: route around it if that is cheap (beta-tester fix: build-phase gridlock)
        if (!air && !naval && occ && v !== goal) { const o = occ.get(v); if (o && o.side !== unit.side) continue; if (o && o !== unit && !st._sim && map.wall) jam = FRIEND_JAM; }
        const nc = c + (air || naval ? 1 : TERRAIN[T[v]].cost + (fx ? FX.pathCost(st, unit.side, v) : 0)) + jam;
        if (stamp[v] !== P.pGen || nc < cost[v]) { stamp[v] = P.pGen; cost[v] = nc; prev[v] = t; (buckets[nc + (TH ? TH(v, goal) : hexDist(P, v, goal))] ||= []).push(v); }
      }
    }
    buckets[f] = null;
  }
  return null;
}

// Penetration vs protection (mm RHA): overmatch caps at 1.25, under-match floors at 0.35.
// EW weapons only affect autonomous systems.
function penFactor(A, D) {
  if (A.ew > 0) return Math.max(0.1, 1.2 * (D.autonomy || 0));
  return Math.max(0.35, Math.min(1.25, Math.sqrt((A.pen || 0) / ((D.prot || 0) + 20))));
}
function combat(st, map, att, def, rng) {
  const ter = TERRAIN[map.terrain[def.t]].def;
  const dcBonus = map._prep.dcAt.has(def.t) && st.dcs[map._prep.dcAt.get(def.t)].owner === SIDE_ID[def.side] ? 1.2 : 1;
  const sup = (u) => (st._supply[u.side][u.t] && st.sides[u.side].disrupted <= 0 ? 1 : 0.75);
  const A = spec(st, att), D = spec(st, def);
  const pw = (u, S) => S.atk * (0.5 + 0.5 * Math.max(0, u.hp) / S.hp) * sup(u);
  const dmg = (pw(att, A) * penFactor(A, D) * 1.6 * (0.85 + rng() * 0.3)) / (ter * dcBonus * (st.fortify ? FX.cover(st, def) : 1));
  const counter = pw(def, D) * penFactor(D, A) * 0.7 * (0.85 + rng() * 0.3);
  def.hp -= dmg; att.hp -= counter;
  st.events.push({ k: 'battle', t: def.t, from: att.t, side: att.side });
  for (const u of [def, att]) if (u.hp <= 0) { st.sides[u.side].losses++; st.sides[OTHER[u.side]].kills++; st.prog = (st.prog || 0) + 1; }
}

function claim(st, map, t, side) {
  st.owner[t] = SIDE_ID[side];
  const i = map._prep.dcAt.get(t);
  if (i !== undefined && st.dcs[i].owner !== SIDE_ID[side]) {
    const d = st.dcs[i]; if (d.owner) st.lost[OTHER[side]].seize++; st.prog = (st.prog || 0) + 1; d.owner = SIDE_ID[side]; d.fw = Math.ceil(d.fwMax / 2); d.blackout = 0;
    st.events.push({ k: 'capture', dc: i, side });
    st.log.push(`${side.toUpperCase()} army seizes ${map.dcs[i].name}`);
  }
}

// orders: { red: {...}, blue: {...} } each { moves:[{id,to,strike?}], cyber:[{op,dc?,bots}], strikes:[{t}], builds:[{type,dc}|{upgrade,dc}] }
function resolveTurn(st, map, orders) {
  prepareMap(map);
  if (st.winner) return st;
  st.turn++; st.events = []; st.log = [];
  const before = { red: strength(st, 'red'), blue: strength(st, 'blue') };
  const rng = zetaRng(st.seed, 1000 + st.turn);
  const O = { red: orders.red || {}, blue: orders.blue || {} };
  if (st.wall && map.wall) for (const s of SIDES) { // build phase: no fire, no hacking, nothing crosses the wall
    O[s] = { ...O[s], strikes: [], cyber: (O[s].cyber || []).filter((c) => c.op === 'harden' || c.op === 'recon'),
      moves: (O[s].moves || []).filter((m) => m.to == null || halfOf(map, m.to) === s).map((m) => ({ id: m.id, ...(m.to != null ? { to: m.to } : {}) })) };
  }
  if (!st.wall && st.brk && st.brk.level >= BK.BRK.forceLevel) for (const s of SIDES) O[s] = BK.forcedMoves(st, map, s, O[s], (u) => nearestEnemyTile(st, map, u));
  st._supply = { red: supplyMap(st, map, 'red'), blue: supplyMap(st, map, 'blue') };

  // 1) Cyber phase (simultaneous). Bots = compute capacity from owned datacenters.
  const harden = new Map();
  const budget = {};
  for (const s of SIDES) {
    budget[s] = botCapacity(st, s);
    for (const c of O[s].cyber || []) {
      if (c.op !== 'harden') continue;
      const b = Math.min(c.bots | 0, budget[s]); if (b <= 0 || !st.dcs[c.dc] || st.dcs[c.dc].owner !== SIDE_ID[s]) continue;
      budget[s] -= b; harden.set(c.dc, (harden.get(c.dc) || 0) + b);
    }
  }
  for (const [i, b] of harden) { const d = st.dcs[i]; d.fw = Math.min(d.fwMax, d.fw + b * 2); }
  const hacks = [];
  for (const s of SIDES) for (const c of O[s].cyber || []) {
    if (c.op === 'harden') continue;
    const b = Math.min(c.bots | 0, budget[s]); if (b <= 0) continue; budget[s] -= b;
    hacks.push({ side: s, ...c, bots: b });
  }
  for (const h of hacks.sort((a, b) => (a.side === b.side ? 0 : a.side === firstSide(st) ? -1 : 1))) {
    const s = h.side, foe = OTHER[s];
    const src = nearestOwnDc(st, map, s, h.dc != null ? map.dcs[h.dc]?.t : null);
    if (h.op === 'hack') {
      const d = st.dcs[h.dc]; if (!d || d.owner === SIDE_ID[s]) continue;
      const shield = harden.get(h.dc) || 0;
      let hits = 0;
      for (let k = 0; k < h.bots - shield; k++) if (rng() >= d.ids * 0.17) hits++;
      d.fw -= hits;
      let ok = false;
      if (d.fw <= 0) {
        const guard = groundAt(st, map.dcs[h.dc].t);
        if (guard && guard.side !== s) { d.blackout = 2; d.fw = 3; st.log.push(`${s.toUpperCase()} hackers black out ${map.dcs[h.dc].name} (troops hold the building)`); }
        else {
          const prevOwner = d.owner; if (prevOwner) st.lost[foe].hack++; st.prog = (st.prog || 0) + 1;
          d.owner = SIDE_ID[s]; d.fw = Math.ceil(d.fwMax * 0.4); d.blackout = 0; ok = true;
          st.owner[map.dcs[h.dc].t] = SIDE_ID[s];
          st.events.push({ k: 'flip', dc: h.dc, side: s });
          st.log.push(`${s.toUpperCase()} cyber team takes over ${map.dcs[h.dc].name}${prevOwner ? '' : ' (neutral)'}`);
        }
      }
      st.events.push({ k: 'hack', from: src, dc: h.dc, side: s, ok, bots: h.bots });
    } else if (h.op === 'disrupt') {
      const idsSum = st.dcs.filter((d) => d.owner === SIDE_ID[foe]).reduce((a, d) => a + d.ids, 0);
      const p = Math.max(0.05, Math.min(0.55, 0.08 + 0.035 * h.bots - 0.02 * idsSum));
      const ok = rng() < p;
      if (ok) { st.sides[foe].disrupted = 2; st.log.push(`${s.toUpperCase()} disrupts ${foe.toUpperCase()} supply & comms`); }
      const tgt = nearestOwnDc(st, map, foe, null);
      st.events.push({ k: 'disrupt', from: src, to: tgt, side: s, ok, bots: h.bots });
    } else if (h.op === 'recon') {
      st.sides[s].recon = 2;
    }
  }

  // 2) Missile strikes (stockpile) — precision fires on a visible tile.
  const init = firstSide(st) === 'red' ? ['red', 'blue'] : ['blue', 'red']; // same alternating initiative as movement
  const fx = !!st.fortify, shots = new Map(); // fortifications: per-SAM shots used this turn
  for (const s of init) for (const m of O[s].strikes || []) {
    if (st.sides[s].missiles <= 0) break;
    st.sides[s].missiles--;
    if (fx && FX.intercept(st, map, OTHER[s], m.t, shots, rng, 'missile')) { const fr = nearestOwnDc(st, map, s, m.t); st.events.push({ k: 'missile', from: fr != null ? map.dcs[fr].t : m.t, t: m.t, side: s, intercepted: 1 }); continue; }
    const target = groundAt(st, m.t) || st.units.find((u) => u.t === m.t && u.hp > 0);
    const i = map._prep.dcAt.get(m.t);
    if (target && target.side !== s) { target.hp -= 7; if (target.hp <= 0) { st.sides[target.side].losses++; st.sides[s].kills++; st.prog = (st.prog || 0) + 1; } }
    else if (i !== undefined && st.dcs[i].owner !== SIDE_ID[s]) { st.dcs[i].fw = Math.max(0, st.dcs[i].fw - 8); }
    else if (fx) { const f = FX.at(st, m.t); if (f && f.side !== s) FX.hit(st, map, f, 7, s, RX); }
    const from = nearestOwnDc(st, map, s, m.t);
    st.events.push({ k: 'missile', from: from != null ? map.dcs[from].t : m.t, t: m.t, side: s });
  }
  st.units = st.units.filter((u) => u.hp > 0);

  // 3) Movement & combat, interleaved red/blue (initiative alternates each turn).
  const hk = hexKmOf(map);
  const occ = new Map(); for (const u of st.units) if (spec(st, u).ground) occ.set(u.t, u);
  const first = firstSide(st); // initiative alternates; seed (or initFlip) picks who starts
  const queues = { red: (O.red.moves || []).slice(), blue: (O.blue.moves || []).slice() };
  const moved = new Set();
  const byId = new Map(); for (const u of st.units) byId.set(u.side + u.id, u);
  let turnSide = first;
  while (queues.red.length || queues.blue.length) {
    if (!queues[turnSide].length) turnSide = OTHER[turnSide];
    const qs = turnSide, mv = queues[qs].shift(); turnSide = OTHER[turnSide];
    const unit = mv && byId.get(qs + mv.id);
    if (!unit || unit.hp <= 0 || moved.has(unit.id)) continue;
    moved.add(unit.id);
    const S = spec(st, unit);
    let attacked = false;
    const mobile = S.kmPerDay > 0 && !S.orbital && !S.cyber;
    if (mobile && mv.to != null && mv.to !== unit.t && (S.naval ? map.terrain[mv.to] === '.' : map.terrain[mv.to] !== '.' || S.air)) {
      const path = pathTo(st, map, unit, mv.to, occ) || [];
      // Physical movement: km/day from the design's physics, terrain speed multipliers for its running gear,
      // hex size in km, time steps, leftover progress carried to the next turn (unit.progress).
      const mult = (tile) => (S.ground && S.terrain ? S.terrain[map.terrain[tile]] ?? 1 : 1);
      let pool = (unit.progress || 0) * hk, released = 0, stopped = false;
      const fresh = S.kmPerDay * turnDaysOf(map);
      const todo = path.slice();
      for (let sIdx = 0; sIdx < MV.STEPS_PER_TURN && !stopped && todo.length; sIdx++) {
        const upTo = (fresh * (sIdx + 1)) / MV.STEPS_PER_TURN; pool += upTo - released; released = upTo;
        while (todo.length) {
          const step = todo[0];
          const o = S.ground ? occ.get(step) : null;
          if (o && o.side !== unit.side) { // enemy in the way: only attack if we can reach contact this step
            const need = hk / mult(step);
            if (pool + 1e-9 >= need * 0.5) {
              combat(st, map, unit, o, rng); attacked = true;
              if (o.hp <= 0) occ.delete(step);
              if (o.hp <= 0 && unit.hp > 0 && pool + 1e-9 >= need && S.canCapture) { pool -= need; occ.delete(unit.t); unit.t = step; occ.set(step, unit); claim(st, map, step, unit.side); }
            }
            stopped = true; break;
          }
          if (o) { stopped = true; break; } // friendly ground unit blocks
          const bf = fx && S.ground ? FX.blockerAt(st, unit.side, step) : null;
          if (bf) { // enemy wall / nest / SAM / bunker / radar in the way: breach it (no step this turn)
            if (pool + 1e-9 >= (hk / mult(step)) * 0.5) { attacked = true; FX.breach(st, map, unit, bf, S, rng, RX); if (unit.hp <= 0) { st.sides[unit.side].losses++; st.sides[OTHER[unit.side]].kills++; st.prog = (st.prog || 0) + 1; occ.delete(unit.t); } }
            stopped = true; break;
          }
          const need = hk / mult(step);
          if (pool + 1e-9 >= need) {
            pool -= need; todo.shift();
            if (S.ground) { occ.delete(unit.t); unit.t = step; occ.set(step, unit); if (S.canCapture) claim(st, map, step, unit.side); } else unit.t = step;
            if (fx && S.ground && FX.enter(st, map, unit, step, S, RX)) { // minefield / tank trap: stop here
              if (unit.hp <= 0) { st.sides[unit.side].losses++; st.sides[OTHER[unit.side]].kills++; st.prog = (st.prog || 0) + 1; occ.delete(step); }
              pool = 0; stopped = true; break;
            }
          } else break;
        }
      }
      unit.progress = Math.max(0, Math.min(0.999999, pool / hk));
    }
    // Ranged fire: aircraft strike after moving; artillery, ships and orbital platforms fire if the target
    // is within weapon (or sensor footprint) range. Reach comes from the design's physics.
    if (fx && S.air && mv.strike != null && unit.hp > 0 && !attacked && S.atk > 0 && FX.intercept(st, map, OTHER[unit.side], unit.t, shots, rng, 'air')) { // SAM umbrella over the attacker
      unit.hp -= FX.KINDS.sam.dmg; if (unit.hp <= 0) { st.sides[unit.side].losses++; st.sides[OTHER[unit.side]].kills++; st.prog = (st.prog || 0) + 1; }
    }
    if (mv.strike != null && unit.hp > 0 && !attacked && S.atk > 0) {
      const reach = S.air ? 1 + Math.floor(S.weaponKm / hk) : S.orbital ? Math.floor(Math.min(S.sensorKm, 2500) / hk) : Math.floor(S.weaponKm / hk);
      const tgt = reach >= 1 || S.air ? st.units.find((x) => x.t === mv.strike && x.side !== unit.side && x.hp > 0 && !spec(st, x).cyber) : null;
      if (tgt && dist(map, unit.t, tgt.t) <= reach) {
        const T = spec(st, tgt);
        tgt.hp -= S.atk * penFactor(S, T) * (S.air ? 1 : 0.6) * (0.8 + rng() * 0.4);
        if (tgt.hp <= 0) { st.sides[tgt.side].losses++; st.sides[unit.side].kills++; st.prog = (st.prog || 0) + 1; if (occ.get(tgt.t) === tgt) occ.delete(tgt.t); }
        if (S.air) {
          // Air defence: IDS-linked SAM sites around datacenters + air-defence designs (directed energy, EW, rapid-fire guns) nearby.
          const near = map.dcs.findIndex((d, i) => st.dcs[i].owner === SIDE_ID[tgt.side] && dist(map, d.t, tgt.t) <= 2);
          if (near >= 0) unit.hp -= 1 + st.dcs[near].ids;
          let ad = 0; for (const x of st.units) if (x.side === tgt.side && x.hp > 0 && dist(map, x.t, tgt.t) <= 2) ad += spec(st, x).ad || 0;
          unit.hp -= Math.min(8, ad * 0.3);
        }
        st.events.push({ k: S.air ? 'drone' : 'fire', from: unit.t, t: tgt.t, side: unit.side });
      } else if (fx && !tgt) { // no unit there: hit an enemy structure on that tile
        const f = FX.at(st, mv.strike); const reachF = S.air ? 1 + Math.floor(S.weaponKm / hk) : S.orbital ? 0 : Math.floor(S.weaponKm / hk);
        if (f && f.side !== unit.side && reachF >= 1 && dist(map, unit.t, f.t) <= reachF && !(FX.KINDS[f.k].hidden && !f.rev)) {
          FX.hit(st, map, f, S.atk * penFactor(S, { prot: FX.KINDS[f.k].prot, autonomy: 0 }) * (S.air ? 1 : 0.6) * (0.8 + rng() * 0.4), unit.side, RX);
          st.events.push({ k: S.air ? 'drone' : 'fire', from: unit.t, t: f.t, side: unit.side });
        }
      }
    }
  }
  if (fx) FX.defensiveFire(st, map, rng, RX, shots, occ);
  st.units = st.units.filter((u) => u.hp > 0);

  // Zone of control: troops claim adjacent uncontested tiles.
  for (const u of st.units) {
    const S = spec(st, u); if (!S.ground || !S.canCapture) continue;
    for (const v of map._prep.nb[u.t]) {
      const o = occ.get(v); if (o) continue;
      if (map.terrain[v] === '.') continue;
      if (map._prep.dcAt.has(v)) continue; // datacenters must be entered or hacked
      if (st.wall && inWall(map, v)) continue;
      if (map._prep.nb[v].some((w) => { const e = occ.get(w); return e && e.side !== u.side; })) continue;
      st.owner[v] = SIDE_ID[u.side];
    }
  }
  // States: a side holding >60% of a state with no enemy troops in it takes the rest.
  map._prep.regionTiles.forEach((tiles, r) => {
    if (!tiles.length) return;
    for (const s of SIDES) {
      const id = SIDE_ID[s];
      let mine = 0; for (const t of tiles) if (st.owner[t] === id) mine++;
      if (mine / tiles.length <= 0.6 || mine === tiles.length) continue;
      if (tiles.some((t) => { const e = occ.get(t); return e && e.side !== s; })) continue;
      for (const t of tiles) if (!map._prep.dcAt.has(t)) st.owner[t] = id;
    }
  });

  // 4) R&D projects (identical rules and prices for both sides), then builds & upgrades at owned, powered datacenters.
  for (const s of SIDES) {
    const side = st.sides[s], rd = st.rd[s];
    for (const r of (O[s].research || []).slice(0, 1)) {
      if (rd.length >= RULES.maxProjects) break;
      const sp = DZ.stats(r.spec); if (!sp) continue;
      const price = DZ.rdCost(sp); if (side.credits < price) continue;
      side.credits -= price; rd.push({ spec: r.spec, name: publicName(r.spec.name || r.name), left: sp.rdTurns, parent: r.parent || null, origin: r.origin || 'commander' });
    }
    for (const p of rd) p.left--;
    for (const p of rd.filter((x) => x.left <= 0)) {
      const id = 'x' + (++st.seq[s]); const sp = DZ.stats(p.spec);
      st.lib[s] = { ...st.lib[s], [id]: { id, name: p.name, spec: p.spec, s: sp, parent: p.parent, origin: p.origin, turn: st.turn } };
      st.log.push(`${s.toUpperCase()} engineers field ${p.name} (${sp.role}, ${(sp.massKg / 1000).toFixed(1)} t, ${sp.speedKmh} km/h, cost ${sp.cost})`);
      st.events.push({ k: 'design', side: s, id, role: sp.role, name: p.name, t: sp.massKg, kmh: sp.speedKmh, cost: sp.cost, hp: sp.hp, atk: sp.atk });
    }
    st.rd[s] = rd.filter((x) => x.left > 0);
  }
  const fUsed = new Map();
  for (const s of SIDES) { const usedDc = new Set(), usedFac = new Set(); for (const b of O[s].builds || []) {
    if (b.place) { placeSite(st, map, s, b); continue; }
    if (b.fort) { if (fx) FX.place(st, map, s, b, RX, fUsed); continue; } // fortifications (shared/fortify.js)
    const capped = map.wall && st.units.reduce((a, u) => a + (u.side === s && u.hp > 0 ? 1 : 0), 0) + (fx ? FX.capLoad(st, s) : 0) >= wfOf(map).unitCap;
    if (b.factory != null) { // war factory production: one formation per factory per turn
      const f = st.units.find((u) => u.id === b.factory && u.side === s && u.hp > 0 && spec(st, u).factory);
      if (!f || usedFac.has(f.id) || capped) continue; usedFac.add(f.id);
      const fid = b.design || b.type; const fe = st.lib[s][fid]; if (!fe || !fe.s) continue;
      const FS = fe.s; if (st.sides[s].credits < FS.cost || FS.cyber || FS.naval || FS.factory) continue;
      const ft = FS.ground ? freeTileNear(st, map, f.t, s) : f.t; if (ft < 0) continue;
      st.sides[s].credits -= FS.cost; spawn(st, s, fid, ft);
      if (st.built) st.built[s][fid] = (st.built[s][fid] || 0) + 1;
      continue;
    }
    const d = st.dcs[b.dc]; if (!d || d.owner !== SIDE_ID[s] || d.blackout > 0) continue;
    if (!b.upgrade && capped) continue;
    if (!b.upgrade) { if (usedDc.has(b.dc)) continue; usedDc.add(b.dc); }
    const side = st.sides[s];
    if (b.upgrade === 'ids') { if (d.ids < IDS_MAX && side.credits >= 5) { side.credits -= 5; d.ids++; } continue; }
    if (b.upgrade === 'firewall') { if (side.credits >= 4 && d.fwMax < 40) { side.credits -= 4; d.fwMax += DC_FW_STEP; d.fw = d.fwMax; } continue; }
    const id = b.design || b.type; const entry = st.lib[s][id]; if (!entry || !entry.s) continue;
    const S = entry.s; if (side.credits < S.cost || S.factory) continue;
    const dcT = map.dcs[b.dc].t;
    let t = -1;
    if (S.ground) t = freeTileNear(st, map, dcT, s);
    else if (S.naval) { let bd = 3; for (const v of map._prep.nb[dcT].concat(...map._prep.nb[dcT].map((w) => map._prep.nb[w]))) if (map.terrain[v] === '.' && dist(map, dcT, v) < bd) { bd = dist(map, dcT, v); t = v; } }
    else t = dcT; // aircraft, orbital launches and cyber cells start at the datacenter
    if (t < 0) continue;
    if (S.ground) occ.set(t, null);
    side.credits -= S.cost; spawn(st, s, id, t);
    if (st.built) st.built[s][id] = (st.built[s][id] || 0) + 1;
  } }

  // Orbital platforms: ground track drifts every turn; low orbits decay. Cyber cells die with their datacenter.
  for (const u of st.units) {
    const S = spec(st, u);
    if (S.orbital && map.topo) { // curved maps: the ground track sweeps the lanes (closed wall: over our own half only)
      const T = topoOf(map), F = T.front, fr = ((u.id * 0.37 + st.turn * 0.11) % 1), d = Math.round(F.maxDepth * (0.5 + 0.45 * Math.sin(st.turn * 0.9 + u.id)));
      let t = F.stageTile('red', fr, Math.max(1, d)); if ((st.wall && map.wall ? u.side === 'blue' : (st.turn + u.id) % 2 === 1)) t = T.N - 1 - t;
      u.t = t; u.hp -= RULES.orbitDecay;
    } else if (S.orbital) {
      let q = (u.t % map.W + Math.round(map.W * 0.37)) % map.W; const r0 = Math.round((map.H - 1) / 2 + ((map.H - 1) / 2) * Math.sin(st.turn * 0.9 + u.id));
      if (st.wall && map.wall) { const w = map.wall; q = u.side === 'red' ? q % w.q0 : w.q1 + 1 + (q % (map.W - w.q1 - 1)); } // closed wall: the ground track stays over our own half (beta-tester fix)
      u.t = Math.max(0, Math.min(map.H - 1, r0)) * map.W + q; u.hp -= RULES.orbitDecay;
    } else if (S.cyber) { const i = map._prep.dcAt.get(u.t); if (i === undefined || st.dcs[i].owner !== SIDE_ID[u.side]) u.hp = 0; }
  }

  // Stalemate-breaker bookkeeping (progress = combat kills, captures, territory swing).
  if (st.brk && st.wall) st.brk.last = st.turn; // build phase never counts as a stall
  else if (st.brk) BK.updateProgress(st, map, st.prog || 0, { red: territory(st, 'red'), blue: territory(st, 'blue') });
  const L = st.brk ? st.brk.level : 0;
  if (L) {
    const B = BK.BRK;
    for (const u of st.units) { u.hp -= B.attrition * L; if (!BK.inZone(st, map, u.t)) u.hp -= B.zoneOutsideDmg * L; }
    st.dcs.forEach((d, i) => {
      if (!d.owner || BK.inZone(st, map, map.dcs[i].t)) return;
      d.fw -= 2 * L;
      if (d.fw <= 0) { const g = groundAt(st, map.dcs[i].t); if (!g || SIDE_ID[g.side] !== d.owner) { st.log.push(`${map.dcs[i].name} collapses outside the safe zone`); st.events.push({ k: 'collapse', dc: i }); d.owner = 0; d.fw = 5; st.owner[map.dcs[i].t] = 0; } else d.fw = 0; }
    });
    for (const s of SIDES) {
      const side = st.sides[s]; side.credits = Math.floor(side.credits * (1 - Math.min(0.8, B.decay * L)));
      const mine = st.units.filter((u) => u.side === s); if (!mine.length) continue;
      const due = mine.reduce((a, u) => a + spec(st, u).upkeep, 0) * B.upkeepRise * L, paid = Math.min(side.credits, Math.floor(due));
      side.credits -= paid; const short = due - paid; if (short > 0) for (const u of mine) u.hp -= short / mine.length;
    }
  }
  // 5) Upkeep: supply, attrition, income (minus the designs' physical upkeep), timers.
  for (const s of SIDES) {
    const sup = supplyMap(st, map, s), side = st.sides[s];
    let upkeep = 0;
    for (const u of st.units) if (u.side === s) {
      const S = spec(st, u); upkeep += S.upkeep;
      if (S.orbital || S.cyber) continue;
      if (sup[u.t] && side.disrupted <= 0) u.hp = Math.min(S.hp, u.hp + 1);
      else if (!sup[u.t] && !S.naval) u.hp -= 1;
    }
    if (fx) upkeep += FX.upkeepOf(st, s);
    const comeback = Math.min(4, Math.max(0, Math.floor((dcCount(st, OTHER[s]) - dcCount(st, s)) / 2)));
    const inc = Math.max(0, 2 + Math.floor(territory(st, s) / (map.econ ? map.econ.terrDiv : 30)) + Math.floor(3 * Math.sqrt(activeDcs(st, s))) + comeback - Math.round(upkeep));
    side.credits += side.disrupted > 0 ? Math.floor(inc * 0.8) : inc;
    const rf = st.reinforce && st.reinforce[s]; if (rf && (rf.until == null || st.turn <= rf.until)) side.credits += rf.perTurn || 0; // scenario reinforcement stream (sea-lift, off-map supply)
    if (st.turn % RULES.missileEvery === 0) side.missiles = Math.min(RULES.missileCap + Math.floor(dcCount(st, s) / 4), side.missiles + 1);
    side.disrupted = Math.max(0, side.disrupted - 1); side.recon = Math.max(0, side.recon - 1);
  }
  for (const u of st.units) if (u.hp <= 0) { st.sides[u.side].losses++; st.sides[OTHER[u.side]].kills++; }
  st.units = st.units.filter((u) => u.hp > 0);
  for (const d of st.dcs) { d.blackout = Math.max(0, d.blackout - 1); if (d.owner) d.fw = Math.min(d.fwMax, d.fw + 1); }
  if (fx) FX.endTurn(st, map, RX, BK);
  delete st._supply;
  checkWin(st, map, before);
  return st;
}

// WARFRONT site placement: { place: 'dc' | 'factory', t } on a tile of your own half that you hold.
// Datacenters: build phase only, spaced WF.dcSpacing apart, at most WF.maxDcs per side; they join the map for good.
// War factories: any time, at most WF.maxFactories alive; a factory is a structure (it can be shot and destroyed).
function placeSite(st, map, s, b) {
  if (!map.wall) return;
  const side = st.sides[s], t = b.t, id = SIDE_ID[s];
  if (!Number.isInteger(t) || t < 0 || t >= map.W * map.H || map.terrain[t] === '.') return;
  if (halfOf(map, t) !== s || st.owner[t] !== id || map._prep.dcAt.has(t)) return;
  if (b.place === 'dc') {
    if (!st.wall || st._sim) return; // look-ahead simulations never mutate the map
    const WFm = wfOf(map); if (dcCount(st, s) >= WFm.maxDcs || side.credits < WFm.dcCost) return;
    if (map.dcs.some((d) => dist(map, d.t, t) < WF.dcSpacing)) return;
    side.credits -= WF.dcCost;
    const n = map.dcs.filter((d) => d.home === s).length + 1;
    map.dcs.push({ name: (s === 'red' ? 'Red' : 'Blue') + ' DC-' + String(n).padStart(2, '0'), t, home: s, built: st.turn });
    const i = map.dcs.length - 1; map._prep.dcAt.set(t, i);
    map.terrain = map.terrain.slice(0, t) + 'u' + map.terrain.slice(t + 1);
    st.dcs.push({ owner: id, fw: DC_FW, fwMax: DC_FW, ids: 1, blackout: 0 });
    st.mapRev = (st.mapRev | 0) + 1;
    st.log.push(`${s.toUpperCase()} builds datacenter ${map.dcs[i].name}`); st.events.push({ k: 'dcbuilt', dc: i, side: s });
  } else if (b.place === 'factory') {
    const entry = st.lib[s] && st.lib[s].factory; if (!entry || !entry.s) return;
    const have = st.units.reduce((a, u) => a + (u.side === s && u.hp > 0 && spec(st, u).factory ? 1 : 0), 0);
    const cost = Math.max(WF.factoryCost, entry.s.cost);
    if (have >= WF.maxFactories || side.credits < cost || groundAt(st, t)) return;
    if (st.units.reduce((n, u) => n + (u.side === s && u.hp > 0 ? 1 : 0), 0) + (st.fortify ? FX.capLoad(st, s) : 0) >= wfOf(map).unitCap) return; // a factory is a unit: it counts against the cap (beta-tester fix)
    side.credits -= cost; spawn(st, s, 'factory', t);
    st.log.push(`${s.toUpperCase()} builds a war factory`); st.events.push({ k: 'factory', t, side: s });
  }
}

function nearestOwnDc(st, map, side, t) {
  let best = null, bd = 1e9;
  map.dcs.forEach((d, i) => { if (st.dcs[i].owner !== SIDE_ID[side]) return; const k = t == null ? i : dist(map, d.t, t); if (k < bd) { bd = k; best = i; } });
  return best;
}

function score(st, map, side) {
  return 0.5 * (dcCount(st, side) / map.dcs.length) + 0.5 * (territory(st, side) / map.landCount);
}
function alive(st, side) { return dcCount(st, side) > 0 || st.units.some((u) => u.side === side && u.hp > 0 && u.type !== 'sat' && u.type !== 'cyber'); }
function strength(st, s) { return st.units.reduce((a, u) => a + (u.side === s ? Math.max(0, u.hp) : 0), 0) + 10 * dcCount(st, s); }
function checkWin(st, map, before) {
  for (const s of SIDES) {
    if (!alive(st, OTHER[s]) && alive(st, s)) { st.winner = s; st.reason = 'elimination'; return; }
  }
  if (!alive(st, 'red') && !alive(st, 'blue')) { // sudden death: whoever was stronger at the start of the turn; ties by the seeded coin
    const r = before ? before.red : 0, b = before ? before.blue : 0;
    st.winner = r > b ? 'red' : b > r ? 'blue' : (zetaRng(st.seed, 99991 + st.turn)() < 0.5 ? 'red' : 'blue'); st.reason = 'elimination (sudden death)'; return;
  }
  if (st.turn >= st.maxTurns) { // anti-infinite-loop ceiling: should never happen in a real match
    st.winner = 'draw'; st.reason = 'ceiling (anomaly)'; st.anomaly = true;
    if (!st._quietCeiling) console.error(`[anomaly] turn ceiling ${st.maxTurns} reached (seed ${st.seed}); this is a bug or a degenerate setup`);
  }
}
function nearestEnemyTile(st, map, u) {
  let best = null, bd = 1e9;
  for (const e of st.units) if (e.side !== u.side && e.hp > 0) { const d = dist(map, u.t, e.t); if (d < bd) { bd = d; best = e.t; } }
  map.dcs.forEach((d, i) => { if (st.dcs[i].owner === SIDE_ID[OTHER[u.side]]) { const k = dist(map, u.t, d.t); if (k < bd) { bd = k; best = d.t; } } });
  return best;
}

function stats(st, map) {
  const o = {};
  for (const s of SIDES) o[s] = { terr: territory(st, s) / map.landCount, dcs: dcCount(st, s), credits: st.sides[s].credits, bots: botCapacity(st, s),
    units: st.units.filter((u) => u.side === s).length, missiles: st.sides[s].missiles, kills: st.sides[s].kills, disrupted: st.sides[s].disrupted, ...(st.fortify ? { forts: FX.count(st, s) } : {}) };
  return o;
}
// Compact frame for viewers / replays.
function frame(st, map) {
  return { turn: st.turn, owner: st.owner.join(''), units: st.units.map((u) => [u.id, u.side === 'red' ? 1 : 2, u.type, u.t, Math.round(u.hp * 10) / 10, u.d]),
    dcs: st.dcs.map((d) => [d.owner, d.fw, d.fwMax, d.ids, d.blackout]), stats: stats(st, map), events: st.events, log: st.log, winner: st.winner, reason: st.reason,
    brk: st.brk && st.brk.level ? [st.brk.level, map._prep.zoneC, st.brk.zoneR] : 0, wall: st.wall ? 1 : 0, ...(st.fortify ? { forts: FX.frameRows(st) } : {}) };
}
// Design names are commander-written text (AI or human), and the design-fielded line goes into st.log / frame.log, which
// the public viewer and feeds show. Reduce a name at the source to a safe alphabet ([A-Za-z0-9 _-]), collapse whitespace and cap it,
// so no markup, control characters, links or long text can ride along. The rules themselves never depend on the name.
function publicName(v) {
  const n = String(v == null ? '' : v).replace(/[^A-Za-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32).trim();
  return n || 'design';
}
const RX = { halfOf, groundAt, penFactor, spec, unitCap: WF.unitCap, capOf: (map) => wfOf(map).unitCap }; // what shared/fortify.js needs from the rules (no circular require)

module.exports = { FX, WF, wfOf, inWall, halfOf, placeSite, firstSide, spec, penFactor, hexKmOf, turnDaysOf, RULES, actCount, alive, SIDES, SIDE_ID, OTHER, UNIT, TERRAIN, RULES, newGame, resolveTurn, sideView, stateFromView, clone, visibility, supplyMap,
  pathTo, groundAt, dcCount, territory, botCapacity, score, stats, frame, checkWin, nearestOwnDc };
