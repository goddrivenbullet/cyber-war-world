'use strict';
// World generator. kind 'us' = stylized continental US; kind 'fractal' = fictional
// zeta-seeded continent of any size. Same (kind, size, seed) => identical map.
const { zetaRng, zetaNoise, zeroToXY, ZETA_ZEROS } = require('./zeta');
const { neighbors, center, dist, topoOf } = require('./hex');
const US = require('./usdata');
const { WHEEL, RING_FRACS, ringsForSize } = require('./wheel');

const DEFAULT_SIZE = 40; // columns. Start small; 80/120/200 scale up.

function pip(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function largestComponent(W, H, land) {
  const comp = new Int32Array(W * H).fill(-1);
  let best = -1, bestSize = 0, id = 0;
  for (let t = 0; t < W * H; t++) {
    if (!land[t] || comp[t] >= 0) continue;
    const stack = [t]; comp[t] = id; let n = 0;
    while (stack.length) {
      const u = stack.pop(); n++;
      for (const v of neighbors(W, H, u)) if (land[v] && comp[v] < 0) { comp[v] = id; stack.push(v); }
    }
    if (n > bestSize) { bestSize = n; best = id; }
    id++;
  }
  return land.map((l, t) => (l && comp[t] === best ? 1 : 0));
}

function generateMap(opts = {}) {
  const kind = opts.kind || 'us';
  const size = Math.max(16, Math.min(400, opts.size | 0 || DEFAULT_SIZE));
  const seed = (opts.seed ?? 1) >>> 0;
  if (opts.swapHomes) { // same world, red and blue start on each other's side (fairness batches, mirror games)
    const m = generateMap({ ...opts, swapHomes: false });
    for (const d of m.dcs) if (d.home) d.home = d.home === 'red' ? 'blue' : 'red';
    m.homeRegions = { red: m.homeRegions.blue, blue: m.homeRegions.red }; m.swapped = true;
    return m;
  }
  if (kind === 'warfront') return +opts.curv > 0 ? genCurvedWarfront(opts.size == null ? 50 : opts.size, seed, opts) : genWarfront(size, seed, opts.H);
  if (kind !== 'fractal' && kind !== 'planet') return genUS(size, seed);
  const clampN = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : d);
  // Tunable fractal parameters (AI map builders pick these; all clamped, defaults reproduce the original maps).
  const params = { landRatio: clampN(opts.landRatio, 0.35, 0.75, 0.5), roughness: clampN(opts.roughness, 0.3, 1.6, 1), zetaOffset: Math.floor(clampN(opts.zetaOffset, 0, 900, 0)),
    dcCount: opts.dcCount ? Math.floor(clampN(opts.dcCount, 5, 61, 9)) : 0 };
  const m = genFractal(size, seed, { ...opts, dcCount: params.dcCount, params, planet: kind === 'planet' });
  // Generated worlds are not symmetric, so one end can be the better homeland. Which colour gets which end is
  // a seeded coin flip, so no colour is tied to the stronger end (balance batches also swap homes explicitly).
  if (zetaRng(seed, 4242)() < 0.5) { for (const d of m.dcs) if (d.home) d.home = d.home === 'red' ? 'blue' : 'red'; m.homeRegions = { red: m.homeRegions.blue, blue: m.homeRegions.red }; }
  m.params = { size, seed, ...params, dcCount: m.dcs.length };
  // Planet: a whole-world map (equirectangular strip, no edge falloff); hexes are Earth's
  // circumference / width across, so movement in km/day takes proportionally more turns.
  if (kind === 'planet') { m.kind = 'planet'; m.hexKm = +(40075 / m.W).toFixed(1); }
  return m;
}

