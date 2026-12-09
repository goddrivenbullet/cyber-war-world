'use strict';
// WARFRONT match driver: the one place that runs Atlas's warfront rules (shared/rules.js WF block,
// shared/gen.js genWarfront, shared/ai.js war plans) outside the engine container. The phone app
// (vendored, React Native) and the AI beta testers (tools/beta.js) both use it, so all three play
// the same rules. Portable: no fs/process (see host.js), deterministic per seed and orders.
//
// Build phase: the engine (engine/server.js) keeps the wall up for BUILD_MS of real time while turns
// resolve every BUILD_DELAY_MS (default 700; TURN_DELAY_MS paces the turns after the wall opens). Off the server the build phase is counted in turns:
// buildTurns = ceil(BUILD_MS / TURN_DELAY_MS) = 43 at the defaults (30000 / 700), which is what the
// arena plays when its turns keep pace. On the phone each human gets 30 real seconds to plan (sites
// and a war plan); the 43 build turns then resolve with every side's orders fed in turn by turn.
const R = require('./rules');
const AI = require('./ai');
const { generateMap, prepareMap } = require('./gen');
const { validateOrders } = require('./orders');

const BUILD_MS = 30000, TURN_DELAY_MS = 700;
const MIN_SIZE = 20, MAX_SIZE = 200;
const PRESETS = Object.keys(AI.STRATEGIES); // the 7 preset war plans (the LLM's fallbacks in the arena)
function buildTurnsFor(buildMs = BUILD_MS, turnMs = TURN_DELAY_MS) { return Math.max(1, Math.ceil(buildMs / Math.max(1, turnMs))); }

