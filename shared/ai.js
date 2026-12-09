'use strict';
// AI commander: doctrine-weighted heuristic policy + shallow lookahead over macro plans.
// Each candidate macro (ground objective x cyber objective) is simulated D turns ahead on
// the commander's fogged belief state against a modelled opponent; best evaluation wins.
const R = require('./rules');
const { prepareMap } = require('./gen');
const { dist, within } = require('./hex');
const DZ = require('./designs');
const P = require('./physics');

// Doctrines tuned with tools/balance.js (heuristics only): every pairing lands ~40-60% with
// colours swapped. Differences are trade-offs, not strict upgrades.
const DOCTRINES = {
  cyber: { name: 'cyber', offense: 0.55, mix: { inf: 0.42, armor: 0.33, drone: 0.25 }, upgrades: 0.3, wDc: 1.2, wTerr: 0.9, disruptBias: 0.25 },
  ground: { name: 'ground', offense: 0.36, mix: { inf: 0.45, armor: 0.42, drone: 0.13 }, upgrades: 0.28, wDc: 1.1, wTerr: 1.15, disruptBias: 0.1 },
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
  for (const u of sample) { const d = sample.reduce((a, v) => a + dist(map.W, u.t, v.t), 0); if (d < bd) { bd = d; best = u.t; } }
  return best;
}
function threatAt(st, map, side, t, r = 4) {
  let s = 0; for (const u of st.units) if (u.side !== side && R.spec(st, u).ground && dist(map.W, u.t, t) <= r) s += R.spec(st, u).atk * u.hp / R.spec(st, u).hp; return s;
}

