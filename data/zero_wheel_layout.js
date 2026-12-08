// Map a zeta-zero index to a deterministic 2D point on James's 360-degree wheel.
// Math: zero n is placed at polar angle = the prime spoke p < 360 closest to 360*frac(t_n) degrees,
// radius = t_n / t_max, scaled to the map. Nodes sit on the 72 prime-spoke corridors, ordered outward by t_n.
const PRIME_SPOKES = [];
for (let p = 2; p < 360; p++) { let ok = true; for (let d = 2; d * d <= p; d++) if (p % d === 0) { ok = false; break; } if (ok) PRIME_SPOKES.push(p); }

export function zeroToXY(n, zeros, width = 1, height = 1) { // zeros: array of t_n numbers, n is 1-based
  const t = zeros[n - 1], target = (t % 1) * 360;
  let spoke = PRIME_SPOKES[0], best = Infinity;
  for (const p of PRIME_SPOKES) { const d = Math.min(Math.abs(p - target), 360 - Math.abs(p - target)); if (d < best) { best = d; spoke = p; } }
  const r = t / zeros[zeros.length - 1], a = spoke * Math.PI / 180;
  return [width / 2 + r * (width / 2) * Math.cos(a), height / 2 - r * (height / 2) * Math.sin(a)];
}
export { PRIME_SPOKES };
