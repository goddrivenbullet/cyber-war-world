'use strict';
// AI commander: doctrine-weighted heuristic policy + shallow lookahead over macro plans.
// Each candidate macro (ground objective x cyber objective) is simulated D turns ahead on
// the commander's fogged belief state against a modelled opponent; best evaluation wins.
const R = require('./rules');
const { prepareMap } = require('./gen');
const { dist, within, topoOf } = require('./hex');
const DZ = require('./designs');
const P = require('./physics');
const { zetaRng } = require('./zeta');
const FA = require('./fortai'); // FORTIFY: where and what to build on our own half

// Doctrines tuned with tools/balance.js (heuristics only): every pairing lands ~40-60% with
// colours swapped. Differences are trade-offs, not strict upgrades.
const DOCTRINES = {
  cyber: { name: 'cyber', offense: 0.55, mix: { inf: 0.43, armor: 0.36, drone: 0.21 }, upgrades: 0.3, wDc: 1.2, wTerr: 0.9, disruptBias: 0.25 },
  ground: { name: 'ground', offense: 0.36, mix: { inf: 0.45, armor: 0.39, drone: 0.16 }, upgrades: 0.28, wDc: 1.1, wTerr: 1.15, disruptBias: 0.1 },
  balanced: { name: 'balanced', offense: 0.6, mix: { inf: 0.45, armor: 0.35, drone: 0.2 }, upgrades: 0.25, wDc: 1.2, wTerr: 0.9, disruptBias: 0.2 },
};

// Doctrine params: base doctrine, optionally nudged by the side's persistent memory weights.
// Memory may only move each weight within a bounded band around the base (see memory.js BOUNDS).
function getD(doc, mem) {
  if (doc && typeof doc === 'object') return doc;
  const base = DOCTRINES[doc] || DOCTRINES.balanced;
  if (!mem || !mem.weights) return base;
  const w = mem.weights, d = { ...base, mix: { ...base.mix } };
  const add = (k, lo, hi) => { if (typeof w[k] === 'number') d[k] = Math.max(lo, Math.min(hi, base[k] + w[k])); };
  add('offense', 0.1, 0.95); add('upgrades', 0, 0.7); add('wDc', 0.6, 1.8); add('wTerr', 0.4, 1.6); add('disruptBias', 0, 0.5);
  if (typeof w.armorShift === 'number') { const sh = Math.max(-0.15, Math.min(0.15, w.armorShift)); d.mix.armor = Math.max(0.05, base.mix.armor + sh); d.mix.inf = Math.max(0.05, base.mix.inf - sh); }
  return d;
}
function myDcs(st, side) { return st.dcs.map((d, i) => i).filter((i) => st.dcs[i].owner === R.SIDE_ID[side]); }
function centroidTile(map, units, fallback) {
  if (!units.length) return fallback;
  let best = units[0].t, bd = 1e9;
  // medoid; for big armies, candidates and the distance sum use an evenly spaced sample of 64 (O(n) instead of O(n^2))
  const k = Math.max(1, Math.ceil(units.length / 64)), sample = k === 1 ? units : units.filter((_, i) => i % k === 0);
  for (const u of sample) { const d = sample.reduce((a, v) => a + dist(map, u.t, v.t), 0); if (d < bd) { bd = d; best = u.t; } }
  return best;
}
function threatAt(st, map, side, t, r = 4) {
  let s = 0; for (const u of st.units) if (u.side !== side && R.spec(st, u).ground && dist(map, u.t, t) <= r) s += R.spec(st, u).atk * u.hp / R.spec(st, u).hp; return s;
}

// Rank datacenters this side does not own as ground / cyber targets.
function rankTargets(st, map, side) {
  const own = R.SIDE_ID[side];
  const mine = st.units.filter((u) => u.side === side && R.spec(st, u).ground);
  const anchor = centroidTile(map, mine, map.dcs[myDcs(st, side)[0] ?? 0].t);
  const ground = [], cyber = [];
  map.dcs.forEach((d, i) => {
    const s = st.dcs[i]; if (s.owner === own) return;
    const near = mine.length ? Math.min(...mine.map((u) => dist(map, u.t, d.t))) : dist(map, anchor, d.t);
    const enemyBonus = s.owner ? 1.4 : 1;
    ground.push({ i, v: (enemyBonus * 10) / (3 + near) - threatAt(st, map, side, d.t, 2) * 0.05 });
    const guard = R.groundAt(st, d.t); const fw = s.fw ?? 15;
    cyber.push({ i, v: enemyBonus * 10 / (4 + fw * (1 + 0.5 * (s.ids ?? 1))) - (guard && guard.side !== side ? 0.4 : 0) });
  });
  ground.sort((a, b) => b.v - a.v || a.i - b.i); cyber.sort((a, b) => b.v - a.v || a.i - b.i);
  return { ground, cyber };
}