function genUS(W, seed) {
  const H = Math.round(W * 0.614);
  const noise = zetaNoise(seed, Math.min(100, 16 + Math.round(W / 4)));
  const pxW = W + 0.5, pxH = (H - 1) * 0.8660254 + 1;
  const ll = (t) => { const [x, y] = center(W, t); return [-125 + (x / pxW) * 59.5, 49.6 - (y / pxH) * 25]; };
  let land = [];
  for (let t = 0; t < W * H; t++) {
    const [lon, lat] = ll(t);
    land.push(pip(lon, lat, US.US_OUTLINE) && !US.LAKES.some((p) => pip(lon, lat, p)) ? 1 : 0);
  }
  land = largestComponent(W, H, land);
  const terrain = [], region = [];
  const names = Object.keys(US.STATES);
  for (let t = 0; t < W * H; t++) {
    if (!land[t]) { terrain.push('.'); region.push(-1); continue; }
    const [lon, lat] = ll(t);
    const n = noise(lon / 10, lat / 10);
    const rockies = lat > 31 ? Math.exp(-(((lon + 109) / 4.2) ** 2)) * 0.85 : 0;
    const sierra = lat > 35 ? Math.exp(-(((lon + 121 - (lat - 40) * 0.12) / 1.3) ** 2)) * 0.75 : 0;
    const appal = Math.exp(-((segDist(lon, lat, -85, 34, -74.5, 42.5) / 1.2) ** 2)) * 0.55;
    const elev = Math.max(rockies, sierra, appal) + n * 0.45;
    let ter = 'p';
    if (elev > 0.62) ter = 'm';
    else if (lon > -118 && lon < -103 && lat < 37.5 && n < 0.25) ter = 'd';
    else if ((lon > -95.5 && n > -0.12) || (lon < -121 && lat > 42)) ter = 'f';
    terrain.push(ter);
    let bi = 0, bd = 1e9;
    names.forEach((k, i) => { const [a, b] = US.STATES[k]; const d = ((a - lon) * 0.79) ** 2 + (b - lat) ** 2; if (d < bd) { bd = d; bi = i; } });
    region.push(bi);
  }
  const dcs = [];
  const used = new Set();
  for (const dc of US.DATACENTERS) {
    let best = -1, bd = 1e9;
    for (let t = 0; t < W * H; t++) {
      if (!land[t] || used.has(t)) continue;
      const [lon, lat] = ll(t); const d = ((lon - dc.ll[0]) * 0.79) ** 2 + (lat - dc.ll[1]) ** 2;
      if (d < bd) { bd = d; best = t; }
    }
    used.add(best); terrain[best] = 'u';
    dcs.push({ name: dc.name, t: best, home: dc.home || null });
  }
  return finish({ kind: 'us', W, H, seed, terrain, region, regionNames: names, dcs,
    homeRegions: { red: US.HOME_STATES.red.map((s) => names.indexOf(s)), blue: US.HOME_STATES.blue.map((s) => names.indexOf(s)) } });
}

