'use strict';
// AI-built maps: after each match the WINNER (alternating on a draw) designs the next fractal map.
// Heuristic choice favours the winner's doctrine; an optional LLM suggestion is validated, clamped
// and blended in. Output is only parameters: generation stays deterministic (gen.js).
const { zetaRng } = require('./zeta');
const BOUNDS = { size: [24, 96], landRatio: [0.35, 0.75], dcCount: [7, 41], roughness: [0.3, 1.6], zetaOffset: [0, 900] };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const oddInt = (v) => { let n = Math.round(v); if (n % 2 === 0) n++; return clamp(n, BOUNDS.dcCount[0], BOUNDS.dcCount[1] % 2 ? BOUNDS.dcCount[1] : BOUNDS.dcCount[1] - 1); };

// Doctrine tastes: cyber likes dense datacenters on open ground, ground likes big rugged land.
const TASTE = {
  cyber: { size: [36, 56], landRatio: [0.45, 0.58], dcCount: [17, 27], roughness: [0.4, 0.8] },
  ground: { size: [44, 72], landRatio: [0.55, 0.7], dcCount: [9, 15], roughness: [1.1, 1.5] },
  balanced: { size: [36, 64], landRatio: [0.48, 0.62], dcCount: [11, 21], roughness: [0.8, 1.2] },
};
function validate(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {}; for (const k of Object.keys(BOUNDS)) { const v = Number(p[k]); if (Number.isFinite(v)) out[k] = clamp(v, BOUNDS[k][0], BOUNDS[k][1]); }
  if ('dcCount' in out) out.dcCount = oddInt(out.dcCount);
  if ('size' in out) out.size = Math.round(out.size);
  if ('zetaOffset' in out) out.zetaOffset = Math.round(out.zetaOffset);
  return Object.keys(out).length ? out : null;
}
// builder: { side, doctrine, prev: previous params|null, index: match number, llm: optional suggestion object }
function chooseParams({ doctrine = 'balanced', prev = null, index = 1, builder = 'red', llm = null }) {
  const t = TASTE[doctrine] || TASTE.balanced;
  const seedBase = (((prev && prev.seed) || 1) * 2654435761 + index * 40503 + (builder === 'red' ? 1 : 2)) >>> 0;
  const r = zetaRng(seedBase % 1000003, 4242 + index);
  const pick = ([lo, hi]) => lo + (hi - lo) * r();
  const p = { size: Math.round(pick(t.size)), landRatio: +pick(t.landRatio).toFixed(2), dcCount: oddInt(pick(t.dcCount)), roughness: +pick(t.roughness).toFixed(2),
    zetaOffset: Math.floor(pick(BOUNDS.zetaOffset)), seed: (seedBase % 900000) + 1 };
  const v = validate(llm);
  if (v) for (const k of Object.keys(v)) { // blend: move at most halfway from the heuristic toward the LLM value
    const b = p[k] + 0.5 * (v[k] - p[k]); p[k] = k === 'landRatio' || k === 'roughness' ? +b.toFixed(2) : Math.round(b);
  }
  const c = validate(p); c.seed = p.seed; c.dcCount = oddInt(c.dcCount);
  return c;
}
// Winner picks the builder; on a draw the other side than last time builds.
function pickBuilder(result, lastBuilder = null) {
  if (result === 'red' || result === 'blue') return result;
  return lastBuilder === 'red' ? 'blue' : 'red';
}
module.exports = { BOUNDS, TASTE, validate, chooseParams, pickBuilder };
