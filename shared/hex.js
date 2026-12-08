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
function dist(W, a, b) {
  const A = cube(W, a), B = cube(W, b);
  return Math.max(Math.abs(A[0] - B[0]), Math.abs(A[1] - B[1]), Math.abs(A[2] - B[2]));
}
// Planar position of a tile center in "hex units" (width 1 per column).
function center(W, t) {
  const q = t % W, r = (t / W) | 0;
  return [q + 0.5 * (r & 1) + 0.5, r * 0.8660254 + 0.5];
}
module.exports = { neighbors, dist, center, cube };