function planOrders(st, map, side, doc, macro) {
  prepareMap(map);
  const D = getD(doc);
  const me = st.sides[side], own = R.SIDE_ID[side];
  const orders = { moves: [], cyber: [], strikes: [], builds: [] };
  const units = st.units.filter((u) => u.side === side && u.hp > 0);
  const enemies = st.units.filter((u) => u.side !== side && u.hp > 0);
  // Spatial index: enemies within r of a tile (same result set as a full filter; callers sort with full tie-breaks).
  const eAt = new Map(); for (const e of enemies) { const a = eAt.get(e.t); if (a) a.push(e); else eAt.set(e.t, [e]); }
  const enemiesNear = (t, r) => { if ((2 * r + 3) * (2 * r + 1) > enemies.length * 4) return enemies.filter((x) => dist(map, x.t, t) <= r); const out = []; for (const v of within(map, t, r)) { const a = eAt.get(v); if (a) out.push(...a); } return out; };
  const ranks = macro.ranks || rankTargets(st, map, side);
  const focus = macro.focus ?? ranks.ground[0]?.i;
  const owned = myDcs(st, side);
  // Threatened home datacenters get defenders first.
  const claimed = new Set();
  const threatened = owned.map((i) => ({ i, th: threatAt(st, map, side, map.dcs[i].t) })).filter((x) => x.th > 0).sort((a, b) => b.th - a.th);
  const ground = units.filter((u) => R.spec(st, u).ground && R.spec(st, u).kmPerDay > 0); // structures (forts, war factories) do not move
  for (const { i, th } of threatened) {
    let need = th; const dt = map.dcs[i].t;
    const cand = ground.filter((u) => !claimed.has(u.id)).sort((a, b) => dist(map, a.t, dt) - dist(map, b.t, dt) || a.id - b.id);
    for (const u of cand) {
      if (need <= 0 || dist(map, u.t, dt) > 6) break;
      claimed.add(u.id); need -= R.spec(st, u).atk * 1.2;
      const occ = R.groundAt(st, dt);
      const adjEnemy = enemies.find((e) => R.spec(st, e).ground && dist(map, e.t, u.t) === 1 && e.hp < u.hp * 1.2);
      orders.moves.push({ id: u.id, to: adjEnemy ? adjEnemy.t : occ && occ.id !== u.id ? u.t : dt });
    }
  }
  // Attack / advance. Focus objective gets armor first; others spread over ranked targets.
  const targets = ranks.ground.slice(0, 4).map((x) => x.i);
  let k = 0;
  const rest = ground.filter((u) => !claimed.has(u.id)).sort((a, b) => (a.type === b.type ? a.id - b.id : a.type === 'armor' ? -1 : 1));
  for (const u of rest) {
    const weakAdj = enemiesNear(u.t, 1).filter((e) => R.spec(st, e).ground && e.t !== u.t)
      .sort((a, b) => a.hp - b.hp)[0];
    if (weakAdj && (R.spec(st, u).atk * u.hp) / (R.spec(st, weakAdj).atk * weakAdj.hp + 1) > 0.8) { orders.moves.push({ id: u.id, to: weakAdj.t }); continue; }
    let tgt = focus;
    if (targets.length > 1 && k % 3 === 2) tgt = targets[1 + (k % (targets.length - 1))];
    k++;
    if (tgt == null) { // nothing left to take: hunt visible enemies, else sweep toward enemy-held land
      const e = enemies.sort((a, b) => dist(map, a.t, u.t) - dist(map, b.t, u.t) || a.id - b.id)[0];
      if (e) { orders.moves.push({ id: u.id, to: e.t }); continue; }
      let best = -1, bd = 1e9; const foeId = R.SIDE_ID[R.OTHER[side]];
      for (let R0 = 4; best < 0; R0 *= 2) { const big = R0 > map.W + map.H; for (const t of big ? st.owner.keys() : within(map, u.t, R0)) if (st.owner[t] === foeId) { const d = dist(map, u.t, t); if (d < bd || (d === bd && t < best)) { bd = d; best = t; } } if (big) break; } // nearest enemy tile (lowest index on ties), searched in growing windows
      if (best >= 0) orders.moves.push({ id: u.id, to: best });
      continue;
    }
    orders.moves.push({ id: u.id, to: map.dcs[tgt].t });
  }
  // Drones: strike the weakest reachable enemy; otherwise escort the focus.
  // Aircraft (and any ranged design: artillery, ships, orbital platforms): reach comes from physics.
  const hk = R.hexKmOf(map);
  for (const u of units) {
    const S = R.spec(st, u); if (S.cyber) continue;
    const move = S.orbital ? 0 : Math.floor((S.kmPerDay * R.turnDaysOf(map)) / hk);
    const range = S.air ? 1 + Math.floor(S.weaponKm / hk) : S.orbital ? Math.floor(Math.min(S.sensorKm, 2500) / hk) : Math.floor(S.weaponKm / hk);
    if (S.ground) { // ground artillery: add a strike to its existing order when something is in range
      if (range >= 1 && S.atk > 0) { const e = enemiesNear(u.t, range).sort((a, b) => a.hp - b.hp || a.id - b.id)[0]; const mv = orders.moves.find((m) => m.id === u.id); if (e && mv && dist(map, u.t, e.t) > 1) { mv.strike = e.t; mv.to = u.t; }
        else if (!e && mv && st.fortify && range >= 2) { const f = FA.strikeTarget(st, map, side, u.t, range); if (f) { mv.strike = f.t; mv.to = u.t; } } } // shell enemy structures in range
      continue;
    }
    if (S.naval) {
      const e = enemiesNear(u.t, range + move).sort((a, b) => dist(map, a.t, u.t) - dist(map, b.t, u.t) || a.id - b.id)[0];
      const tgtT = e ? e.t : focus != null ? map.dcs[focus].t : null; if (tgtT == null) continue;
      let best = u.t, bd = 1e9; for (const t of within(map, u.t, move)) if (map.terrain[t] === '.') { const d = Math.abs(dist(map, t, tgtT) - Math.max(1, range)); if (d < bd) { bd = d; best = t; } }
      orders.moves.push({ id: u.id, to: best, ...(e ? { strike: e.t } : {}) });
      continue;
    }
    const e = enemiesNear(u.t, range + move).filter((x) => !R.spec(st, x).cyber).sort((a, b) => a.hp - b.hp || a.id - b.id)[0];
    if (e) {
      const d = dist(map, u.t, e.t);
      orders.moves.push({ id: u.id, to: S.orbital || d <= range ? u.t : stepToward(map, u.t, e.t, d - range), strike: e.t });
    } else if (st.fortify && S.air && S.atk > 0 && FA.strikeTarget(st, map, side, u.t, range + move)) { // SAM suppression / strikes on structures
      const f = FA.strikeTarget(st, map, side, u.t, range + move), d = dist(map, u.t, f.t);
      orders.moves.push({ id: u.id, to: d <= range ? u.t : stepToward(map, u.t, f.t, d - range), strike: f.t });
    } else if (focus != null && !S.orbital) orders.moves.push({ id: u.id, to: stepToward(map, u.t, map.dcs[focus].t, move) });
  }

  // Missiles: hit the biggest enemy force near our DCs, else the focus objective.
  if (me.missiles > 0) {
    const scored = enemies.filter((e) => R.spec(st, e).ground).map((e) => {
      const nearOwn = owned.length ? Math.min(...owned.map((i) => dist(map, map.dcs[i].t, e.t))) : 99;
      return { e, v: R.spec(st, e).atk * (e.hp <= 7 ? 2 : 1) + (nearOwn <= 2 ? 6 : 0) + (focus != null && dist(map, e.t, map.dcs[focus].t) <= 1 ? 4 : 0) };
    }).sort((a, b) => b.v - a.v || a.e.id - b.e.id);
    if (scored.length && scored[0].v >= 7) orders.strikes.push({ t: scored[0].e.t });
    else if (D.name === 'cyber' && macro.hack != null && me.missiles > 1 && st.dcs[macro.hack].owner) orders.strikes.push({ t: map.dcs[macro.hack].t });
  }
  // Cyber: split bots between defence (harden weak / threatened DCs) and offence.
  const bots = me.bots ?? R.botCapacity(st, side);
  let off = Math.round(bots * D.offense);
  let def = bots - off;
  const weak = owned.map((i) => ({ i, need: st.dcs[i].fwMax - st.dcs[i].fw + threatAt(st, map, side, map.dcs[i].t) })).sort((a, b) => b.need - a.need);
  for (const w of weak) { if (def <= 0) break; const b = Math.min(def, Math.max(1, Math.ceil(w.need / 4))); if (w.need <= 0) break; orders.cyber.push({ op: 'harden', dc: w.i, bots: b }); def -= b; }
  off += def;
  if (macro.cyber === 'disrupt') orders.cyber.push({ op: 'disrupt', bots: off });
  else if (macro.hack != null) orders.cyber.push({ op: 'hack', dc: macro.hack, bots: off });
  // Spend: upgrades on the frontline, then units per doctrine mix.
  const front = owned.slice().sort((a, b) => (focus == null ? 0 : dist(map, map.dcs[a].t, map.dcs[focus].t) - dist(map, map.dcs[b].t, map.dcs[focus].t)) || a - b);
  let credits = me.credits;
  if (front.length && D.upgrades > 0) {
    const hot = owned.slice().sort((a, b) => st.dcs[a].fw / st.dcs[a].fwMax - st.dcs[b].fw / st.dcs[b].fwMax || a - b)[0];
    if (credits * D.upgrades >= 5 && st.dcs[hot].ids < 3) { orders.builds.push({ upgrade: 'ids', dc: hot }); credits -= 5; }
    else if (credits * D.upgrades >= 4 && st.dcs[hot].fw < st.dcs[hot].fwMax * 0.5) { orders.builds.push({ upgrade: 'firewall', dc: hot }); credits -= 4; }
  }
  // Engineering: research a better design now and then (same price list for both sides).
  const rdOrder = planResearch(st, map, side, D, credits, macro.designHint, macro.memDesigns);
  if (rdOrder) { orders.research = [rdOrder.order]; credits -= rdOrder.price; }
  // WARFRONT: production follows this side's war plan (strategy mix) at datacenters AND war factories,
  // and lost factories are rebuilt on our own half.
  if (macro.strat && map.wall) {
    credits = wfPlaceSites(st, map, side, macro.strat, credits, orders, zetaRng(st.seed >>> 0, 900 + st.turn * 3 + (side === 'red' ? 1 : 2)), false);
    if (st.fortify) credits = FA.planForts(st, map, side, credits, orders, { mode: macro.forceFort || macro.fort, defense: macro.defense, strat: macro.strat });
    wfProduce(st, map, side, macro.strat, credits, orders);
    return orders;
  }
  if (st.fortify && (map.wall || map.kind === 'grid')) credits = FA.planForts(st, map, side, credits, orders, { mode: macro.forceFort || macro.fort, defense: macro.defense }); // historical scenario maps (no wall) and look-ahead sims (no war plan): same planner, default temperament
  // Production: best design in our library for each role of the doctrine mix (value per credit from physics).
  const lib = (st.lib && st.lib[side]) || {};
  const bestFor = (role) => { let b = null, bv = -1; for (const d of Object.values(lib)) { if (!d.s || d.s.role !== role) continue; const v = DZ.value(d.s, hk); if (v > bv || (v === bv && b && d.id < b.id)) { bv = v; b = d; } } return b; };
  const pick = { inf: bestFor('inf'), armor: bestFor('armor'), drone: bestFor('drone') };
  if (!pick.armor) pick.armor = pick.inf; if (!pick.inf) pick.inf = pick.armor;
  const extra = ['cyber', 'fort', 'ship', 'sat'].map((r) => bestFor(r)).filter(Boolean);
  const count = { inf: 0, armor: 0, drone: 0 }; for (const u of units) if (count[u.type] != null) count[u.type]++;
  let slot = 0;
  for (const x of extra) { // one specialised asset of each fielded kind, when affordable and not yet present
    if (slot >= front.length || credits < x.s.cost + 3) break;
    if (units.some((u) => u.type === x.s.role)) continue;
    orders.builds.push({ design: x.id, dc: front[slot % front.length] }); credits -= x.s.cost; slot++;
  }
  while (front.length && slot < front.length) {
    const total = count.inf + count.armor + count.drone + 1;
    const role = Object.keys(D.mix).sort((a, b) => (count[a] / total - D.mix[a]) - (count[b] / total - D.mix[b]))[0];
    const d = pick[role] || pick.inf; if (!d) break;
    if (credits < d.s.cost) { const c = [pick.inf, pick.drone, pick.armor].filter(Boolean).sort((a, b) => a.s.cost - b.s.cost || (a.id < b.id ? -1 : 1))[0]; if (c && credits >= c.s.cost) { orders.builds.push({ design: c.id, dc: front[slot % front.length] }); count[c.s.role] = (count[c.s.role] || 0) + 1; credits -= c.s.cost; slot++; continue; } break; }
    orders.builds.push({ design: d.id, dc: front[slot % front.length] }); count[role]++; credits -= d.s.cost; slot++;
  }

  return orders;
}
// R&D planner: every few turns, if no project is running and we can afford it, search for a design that
// beats the best one we have for a role this doctrine uses. Candidates: mutations of our own library,
// designs remembered from earlier matches, and an optional LLM proposal. All pass the physics validator.
function planResearch(st, map, side, D, credits, designHint, memDesigns) {
  if (!st.rd || (st.rd[side] || []).length || !st.lib) return null;
  if (st.turn < 3 || st.turn % 4 !== 1) return null;
  const roles = Object.entries(D.mix).filter(([, w]) => w > 0.15).map(([r]) => r);
  if (D.name === 'cyber') roles.push('cyber'); if (D.name === 'ground') roles.push('fort');
  const have = new Set(Object.values(st.lib[side]).map((d) => JSON.stringify(d.spec)));
  const extra = [];
  for (const m of memDesigns || []) if (m && m.spec && !have.has(JSON.stringify(m.spec))) extra.push({ spec: m.spec, origin: 'memory' });
  if (designHint && typeof designHint === 'object') { const c = P.clampSpec(designHint); if (DZ.stats(c) && !have.has(JSON.stringify(c))) extra.push({ spec: c, origin: 'llm' }); }
  if (D.name === 'cyber' && !Object.values(st.lib[side]).some((d) => d.s && d.s.cyber)) extra.push({ spec: SEED_DESIGNS.cyber, origin: 'doctrine' });
  if (D.name === 'ground' && !Object.values(st.lib[side]).some((d) => d.s && d.s.role === 'fort')) extra.push({ spec: SEED_DESIGNS.fort, origin: 'doctrine' });
  const best = DZ.search(st.lib[side], { seed: st.seed, turn: st.turn, salt: D.name.length * 131, roles, hexKm: R.hexKmOf(map), extra, tries: 16 });
  if (!best) return null;
  const price = DZ.rdCost(best.s);
  if (credits < price + 6) return null;
  return { order: { spec: best.spec, parent: best.parent, origin: best.origin }, price };
}
// Concept designs a doctrine starts its engineering from (still validated and paid for like any design).
const SEED_DESIGNS = {
  cyber: { name: 'Cyber cell', domain: 'cyber', power: { source: 'grid', kw: 400 }, cyber: { computeKw: 350, bandwidthGbps: 8 }, crew: 12, count: 1 },
  fort: { name: 'Air-defence site', domain: 'structure', power: { source: 'grid', kw: 300 }, armor: { material: 'steel', thicknessMm: 40, coverage: 0.4 },
    weapon: { kind: 'kinetic', energyPerShotJ: 150e3, shotsPerTurn: 120, rangeKm: 8 }, sensors: { kw: 30 }, crew: 20, count: 4 },
};
function stepToward(map, from, to, steps) {
  let t = from;
  for (let s = 0; s < steps && t !== to; s++) {
    let best = t, bd = dist(map, t, to);
    for (const v of map._prep.nb[t]) { const d = dist(map, v, to); if (d < bd) { bd = d; best = v; } }
    if (best === t) break; t = best;
  }
  return t;
}

