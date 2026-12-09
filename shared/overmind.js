'use strict';
// OVERMIND commander: a learned Warfront commander (genome = war plan + doctrine weights + counter-adaptation).
// It is an ordinary order source: it sees only rules.sideView() for its side and every order still goes through
// validateOrders()/resolveTurn(), so in NORMAL mode its strength comes purely from what it learned.
// UNBOUND mode (beyond-physics designs, shared/overmind-unbound.js) is never available here: it is granted only by
// the separate boss/challenge runner (observer/boss.js) and is excluded from the fair arena and balance stats.
const AI = require('./ai');
const R = require('./rules');

const UNIT_IDS = ['inf', 'armor', 'drone', 'ifv', 'spg', 'mlrs', 'ssm', 'sam', 'laser', 'ew', 'heli', 'jet', 'loiter', 'cyber', 'sat'];
const PLACES = ['rear', 'spread', 'forward'], POSTURES = ['forward', 'defensive', 'flank'];
const DOC_BOUNDS = { offense: [0.1, 0.95], upgrades: [0, 0.7], wDc: [0.6, 1.8], wTerr: [0.4, 1.6], disruptBias: [0, 0.5] };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The starting genome: the arena's own 'balanced' doctrine with the combined-arms preset (checkpoint 0 = arena level).
function baseGenome() {
  const p = AI.STRATEGIES['combined-arms'];
  return { v: 1, name: 'overmind-0', plan: { mix: { ...p.mix }, dcs: p.dcs, factories: p.factories, dcPlace: p.dcPlace, facPlace: p.facPlace, posture: p.posture },
    doc: { offense: 0.6, upgrades: 0.25, wDc: 1.2, wTerr: 0.9, disruptBias: 0.2, mix: { inf: 0.45, armor: 0.35, drone: 0.2 } }, adapt: 0, depth: 2 };
}
// Clamp any genome (from disk, the LLM or a mutation) into the legal space.
function sanitizeGenome(g) {
  const b = baseGenome(); if (!g || typeof g !== 'object') return b;
  const plan = g.plan || {}, doc = g.doc || {};
  const mix = {}; for (const id of UNIT_IDS) { const w = +((plan.mix || {})[id]); if (Number.isFinite(w) && w > 0.05) mix[id] = +clamp(w, 0, 5).toFixed(3); }
  if (!Object.keys(mix).length) Object.assign(mix, b.plan.mix);
  const out = { v: 1, name: String(g.name || 'overmind').replace(/[^\w\-]/g, '').slice(0, 40) || 'overmind',
    plan: { mix, dcs: Math.round(clamp(+plan.dcs || 4, 1, R.WF.maxDcs)), factories: Math.round(clamp(+(plan.factories ?? 3), 0, R.WF.maxFactories)),
      dcPlace: PLACES.includes(plan.dcPlace) ? plan.dcPlace : 'spread', facPlace: PLACES.includes(plan.facPlace) ? plan.facPlace : 'spread', posture: POSTURES.includes(plan.posture) ? plan.posture : 'forward' },
    doc: { mix: { inf: 0.45, armor: 0.35, drone: 0.2 } }, adapt: +clamp(+g.adapt || 0, 0, 1).toFixed(3), depth: Math.round(clamp(+(g.depth ?? 2), 1, 2)) };
  for (const [k, [lo, hi]] of Object.entries(DOC_BOUNDS)) out.doc[k] = +clamp(Number.isFinite(+doc[k]) ? +doc[k] : b.doc[k], lo, hi).toFixed(3);
  if (g.parent) out.parent = String(g.parent).slice(0, 40);
  if (g.origin) out.origin = String(g.origin).slice(0, 20);
  return out;
}
// Unit-mix vector helpers (counts or weights by design id), used to recognise an opponent's war plan.
function norm(m) { let s = 0; for (const v of Object.values(m)) s += v; const o = {}; if (s > 0) for (const [k, v] of Object.entries(m)) o[k] = v / s; return o; }
function cos(a, b) { let d = 0, na = 0, nb = 0; for (const k of UNIT_IDS) { const x = a[k] || 0, y = b[k] || 0; d += x * y; na += x * x; nb += y * y; } return na && nb ? d / Math.sqrt(na * nb) : 0; }
// Nearest preset war plan for an observed unit mix (the strategy database's "opening class").
function classify(mix) {
  let best = 'unknown', bv = 0.3;
  for (const [n, p] of Object.entries(AI.STRATEGIES)) { const v = cos(mix, p.mix); if (v > bv) { bv = v; best = n; } }
  return best;
}
function blend(a, b, t) { const A = norm(a), B = norm(b), o = {}; for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) { const v = (1 - t) * (A[k] || 0) + t * (B[k] || 0); if (v > 0.01) o[k] = +(v * 5).toFixed(3); } return o; }