// size: columns (any even number MIN_SIZE..MAX_SIZE, default 50); H: rows (default = size).
function newWarfront(opts = {}) {
  const seed = (opts.seed ?? 1) >>> 0;
  // Curved battlefields (MAP_GROWTH): opts.curv (0 flat, <1 band, 1 cylinder, 2 globe) or opts.stage (1..5, shared/topo.js STAGES).
  const stg = opts.stage != null ? require('./topo').stageFor(0, opts.stage) : null;
  const curv = opts.curv ?? (stg ? stg.curv : 0), size = opts.size ?? opts.W ?? (stg ? stg.size : 50);
  const map = generateMap({ kind: 'warfront', size, H: opts.H, seed, ...(curv > 0 ? { curv, stage: stg ? stg.stage : null, f: opts.f } : {}) });
  prepareMap(map);
  const st = R.newGame(map, { seed });
  st._quietCeiling = true;
  return { map, st, seed, buildTurns: opts.buildTurns ?? buildTurnsFor(opts.buildMs, opts.turnMs) };
}
// A preset war plan by name (exactly the arena's preset, without the per-match jitter), or the
// arena's seeded pick for this side when name is falsy.
function presetPlan(name, m, side) {
  if (!name || !AI.STRATEGIES[name]) return AI.pickStrategy(m.seed, side);
  return { name, ...AI.STRATEGIES[name], mix: { ...AI.STRATEGIES[name].mix }, origin: 'preset' };
}
// The AI commander's orders for one side (what ai/agent.js sends, minus the optional LLM).
function aiOrders(m, side, cfg = {}) {
  const view = R.sideView(m.st, m.map, side);
  const d = AI.decide(view, m.map, { doctrine: cfg.doctrine || 'balanced', depth: cfg.depth ?? 1, width: cfg.width, strategy: cfg.plan || null, ...(cfg.fortMode ? { fortMode: cfg.fortMode } : {}) });
  return d.orders;
}
// A human side: a war plan the player picked, sites the player placed (build phase), an optional rally
// tile. The heuristic AI carries the plan out (production, staging, combat); the player's sites and
// rally override it. sites are consumed as they are built or become impossible.
function humanOrders(m, side, h) {
  const plan = h.plan || presetPlan(null, m, side);
  const o = aiOrders(m, side, { plan, depth: h.depth ?? 1 });
  if (m.st.wall && h.sites && h.sites.length) {
    o.builds = h.sites.map((s) => ({ place: s.place, t: s.t })).concat(o.builds.filter((b) => !b.place));
  }
  if (h.rally != null) {
    const mobile = new Set(m.st.units.filter((u) => u.side === side && u.hp > 0 && R.spec(m.st, u).kmPerDay > 0 && !R.spec(m.st, u).orbital && !R.spec(m.st, u).cyber).map((u) => u.id));
    const keep = o.moves.filter((mv) => !mobile.has(mv.id) || mv.strike != null);
    const moved = new Set(keep.map((mv) => mv.id));
    for (const id of mobile) if (!moved.has(id)) keep.push({ id, to: h.rally });
    o.moves = keep;
  }
  return validateOrders(o, m.st, m.map, side).orders;
}
// Can a human queue this site? (Same checks placeSite makes, plus spacing against queued sites.)
function canQueueSite(m, side, place, t, queued = []) {
  const { st, map } = m; prepareMap(map);
  if (!st.wall) return { ok: place === 'factory' ? false : false, reason: 'build phase is over' };
  if (!Number.isInteger(t) || t < 0 || t >= map.W * map.H || map.terrain[t] === '.') return { ok: false, reason: 'not on land' };
  if (R.halfOf(map, t) !== side || st.owner[t] !== R.SIDE_ID[side]) return { ok: false, reason: 'not your half' };
  if (map._prep.dcAt.has(t) || queued.some((q) => q.t === t) || st.units.some((u) => u.t === t && u.hp > 0 && R.spec(st, u).ground)) return { ok: false, reason: 'tile taken' };
  if (place === 'dc') {
    const mine = map.dcs.filter((d, i) => st.dcs[i].owner === R.SIDE_ID[side]).length + queued.filter((q) => q.place === 'dc').length;
    if (mine >= R.WF.maxDcs) return { ok: false, reason: 'at most ' + R.WF.maxDcs + ' datacenters' };
    const { dist } = require('./hex');
    if (map.dcs.some((d) => dist(map, d.t, t) < R.WF.dcSpacing) || queued.some((q) => q.place === 'dc' && dist(map, q.t, t) < R.WF.dcSpacing)) return { ok: false, reason: 'datacenters need ' + R.WF.dcSpacing + ' hexes between them' };
  } else if (place === 'factory') {
    const have = st.units.filter((u) => u.side === side && u.hp > 0 && R.spec(st, u).factory).length + queued.filter((q) => q.place === 'factory').length;
    if (have >= R.WF.maxFactories) return { ok: false, reason: 'at most ' + R.WF.maxFactories + ' war factories' };
  } else return { ok: false, reason: 'unknown site' };
  return { ok: true };
}
// Drops queued sites that now exist or can no longer be built.
function pruneSites(m, side, sites) {
  const out = [];
  for (const s of sites) {
    const built = s.place === 'dc' ? m.map._prep.dcAt.has(s.t) : m.st.units.some((u) => u.t === s.t && u.side === side && R.spec(m.st, u).factory);
    if (built) continue;
    if (canQueueSite(m, side, s.place, s.t, out).ok) out.push(s);
  }
  return out;
}
// Lowers the wall exactly as engine/server.js does when BUILD_MS runs out.
function openWall(m) {
  if (!m.st.wall) return;
  m.st.wall = false;
  m.st.log.unshift('THE WALL IS DOWN: war begins'); m.st.events.push({ k: 'wallopen' });
}
// One turn. orders = { red, blue } (engine order objects). Opens the wall when the build turns are up.
function step(m, orders) {
  if (m.st.winner) return m.st;
  if (m.st.wall && m.st.turn >= m.buildTurns) openWall(m);
  R.resolveTurn(m.st, m.map, orders);
  return m.st;
}
const alive = (st, side) => st.units.some((u) => u.side === side && u.hp > 0) || st.dcs.some((d) => d.owner === R.SIDE_ID[side]);
// Rule invariants the beta testers check every turn.
function checkInvariants(m) {
  const { st, map } = m, v = [], N = map.W * map.H, ground = new Map(), ids = new Set();
  if (st.owner.length !== N || map.terrain.length !== N) v.push('size mismatch');
  for (const s of R.SIDES) { const c = st.sides[s].credits; if (!Number.isFinite(c) || c < -1e-6) v.push('credits ' + s + ' ' + c); }
  for (const u of st.units) {
    if (ids.has(u.side + u.id)) v.push('duplicate unit id ' + u.id); ids.add(u.side + u.id);
    if (!(u.t >= 0 && u.t < N)) { v.push('unit off map ' + u.id); continue; }
    const S = R.spec(st, u);
    if (!Number.isFinite(u.hp) || u.hp > S.hp + 1e-6) v.push('hp ' + u.d + ' ' + u.hp);
    if (u.hp <= 0) v.push('dead unit kept ' + u.d);
    if (S.ground && map.terrain[u.t] === '.') v.push('ground unit on water ' + u.d);
    if (S.naval && map.terrain[u.t] !== '.') v.push('ship on land ' + u.d);
    if (S.ground) { if (ground.has(u.t)) v.push('two ground units on one tile ' + u.d + '/' + ground.get(u.t)); ground.set(u.t, u.d); }
    if (st.wall && map.wall && R.halfOf(map, u.t) !== u.side) v.push('crossed the closed wall ' + u.d);
  }
  for (const s of R.SIDES) {
    const n = st.units.filter((u) => u.side === s).length; if (n > R.wfOf(map).unitCap) v.push('unit cap ' + s + ' ' + n);
    const built = map.dcs.filter((d) => d.home === s && d.built != null).length; if (built > R.WF.maxDcs) v.push('too many datacenters built ' + s);
    const fac = st.units.filter((u) => u.side === s && R.spec(st, u).factory).length; if (fac > R.WF.maxFactories) v.push('too many factories ' + s);
  }
  if (map.dcs.length !== st.dcs.length) v.push('dc list mismatch');
  if (st.fortify) { const seen = new Set(); for (const f of st.forts || []) { const K = R.FX.KINDS[f.k]; if (!K) { v.push('unknown structure ' + f.k); continue; } if (!(f.hp > 0) || f.hp > K.hp + 1e-6) v.push('structure hp ' + f.k + ' ' + f.hp); if (seen.has(f.t)) v.push('two structures on one tile'); seen.add(f.t); if (map.wall && R.halfOf(map, f.t) !== f.side) v.push('structure outside own half ' + f.k); }
    for (const s of R.SIDES) for (const k of R.FX.KIND_IDS) if (R.FX.count(st, s, k) > R.FX.KINDS[k].max) v.push('too many ' + k + ' ' + s); }
  for (const d of map.dcs) if (d.built != null && R.halfOf(map, d.t) !== d.home) v.push('datacenter outside own half');
  if (st.winner && st.winner !== 'draw' && alive(st, st.winner) === false) v.push('winner has nothing left');
  if (st.winner && st.winner !== 'draw' && alive(st, R.OTHER[st.winner]) && st.reason === 'elimination') v.push('loser still alive');
  return v;
}
// Deterministic fingerprint (desync check for future online PvP; replay identity in reports).
function stateHash(m) {
  const { st } = m; let h = 2166136261 >>> 0;
  let s = st.turn + '|' + st.owner.join('') + '|' + st.units.map((u) => u.id + u.side[0] + u.d + ':' + u.t + ':' + Math.round(u.hp * 100)).join(',') + '|' + st.dcs.map((d) => d.owner + ':' + Math.round(d.fw * 10)).join(',') + '|' + Math.round(st.sides.red.credits * 10) + ',' + Math.round(st.sides.blue.credits * 10);
  if (st.fortify && st.forts && st.forts.length) s += '|F' + st.forts.map((f) => f.id + f.side[0] + f.k + ':' + f.t + ':' + Math.round(f.hp * 100) + ':' + (f.left | 0)).join(',');
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
}
// ---- protocol for future online PvP (nothing here connects anywhere) ----
// Hidden build: each peer sends build-commit (hash of its plan + sites + salt) and, when both are in,
// build-reveal; then both resolve the build turns locally. Battle: each peer sends its side's order
// object for turn N (applied at N + ORDER_DELAY) and a state hash every HASH_EVERY turns.
const PROTOCOL_VERSION = 1, ORDER_DELAY = 2, HASH_EVERY = 10;
function canonicalBuild(b) { return JSON.stringify({ plan: String(b.plan || ''), sites: (b.sites || []).map((s) => [s.place === 'dc' ? 'dc' : 'factory', s.t | 0]).sort((a, c) => a[1] - c[1] || (a[0] < c[0] ? -1 : 1)) }); }
function commitBuild(build, salt) { let h = 2166136261 >>> 0, h2 = 0x9e3779b9; const s = String(salt) + '|' + canonicalBuild(build); for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; h2 = Math.imul(h2 ^ s.charCodeAt(i), 0x5bd1e995) >>> 0; } return h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'); }
function validateMessage(msg) {
  if (!msg || typeof msg !== 'object' || msg.v !== PROTOCOL_VERSION) return ['bad message or protocol version'];
  const side = msg.side === 'red' || msg.side === 'blue';
  switch (msg.t) {
    case 'hello': return Number.isInteger(msg.seed) && Number.isInteger(msg.size) ? [] : ['hello needs seed and size'];
    case 'build-commit': return side && typeof msg.hash === 'string' ? [] : ['build-commit needs side and hash'];
    case 'build-reveal': return side && msg.salt != null && msg.build && Array.isArray(msg.build.sites) ? [] : ['build-reveal needs side, salt, build'];
    case 'orders': return side && Number.isInteger(msg.turn) && msg.orders && typeof msg.orders === 'object' ? [] : ['orders needs side, turn, orders'];
    case 'hash': return Number.isInteger(msg.turn) && typeof msg.hash === 'string' ? [] : ['hash needs turn and hash'];
    default: return ['unknown message type'];
  }
}
function verifyReveal(msg, commitHash) { return commitBuild(msg.build, msg.salt) === commitHash; }
module.exports = { BUILD_MS, TURN_DELAY_MS, MIN_SIZE, MAX_SIZE, PRESETS, buildTurnsFor, newWarfront, presetPlan, aiOrders, humanOrders, canQueueSite, pruneSites, openWall, step, checkInvariants, stateHash, alive,
  PROTOCOL_VERSION, ORDER_DELAY, HASH_EVERY, canonicalBuild, commitBuild, validateMessage, verifyReveal, R, AI };
