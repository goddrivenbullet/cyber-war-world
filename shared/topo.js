/* Cyber War World: curved battlefield topologies (MAP_GROWTH). Shared by the rules core, the AI commanders and the viewer.
 * Plain UMD script with no dependencies: require('./topo') in Node, window.CWTopo in the browser (viewer/public/topo.js is a byte copy,
 * kept in sync by test/topo.test.js). Everything is deterministic: same descriptor => same tile order, neighbours and distances.
 *
 * A map with a "topo" descriptor { shape, curv, W, H, f, stage } replaces the flat odd-r grid:
 *   curv = 0          flat (no descriptor; the classic map and every old replay)
 *   0 < curv < 1      'band'     the grid is bent around a cylinder of circumference W / curv hexes (no wrap). Distances stay
 *                                hex steps (a bent sheet keeps its surface distances); ground sight stops at the horizon.
 *   curv = 1          'cylinder' east and west edges join: columns wrap, so there are two fronts (centre wall and the seam).
 *   curv >= 2         'sphere'   icosahedral hex grid (Goldberg polyhedron: 10 f^2 + 2 cells, 12 of them pentagons). Distance is
 *                                great-circle distance in mean cell spacings; the wall is the equator of the red/blue axis.
 * Tile t and tile N-1-t are always each other's mirror (180-degree rotation on grids, the antipode on the sphere), so
 * every symmetric rule and tie-break written for the flat map stays colour-fair.
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.CWTopo = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // ---- stage progression (MAP_GROWTH=1): one entry per successive match, the last one is the cap ----
  // size = hex columns (grids) or the equivalent sqrt(cell count) for the sphere. The cap was chosen so a depth-2 x width-8
  // search still fits the live show's 80% x 1800 ms turn budget (see docs-dev/GLOBE-MAP.md for the measurements).
  const STAGES = [
    { stage: 1, shape: 'band', curv: 0.25, size: 50, label: 'Curved band' },
    { stage: 2, shape: 'band', curv: 0.6, size: 60, label: 'Deep curve' },
    { stage: 3, shape: 'cylinder', curv: 1, size: 72, label: 'Cylinder (wraps east-west)' },
    { stage: 4, shape: 'sphere', curv: 2, size: 76, label: 'Globe' },
    { stage: 5, shape: 'sphere', curv: 2, size: 88, label: 'Full globe' },
  ];
  function stageFor(index, override) {
    const i = override != null && override !== '' && Number.isFinite(+override) ? Math.max(1, Math.min(STAGES.length, Math.round(+override))) - 1 : Math.max(0, Math.min(STAGES.length - 1, index | 0));
    return { ...STAGES[i] };
  }
  const shapeOf = (curv) => (!(curv > 0) ? 'flat' : curv < 1 ? 'band' : curv < 2 ? 'cylinder' : 'sphere');
  const freqFor = (size) => Math.max(3, Math.round(Math.sqrt((size * size - 2) / 10)));
  const evenSize = (v) => { v = Math.max(20, Math.min(200, Math.round(+v) || 50)); return v % 2 ? v + 1 : v; };
  // Normalised descriptor (what is stored in map.topo and replays).
  function describe(opts) {
    const curv = +opts.curv || 0, shape = shapeOf(curv);
    if (shape === 'flat') return null;
    if (shape === 'sphere') { const f = opts.f ? Math.max(3, opts.f | 0) : freqFor(opts.size || 50); return { shape, curv: 2, f, N: 10 * f * f + 2, stage: opts.stage || null }; }
    const W = evenSize(opts.size ?? opts.W ?? 50), H = opts.H == null ? W : evenSize(opts.H);
    return { shape, curv: shape === 'cylinder' ? 1 : +curv.toFixed(3), W, H, N: W * H, stage: opts.stage || null };
  }

  // ---- grids (band, cylinder): odd-r offset hexes, tile t = r * W + q ----
  const DE = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]], DO = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
  function gridTopo(d) {
    const W = d.W, H = d.H, N = W * H, wrap = d.shape === 'cylinder';
    const nb = new Array(N);
    for (let t = 0; t < N; t++) {
      const q = t % W, r = (t / W) | 0, out = [];
      for (const [dq, dr] of r & 1 ? DO : DE) {
        let nq = q + dq; const nr = r + dr; if (nr < 0 || nr >= H) continue;
        if (wrap) nq = (nq + W) % W; else if (nq < 0 || nq >= W) continue;
        out.push(nr * W + nq);
      }
      nb[t] = out;
    }
    const X = new Int32Array(N), Z = new Int32Array(N);
    for (let t = 0; t < N; t++) { const q = t % W, r = (t / W) | 0; X[t] = q - (r - (r & 1)) / 2; Z[t] = r; }
    const hd = (dx, dz) => { const dy = -dx - dz; return Math.max(dx < 0 ? -dx : dx, dz < 0 ? -dz : dz, dy < 0 ? -dy : dy); };
    const dist = wrap
      ? (a, b) => { const dx = X[a] - X[b], dz = Z[a] - Z[b]; return Math.min(hd(dx, dz), hd(dx - W, dz), hd(dx + W, dz)); }
      : (a, b) => hd(X[a] - X[b], Z[a] - Z[b]);
    function within(t, r) {
      const q0 = t % W, r0 = (t / W) | 0, out = [];
      if (wrap && 2 * r + 3 >= W) { for (let y = Math.max(0, r0 - r); y <= Math.min(H - 1, r0 + r); y++) for (let q = 0; q < W; q++) { const u = y * W + q; if (dist(t, u) <= r) out.push(u); } return out; }
      for (let y = Math.max(0, r0 - r); y <= Math.min(H - 1, r0 + r); y++)
        for (let x = q0 - r - 1; x <= q0 + r + 1; x++) {
          let q = x; if (wrap) q = (q + W) % W; else if (q < 0 || q >= W) continue;
          const u = y * W + q; if (dist(t, u) <= r) out.push(u);
        }
      return out;
    }
    // 3D surface positions (viewer, terrain noise): the sheet bent around a cylinder of circumference W / curv (hex units).
    const pos = new Float64Array(3 * N), Rc = W / (2 * Math.PI * d.curv);
    for (let t = 0; t < N; t++) {
      const q = t % W, r = (t / W) | 0, x = q + 0.5 * (r & 1) + 0.5, y = r * 0.8660254 + 0.5, th = ((x - W / 2) / W) * 2 * Math.PI * d.curv;
      pos[3 * t] = Rc * Math.sin(th); pos[3 * t + 1] = y; pos[3 * t + 2] = Rc * Math.cos(th);
    }
    return { ...d, N, W, H, wrap, nb, dist, h: dist, within, pos, radius: Rc, maxDist: wrap ? Math.ceil(W / 2) + H : W + H, mirror: (t) => N - 1 - t };
  }

  // ---- sphere: subdivided icosahedron (class I, frequency f). Cells are its vertices; the hex cells are their Voronoi regions. ----
  function sphereTopo(d) {
    const f = d.f, P = (1 + Math.sqrt(5)) / 2;
    const V = [[-1, P, 0], [1, P, 0], [-1, -P, 0], [1, -P, 0], [0, -1, P], [0, 1, P], [0, -1, -P], [0, 1, -P], [P, 0, -1], [P, 0, 1], [-P, 0, -1], [-P, 0, 1]].map(nrm);
    const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const key = (p) => Math.round(p[0] * 1e8) + ',' + Math.round(p[1] * 1e8) + ',' + Math.round(p[2] * 1e8);
    const idx = new Map(), pts = [], edges = [];
    const id = (p) => { const k = key(p); let i = idx.get(k); if (i === undefined) { i = pts.length; idx.set(k, i); pts.push(p); } return i; };
    for (const [ia, ib, ic] of F) {
      const A = V[ia], B = V[ib], C = V[ic], g = [];
      for (let i = 0; i <= f; i++) { g.push([]); for (let j = 0; j <= f - i; j++) { const a = (f - i - j) / f, b = i / f, c = j / f; g[i].push(id(nrm([A[0] * a + B[0] * b + C[0] * c, A[1] * a + B[1] * b + C[1] * c, A[2] * a + B[2] * b + C[2] * c]))); } }
      for (let i = 0; i <= f; i++) for (let j = 0; j <= f - i; j++) {
        if (i + j < f) { edges.push([g[i][j], g[i + 1][j]], [g[i][j], g[i][j + 1]], [g[i + 1][j], g[i][j + 1]]); }
      }
    }
    const N = pts.length; if (N !== 10 * f * f + 2) throw new Error('geodesic grid: expected ' + (10 * f * f + 2) + ' cells, got ' + N);
    // Order: lexicographic in rounded (x, y, z). The antipode reverses that order exactly, so mirror(t) = N-1-t.
    const kq = (v) => Math.round(v * 1e7);
    const order = pts.map((p, i) => i).sort((a, b) => kq(pts[a][0]) - kq(pts[b][0]) || kq(pts[a][1]) - kq(pts[b][1]) || kq(pts[a][2]) - kq(pts[b][2]));
    const rank = new Int32Array(N); order.forEach((o, i) => (rank[o] = i));
    const pos = new Float64Array(3 * N);
    for (let i = 0; i < N; i++) { const p = pts[order[i]]; pos[3 * i] = p[0]; pos[3 * i + 1] = p[1]; pos[3 * i + 2] = p[2]; }
    for (let i = 0; i < N; i++) { const j = N - 1 - i; if (Math.abs(pos[3 * i] + pos[3 * j]) > 1e-6 || Math.abs(pos[3 * i + 1] + pos[3 * j + 1]) > 1e-6 || Math.abs(pos[3 * i + 2] + pos[3 * j + 2]) > 1e-6) throw new Error('geodesic grid is not antipodally ordered at ' + i); }
    for (let i = 0; i < N / 2; i++) { const j = N - 1 - i; for (let k = 0; k < 3; k++) pos[3 * j + k] = -pos[3 * i + k]; } // exact antipodes
    const sets = Array.from({ length: N }, () => new Set());
    for (const [a, b] of edges) { const x = rank[a], y = rank[b]; if (x !== y) { sets[x].add(y); sets[y].add(x); } }
    const nb = sets.map((s) => [...s].sort((a, b) => a - b));
    // Mirror-ordered lists: the far half lists its neighbours as the exact antipodes of its twin's list, so every
    // first-found / tie-break in pathing and the AI picks mirrored tiles for red and blue (ascending order alone favoured one side).
    for (let t = (N >> 1); t < N; t++) { const m = N - 1 - t; if (m < t) nb[t] = nb[m].map((x) => N - 1 - x); }
    const dot = (a, b) => pos[3 * a] * pos[3 * b] + pos[3 * a + 1] * pos[3 * b + 1] + pos[3 * a + 2] * pos[3 * b + 2];
    const ang = (a, b) => { const c = dot(a, b); return Math.acos(c > 1 ? 1 : c < -1 ? -1 : c); };
    let sum = 0, n = 0, maxE = 0, minE = 9;
    for (let a = 0; a < N; a++) for (const b of nb[a]) if (b > a) { const e = ang(a, b); sum += e; n++; if (e > maxE) maxE = e; if (e < minE) minE = e; }
    const spacing = sum / n, inv = 1 / spacing, invMax = 1 / maxE;
    const dist = (a, b) => (a === b ? 0 : Math.round(ang(a, b) * inv));
    // A* heuristic: hop distance is at least angle / longest edge, and (ALT landmarks) at least |hops(L, a) - hops(L, b)| for the
    // 12 pentagon cells L. Both bounds are admissible and consistent for step costs >= 1, so their max is too, and it is tight.
    const LM = []; for (let t = 0; t < N; t++) if (nb[t].length === 5) LM.push(t);
    const LD = LM.map((L) => { const d = new Int16Array(N).fill(-1); d[L] = 0; let fr = [L]; while (fr.length) { const nx = []; for (const x of fr) for (const y of nb[x]) if (d[y] < 0) { d[y] = d[x] + 1; nx.push(y); } fr = nx; } return d; });
    const h = (a, b) => {
      if (a === b) return 0;
      let best = Math.floor(ang(a, b) * invMax + 1e-9);
      for (let i = 0; i < LD.length; i++) { const d = LD[i][a] - LD[i][b]; const v = d < 0 ? -d : d; if (v > best) best = v; }
      return best;
    };
    const maxDist = Math.round(Math.PI * inv);
    const stamp = new Int32Array(N); let gen = 0;
    function within(t, r) {
      if (r >= maxDist) { const all = new Array(N); for (let i = 0; i < N; i++) all[i] = i; return all; }
      if (++gen > 2e9) { stamp.fill(0); gen = 1; }
      const hops = Math.ceil((r + 0.5) * 1.45) + 2, out = []; let front = [t]; stamp[t] = gen;
      if (dist(t, t) <= r) out.push(t);
      for (let k = 0; k < hops && front.length; k++) {
        const next = [];
        for (const x of front) for (const y of nb[x]) if (stamp[y] !== gen) { stamp[y] = gen; next.push(y); if (dist(t, y) <= r) out.push(y); }
        front = next;
      }
      return out.sort((a, b) => a - b);
    }
    return { ...d, N, W: N, H: 1, wrap: true, nb, dist, h, within, pos, spacing, minEdge: minE, maxEdge: maxE, radius: inv, maxDist, mirror: (t) => N - 1 - t };
  }
  function nrm(p) { const l = Math.hypot(p[0], p[1], p[2]); return [p[0] / l, p[1] / l, p[2] / l]; }

  const CACHE = new Map();
  function build(desc) {
    const k = desc.shape + ':' + (desc.shape === 'sphere' ? desc.f : desc.W + 'x' + desc.H + ':' + desc.curv);
    let T = CACHE.get(k);
    if (!T) { T = desc.shape === 'sphere' ? sphereTopo(desc) : gridTopo(desc); T.key = k; T.horizon = horizonOf(T); T.front = frontOf(T); if (CACHE.size > 12) CACHE.clear(); CACHE.set(k, T); }
    return T;
  }
  // Ground line of sight ends at the horizon: sqrt(2 R h) for a sensor mast h = 0.6 hex above a surface of radius R hexes.
  function horizonOf(T) { return Math.max(3, Math.floor(Math.sqrt(2 * T.radius * 0.6))); }

  // ---- the Warfront partition: wall, halves, depth behind the wall, lanes along the front ----
  // half: 0 wall / no-man's-land, 1 red, 2 blue. depth: hex steps to the nearest wall tile. lane: position along the front in [0, 1)
  // (in red's frame; blue uses the mirror tile). edge: 1 near a map border (grids only).
  function frontOf(T) {
    const N = T.N, half = new Uint8Array(N), lane = new Float64Array(N), edge = new Uint8Array(N);
    if (T.shape === 'sphere') {
      const wa = T.spacing * 0.98; // the wall band is ~2 cells wide, like the two flat wall columns
      for (let t = 0; t < N; t++) {
        const x = T.pos[3 * t], a = Math.asin(Math.max(-1, Math.min(1, x)));
        half[t] = Math.abs(a) < wa ? 0 : x < 0 ? 1 : 2;
        lane[t] = (Math.atan2(T.pos[3 * t + 2], T.pos[3 * t + 1]) / (2 * Math.PI) + 1) % 1;
      }
    } else {
      const W = T.W, H = T.H, q0 = W / 2 - 1, q1 = W / 2;
      for (let t = 0; t < N; t++) {
        const q = t % W, r = (t / W) | 0;
        const wall = (q >= q0 && q <= q1) || (T.wrap && (q === 0 || q === W - 1));
        half[t] = wall ? 0 : q < q0 ? 1 : 2;
        edge[t] = r < 2 || r > H - 3 ? 1 : 0;
        // cylinder: two fronts; lane 0..0.5 runs along the centre wall, 0.5..1 along the seam
        if (T.wrap) { const toC = Math.min(Math.abs(q - q0), Math.abs(q - q1)), toS = Math.min(q, W - 1 - q); const r2 = half[t] === 2 ? H - 1 - r : r; lane[t] = (toC <= toS ? 0 : 0.5) + (r2 / (H - 1)) * 0.5; if (lane[t] >= 1) lane[t] = 0.999999; }
        else lane[t] = r / (H - 1);
      }
    }
    // depth: BFS over the full graph from every wall tile
    const depth = new Int32Array(N).fill(-1); let q = [];
    for (let t = 0; t < N; t++) if (!half[t]) { depth[t] = 0; q.push(t); }
    while (q.length) { const nx = []; for (const t of q) for (const u of T.nb[t]) if (depth[u] < 0) { depth[u] = depth[t] + 1; nx.push(u); } q = nx; }
    let maxDepth = 0; for (let t = 0; t < N; t++) if (half[t] === 1 && depth[t] > maxDepth) maxDepth = depth[t];
    // red tiles by depth, sorted by lane (staging lookups)
    const byDepth = Array.from({ length: maxDepth + 1 }, () => []);
    for (let t = 0; t < N; t++) if (half[t] === 1) byDepth[depth[t]].push(t);
    for (const a of byDepth) a.sort((x, y) => lane[x] - lane[y] || x - y);
    const laneWrap = T.shape !== 'band';
    // A tile on the given side's half at exactly depth d (clamped) whose lane is nearest frac (red frame; blue gets the mirror tile).
    function stageTile(side, frac, d) {
      d = Math.max(1, Math.min(maxDepth, Math.round(d)));
      while (d > 1 && !byDepth[d].length) d--;
      const a = byDepth[d]; if (!a.length) return -1;
      frac = laneWrap ? ((frac % 1) + 1) % 1 : Math.max(0, Math.min(1, frac));
      let lo = 0, hi = a.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (lane[a[m]] < frac) lo = m + 1; else hi = m; }
      let best = a[lo], bd = Infinity;
      for (const i of [lo - 1, lo, lo + 1, 0, a.length - 1]) { if (i < 0 || i >= a.length) continue; let dd = Math.abs(lane[a[i]] - frac); if (laneWrap) dd = Math.min(dd, 1 - dd); if (dd < bd - 1e-12 || (Math.abs(dd - bd) <= 1e-12 && a[i] < best)) { bd = dd; best = a[i]; } }
      return side === 'blue' ? N - 1 - best : best;
    }
    // front length: red tiles touching the wall (how many "rows" the front has, like H on the flat map)
    const laneN = Math.max(8, byDepth[1] ? byDepth[1].length : 8);
    return { half, depth, lane, edge, maxDepth, stageTile, laneN, laneWrap };
  }
  // Longitude / latitude (degrees) of a tile: grids use the bent-sheet angle, the sphere its axis frame.
  function lonLat(T, t) {
    const x = T.pos[3 * t], y = T.pos[3 * t + 1], z = T.pos[3 * t + 2];
    if (T.shape === 'sphere') return [Math.atan2(x, -z) * 180 / Math.PI, Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI];
    return [Math.atan2(x, z) * 180 / Math.PI, 0];
  }
  return { STAGES, stageFor, describe, shapeOf, freqFor, build, lonLat, horizonOf };
});