function evaluate(st, map, side, doc) {
  const D = getD(doc), foe = R.OTHER[side];
  if (st.winner === side) return 1e6; if (st.winner === foe) return -1e6;
  const mat = (s) => st.units.filter((u) => u.side === s).reduce((a, u) => a + R.spec(st, u).cost * u.hp / R.spec(st, u).hp, 0);
  return D.wDc * (R.dcCount(st, side) - R.dcCount(st, foe)) / map.dcs.length * 100
    + D.wTerr * (R.territory(st, side) - R.territory(st, foe)) / map.landCount * 100
    + (mat(side) - mat(foe) + (st.fortify ? FA.material(st, side) - FA.material(st, foe) : 0)) * 0.25 + st.dcs.reduce((a, d, i) => a + (d.owner && d.owner !== R.SIDE_ID[side] ? -d.fw * 0.02 : 0), 0);
}

function greedyMacro(st, map, side, doc) {
  const ranks = rankTargets(st, map, side);
  return { ranks, focus: ranks.ground[0]?.i, hack: ranks.cyber[0]?.i, cyber: 'hack' };
}

// Main entry: view = rules.sideView(...) (fogged). Returns orders.
// prep(): everything decide() does before the look-ahead (hint capping, war plan, build-phase shortcut). Shared by the serial and the parallel search.
function prep(view, map, cfg) {
  prepareMap(map);
  const side = view.side, doc = cfg.doctrine || 'balanced';
  const depth = cfg.depth ?? 2, width = cfg.width ?? 3;
  // Optional LLM strategy hint (shared/llm.js): { doctrine, cyberBias, weight, targetDc }.
  // The lookahead planner still scores every macro; the hint only adds bonuses, so a bad
  // suggestion can be out-voted ("the planner validates it").
  // The LLM may only re-weight WITHIN this side's own doctrine: its doctrine field is ignored,
  // weight is capped, and cyber/disrupt biases are honoured only if the doctrine allows them.
  const D0 = getD(doc, cfg.memory);
  let hint = cfg.hint && typeof cfg.hint === 'object' ? { ...cfg.hint } : null;
  if (hint) {
    hint.weight = Math.min(1.5, hint.weight ?? 1); delete hint.doctrine;
    if (hint.cyberBias === 'disrupt' && D0.disruptBias <= 0.15) delete hint.cyberBias;
    if (hint.cyberBias === 'hack' && D0.offense < 0.5) delete hint.cyberBias;
    if (hint.defense) { hint.defense = FA.normalizeDefense(hint.defense); if (!hint.defense) delete hint.defense; }
  }
  const belief = R.stateFromView(view);
  // WARFRONT: each side runs its own war plan (LLM-designed when the local model answers, else a seeded preset).
  let strat = null;
  if (view.mode === 'warfront' && map.wall) {
    strat = normalizeStrategy(cfg.strategy, belief.lib[side]) || pickStrategy(view.seed, side);
    if (view.wall) { // build phase: construct our half, no look-ahead needed (nothing can touch us yet)
      const orders = planBuildPhase(belief, map, side, strat, hint && hint.defense, cfg.fortMode);
      return { early: { orders, macro: { phase: 'build', strategy: strat.name }, score: 0, doctrine: D0.name, hinted: false } };
    }
  }
  // Stalemate-breaker forced engagement: identical for every doctrine (all-out offence, no upgrades).
  let D1 = D0;
  if (view.breaker && view.breaker.level >= R.RULES.breaker.forceLevel) D1 = { ...D0, offense: 0.95, upgrades: 0 };
  return { belief, side, D0, D1, hint, strat, depth, width, oppDoc: cfg.opponentModel || 'balanced',
    eng: { designHint: cfg.designHint || null, memDesigns: (cfg.memory && cfg.memory.designs) || [], ...(strat ? { strat } : {}), ...(hint && hint.defense ? { defense: hint.defense } : {}), ...(cfg.fortMode ? { forceFort: cfg.fortMode } : {}) } };
}
function decide(view, map, cfg = {}) {
  const p = prep(view, map, cfg); if (p.early) return p.early;
  const res = decideCore(p.belief, map, p.side, p.D1, p.depth, p.width, p.hint, p.oppDoc, p.eng);
  if (p.strat && res.macro) res.macro.strategy = p.strat.name;
  res.doctrine = p.D0.name; res.hinted = !!p.hint;
  return res;
}
// Candidate macro plans for one look-ahead rung (ground focus x cyber target, plus disrupt options).
function macroList(belief, map, side, doc, width, hint) {
  const ranks = rankTargets(belief, map, side);
  const macros = [];
  const gs = ranks.ground.slice(0, width).map((x) => x.i); if (!gs.length) gs.push(undefined);
  const cs = ranks.cyber.slice(0, width).map((x) => x.i);
  for (const g of gs) {
    for (const c of cs) macros.push({ focus: g, hack: c, cyber: 'hack' });
    if (getD(doc).disruptBias > 0.15 || !cs.length) macros.push({ focus: g, hack: null, cyber: 'disrupt' });
  }
  if (hint && hint.cyberBias === 'disrupt') for (const g of gs) if (!macros.some((m) => m.focus === g && m.cyber === 'disrupt')) macros.push({ focus: g, hack: null, cyber: 'disrupt' });
  if (belief.fortify && map.wall && !belief.wall && macros.length) for (const fort of ['dig', 'none']) macros.push({ ...macros[0], fort }); // FORTIFY: digging in vs all-out attack competes in the same search
  return { macros, ranks };
}
// Score one macro by simulating depth turns of both sides (the cost the parallel search spreads over worker threads).
function scoreMacro(belief, map, side, doc, oppDoc, m, depth, hint, oppMacro) {
  let sim = R.clone(belief); sim.maxTurns = belief.maxTurns; sim._sim = true; sim._quietCeiling = true;
  let first = null;
  for (let d = 0; d < depth && !sim.winner; d++) {
    const mine = planOrders(sim, map, side, doc, m);
    if (!first) first = mine;
    // oppMacro (optional): a specific opponent reply to test against instead of the opponent's single greedy plan (robust "reply" search)
    const theirs = planOrders(sim, map, R.OTHER[side], oppDoc, oppMacro || greedyMacro(sim, map, R.OTHER[side], oppDoc));
    R.resolveTurn(sim, map, { [side]: mine, [R.OTHER[side]]: theirs });
  }
  const v = evaluate(sim, map, side, doc) + (m.cyber === 'disrupt' ? getD(doc).disruptBias * 3 : 0);
  let hv = 0;
  if (hint) {
    const w = Math.max(0, Math.min(3, hint.weight ?? 1));
    if (hint.targetDc != null && m.focus === hint.targetDc) hv += 6 * w;
    if (hint.targetDc != null && m.hack === hint.targetDc) hv += 4 * w;
    if (hint.cyberBias && hint.cyberBias !== 'auto') hv += (m.cyber === 'disrupt') === (hint.cyberBias === 'disrupt') ? 3 * w : 0;
    // 'light' is a lighter defence, not 'no structures': only an explicit 'none' posture favours the no-structures macro
    if (hint.defense && hint.defense.posture) hv += (hint.defense.posture === 'dig' && m.fort === 'dig') || (hint.defense.posture === 'none' && m.fort === 'none') ? 3 * w : 0;
  }
  return { v, hv, first };
}
function decideCore(belief, map, side, doc, depth, width, hint, oppDoc, eng = {}) {
  const { macros, ranks } = macroList(belief, map, side, doc, width, hint);
  if (depth <= 0 || macros.length === 1) return { orders: planOrders(belief, map, side, doc, { ...macros[0], ranks, ...eng }), macro: macros[0], score: 0 };
  let best = null;
  for (const m of macros) {
    const { v, hv, first } = scoreMacro(belief, map, side, doc, oppDoc, m, depth, hint);
    if (!best || v + hv > best.score) best = { orders: first, macro: m, score: v + hv, hintBonus: hv };
  }
  best.orders = planOrders(belief, map, side, doc, { ...best.macro, ranks, ...eng });
  delete best.macro.ranks; delete best.macro.strat;
  return best;
}
// PARALLEL, TIME-BUDGETED SEARCH (same scoring as decideCore, so deeper/wider search is the only difference).
// cfg.search = { pool: SimPool, deadline: epoch-ms by which orders must be ready, maxDepth, maxWidth, reserveMs }.
// Iterative deepening: complete the baseline rung (cfg.depth x cfg.width) first, then keep adding depth/width rungs while the
// projected finish still fits the deadline; the last COMPLETED rung decides. res.search reports what was reached.
async function decideAsync(view, map, cfg = {}) {
  const S = cfg.search;
  const p = prep(view, map, cfg); if (p.early) return p.early;
  if (!S || !S.pool) { const r = decideCore(p.belief, map, p.side, p.D1, p.depth, p.width, p.hint, p.oppDoc, p.eng); if (p.strat && r.macro) r.macro.strategy = p.strat.name; r.doctrine = p.D0.name; r.hinted = !!p.hint; return r; }
  const t0 = Date.now(), reserve = S.reserveMs ?? 120, maxD = S.maxDepth ?? p.depth, maxW = S.maxWidth ?? 8;
  // Rungs WIDEN the search at the base depth first (A/B on real Warfront rules: depth 2 x width 6 beat 2 x 3 by 22-10, while depth 3-4 LOST to depth 2),
  // and only go deeper if the caller explicitly raises maxDepth above the base depth.
  const rungs = []; for (const w of [p.width, 4, 5, 6, 8, 10, 12, 16, 24]) if (w >= p.width && w <= maxW && !rungs.some((r) => r[1] === w)) rungs.push([p.depth, w]);
  for (let d = p.depth + 1; d <= maxD; d++) rungs.push([d, Math.min(maxW, 6)]);
  S.pool.beginTurn({ belief: p.belief, side: p.side, doc: p.D1, oppDoc: p.oppDoc, hint: p.hint });
  let best = null, ranks = null, reached = { depth: 0, width: 0, macros: 0 }, tasks = 0, lastMs = 0, lastN = 0, lastOut = null;
  for (const [d, w] of rungs) {
    const L = macroList(p.belief, map, p.side, p.D1, w, p.hint);
    if (reached.depth) { // would this rung still finish before the deadline? (cost grows about linearly with depth and macro count)
      const proj = lastMs * (d / reached.depth) * (L.macros.length / Math.max(1, lastN)) * 1.15;
      if (Date.now() + proj + reserve > S.deadline) break;
    }
    const t1 = Date.now();
    const out = L.macros.length === 1 ? null : await S.pool.scoreAll(L.macros, d, S.deadline - reserve);
    if (L.macros.length === 1) { best = { macro: L.macros[0], score: 0, first: null }; ranks = L.ranks; reached = { depth: 0, width: w, macros: 1 }; break; }
    if (!out) break; // ran out of time mid-rung: keep the last completed rung
    tasks += L.macros.length; lastMs = Date.now() - t1; lastN = L.macros.length; ranks = L.ranks; lastOut = out;
    let b = null; out.forEach((r, i) => { const s = r.v + r.hv; if (!b || s > b.score) b = { macro: L.macros[i], score: s, hintBonus: r.hv }; });
    best = b; reached = { depth: d, width: w, macros: L.macros.length };
  }
  // REPLY ROUNDS (SEARCH_REPLIES, default 1 = off): once the width ladder is done, spend whatever is left of the time budget
  // re-scoring the SAME candidate plans against other plausible opponent replies (the opponent's 2nd, 3rd ... ranked plan) and average the results.
  // Depth stays at the base depth (A/B: deeper lost). More replies = more of the machine's spare compute turned into a less one-sided evaluation.
  let replies = 1;
  if (best && S.pool && (S.replies || 1) > 1 && reached.depth) {
    const mine = macroList(p.belief, map, p.side, p.D1, reached.width, p.hint).macros;
    const foe = R.OTHER[p.side];
    const oppAll = macroList(p.belief, map, foe, p.oppDoc, 6, null).macros;
    const opps = [null, ...oppAll.slice(1, S.replies)]; // reply 0 = the greedy opponent already used above
    const sum = new Array(mine.length).fill(0), cnt = new Array(mine.length).fill(0);
    // seed with the greedy-reply scores of the last completed rung (same candidate list)
    const base = lastOut; if (base && base.length === mine.length) base.forEach((r, i) => { sum[i] += r.v + r.hv; cnt[i]++; });
    let perRound = lastMs * 1.2;
    for (let k = 1; k < opps.length && cnt[0] > 0; k++) {
      if (Date.now() + perRound + reserve > S.deadline) break;
      const t1 = Date.now();
      const out = await S.pool.scoreAll(mine, reached.depth, S.deadline - reserve, opps[k]);
      if (!out) break;
      out.forEach((r, i) => { sum[i] += r.v + r.hv; cnt[i]++; });
      perRound = Math.max(perRound * 0.5, (Date.now() - t1) * 1.2); replies++; tasks += mine.length;
    }
    if (replies > 1) { let bi = 0; for (let i = 1; i < sum.length; i++) if (sum[i] / cnt[i] > sum[bi] / cnt[bi]) bi = i; best = { macro: mine[bi], score: sum[bi] / cnt[bi], hintBonus: 0 }; }
  }
  if (!best) { const r = decideCore(p.belief, map, p.side, p.D1, Math.min(1, p.depth), 2, p.hint, p.oppDoc, p.eng); r.search = { depth: 1, width: 2, macros: 0, ms: Date.now() - t0, tasks, fallback: true, workers: S.pool.size }; r.doctrine = p.D0.name; r.hinted = !!p.hint; if (p.strat && r.macro) r.macro.strategy = p.strat.name; return r; }
  const res = { macro: best.macro, score: best.score, hintBonus: best.hintBonus };
  res.orders = planOrders(p.belief, map, p.side, p.D1, { ...best.macro, ranks: ranks || macroList(p.belief, map, p.side, p.D1, p.width, p.hint).ranks, ...p.eng });
  delete res.macro.ranks; delete res.macro.strat;
  if (p.strat && res.macro) res.macro.strategy = p.strat.name;
  res.doctrine = p.D0.name; res.hinted = !!p.hint;
  res.search = { ...reached, replies, ms: Date.now() - t0, tasks, workers: S.pool.size };
  return res;
}

