'use strict';
// Evolutionary tuning of Overmind genomes (mutation + uniform crossover), all inside the legal space.
const OM = require('../shared/overmind');
const { zetaRng } = require('../shared/zeta');

function rngFrom(seed) { return zetaRng((seed >>> 0) % 1000003, 9001); }
function gauss(r) { return (r() + r() + r() - 1.5) * 1.15; }
function mutate(g0, r, strength = 1) {
  const g = JSON.parse(JSON.stringify(g0)); const k = 1 + Math.floor(r() * 3 * strength);
  for (let i = 0; i < k; i++) {
    const what = r();
    if (what < 0.4) { // unit mix
      const ids = OM.UNIT_IDS, id = ids[Math.floor(r() * ids.length)];
      if (g.plan.mix[id] && r() < 0.2) delete g.plan.mix[id];
      else g.plan.mix[id] = Math.max(0, (g.plan.mix[id] || (0.3 + r())) * Math.exp(gauss(r) * 0.5 * strength));
    } else if (what < 0.55) { g.plan.dcs += r() < 0.5 ? -1 : 1; }
    else if (what < 0.65) { g.plan.factories += r() < 0.5 ? -1 : 1; }
    else if (what < 0.72) { g.plan.dcPlace = OM.PLACES[Math.floor(r() * 3)]; }
    else if (what < 0.78) { g.plan.facPlace = OM.PLACES[Math.floor(r() * 3)]; }
    else if (what < 0.84) { g.plan.posture = OM.POSTURES[Math.floor(r() * 3)]; }
    else if (what < 0.95) { const keys = Object.keys(OM.DOC_BOUNDS), kk = keys[Math.floor(r() * keys.length)], [lo, hi] = OM.DOC_BOUNDS[kk]; g.doc[kk] = (g.doc[kk] ?? (lo + hi) / 2) + gauss(r) * (hi - lo) * 0.15 * strength; }
    else { g.adapt = (g.adapt || 0) + gauss(r) * 0.25; }
  }
  return OM.sanitizeGenome(g);
}
function crossover(a, b, r) {
  const g = JSON.parse(JSON.stringify(a));
  const ids = new Set([...Object.keys(a.plan.mix), ...Object.keys(b.plan.mix)]); g.plan.mix = {};
  for (const id of ids) { const v = r() < 0.5 ? a.plan.mix[id] : b.plan.mix[id]; if (v) g.plan.mix[id] = v; }
  for (const k of ['dcs', 'factories', 'dcPlace', 'facPlace', 'posture']) if (r() < 0.5) g.plan[k] = b.plan[k];
  for (const k of Object.keys(OM.DOC_BOUNDS)) if (r() < 0.5) g.doc[k] = b.doc[k];
  if (r() < 0.5) g.adapt = b.adapt;
  return OM.sanitizeGenome(g);
}
// Seed population: the base genome, every preset war plan, plus mutants.
function initialPopulation(n, seed) {
  const r = rngFrom(seed), AI = require('../shared/ai'), pop = [OM.baseGenome()];
  for (const [name, p] of Object.entries(AI.STRATEGIES)) if (pop.length < n) pop.push(OM.sanitizeGenome({ ...OM.baseGenome(), name: 'seed-' + name, plan: { ...p, mix: { ...p.mix } }, origin: 'preset' }));
  while (pop.length < n) pop.push(mutate(pop[Math.floor(r() * pop.length)], r, 1.5));
  return pop;
}
module.exports = { mutate, crossover, initialPopulation, rngFrom };