function genFractal(W, seed, opts) {
  const P = opts.params || { landRatio: 0.5, roughness: 1, zetaOffset: 0 };
  const H = Math.round(W * 0.62);
  const rng = zetaRng(seed, 1);
  const zs = P.zetaOffset * 131;
  const noise = zetaNoise(seed + zs, Math.min(100, 20 + Math.round(W / 3)));
  const rough = zetaNoise(seed + 9973 + zs, 40);
  let land = [];
  const pxW = W + 0.5, pxH = (H - 1) * 0.8660254 + 1;
  for (let t = 0; t < W * H; t++) {
    const [x, y] = center(W, t); const u = x / pxW, v = y / pxH;
    const edge = Math.min(u, 1 - u, v, 1 - v) * 2; // 0 at border, 1 at centre
    const h = opts.planet
      ? noise(u * 4, v * 4) + (Math.min(1, edge * 5) - 1) * 0.5 // land anywhere, seas at the poles and the date line
      : noise(u * 3, v * 3) * 0.9 + Math.min(1, edge * 2.2) * 0.75 - (0.42 + (0.5 - P.landRatio) * 0.9);
    land.push(h);
  }
  // fractal: land where h > 0; planet: the top (landRatio + 10%) of the height field, so the land share is fixed
  const cut = opts.planet ? [...land].sort((a, b) => b - a)[Math.floor(land.length * Math.min(0.85, P.landRatio + 0.1))] : 0;
  land = land.map((h) => (h > cut ? 1 : 0));
  land = largestComponent(W, H, land);
  const landTiles = []; land.forEach((l, t) => l && landTiles.push(t));
  const terrain = land.map((l, t) => {
    if (!l) return '.';
    const [x, y] = center(W, t); const r = rough(x / pxW * 6, y / pxH * 6);
    const q = r * P.roughness; return q > 0.38 ? 'm' : q > 0.12 ? 'f' : q < -0.42 ? 'd' : 'p';
  });
  // Phase Lab wheel: live spokes become cleared supply lanes (plains corridors through
  // mountains); rings (growth levels) are drawn by the viewer and name the shells.
  const nRings = ringsForSize(W);
  const live = WHEEL.live_spokes_coprime_to_360;
  const nLanes = Math.min(live.length, Math.max(6, Math.round(W / 5)));
  const laneStart = Math.floor(rng() * live.length);
  const lanes = []; for (let i = 0; i < nLanes; i++) lanes.push(live[(laneStart + Math.round((i * live.length) / nLanes)) % live.length]);
  const cx0 = pxW / 2, cy0 = pxH / 2;
  for (const t of landTiles) {
    const [x, y] = center(W, t); const dx = (x - cx0) / (pxW / 2), dy = -(y - cy0) / (pxH / 2);
    const ang = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, rad = Math.hypot(dx, dy);
    for (const a of lanes) { const da = Math.min(Math.abs(a - ang), 360 - Math.abs(a - ang)); if (da * Math.PI / 180 * rad * (pxW / 2) < 0.55 && terrain[t] === 'm') terrain[t] = 'p'; }
  }
  const wheel = { lanes, rings: RING_FRACS.slice(0, nRings), levels: WHEEL.levels.slice(0, nRings).map((l) => l.wheel) };
  const K = Math.max(6, Math.round(landTiles.length / 28));
  const seeds = []; for (let i = 0; i < K; i++) seeds.push(landTiles[Math.floor(rng() * landTiles.length)]);
  const shellOf = (t) => { const [x, y] = center(W, t); const r = Math.hypot((x - cx0) / (pxW / 2), (y - cy0) / (pxH / 2)); const k = wheel.rings.findIndex((f) => r <= f); return k < 0 ? wheel.rings.length : k + 1; };
  const regionNames = seeds.map((s0, i) => 'Shell ' + shellOf(s0) + ' / Sector ' + String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ''));
  const region = land.map((l, t) => { if (!l) return -1; let bi = 0, bd = 1e9; seeds.forEach((s, i) => { const d = dist(W, s, t); if (d < bd) { bd = d; bi = i; } }); return bi; });
  let dcCount = (opts.dcCount | 0) || Math.max(7, Math.round(landTiles.length / 40));
  if (opts.planet && !(opts.dcCount | 0)) dcCount = Math.min(dcCount, 31); // planet: strategic sites only, not one per 40 hexes
  if (dcCount % 2 === 0) dcCount++;
  // Datacenters sit on the research team's zeta "zero wheel": zero n goes on the prime spoke
  // nearest 360*frac(t_n) at radius t_n/t_max. The seed picks which zeros are used.
  const minSpace = Math.max(3, Math.floor(Math.sqrt(landTiles.length / dcCount) * 0.9));
  const dcs = [];
  const nZ = ZETA_ZEROS.length;
  let n = 1 + (P.zetaOffset ? P.zetaOffset % nZ : Math.floor(rng() * nZ * 0.25)), tries = 0;
  const stride = 7 + Math.floor(rng() * 23);
  while (dcs.length < dcCount && tries++ < 4 * nZ) {
    n = ((n - 1 + stride) % nZ) + 1;
    const [x, y] = zeroToXY(n, ZETA_ZEROS, pxW, pxH);
    let t = -1, bd = 1e9;
    for (const u of landTiles) { const [cx, cy] = center(W, u); const d = (cx - x) ** 2 + (cy - y) ** 2; if (d < bd) { bd = d; t = u; } }
    if (t < 0 || dcs.some((d) => dist(W, d.t, t) < minSpace)) continue;
    const tz = ZETA_ZEROS[n - 1], target = (tz % 1) * 360;
    let spoke = 2, bestA = 1e9; for (const p of WHEEL.primes_below_360) { const da = Math.min(Math.abs(p - target), 360 - Math.abs(p - target)); if (da < bestA) { bestA = da; spoke = p; } }
    const capital = WHEEL.prime_live_spokes.includes(spoke) && tz / ZETA_ZEROS[nZ - 1] <= wheel.rings[0];
    dcs.push({ name: (capital ? 'Capital ' : 'DC-') + String(dcs.length + 1).padStart(2, '0'), t, home: null, zero: n, spoke, capital }); terrain[t] = 'u';
  }
  // Homelands: the two ends of the axis (0-150 degrees) that makes the start fairest: neutral datacenters
  // split evenly by which homeland is nearer, and equal summed distance to them (the world itself is not symmetric).
  const nHome = Math.max(2, Math.round(dcs.length / 4));
  let bestAxis = null;
  for (let deg = 0; deg < 180; deg += 30) {
    const a = deg * Math.PI / 180, proj = (d) => { const [x, y] = center(W, d.t); return x * Math.cos(a) + y * Math.sin(a); };
    const order = [...dcs].sort((p, q) => proj(p) - proj(q) || p.t - q.t);
    const A = order.slice(0, nHome), B = order.slice(-nHome), mid = order.slice(nHome, order.length - nHome);
    const near = (set, d) => Math.min(...set.map((h) => dist(W, h.t, d.t)));
    let diffN = 0, diffD = 0; for (const d of mid) { const da = near(A, d), db = near(B, d); diffN += Math.sign(db - da); diffD += db - da; }
    const spread = Math.min(...A.map((h) => near(B, h)));
    const score = Math.abs(diffN) * 3 + Math.abs(diffD) / Math.max(1, mid.length) - (deg === 0 ? 0.5 : 0) - Math.min(spread, W) * 0.02; // prefer far-apart homelands; west-east on ties
    if (!bestAxis || score < bestAxis.score - 1e-9) bestAxis = { score, A, B };
  }
  bestAxis.A.forEach((d) => (d.home = 'red'));
  bestAxis.B.forEach((d) => (d.home = 'blue'));
  const homeRegions = { red: [...new Set(dcs.filter((d) => d.home === 'red').map((d) => region[d.t]))], blue: [...new Set(dcs.filter((d) => d.home === 'blue').map((d) => region[d.t]))] };
  homeRegions.blue = homeRegions.blue.filter((r) => !homeRegions.red.includes(r));
  return finish({ kind: 'fractal', W, H, seed, terrain, region, regionNames, dcs, homeRegions, wheel });
}

