'use strict';
// Odd-r offset hex grid helpers. Tile index t = r * W + q.
const DIRS_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const DIRS_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

function neighbors(W, H, t) {
  const q = t % W, r = (t / W) | 0;
  const dirs = r & 1 ? DIRS_ODD : DIRS_EVEN;
  const out = [];
  for (const [dq, dr] of dirs) {
    const nq = q + dq, nr = r + dr;
    if (nq >= 0 && nq < W && nr >= 0 && nr < H) out.push(nr * W + nq);
  }
  return out;
}
function cube(W, t) {
  const q = t % W, r = (t / W) | 0;
  const x = q - (r - (r & 1)) / 2;
  return [x, -x - r, r];
}
function dist(W, a, b) { // allocation-free cube distance (hot path)
  const qa = a % W, ra = (a / W) | 0, qb = b % W, rb = (b / W) | 0;
  const xa = qa - (ra - (ra & 1)) / 2, xb = qb - (rb - (rb & 1)) / 2;
  const dx = xa - xb, dz = ra - rb, dy = -dx - dz;
  return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
}
// Tiles within hex radius r of t (bounding box scan, O(r^2) instead of the whole map).
function within(W, H, t, r) {
  const q0 = t % W, r0 = (t / W) | 0, out = [];
  for (let y = Math.max(0, r0 - r); y <= Math.min(H - 1, r0 + r); y++)
    for (let x = Math.max(0, q0 - r - 1); x <= Math.min(W - 1, q0 + r + 1); x++) { const u = y * W + x; if (dist(W, t, u) <= r) out.push(u); }
  return out;
}
// Planar position of a tile center in "hex units" (width 1 per column).
function center(W, t) {
  const q = t % W, r = (t / W) | 0;
  return [q + 0.5 * (r & 1) + 0.5, r * 0.8660254 + 0.5];
}
module.exports = { neighbors, dist, center, cube, within };