// Rank datacenters this side does not own as ground / cyber targets.
function rankTargets(st, map, side) {
  const own = R.SIDE_ID[side];
  const mine = st.units.filter((u) => u.side === side && R.spec(st, u).ground);
  const anchor = centroidTile(map, mine, map.dcs[myDcs(st, side)[0] ?? 0].t);
  const ground = [], cyber = [];
  map.dcs.forEach((d, i) => {
    const s = st.dcs[i]; if (s.owner === own) return;
    const near = mine.length ? Math.min(...mine.map((u) => dist(map.W, u.t, d.t))) : dist(map.W, anchor, d.t);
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
  const enemiesNear = (t, r) => { if ((2 * r + 3) * (2 * r + 1) > enemies.length * 4) return enemies.filter((x) => dist(map.W, x.t, t) <= r); const out = []; for (const v of within(map.W, map.H, t, r)) { const a = eAt.get(v); if (a) out.push(...a); } return out; };
  const ranks = macro.ranks || rankTargets(st, map, side);
  const focus = macro.focus ?? ranks.ground[0]?.i;
  const owned = myDcs(st, side);
  // Threatened home datacenters get defenders first.
  const claimed = new Set();
  const threatened = owned.map((i) => ({ i, th: threatAt(st, map, side, map.dcs[i].t) })).filter((x) => x.th > 0).sort((a, b) => b.th - a.th);
  const ground = units.filter((u) => R.spec(st, u).ground);
  for (const { i, th } of threatened) {
    let need = th; const dt = map.dcs[i].t;
    const cand = ground.filter((u) => !claimed.has(u.id)).sort((a, b) => dist(map.W, a.t, dt) - dist(map.W, b.t, dt) || a.id - b.id);
    for (const u of cand) {
      if (need <= 0 || dist(map.W, u.t, dt) > 6) break;
      claimed.add(u.id); need -= R.spec(st, u).atk * 1.2;
      const occ = R.groundAt(st, dt);
      const adjEnemy = enemies.find((e) => R.spec(st, e).ground && dist(map.W, e.t, u.t) === 1 && e.hp < u.hp * 1.2);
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
      const e = enemies.sort((a, b) => dist(map.W, a.t, u.t) - dist(map.W, b.t, u.t) || a.id - b.id)[0];
      if (e) { orders.moves.push({ id: u.id, to: e.t }); continue; }
      let best = -1, bd = 1e9; const foeId = R.SIDE_ID[R.OTHER[side]];
      for (let R0 = 4; best < 0; R0 *= 2) { const big = R0 > map.W + map.H; for (const t of big ? st.owner.keys() : within(map.W, map.H, u.t, R0)) if (st.owner[t] === foeId) { const d = dist(map.W, u.t, t); if (d < bd || (d === bd && t < best)) { bd = d; best = t; } } if (big) break; } // nearest enemy tile (lowest index on ties), searched in growing windows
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
    const move = S.orbital ? 0 : Math.floor(S.kmPerDay / hk);
    const range = S.air ? 1 + Math.floor(S.weaponKm / hk) : S.orbital ? Math.floor(Math.min(S.sensorKm, 2500) / hk) : Math.floor(S.weaponKm / hk);
    if (S.ground) { // ground artillery: add a strike to its existing order when something is in range
      if (range >= 1 && S.atk > 0) { const e = enemiesNear(u.t, range).sort((a, b) => a.hp - b.hp || a.id - b.id)[0]; const mv = orders.moves.find((m) => m.id === u.id); if (e && mv && dist(map.W, u.t, e.t) > 1) { mv.strike = e.t; mv.to = u.t; } }
      continue;
    }
    if (S.naval) {
      const e = enemiesNear(u.t, range + move).sort((a, b) => dist(map.W, a.t, u.t) - dist(map.W, b.t, u.t) || a.id - b.id)[0];
      const tgtT = e ? e.t : focus != null ? map.dcs[focus].t : null; if (tgtT == null) continue;
      let best = u.t, bd = 1e9; for (const t of within(map.W, map.H, u.t, move)) if (map.terrain[t] === '.') { const d = Math.abs(dist(map.W, t, tgtT) - Math.max(1, range)); if (d < bd) { bd = d; best = t; } }
      orders.moves.push({ id: u.id, to: best, ...(e ? { strike: e.t } : {}) });
      continue;
    }
    const e = enemiesNear(u.t, range + move).filter((x) => !R.spec(st, x).cyber).sort((a, b) => a.hp - b.hp || a.id - b.id)[0];
    if (e) {
      const d = dist(map.W, u.t, e.t);
      orders.moves.push({ id: u.id, to: S.orbital || d <= range ? u.t : stepToward(map, u.t, e.t, d - range), strike: e.t });
    } else if (focus != null && !S.orbital) orders.moves.push({ id: u.id, to: stepToward(map, u.t, map.dcs[focus].t, move) });
  }

  // Missiles: hit the biggest enemy force near our DCs, else the focus objective.
  if (me.missiles > 0) {
    const scored = enemies.filter((e) => R.spec(st, e).ground).map((e) => {
      const nearOwn = owned.length ? Math.min(...owned.map((i) => dist(map.W, map.dcs[i].t, e.t))) : 99;
      return { e, v: R.spec(st, e).atk * (e.hp <= 7 ? 2 : 1) + (nearOwn <= 2 ? 6 : 0) + (focus != null && dist(map.W, e.t, map.dcs[focus].t) <= 1 ? 4 : 0) };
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
  const front = owned.slice().sort((a, b) => (focus == null ? 0 : dist(map.W, map.dcs[a].t, map.dcs[focus].t) - dist(map.W, map.dcs[b].t, map.dcs[focus].t)) || a - b);
  let credits = me.credits;
  if (front.length && D.upgrades > 0) {
    const hot = owned.slice().sort((a, b) => st.dcs[a].fw / st.dcs[a].fwMax - st.dcs[b].fw / st.dcs[b].fwMax || a - b)[0];
    if (credits * D.upgrades >= 5 && st.dcs[hot].ids < 3) { orders.builds.push({ upgrade: 'ids', dc: hot }); credits -= 5; }
    else if (credits * D.upgrades >= 4 && st.dcs[hot].fw < st.dcs[hot].fwMax * 0.5) { orders.builds.push({ upgrade: 'firewall', dc: hot }); credits -= 4; }
  }
  // Engineering: research a better design now and then (same price list for both sides).
  const rdOrder = planResearch(st, map, side, D, credits, macro.designHint, macro.memDesigns);
  if (rdOrder) { orders.research = [rdOrder.order]; credits -= rdOrder.price; }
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
    let best = t, bd = dist(map.W, t, to);
    for (const v of map._prep.nb[t]) { const d = dist(map.W, v, to); if (d < bd) { bd = d; best = v; } }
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
    + (mat(side) - mat(foe)) * 0.25 + st.dcs.reduce((a, d, i) => a + (d.owner && d.owner !== R.SIDE_ID[side] ? -d.fw * 0.02 : 0), 0);
}

function greedyMacro(st, map, side, doc) {
  const ranks = rankTargets(st, map, side);
  return { ranks, focus: ranks.ground[0]?.i, hack: ranks.cyber[0]?.i, cyber: 'hack' };
}

// Main entry: view = rules.sideView(...) (fogged). Returns orders.
function decide(view, map, cfg = {}) {
  prepareMap(map);
  const side = view.side, doc = cfg.doctrine || 'balanced';
  const depth = cfg.depth ?? 2, width = cfg.width ?? 3;
  // Optional LLM strategy hint (shared/llm.js): { doctrine, cyberBias, weight, targetDc }.
  // The lookahead planner still scores every macro; the hint only adds bonuses, so a bad
  // suggestion can be out-voted ("the planner validates it").
  // The LLM may only re-weight WITHIN this side's own doctrine: its `doctrine` field is ignored,
  // weight is capped, and cyber/disrupt biases are honoured only if the doctrine allows them.
  const D0 = getD(doc, cfg.memory);
  let hint = cfg.hint && typeof cfg.hint === 'object' ? { ...cfg.hint } : null;
  if (hint) {
    hint.weight = Math.min(1.5, hint.weight ?? 1); delete hint.doctrine;
    if (hint.cyberBias === 'disrupt' && D0.disruptBias <= 0.15) delete hint.cyberBias;
    if (hint.cyberBias === 'hack' && D0.offense < 0.5) delete hint.cyberBias;
  }
  const belief = R.stateFromView(view);
  // Stalemate-breaker forced engagement: identical for every doctrine (all-out offence, no upgrades).
  let D1 = D0;
  if (view.breaker && view.breaker.level >= R.RULES.breaker.forceLevel) D1 = { ...D0, offense: 0.95, upgrades: 0 };
  const res = decideCore(belief, map, side, D1, depth, width, hint, cfg.opponentModel || 'balanced', { designHint: cfg.designHint || null, memDesigns: (cfg.memory && cfg.memory.designs) || [] });
  res.doctrine = D0.name; res.hinted = !!hint;
  return res;
}

function decideCore(belief, map, side, doc, depth, width, hint, oppDoc, eng = {}) {
  const ranks = rankTargets(belief, map, side);
  const macros = [];
  const gs = ranks.ground.slice(0, width).map((x) => x.i); if (!gs.length) gs.push(undefined);
  const cs = ranks.cyber.slice(0, width).map((x) => x.i);
  for (const g of gs) {
    for (const c of cs) macros.push({ focus: g, hack: c, cyber: 'hack' });
    if (getD(doc).disruptBias > 0.15 || !cs.length) macros.push({ focus: g, hack: null, cyber: 'disrupt' });
  }
  if (hint && hint.cyberBias === 'disrupt') for (const g of gs) if (!macros.some((m) => m.focus === g && m.cyber === 'disrupt')) macros.push({ focus: g, hack: null, cyber: 'disrupt' });
  if (depth <= 0 || macros.length === 1) return { orders: planOrders(belief, map, side, doc, { ...macros[0], ranks, ...eng }), macro: macros[0], score: 0 };
  let best = null;
  for (const m of macros) {
    let sim = R.clone(belief); sim.maxTurns = belief.maxTurns; sim._sim = true; sim._quietCeiling = true;
    let first = null;
    for (let d = 0; d < depth && !sim.winner; d++) {
      const mine = planOrders(sim, map, side, doc, m);
      if (!first) first = mine;
      const theirs = planOrders(sim, map, R.OTHER[side], oppDoc, greedyMacro(sim, map, R.OTHER[side], oppDoc));
      R.resolveTurn(sim, map, { [side]: mine, [R.OTHER[side]]: theirs });
    }
    const v = evaluate(sim, map, side, doc) + (m.cyber === 'disrupt' ? getD(doc).disruptBias * 3 : 0);
    let hv = 0;
    if (hint) {
      const w = Math.max(0, Math.min(3, hint.weight ?? 1));
      if (hint.targetDc != null && m.focus === hint.targetDc) hv += 6 * w;
      if (hint.targetDc != null && m.hack === hint.targetDc) hv += 4 * w;
      if (hint.cyberBias && hint.cyberBias !== 'auto') hv += (m.cyber === 'disrupt') === (hint.cyberBias === 'disrupt') ? 3 * w : 0;
    }
    if (!best || v + hv > best.score) best = { orders: first, macro: m, score: v + hv, hintBonus: hv };
  }
  best.orders = planOrders(belief, map, side, doc, { ...best.macro, ranks, ...eng });
  delete best.macro.ranks;
  return best;
}

module.exports = { DOCTRINES, decide, planOrders, evaluate, rankTargets, planResearch, SEED_DESIGNS };
