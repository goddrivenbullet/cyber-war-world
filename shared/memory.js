'use strict';
// Persistent per-side learning (data/memory/red.json, blue.json; dir overridable with MEMORY_DIR).
// After every match each side records the outcome, what killed it (datacenters lost to hacks vs
// to armies) and nudges a few strategy weights. Updates are small, decay with experience and are
// hard-clamped to BOUNDS around the doctrine's base values, so memory can refine a doctrine but
// never drift into nonsense. Weights feed ai.js (heuristic) and a short summary feeds the LLM prompt.
const fs = require('fs'), path = require('path');
const DZ = require('./designs');
const MAX_DESIGNS = 6;

const BOUNDS = { offense: 0.15, upgrades: 0.2, wDc: 0.3, wTerr: 0.3, disruptBias: 0.15, armorShift: 0.15 };
const KEYS = Object.keys(BOUNDS);
const DOCTRINES = ['cyber', 'ground', 'balanced'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const zeroW = () => Object.fromEntries(KEYS.map((k) => [k, 0]));

function dir(env = process.env) { return env.MEMORY_DIR || path.join(__dirname, '..', 'data', 'memory'); }
function blank(side) { return { version: 2, side, matches: 0, wins: 0, losses: 0, draws: 0, byDoctrine: {}, lessons: [], designs: [] }; }

function sanitize(raw, side) {
  const m = blank(side);
  if (!raw || typeof raw !== 'object') return m;
  for (const k of ['matches', 'wins', 'losses', 'draws']) m[k] = Number.isFinite(raw[k]) ? Math.max(0, Math.min(1e6, Math.floor(raw[k]))) : 0;
  for (const d of DOCTRINES) {
    const r = raw.byDoctrine && raw.byDoctrine[d]; if (!r) continue;
    const w = zeroW(); for (const k of KEYS) if (r.weights && Number.isFinite(r.weights[k])) w[k] = clamp(r.weights[k], -BOUNDS[k], BOUNDS[k]);
    const ld = zeroW(); for (const k of KEYS) if (r.lastDelta && Number.isFinite(r.lastDelta[k])) ld[k] = clamp(r.lastDelta[k], -0.1, 0.1);
    m.byDoctrine[d] = { weights: w, lastDelta: ld, wins: Math.max(0, r.wins | 0), losses: Math.max(0, r.losses | 0), draws: Math.max(0, r.draws | 0), lostHack: Math.max(0, r.lostHack | 0), lostSeize: Math.max(0, r.lostSeize | 0) };
  }
  if (Array.isArray(raw.lessons)) m.lessons = raw.lessons.slice(-5).map((l) => String(l).slice(0, 140));
  // Remembered designs are re-validated by the physics on every load; anything invalid is dropped.
  if (Array.isArray(raw.designs)) m.designs = raw.designs.slice(0, MAX_DESIGNS).filter((d) => d && d.spec && JSON.stringify(d.spec).length < 4000 && DZ.check(d.spec).ok)
    .map((d) => ({ spec: d.spec, role: DZ.stats(d.spec).role, fielded: Math.max(0, d.fielded | 0), wins: Math.max(0, d.wins | 0), score: Number.isFinite(d.score) ? d.score : 0 }));
  return m;
}
function load(side, d = dir()) {
  try { return sanitize(JSON.parse(fs.readFileSync(path.join(d, side + '.json'), 'utf8')), side); } catch (e) { return blank(side); }
}
function save(mem, d = dir()) {
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, mem.side + '.json'), tmp = f + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(mem, null, 1)); fs.renameSync(tmp, f);
}
function entry(mem, doctrine) {
  return (mem.byDoctrine[doctrine] ||= { weights: zeroW(), lastDelta: zeroW(), wins: 0, losses: 0, draws: 0, lostHack: 0, lostSeize: 0 });
}