// WARFRONT: a W x W all-land battlefield split down the middle. Columns q0..q1 (the two centre columns) are the
// dividing wall / no-man's-land: impassable while the wall is up (build phase, see rules.js). RED holds the
// west half, BLUE the east half. Terrain is 180-degree point-symmetric (tile (q,r) <-> (W-1-q, H-1-r)), which is an
// exact symmetry of the odd-r hex grid when H is even, so neither side gets the better ground. The seed changes the
// terrain every match; the commanders place their own datacenters and war factories during the build phase.
// Size is the player's choice: any even W and H in 20..200 (H defaults to W; both even keep the halves exact mirrors).
function genWarfront(W, seed, Hopt) {
  const even = (v) => { v = Math.max(20, Math.min(200, Math.round(+v) || 50)); return v % 2 ? v + 1 : v; };
  W = even(W); const H = Hopt == null ? W : even(Hopt);
  const N = W * H, q0 = W / 2 - 1, q1 = W / 2;
  const rng = zetaRng(seed, 7);
  const noise = zetaNoise(seed, 40), rough = zetaNoise(seed + 9973, 40);
  const roughness = 0.6 + rng() * 0.9, scale = 3 + rng() * 4, forest = 0.05 + rng() * 0.2;
  const terrain = new Array(N), mirror = (t) => N - 1 - t; // (q,r) -> (W-1-q, H-1-r)
  for (let t = 0; t < N; t++) {
    const m = mirror(t); if (m < t) { terrain[t] = terrain[m]; continue; }
    const q = t % W, r = (t / W) | 0;
    if (q >= q0 && q <= q1) { terrain[t] = 'p'; continue; } // open no-man's-land
    const h = noise((q / W) * scale, (r / H) * scale) * roughness, k = rough((q / W) * scale * 2, (r / H) * scale * 2);
    terrain[t] = h > 0.42 ? 'm' : h > forest ? 'f' : k < -0.45 ? 'd' : 'p';
  }
  // Sectors: 5x5 blocks per half; the wall columns are their own strips (owned by nobody at the start).
  const B = 5, region = new Array(N), regionNames = [], idOf = new Map();
  const homeRegions = { red: [], blue: [] };
  for (let t = 0; t < N; t++) {
    const q = t % W, r = (t / W) | 0;
    const side = q < q0 ? 'red' : q > q1 ? 'blue' : 'wall';
    const key = side === 'wall' ? 'w' + Math.floor(r / B) : side + Math.floor((side === 'red' ? q : W - 1 - q) / B) + '_' + Math.floor((side === 'red' ? r : H - 1 - r) / B);
    if (!idOf.has(key)) {
      idOf.set(key, regionNames.length);
      regionNames.push(side === 'wall' ? "No-man's-land " + (Math.floor(r / B) + 1) : (side === 'red' ? 'Red' : 'Blue') + ' sector ' + key.slice(side.length));
      if (side !== 'wall') homeRegions[side].push(idOf.get(key));
    }
    region[t] = idOf.get(key);
  }
  const at = (q, r) => r * W + q;
  const hq = at(Math.round(W * 0.1), H / 2 - 1);
  const relay = at(q0, Math.round(H * 0.24));
  const dcs = [
    { name: 'Red HQ', t: hq, home: 'red', capital: true },
    { name: 'Blue HQ', t: mirror(hq), home: 'blue', capital: true },
    { name: 'Relay North', t: relay, home: null },
    { name: 'Relay South', t: mirror(relay), home: null },
  ];
  for (const d of dcs) terrain[d.t] = 'u';
  const m = finish({ kind: 'warfront', W, H, seed, terrain, region, regionNames, dcs, homeRegions, wall: { q0, q1 } });
  m.hexKm = 30; // 1,500 km front; artillery, rockets and missiles get real reach in hexes
  m.params = { size: W, seed, roughness: +roughness.toFixed(2), scale: +scale.toFixed(2) };
  return m;
}

