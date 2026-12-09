'use strict';
// Odd-r offset hex grid helpers. Tile index t = r * W + q.
// Every helper also accepts a MAP in place of W (dist(map, a, b), within(map, t, r), neighbors(map, t)): a map with a curved
// topology (map.topo: band / cylinder / sphere, see topo.js) then answers with its own adjacency and (great-circle) distance,
// a flat map with the classic grid maths below. Rules and commanders call these with the map so they never assume a square grid.
const DIRS_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const DIRS_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
let TOPO = null;
// The curved topology of a map (built once and cached on the map), or null for a flat map.
function topoOf(m) {
  if (!m || typeof m !== 'object' || !m.topo) return null;
  if (m._topo) return m._topo;
  TOPO = TOPO || require('./topo');
  const T = TOPO.build(m.topo);
  Object.defineProperty(m, '_topo', { value: T, enumerable: false, configurable: true });
  return T;
}

function neighbors(W, H, t) {
  if (typeof W === 'object') { const T = topoOf(W); if (T) return T.nb[H].slice(); t = H; H = W.H; W = W.W; }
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
  if (typeof W === 'object') W = W.W;
  const q = t % W, r = (t / W) | 0;
  const x = q - (r - (r & 1)) / 2;
  return [x, -x - r, r];
}
function dist(W, a, b) { // allocation-free cube distance (hot path)
  if (typeof W === 'object') { const T = W._topo || topoOf(W); if (T) return T.dist(a, b); W = W.W; }
  const qa = a % W, ra = (a / W) | 0, qb = b % W, rb = (b / W) | 0;
  const xa = qa - (ra - (ra & 1)) / 2, xb = qb - (rb - (rb & 1)) / 2;
  const dx = xa - xb, dz = ra - rb, dy = -dx - dz;
  return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
}
// Tiles within hex radius r of t (bounding box scan, O(r^2) instead of the whole map).
// within(W, H, t, r) on a flat grid, or within(map, t, r) for any topology.
function within(W, H, t, r) {
  if (typeof W === 'object') { const m = W, T = topoOf(m); if (T) return T.within(H, t); r = t; t = H; W = m.W; H = m.H; }
  const q0 = t % W, r0 = (t / W) | 0, out = [];
  for (let y = Math.max(0, r0 - r); y <= Math.min(H - 1, r0 + r); y++)
    for (let x = Math.max(0, q0 - r - 1); x <= Math.min(W - 1, q0 + r + 1); x++) { const u = y * W + x; if (dist(W, t, u) <= r) out.push(u); }
  return out;
}
// Planar position of a tile center in "hex units" (width 1 per column).
function center(W, t) {
  if (typeof W === 'object') W = W.W;
  const q = t % W, r = (t / W) | 0;
  return [q + 0.5 * (r & 1) + 0.5, r * 0.8660254 + 0.5];
}
module.exports = { neighbors, dist, center, cube, within, topoOf };