class OvermindCommander {
  // opts: { genome, counters: { [class]: mix }, unbound: false }
  constructor(opts = {}) {
    this.g = sanitizeGenome(opts.genome);
    this.counters = opts.counters || {};
    this.unbound = !!opts.unbound; // only honoured if the boss runner granted the designs to this side's library
    this.mix = null; this.seenClass = null; this.lastAdapt = -99;
  }
  plan(view) {
    const p = this.g.plan, lib = view.lib[view.side];
    let mix = this.mix || p.mix;
    if (this.unbound) { // boss mode: field every beyond-physics design the runner granted, on top of the learned mix
      mix = { ...mix }; for (const [id, d] of Object.entries(lib)) if (d.unbound && !d.s.factory) mix[id] = d.s.cyber ? 1 : 3;
    }
    return { name: this.g.name, mix, dcs: p.dcs, factories: p.factories, dcPlace: p.dcPlace, facPlace: p.facPlace, posture: p.posture, origin: 'overmind' };
  }
  // Counter-adaptation: once the wall is down, recognise the enemy's plan from the units in sight and shift
  // production toward what the strategy database says beats it (weight = genome.adapt, learned).
  adapt(view) {
    if (view.wall || this.g.adapt <= 0 || view.turn - this.lastAdapt < 8) return;
    this.lastAdapt = view.turn;
    const seen = {}; let n = 0;
    for (const u of view.units) if (u.side !== view.side && u.d !== 'factory') { seen[u.d] = (seen[u.d] || 0) + 1; n++; }
    if (n < 4) return;
    const cls = classify(seen); this.seenClass = cls;
    const c = this.counters[cls]; if (!c || !Object.keys(c).length) return;
    this.mix = blend(this.g.plan.mix, c, this.g.adapt);
  }
  decide(view, map, hint) {
    this.adapt(view);
    const doctrine = { name: 'overmind', ...this.g.doc, mix: { ...this.g.doc.mix } };
    const r = AI.decide(view, map, { doctrine, depth: this.g.depth, strategy: this.plan(view), hint: hint || null });
    if (r.macro) { r.macro.overmind = this.g.name; if (this.seenClass) r.macro.enemyPlan = this.seenClass; }
    return r;
  }
  // Same decision with the parallel, time-budgeted look-ahead (search = { pool, deadline, maxDepth, maxWidth }); the genome's own depth is the floor.
  async decideAsync(view, map, search, hint) {
    this.adapt(view);
    const doctrine = { name: 'overmind', ...this.g.doc, mix: { ...this.g.doc.mix } };
    const r = await AI.decideAsync(view, map, { doctrine, depth: this.g.depth, strategy: this.plan(view), hint: hint || null, search });
    if (r.macro) { r.macro.overmind = this.g.name; if (this.seenClass) r.macro.enemyPlan = this.seenClass; }
    return r;
  }
}
// Load the champion genome for the engine's 'overmind' order source (normal mode only).
function loadChampion(file) {
  const fs = require('fs'), path = require('path');
  const f = file || process.env.OVERMIND_GENOME || path.join(__dirname, '..', 'observer', 'champion.json');
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return { genome: sanitizeGenome(j.genome || j), counters: j.counters || {} }; } catch (e) { return { genome: baseGenome(), counters: {} }; }
}
module.exports = { OvermindCommander, baseGenome, sanitizeGenome, classify, norm, cos, blend, loadChampion, UNIT_IDS, PLACES, POSTURES, DOC_BOUNDS };