// CURVED WARFRONT (MAP_GROWTH, shared/topo.js): the same split-map rules on a bent band, a cylinder that wraps east-west, or a
// globe (icosahedral hex grid). Terrain, sectors, HQs and relays are all built for red and copied to the mirror tile (N-1-t:
// the 180-degree rotation on grids, the antipode on the globe), so the two halves are exact mirrors and neither colour gets
// better ground. The wall is the two centre columns (band), those plus the seam columns (cylinder: two fronts), or a
// two-cell belt around the globe's equator between the red and blue poles. HQs sit deep in each half (the globe: at the poles).
function genCurvedWarfront(size, seed, opts) {
  const TP = require('./topo');
  const desc = TP.describe({ curv: opts.curv, size, H: opts.H, f: opts.f, stage: opts.stage });
  const T = TP.build(desc), F = T.front, N = T.N, mirror = (t) => N - 1 - t;
  const rng = zetaRng(seed, 7);
  const noise = zetaNoise(seed, 40), rough = zetaNoise(seed + 9973, 40);
  const roughness = 0.6 + rng() * 0.9, scale = 3 + rng() * 4, forest = 0.05 + rng() * 0.2;
  const k = T.shape === 'sphere' ? 0.5 : 1 / T.W; // noise coordinates: the 3D surface position, so a wrapped seam or the globe has no cut
  const terrain = new Array(N);
  for (let t = 0; t < N; t++) {
    const m = mirror(t); if (m < t) { terrain[t] = terrain[m]; continue; }
    if (!F.half[t]) { terrain[t] = 'p'; continue; } // open no-man's-land
    const x = T.pos[3 * t] * k, y = T.pos[3 * t + 1] * k, z = T.pos[3 * t + 2] * k;
    const h = (noise(x * scale + 3.1, y * scale) * 0.6 + noise(z * scale - 7.7, (x + y) * scale * 0.8) * 0.4) * roughness * 1.4;
    const kk = rough(x * scale * 2 + z * scale, y * scale * 2);
    terrain[t] = h > 0.42 ? 'm' : h > forest ? 'f' : kk < -0.45 ? 'd' : 'p';
  }
  // Sectors: 5-deep bands behind the wall, cut along the front into ~25-tile pieces; the wall is cut into 10-tile strips.
  const B = 5, region = new Array(N), regionNames = [], idOf = new Map(), homeRegions = { red: [], blue: [] };
  const bandN = new Map(); let wallN = 0;
  for (let t = 0; t < N; t++) if (F.half[t] === 1) { const b = Math.floor((F.depth[t] - 1) / B); bandN.set(b, (bandN.get(b) || 0) + 1); } else if (!F.half[t]) wallN++;
  const wallChunks = Math.max(1, Math.round(wallN / 10));
  const redKey = (t) => { const b = Math.floor((F.depth[t] - 1) / B), ch = Math.max(1, Math.round(bandN.get(b) / 25)); return b + '_' + Math.min(ch - 1, Math.floor(F.lane[t] * ch)); };
  for (let t = 0; t < N; t++) {
    const hf = F.half[t], side = hf === 1 ? 'red' : hf === 2 ? 'blue' : 'wall';
    const key = side === 'wall' ? 'w' + Math.min(wallChunks - 1, Math.floor(F.lane[t] * wallChunks)) : side + redKey(side === 'red' ? t : mirror(t));
    if (!idOf.has(key)) {
      idOf.set(key, regionNames.length);
      regionNames.push(side === 'wall' ? "No-man's-land " + (+key.slice(1) + 1) : (side === 'red' ? 'Red' : 'Blue') + ' sector ' + key.slice(side.length));
      if (side !== 'wall') homeRegions[side].push(idOf.get(key));
    }
    region[t] = idOf.get(key);
  }
  const hq = F.stageTile('red', T.shape === 'cylinder' ? 0.25 : 0.5, T.shape === 'band' ? Math.round(F.maxDepth * 0.8) : F.maxDepth);
  const dcs = [{ name: 'Red HQ', t: hq, home: 'red', capital: true }, { name: 'Blue HQ', t: mirror(hq), home: 'blue', capital: true }];
  const wallTile = (fr) => { let best = -1, bd = 9; for (let t = 0; t < N; t++) { if (F.half[t]) continue; let d = Math.abs(F.lane[t] - fr); if (F.laneWrap) d = Math.min(d, 1 - d); if (d < bd - 1e-12) { bd = d; best = t; } } return best; };
  const relays = T.shape === 'band' ? [Math.round(T.H * 0.24) * T.W + (T.W / 2 - 1)]
    : T.shape === 'cylinder' ? [Math.round(T.H * 0.24) * T.W + (T.W / 2 - 1), Math.round(T.H * 0.24) * T.W]
      : [wallTile(0.25), wallTile(0)];
  const NAMES = [['Relay North', 'Relay South'], ['Seam North', 'Seam South']], GLOBE = [['Relay Dawn', 'Relay Dusk'], ['Relay Noon', 'Relay Midnight']];
  relays.forEach((t, i) => { const nm = (T.shape === 'sphere' ? GLOBE : NAMES)[i]; dcs.push({ name: nm[0], t, home: null }, { name: nm[1], t: mirror(t), home: null }); });
  for (const d of dcs) terrain[d.t] = 'u';
  const wall = T.shape === 'sphere' ? { shape: 'sphere' } : { q0: T.W / 2 - 1, q1: T.W / 2, shape: T.shape, seam: T.shape === 'cylinder' };
  const m = finish({ kind: 'warfront', W: T.W, H: T.H, seed, terrain, region, regionNames, dcs, homeRegions, wall });
  m.topo = desc; Object.defineProperty(m, '_topo', { value: T, enumerable: false, configurable: true });
  m.hexKm = 30;
  // Economy grows with the battlefield, gently: unit cap, opening purse and income by (area / 2500)^0.25 (x1.33 at the 88-equivalent
  // globe), and the territory income divisor grows so income tracks the cap rather than the (much larger) land area. The cap is what
  // keeps a depth-2 search inside the live turn budget (docs-dev/GLOBE-MAP.md).
  const capK = Math.pow(N / 2500, 0.25), areaK = N / 2500;
  m.econ = { unitCap: Math.min(200, Math.round(150 * capK)), startCredits: Math.round(40 * capK), terrDiv: +(30 * areaK / capK).toFixed(2) };
  m.params = { size: T.shape === 'sphere' ? Math.round(Math.sqrt(N)) : T.W, seed, roughness: +roughness.toFixed(2), scale: +scale.toFixed(2), curv: desc.curv, shape: T.shape, stage: desc.stage, cells: N };
  return m;
}

function finish(m) {
  m.terrain = m.terrain.join('');
  m.landCount = [...m.terrain].filter((c) => c !== '.').length;
  return m;
}

// Derived, non-serialised lookups (adjacency etc.). Call on a map loaded from JSON.
function prepareMap(m) {
  if (m._prep) return m;
  const N = m.W * m.H;
  const nb = new Array(N);
  const T = topoOf(m); // curved maps: the topology's adjacency (wrapping columns, globe cells with 5 or 6 neighbours)
  for (let t = 0; t < N; t++) nb[t] = m.terrain[t] === '.' ? [] : (T ? T.nb[t] : neighbors(m.W, m.H, t)).filter((u) => m.terrain[u] !== '.');
  const regionTiles = m.regionNames.map(() => []);
  for (let t = 0; t < N; t++) if (m.region[t] >= 0) regionTiles[m.region[t]].push(t);
  const dcAt = new Map(m.dcs.map((d, i) => [d.t, i]));
  Object.defineProperty(m, '_prep', { value: { nb, regionTiles, dcAt }, enumerable: false });
  return m;
}

module.exports = { generateMap, prepareMap, DEFAULT_SIZE };