// ======================= WARFRONT: war plans, build phase, production =======================
// A war plan is chosen per side per match: mix = unit design ids -> weights (any of the modern roster),
// how many datacenters and war factories to build, where (rear/spread/forward) and the army posture.
const STRATEGIES = {
  'armored-blitz': { mix: { armor: 3, ifv: 3, spg: 1, sam: 1, heli: 1 }, dcs: 3, factories: 5, dcPlace: 'rear', facPlace: 'forward', posture: 'forward' },
  'artillery-fortress': { mix: { spg: 3, mlrs: 2, sam: 2, laser: 1, inf: 2, armor: 1 }, dcs: 6, factories: 3, dcPlace: 'spread', facPlace: 'rear', posture: 'defensive' },
  'air-dominance': { mix: { jet: 3, heli: 2, drone: 2, sam: 1, ifv: 2 }, dcs: 4, factories: 4, dcPlace: 'spread', facPlace: 'spread', posture: 'forward' },
  'missile-barrage': { mix: { ssm: 2, mlrs: 3, sam: 2, ifv: 2, armor: 1 }, dcs: 4, factories: 4, dcPlace: 'rear', facPlace: 'spread', posture: 'defensive' },
  'drone-swarm': { mix: { loiter: 3, drone: 3, ew: 1, ifv: 2, laser: 1 }, dcs: 4, factories: 4, dcPlace: 'spread', facPlace: 'forward', posture: 'forward' },
  'cyber-blitz': { mix: { cyber: 2, ew: 2, ifv: 3, drone: 2, armor: 1 }, dcs: 7, factories: 2, dcPlace: 'spread', facPlace: 'rear', posture: 'flank' },
  'combined-arms': { mix: { armor: 2, ifv: 2, inf: 1, spg: 1, mlrs: 1, sam: 1, jet: 1, heli: 1, drone: 1, sat: 0.3 }, dcs: 5, factories: 4, dcPlace: 'spread', facPlace: 'spread', posture: 'forward' },
};
const PLACES = ['rear', 'spread', 'forward'], POSTURES = ['forward', 'defensive', 'flank'];
const clampInt = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
// Validate a war plan (from the LLM or a preset) against this side's library; null if unusable.
function normalizeStrategy(raw, lib) {
  if (!raw || typeof raw !== 'object') return null;
  const mix = {};
  if (raw.mix && typeof raw.mix === 'object') for (const [k, v] of Object.entries(raw.mix)) if (lib && lib[k] && lib[k].s && !lib[k].s.factory && Number.isFinite(+v) && +v > 0) mix[k] = Math.min(5, +v);
  if (!Object.keys(mix).some((id) => lib[id].s.canCapture && lib[id].s.atk > 0) && lib.ifv) mix.ifv = 1; // an army needs ground troops to take ground
  if (!Object.keys(mix).length) return null;
  return { name: String(raw.name || raw.strategy || 'plan').replace(/[^\w \-]/g, '').slice(0, 32) || 'plan', mix, dcs: clampInt(raw.dcs, 1, R.WF.maxDcs, 4),
    factories: clampInt(raw.factories, 0, R.WF.maxFactories, 3), dcPlace: PLACES.includes(raw.dcPlace) ? raw.dcPlace : 'spread',
    facPlace: PLACES.includes(raw.facPlace) ? raw.facPlace : 'spread', posture: POSTURES.includes(raw.posture) ? raw.posture : 'forward', origin: raw.origin || 'llm',
    ...(raw.fort && FA.normalizeFort(raw.fort) ? { fort: FA.normalizeFort(raw.fort) } : {}) };
}
// Seeded preset (different every match and for each side), lightly jittered so no two plans are identical.
function pickStrategy(seed, side) {
  const r = zetaRng((seed >>> 0) % 1000003, side === 'red' ? 7101 : 7303);
  const names = Object.keys(STRATEGIES), name = names[Math.floor(r() * names.length)], b = STRATEGIES[name];
  const mix = {}; for (const [k, w] of Object.entries(b.mix)) mix[k] = +(w * (0.7 + r() * 0.6)).toFixed(2);
  return { name, mix, dcs: Math.max(2, Math.min(R.WF.maxDcs, b.dcs + Math.floor(r() * 3) - 1)), factories: Math.max(1, Math.min(R.WF.maxFactories, b.factories + Math.floor(r() * 3) - 1)),
    dcPlace: b.dcPlace, facPlace: b.facPlace, posture: b.posture, origin: 'preset' };
}
// Depth from the wall (1 = touching it) of a tile on our half.
function depthOf(map, side, t) { if (map.topo) return topoOf(map).front.depth[t]; const q = t % map.W; return side === 'red' ? map.wall.q0 - q : q - map.wall.q1; }
// Choose up to n build sites on our half for a placement style, keeping minSep from `taken` tiles.
function wfSites(st, map, side, style, n, minSep, taken, rng) {
  const F = map.topo ? topoOf(map).front : null; // curved maps: depth and map borders come from the topology
  const own = R.SIDE_ID[side], out = [], half = F ? F.maxDepth : map.W / 2 - 1;
  const cands = [];
  for (let t = 0; t < map.W * map.H; t++) {
    if (st.owner[t] !== own || R.halfOf(map, t) !== side || map._prep.dcAt.has(t) || R.groundAt(st, t)) continue;
    if (F ? F.edge[t] : (((t / map.W) | 0) < 2 || ((t / map.W) | 0) > map.H - 3)) continue;
    const dw = depthOf(map, side, t); if (dw < 3 || dw > half - 1) continue;
    cands.push(t);
  }
  const all = taken.slice();
  for (let k = 0; k < n; k++) {
    let best = -1, bv = -1e9;
    for (const t of cands) {
      let near = 1e9; for (const x of all) { const d = dist(map, t, x); if (d < near) near = d; }
      if (near < minSep) continue;
      const dw = depthOf(map, side, t);
      const base = style === 'rear' ? half - dw : style === 'forward' ? 3 * (half - Math.abs(dw - 5)) : 0;
      const v = base + Math.min(near, 14) * (style === 'spread' ? 2 : 0.6) + rng() * 6 - (map.terrain[t] === 'm' ? 3 : 0);
      if (v > bv) { bv = v; best = t; }
    }
    if (best < 0) break;
    out.push(best); all.push(best);
  }
  return out;
}
// Datacenters (build phase only) and war factories (any time) per the war plan. Returns credits left.
function wfPlaceSites(st, map, side, strat, credits, orders, rng, buildPhase) {
  const lib = st.lib[side] || {};
  const dcTiles = map.dcs.map((d) => d.t);
  const facs = st.units.filter((u) => u.side === side && u.hp > 0 && R.spec(st, u).factory);
  const chosen = [];
  if (buildPhase) {
    const want = Math.min(2, strat.dcs - myDcs(st, side).length);
    if (want > 0) for (const t of wfSites(st, map, side, strat.dcPlace, want, R.WF.dcSpacing, dcTiles, rng)) {
      if (credits < R.WF.dcCost) break; orders.builds.push({ place: 'dc', t }); credits -= R.WF.dcCost; chosen.push(t);
    }
  }
  const fCost = Math.max(R.WF.factoryCost, (lib.factory && lib.factory.s && lib.factory.s.cost) || 0);
  const wantF = Math.min(buildPhase ? 2 : 1, strat.factories - facs.length);
  if (wantF > 0 && lib.factory && credits >= fCost + (buildPhase ? 0 : 10)) {
    for (const t of wfSites(st, map, side, strat.facPlace, wantF, 2, dcTiles.concat(chosen, facs.map((f) => f.t)), rng)) {
      if (credits < fCost) break; orders.builds.push({ place: 'factory', t }); credits -= fCost;
    }
  }
  return credits;
}
// Production at every owned datacenter and war factory, filling the war plan's mix by deficit.
function wfProduce(st, map, side, strat, credits, orders) {
  const lib = st.lib[side] || {};
  const units = st.units.filter((u) => u.side === side && u.hp > 0);
  const cap = R.wfOf(map).unitCap;
  let n = units.length + (st.fortify ? R.FX.capLoad(st, side) : 0); if (n >= cap) return credits; // structures take half a unit slot
  const mix = Object.entries(strat.mix).filter(([id, w]) => w > 0 && lib[id] && lib[id].s && !lib[id].s.factory);
  if (!mix.length) return credits;
  const totalW = mix.reduce((a, [, w]) => a + w, 0);
  const count = {}; for (const u of units) count[u.d] = (count[u.d] || 0) + 1;
  const producers = myDcs(st, side).filter((i) => !(st.dcs[i].blackout > 0)).map((i) => ({ dc: i }))
    .concat(units.filter((u) => R.spec(st, u).factory).map((u) => ({ factory: u.id })));
  for (const p of producers) {
    if (n >= cap) break;
    let tot = 1; for (const [id] of mix) tot += count[id] || 0;
    const c = mix.filter(([id]) => { const s = lib[id].s; if (s.cost > credits) return false; if (p.factory != null && (s.cyber || s.naval)) return false; if ((s.cyber || s.orbital) && (count[id] || 0) >= (s.cyber ? 4 : 3)) return false; return true; })
      .sort((a, b) => ((count[a[0]] || 0) / tot - a[1] / totalW) - ((count[b[0]] || 0) / tot - b[1] / totalW) || (a[0] < b[0] ? -1 : 1))[0];
    if (!c) continue;
    const id = c[0]; orders.builds.push(p.factory != null ? { design: id, factory: p.factory } : { design: id, dc: p.dc });
    credits -= lib[id].s.cost; count[id] = (count[id] || 0) + 1; n++;
  }
  return credits;
}
// Build phase orders: sites, production, staging behind the wall per posture, harden every datacenter.
function planBuildPhase(st, map, side, strat, defense, fortMode) {
  prepareMap(map);
  const orders = { moves: [], cyber: [], strikes: [], builds: [] };
  const rng = zetaRng((st.seed >>> 0) % 1000003, 500 + st.turn * 3 + (side === 'red' ? 1 : 2));
  let credits = st.sides[side].credits;
  credits = wfPlaceSites(st, map, side, strat, credits, orders, rng, true);
  if (st.fortify) credits = FA.planForts(st, map, side, credits, orders, { strat, defense, mode: fortMode });
  wfProduce(st, map, side, strat, credits, orders);
  const hk = R.hexKmOf(map), owned = myDcs(st, side), claimed = new Set();
  // Colour symmetry (beta mirror matches: red won ~60% before this): plan in red's frame and point-mirror
  // rows for blue (the warfront map is point-symmetric, t <-> N-1-t), and key the spread on each side's own
  // unit ordinal, not the global id (red's units are always created first, so ids differ between sides).
  const own = st.units.filter((x) => x.side === side).sort((a, b) => a.id - b.id), ordOf = new Map(own.map((x, i) => [x.id, i + 1]));
  const mirrorRow = (r) => (side === 'blue' ? map.H - 1 - r : r);
  for (const u of st.units) {
    if (u.side !== side || u.hp <= 0) continue;
    const k = ordOf.get(u.id);
    const S = R.spec(st, u); if (!S.ground || S.kmPerDay <= 0) continue;
    const reach = Math.floor(S.weaponKm / hk);
    const depth = strat.posture === 'defensive' ? 6 + Math.min(6, reach) : 2 + Math.min(6, reach) + (S.ad > 0 ? 2 : 0);
    let want;
    if (map.topo) { // curved maps: the same posture rules, in lanes along the front (red's frame; blue gets the mirror tile)
      const F = topoOf(map).front, LN = F.laneN; let lr;
      if (strat.posture === 'flank') lr = k % 2 ? 3 + ((k * 7) % Math.floor(LN * 0.25)) : LN - 4 - ((k * 7) % Math.floor(LN * 0.25));
      else if (strat.posture === 'defensive' && owned.length) { const d = map.dcs[owned[k % owned.length]].t; lr = F.lane[side === 'blue' ? map.W * map.H - 1 - d : d] * LN + ((k * 5) % 7) - 3; }
      else lr = 3 + ((k * 37) % (LN - 6));
      want = F.stageTile(side, lr / LN, depth); if (want < 0) continue;
    } else {
    let r;
    if (strat.posture === 'flank') r = k % 2 ? 3 + ((k * 7) % Math.floor(map.H * 0.25)) : map.H - 4 - ((k * 7) % Math.floor(map.H * 0.25));
    else if (strat.posture === 'defensive' && owned.length) { const d = map.dcs[owned[k % owned.length]].t; r = Math.max(2, Math.min(map.H - 3, mirrorRow((d / map.W) | 0) + ((k * 5) % 7) - 3)); }
    else r = 3 + ((k * 37) % (map.H - 6));
    r = mirrorRow(r);
    const q = side === 'red' ? map.wall.q0 - depth : map.wall.q1 + depth;
    want = r * map.W + Math.max(0, Math.min(map.W - 1, q));
    }
    // Beta-tester fix: staging slots used to collide (many units sent to one tile, or into a friendly
    // line), leaving hundreds of units "stuck" behind the wall. Take the nearest free slot instead.
    const to = stagingSlot(st, map, side, want, u, claimed);
    if (to < 0) continue;
    claimed.add(to);
    if (to !== u.t) orders.moves.push({ id: u.id, to });
  }
  // Beta-tester fix: friendly units block each other, so a crowd around a producer gridlocked when the
  // innermost units moved first. Move the units with the most free neighbours (the outer layer) first.
  { const occ = new Set(); for (const x of st.units) if (x.hp > 0 && R.spec(st, x).ground) occ.add(x.t);
    const byId = new Map(st.units.filter((x) => x.side === side).map((x) => [x.id, x]));
    const free = (id) => { const x = byId.get(id); return x ? map._prep.nb[x.t].filter((t) => !occ.has(t)).length : 0; };
    orders.moves.sort((p, q) => free(q.id) - free(p.id) || p.id - q.id); }
  const bots = st.sides[side].bots ?? R.botCapacity(st, side);
  if (owned.length) { let left = bots; owned.forEach((i, k) => { const b = Math.max(0, Math.floor(left / (owned.length - k))); if (b > 0) { orders.cyber.push({ op: 'harden', dc: i, bots: b }); left -= b; } }); }
  return orders;
}

// Nearest land tile to `want` on our half (radius <= 4) that no other ground unit holds or has claimed this turn.
function stagingSlot(st, map, side, want, u, claimed) {
  const taken = new Map(); for (const x of st.units) if (x.hp > 0 && x !== u && R.spec(st, x).ground) taken.set(x.t, x);
  for (let r = 0; r <= 4; r++) {
    let best = -1, bd = 1e9;
    for (const t of within(map, want, r)) {
      if (dist(map, want, t) !== r || map.terrain[t] === '.' || R.halfOf(map, t) !== side || taken.has(t) || claimed.has(t)) continue;
      const d = dist(map, u.t, t); if (d < bd || (d === bd && (side === 'red' ? t < best : t > best))) { bd = d; best = t; } // mirrored tie-break
    }
    if (best >= 0) return best;
  }
  return -1;
}

module.exports = { scoreMacro, macroList, STRATEGIES, normalizeStrategy, pickStrategy, planBuildPhase, wfProduce, DOCTRINES, decide, decideAsync, scoreMacro, planOrders, evaluate, rankTargets, planResearch, SEED_DESIGNS };