// result: { doctrine, outcome:'win'|'loss'|'draw', lost:{hack,seize}, turns, reason, dcsEnd }
function update(mem, result) {
  const e = entry(mem, result.doctrine);
  const lost = result.lost || { hack: 0, seize: 0 };
  mem.matches++; e[result.outcome === 'win' ? 'wins' : result.outcome === 'loss' ? 'losses' : 'draws']++;
  mem[result.outcome === 'win' ? 'wins' : result.outcome === 'loss' ? 'losses' : 'draws']++;
  e.lostHack += lost.hack; e.lostSeize += lost.seize;
  const lr = 1 / (1 + 0.1 * e.wins + 0.1 * e.losses + 0.1 * e.draws); // fades with experience
  const delta = zeroW();
  if (result.outcome === 'loss') {
    if (lost.hack > lost.seize) { delta.upgrades = 0.05; delta.offense = -0.03; delta.disruptBias = 0.02; }      // cyber losses: harden, defend
    else if (lost.seize > lost.hack) { delta.armorShift = 0.04; delta.wTerr = 0.04; delta.wDc = -0.02; }        // ground losses: more armor, hold land
    else { delta.armorShift = 0.02; delta.upgrades = 0.02; }                                                     // attrition
  } else if (result.outcome === 'win') {
    for (const k of KEYS) delta[k] = e.lastDelta[k] * 0.4;                                                       // reinforce what worked
  } else for (const k of KEYS) delta[k] = -e.weights[k] * 0.1;                                                   // stalemate: relax toward base
  for (const k of KEYS) { delta[k] *= lr; e.weights[k] = clamp(e.weights[k] + delta[k], -BOUNDS[k], BOUNDS[k]); }
  if (result.outcome !== 'win') e.lastDelta = delta;
  const why = result.outcome === 'loss' ? (lost.hack > lost.seize ? 'lost datacenters to hacks' : lost.seize > lost.hack ? 'lost datacenters to armies' : 'ground down by attrition') : result.outcome === 'win' ? 'won by ' + (result.reason || 'elimination') : 'stalemate (' + (result.reason || '') + ')';
  mem.lessons = [...mem.lessons, `${result.outcome.toUpperCase()} as ${result.doctrine} in ${result.turns}t: ${why}`].slice(-5);
  return mem;
}
function weightsFor(mem, doctrine) { return mem && mem.byDoctrine[doctrine] ? { ...mem.byDoctrine[doctrine].weights } : zeroW(); }
// Short text for an LLM prompt (kept tiny for 7b models).
function summary(mem, doctrine) {
  if (!mem || !mem.matches) return 'no history yet';
  const e = mem.byDoctrine[doctrine]; const w = e ? Object.entries(e.weights).filter(([, v]) => Math.abs(v) >= 0.01).map(([k, v]) => `${k}${v > 0 ? '+' : ''}${v.toFixed(2)}`).join(' ') : '';
  return `record ${mem.wins}W-${mem.losses}L-${mem.draws}D; last: ${mem.lessons[mem.lessons.length - 1] || 'n/a'}${w ? '; tuned ' + w : ''}`.slice(0, 220);
}
// Convenience: what ai.js / agents consume.
function forAI(mem, doctrine) { return { weights: weightsFor(mem, doctrine), summary: summary(mem, doctrine), designs: (mem && mem.designs || []).map((d) => ({ spec: d.spec, role: d.role })) }; }
// Keep the side's best fielded designs (by how often they were built, wins and value per credit).
function rememberDesigns(mem, st, side) {
  if (!st.lib || !st.built) return mem;
  const won = st.winner === side ? 1 : 0, list = [...(mem.designs || [])];
  for (const [id, n] of Object.entries(st.built[side] || {})) {
    const d = st.lib[side][id]; if (!d || d.origin === 'starting' || !n) continue;
    const key = JSON.stringify(d.spec); let e = list.find((x) => JSON.stringify(x.spec) === key);
    if (!e) { e = { spec: d.spec, role: d.s.role, fielded: 0, wins: 0, score: 0 }; list.push(e); }
    e.fielded += n; e.wins += won; e.score = DZ.value(d.s) * (1 + 0.2 * Math.log2(1 + e.fielded)) * (1 + 0.3 * e.wins);
  }
  mem.designs = list.sort((a, b) => b.score - a.score).slice(0, MAX_DESIGNS);
  return mem;
}

// Update both sides after a finished match state (rules.js state) and persist.
function recordMatch(st, doctrines, d = dir()) {
  const out = {};
  for (const side of ['red', 'blue']) {
    const outcome = st.winner === 'draw' ? 'draw' : st.winner === side ? 'win' : 'loss';
    const mem = load(side, d);
    update(mem, { doctrine: doctrines[side], outcome, lost: st.lost ? st.lost[side] : { hack: 0, seize: 0 }, turns: st.turn, reason: st.reason });
    rememberDesigns(mem, st, side);
    save(mem, d); out[side] = mem;
  }
  return out;
}
module.exports = { rememberDesigns, BOUNDS, load, save, update, sanitize, weightsFor, summary, forAI, recordMatch, dir, blank };
