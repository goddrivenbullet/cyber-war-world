'use strict';
// Spoke & ring structure for fictional maps, from Spherical Phase Lab's 360 wheel
// (data/phase_lab_wheel_map.json). Rule: n = theta + 360k; phase = n mod 360; shell k = n // 360.
// 96 live spokes (coprime to 360) = supply lanes; prime spokes = fortified capitals;
// growth levels 360 / 2520 / 27720 = rings. Falls back to computing the same sets.
const HOST = require('./host'); // portable: no fs here (see host.js)
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
function isPrime(p) { if (p < 2) return false; for (let d = 2; d * d <= p; d++) if (p % d === 0) return false; return true; }
function computed() {
  const live = [], primes = [];
  for (let a = 1; a < 360; a++) { if (gcd(a, 360) === 1) live.push(a); if (isPrime(a)) primes.push(a); }
  return { live_spokes_coprime_to_360: live, primes_below_360: primes, prime_live_spokes: primes.filter((p) => live.includes(p)),
    levels: [{ wheel: 360, live: 96 }, { wheel: 2520, live: 576 }, { wheel: 27720, live: 5760 }] };
}
function load() {
  const files = [[HOST.env.WHEEL_FILE, () => HOST.readJson(HOST.env.WHEEL_FILE)], ['data/phase_lab_wheel_map.json', () => require('../data/phase_lab_wheel_map.json')],
    ['/workspace/game-share/phase-lab/zeta_zeros_and_wheel.json', () => HOST.readJson('/workspace/game-share/phase-lab/zeta_zeros_and_wheel.json')]].filter((f) => f[0]);
  for (const [f, get] of files) {
    try { const w = get().wheel; if (w && w.live_spokes_coprime_to_360.length === 96) return { wheel: w, source: f }; } catch (e) { /* next */ }
  }
  return { wheel: computed(), source: 'computed fallback' };
}
const { wheel: WHEEL, source: WHEEL_SOURCE } = load();
// Ring radius (fraction of map half-size) for each growth level: log-scaled so 27720 = rim.
const RING_FRACS = WHEEL.levels.map((l) => Math.log(l.wheel) / Math.log(WHEEL.levels[WHEEL.levels.length - 1].wheel));
// Bigger maps unlock more rings and more lanes ("start small, scale up").
function ringsForSize(W) { return W >= 200 ? 3 : W >= 80 ? 2 : 1; }
module.exports = { WHEEL, WHEEL_SOURCE, RING_FRACS, ringsForSize };
