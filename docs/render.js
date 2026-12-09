// Bearded Skulls Conquest-style canvas renderer, shared by the live viewer, the static
// GitHub Pages replay site and the TikTok clip renderer. Plain script, no build step.
(function (G) {
  'use strict';
  const C = {
    bg: '#071018', raised: '#102033', raised2: '#173049', line: '#234058', text: '#E7EEF6', dim: '#8BA3B8',
    gold: '#E2B15A', goldDim: '#8C6A2E', danger: '#FF5D4A', good: '#7DCEA0', red: '#FF6B4A', blue: '#3DDCFF', shot: '#FFC857',
  };
  const LAND = { p: ['#2C6B44', '#34784E', '#275E3C'], f: ['#275E3C', '#235536', '#2C6B44'], m: ['#3E5A4A', '#46624F', '#3A5444'], d: ['#8C7A4E', '#7F6F47', '#958353'], u: ['#173049', '#173049', '#173049'] };
  // ---- region colours: every state / sector / landmass gets its own muted hue so neighbours never match ----
  // Hues avoid the team colours (red #FF6B4A is ~10deg, cyan #3DDCFF is ~190deg) and stay dark and desaturated so the
  // red / blue ownership tint and the unit glyphs read clearly on top. Terrain only shifts lightness/saturation.
  const REGION_HUES = [48, 88, 132, 162, 226, 256, 288, 210]; // ochre, olive, green, jade, indigo, violet, purple, slate
  const REGION_SAT = [32, 30, 28, 26, 32, 28, 24, 14];
  const TERRAIN_TUNE = { p: [0, 0], f: [-7, 4], m: [3, -14], d: [8, 2], u: [-8, -10] }; // [lightness, saturation] offsets
  const regionCache = new WeakMap();
  const hexNeighbours = (map, t) => {
    const q = t % map.W, r = (t / map.W) | 0, out = [];
    for (const [dq, dr] of (r & 1 ? DIR_ODD : DIR_EVEN)) { const nq = q + dq, nr = r + dr; if (nq >= 0 && nq < map.W && nr >= 0 && nr < map.H) out.push(nr * map.W + nq); }
    return out;
  };
  // Region adjacency: "hard" = regions sharing an edge, "soft" = regions separated by at most one hex of sea (they read as neighbours).
  function regionGraph(map) {
    const n = map.regionNames ? map.regionNames.length : 0; let max = n - 1;
    for (let t = 0; t < map.region.length; t++) if (map.region[t] > max) max = map.region[t];
    const hard = Array.from({ length: max + 1 }, () => new Set()), soft = Array.from({ length: max + 1 }, () => new Set());
    for (let t = 0; t < map.region.length; t++) {
      const a = map.region[t]; if (a < 0) continue;
      for (const u of hexNeighbours(map, t)) {
        const b = map.region[u];
        if (b >= 0) { if (b !== a) { hard[a].add(b); hard[b].add(a); } continue; }
        for (const w of hexNeighbours(map, u)) { const c = map.region[w]; if (c >= 0 && c !== a) { soft[a].add(c); soft[c].add(a); } }
      }
    }
    return { hard, soft, count: max + 1 };
  }
  const hueGap = (i, j) => { const d = Math.abs(REGION_HUES[i] - REGION_HUES[j]); return Math.min(d, 360 - d); };
  // DSATUR-style greedy colouring: most constrained region first; each picks the palette slot that has no hard-neighbour clash,
  // avoids soft neighbours, prefers a hue far from its neighbours' hues and a slot used least so far.
  function colourRegions(map) {
    const g = regionGraph(map), col = new Array(g.count).fill(-1), used = new Array(REGION_HUES.length).fill(0);
    const size = new Array(g.count).fill(0); for (const r of map.region) if (r >= 0) size[r]++;
    const todo = []; for (let i = 0; i < g.count; i++) if (size[i]) todo.push(i);
    while (todo.length) {
      let bi = 0, bs = -1;
      todo.forEach((r, k) => {
        const sat = new Set(); for (const nb of g.hard[r]) if (col[nb] >= 0) sat.add(col[nb]);
        const score = sat.size * 1000 + g.hard[r].size * 10 + g.soft[r].size + r * 1e-6;
        if (score > bs) { bs = score; bi = k; }
      });
      const r = todo.splice(bi, 1)[0]; let best = 0, bc = Infinity;
      for (let c = 0; c < REGION_HUES.length; c++) {
        let cost = used[c] * 0.5;
        for (const nb of g.hard[r]) if (col[nb] >= 0) cost += col[nb] === c ? 100000 : (hueGap(c, col[nb]) < 45 ? 40 : 0);
        for (const nb of g.soft[r]) if (col[nb] >= 0) cost += col[nb] === c ? 800 : (hueGap(c, col[nb]) < 45 ? 8 : 0);
        cost += ((c * 7 + r * 13) % 8) * 0.01; // deterministic tie-break so neighbouring maps do not all start on the same hue
        if (cost < bc) { bc = cost; best = c; }
      }
      col[r] = best; used[best]++;
    }
    return col;
  }
  // per-map palette: tileFill[t] = three hsl() strings (texture variants), cached with the colouring
  function regionPalette(map) {
    let p = regionCache.get(map); if (p) return p;
    const col = colourRegions(map), fills = new Map();
    p = { col, fill(t) {
      const reg = map.region[t], ter = map.terrain[t], key = reg + ter; let e = fills.get(key);
      if (!e) {
        const c = reg >= 0 && col[reg] >= 0 ? col[reg] : -1, tune = TERRAIN_TUNE[ter] || [0, 0];
        if (c < 0) e = LAND[ter] || LAND.p;
        else { const h = REGION_HUES[c], sat = Math.max(6, REGION_SAT[c] + tune[1]), l = 29 + tune[0]; e = [-2.2, 0, 2.2].map((d) => 'hsl(' + h + ',' + sat + '%,' + (l + d) + '%)'); }
        fills.set(key, e);
      }
      return e;
    } };
    regionCache.set(map, p); return p;
  }
  const TEAM = [null, C.red, C.blue];
  const SQ3 = Math.sqrt(3);
  const DIR_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
  const DIR_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
  const EDGE_ANG = [[-30, 30], [-90, -30], [-150, -90], [150, 210], [90, 150], [30, 90]];

  // ---- curved maps (MAP_GROWTH, shared/topo.js): a 'band' is drawn bent into an arch whose angle grows with the curvature
  // (curv x 180 degrees: a slight bow at stage 1, a deep horseshoe at stage 2); a 'cylinder' is the flat strip repeated
  // east-west so panning sideways wraps around; the 'sphere' is drawn by globe.js. ----
  const isArch = (map) => !!(map && map.topo && map.topo.shape === 'band');
  const isWrap = (map) => !!(map && map.topo && map.topo.shape === 'cylinder');
  const archCache = new WeakMap();
  function archGeom(map) {
    let g = archCache.get(map); if (g) return g;
    const W = map.W, H = map.H, span = Math.max(0.05, map.topo.curv) * Math.PI, rows = (H - 1) * 0.8660254 + 1;
    const rMid = W / span, r0 = Math.max(rows * 0.2, rMid - rows / 2), N = W * H;
    const x = new Float64Array(N), y = new Float64Array(N), rot = new Float64Array(N), sc = new Float64Array(N);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let t = 0; t < N; t++) {
      const q = t % W, r = (t / W) | 0, fx = q + 0.5 * (r & 1) + 0.5, fy = r * 0.8660254 + 0.5;
      const phi = ((fx - (W + 0.5) / 2) / W) * span, rho = r0 + (rows - fy);
      x[t] = rho * Math.sin(phi); y[t] = -rho * Math.cos(phi); rot[t] = phi; sc[t] = Math.max(0.35, rho / (r0 + rows / 2));
      if (x[t] < minX) minX = x[t]; if (x[t] > maxX) maxX = x[t]; if (y[t] < minY) minY = y[t]; if (y[t] > maxY) maxY = y[t];
    }
    g = { x, y, rot, sc, minX: minX - 0.7, minY: minY - 0.7, uw: maxX - minX + 1.4, uh: maxY - minY + 1.4 };
    archCache.set(map, g); return g;
  }
  // frame-to-frame helpers for the effects (cached per frame object)
  const prevPosCache = new WeakMap(), ownerChgCache = new WeakMap();
  function prevUnitTiles(fr) { let m = prevPosCache.get(fr); if (!m) { m = new Map(); for (const u of fr.units) m.set(u[0], u[3]); prevPosCache.set(fr, m); } return m; }
  function ownerChanges(prev, f) { // [tile, newOwner, ...] for tiles that changed hands since the previous frame
    let c = ownerChgCache.get(f); if (c && c.p === prev) return c.list;
    const list = [], a = prev.owner, b = f.owner; if (a && b && a.length === b.length) for (let i = 0; i < b.length; i++) if (b[i] !== a[i] && +b[i]) list.push(i, +b[i]);
    ownerChgCache.set(f, { p: prev, list }); return list;
  }
  function wallTiles(map) { // curved maps: the topology's wall belt (cylinder: centre columns and the seam)
    const T = map.topo && G.CWTopo ? G.CWTopo.build(map.topo) : null; return T ? T.front.half : null;
  }
  function layout(map, rect) {
    const g = isArch(map) ? archGeom(map) : null;
    const uw = g ? g.uw : map.W + 0.5, uh = g ? g.uh : (map.H - 1) * 0.8660254 + 1;
    const unit = Math.min(rect.w / uw, rect.h / uh);
    const ox = rect.x + (rect.w - uw * unit) / 2, oy = rect.y + (rect.h - uh * unit) / 2;
    return { unit, R: unit / SQ3, ox, oy, uw, uh, arch: g, wrapW: isWrap(map) ? uw * unit : 0 };
  }
  function tileXY(map, L, t) {
    if (L.arch) return [L.ox + (L.arch.x[t] - L.arch.minX) * L.unit, L.oy + (L.arch.y[t] - L.arch.minY) * L.unit];
    const q = t % map.W, r = (t / map.W) | 0;
    return [L.ox + (q + 0.5 * (r & 1) + 0.5) * L.unit, L.oy + (r * 0.8660254 + 0.5) * L.unit];
  }
  function hexPath(ctx, x, y, R, rot, sx) {
    ctx.beginPath();
    if (rot == null) { for (let k = 0; k < 6; k++) { const a = (Math.PI / 180) * (60 * k - 30); ctx[k ? 'lineTo' : 'moveTo'](x + R * Math.cos(a), y + R * Math.sin(a)); } }
    else { const c = Math.cos(rot), s = Math.sin(rot); for (let k = 0; k < 6; k++) { const a = (Math.PI / 180) * (60 * k - 30), lx = R * Math.cos(a) * sx, ly = R * Math.sin(a); ctx[k ? 'lineTo' : 'moveTo'](x + lx * c - ly * s, y + lx * s + ly * c); } }
    ctx.closePath();
  }
  // a tile's hexagon (bent and scaled on an arch)
  function tileHex(ctx, L, t, x, y, R) { if (L.arch) hexPath(ctx, x, y, R * 1.04, L.arch.rot[t], L.arch.sc[t]); else hexPath(ctx, x, y, R); }
  // a point on a tile's rim at angle a (radians), bent with the tile on an arch
  function rimXY(L, t, x, y, R, a) {
    if (!L.arch) return [x + R * Math.cos(a), y + R * Math.sin(a)];
    const r = L.arch.rot[t], c = Math.cos(r), s = Math.sin(r), lx = R * Math.cos(a) * L.arch.sc[t], ly = R * Math.sin(a);
    return [x + lx * c - ly * s, y + lx * s + ly * c];
  }
  // ---- fractal glyphs (ported from island-conquest src/ui/fractals.ts) ----
  function sierp(ctx, x1, y1, x2, y2, x3, y3, d) {
    if (d <= 1) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath(); return; }
    const a = [(x1 + x2) / 2, (y1 + y2) / 2], b = [(x2 + x3) / 2, (y2 + y3) / 2], c = [(x3 + x1) / 2, (y3 + y1) / 2];
    sierp(ctx, x1, y1, a[0], a[1], c[0], c[1], d - 1); sierp(ctx, a[0], a[1], x2, y2, b[0], b[1], d - 1); sierp(ctx, c[0], c[1], b[0], b[1], x3, y3, d - 1);
  }
  function carpet(ctx, x, y, s, d) {
    if (d <= 0 || s < 2) { ctx.rect(x, y, s, s); return; }
    const k = s / 3;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (!(i === 1 && j === 1)) carpet(ctx, x + i * k, y + j * k, k, d - 1);
  }
  const SQUAD = [[12, 4.8], [7.6, 12], [16.4, 12], [3.8, 19.2], [20.2, 19.2]];
  function glyph(ctx, type, x, y, size, color, depth) {
    const s = size / 24; ctx.save(); ctx.translate(x - 12 * s, y - 12 * s); ctx.scale(s, s);
    const m = ctx.getTransform ? ctx.getTransform() : null;
    const k = m ? Math.hypot(m.a, m.b) || 1 : s; // device pixels per glyph unit
    const glyphPx = 24 * k; // glyph size on screen, in device pixels
    if (glyphPx < 30) depth = Math.min(depth, 1); // phone-size glyphs: drop the fine fractal holes, which only turn into dark specks
    ctx.beginPath();
    if (type === 'inf') for (const [cx, cy] of SQUAD) sierp(ctx, cx, cy - 3.2 - 1, cx + 3.9, cy + 3.2, cx - 3.9, cy + 3.2, depth);
    else if (type === 'armor') { carpet(ctx, 3, 8, 15, Math.min(depth, 2)); ctx.rect(17, 11.5, 6, 2.6); }
    else if (type === 'drone') sierp(ctx, 22, 12, 2, 2.5, 2, 21.5, depth + 1);
    else if (type === 'dc') carpet(ctx, 2, 2, 20, depth);
    else if (type === 'ship') { ctx.moveTo(2, 13); ctx.lineTo(22, 13); ctx.lineTo(18, 19); ctx.lineTo(6, 19); ctx.closePath(); ctx.rect(10, 8, 5, 5); }
    else if (type === 'sat') { ctx.rect(9, 9, 6, 6); ctx.rect(1, 10, 7, 4); ctx.rect(16, 10, 7, 4); }
    else if (type === 'factory') { ctx.moveTo(2, 21); ctx.lineTo(2, 10); ctx.lineTo(8, 14); ctx.lineTo(8, 10); ctx.lineTo(14, 14); ctx.lineTo(14, 4); ctx.lineTo(19, 4); ctx.lineTo(19, 21); ctx.closePath(); }
    else if (type === 'fort') { ctx.moveTo(3, 21); ctx.lineTo(3, 9); ctx.lineTo(12, 3); ctx.lineTo(21, 9); ctx.lineTo(21, 21); ctx.closePath(); }
    else if (type === 'cyber') { ctx.arc(12, 12, 4, 0, Math.PI * 2); ctx.moveTo(22, 12); ctx.arc(12, 12, 10, 0, Math.PI * 2); }
    else sierp(ctx, 12, 3, 21, 20, 3, 20, depth);
    // Edge sized in screen pixels. A same-colour (team) halo around the shape makes small glyphs read as solid
    // red / cyan. The old ~1 px dark edge was centred on the path and,
    // at phone size (glyph ~10 px), covered the fill and the fractal holes, so units looked black.
    ctx.lineJoin = 'round';
    const haloPx = Math.min(1.3, Math.max(0.7, glyphPx * 0.06));
    ctx.lineWidth = (2 * haloPx) / k; ctx.strokeStyle = color; ctx.stroke();
    ctx.fillStyle = color; ctx.fill('evenodd');
    ctx.restore();
  }

  // ---- fortifications (FORTIFY matches): one icon per structure kind, drawn in the team colour on a dark plate ----
  // frame.forts rows: [id, sideId, kind, tile, hp, buildTurnsLeft, revealed]. opts.trapView ('hidden' | 'red' | 'blue'):
  // unrevealed traps (minefields) are only drawn for the side that owns them; spectators see them once triggered.
  const HIDDEN_KINDS = { mines: 1 };
  function trapVisible(row, trapView) { return !HIDDEN_KINDS[row[2]] || row[6] || trapView === (row[1] === 1 ? 'red' : 'blue'); }
  function fortGlyph(ctx, kind, x, y, size, color, building) {
    const s = size / 24; ctx.save(); ctx.translate(x - 12 * s, y - 12 * s); ctx.scale(s, s);
    ctx.globalAlpha = building ? 0.55 : 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.rect(1.5, 1.5, 21, 21); ctx.fillStyle = 'rgba(7,16,24,0.78)'; ctx.fill();
    if (building) { ctx.setLineDash([3, 2.5]); }
    ctx.lineWidth = 1.6; ctx.strokeStyle = color; ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 2.2;
    if (kind === 'wall') { for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) ctx.rect(4 + c * 5.6 + (r % 2 ? 2.8 : 0) - (r % 2 && c === 2 ? 2.8 : 0), 5 + r * 5, 4.6, 4); ctx.fill(); }
    else if (kind === 'tanktrap') { ctx.moveTo(5, 19); ctx.lineTo(19, 5); ctx.moveTo(5, 5); ctx.lineTo(19, 19); ctx.moveTo(12, 4); ctx.lineTo(12, 20); ctx.stroke(); }
    else if (kind === 'mines') { for (const [cx, cy] of [[7, 8], [16, 7], [11, 15], [18, 17], [6, 18]]) { ctx.moveTo(cx + 2.3, cy); ctx.arc(cx, cy, 2.3, 0, Math.PI * 2); } ctx.fill(); }
    else if (kind === 'gunnest') { ctx.arc(10, 14, 5.5, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(13, 10.5); ctx.lineTo(21, 5.5); ctx.stroke(); }
    else if (kind === 'sam') { ctx.moveTo(4, 20); ctx.lineTo(20, 20); ctx.stroke(); ctx.beginPath(); ctx.moveTo(8, 18); ctx.lineTo(17, 5); ctx.lineTo(18.5, 9); ctx.lineTo(10, 19); ctx.closePath(); ctx.fill(); }
    else if (kind === 'bunker') { ctx.moveTo(3.5, 19); ctx.lineTo(3.5, 12); ctx.quadraticCurveTo(12, 3, 20.5, 12); ctx.lineTo(20.5, 19); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.fillStyle = '#071018'; ctx.rect(8, 12.5, 8, 2.2); ctx.fill(); }
    else if (kind === 'radar') { ctx.arc(12, 13, 7.5, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke(); ctx.beginPath(); ctx.moveTo(12, 13); ctx.lineTo(12, 20); ctx.moveTo(8, 20); ctx.lineTo(16, 20); ctx.moveTo(12, 13); ctx.lineTo(17, 8); ctx.stroke(); }
    else { ctx.rect(7, 7, 10, 10); ctx.fill(); }
    ctx.restore();
  }
  function drawForts(ctx, map, L, f, vis, pad, opts) {
    if (!f.forts || !f.forts.length) return;
    for (const row of f.forts) {
      if (!trapVisible(row, opts.trapView)) continue;
      const [x, y] = tileXY(map, L, row[3]); if (!inVis(vis, x, y, pad)) continue;
      fortGlyph(ctx, row[2], x, y, L.R * 1.55, TEAM[row[1]], row[5] > 0);
      if (HIDDEN_KINDS[row[2]] && !row[6] && L.R > 4) { ctx.save(); ctx.font = (L.R * 0.8) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#E2B15A'; ctx.fillText('◌', x + L.R * 0.7, y - L.R * 0.6); ctx.restore(); } // hidden-trap marker (owner's view only)
    }
  }

  // ---- cached static layers (terrain, territory) with pan/zoom support ----
  // A layer is rendered once into an offscreen canvas for a given view (zoom + pan). While the user is
  // gesturing the stale bitmap is just re-transformed (cheap); once the view settles it is re-rendered
  // sharp, culled to the visible tiles, so big maps stay smooth at any zoom.
  const IDENT = { z: 1, px: 0, py: 0 };
  const layerCache = new WeakMap();
  const sameView = (a, b) => a.z === b.z && a.px === b.px && a.py === b.py;
  function makeCanvas(w, h) {
    return (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  }
  function getLayer(map, slot, key, cw, ch, view, settled, build) {
    let slots = layerCache.get(map); if (!slots) { slots = {}; layerCache.set(map, slots); }
    const want = key + '|' + cw + 'x' + ch; let e = slots[slot];
    const stale = e && e.key === want && !sameView(e.view, view);
    if (!e || e.key !== want || (stale && settled)) {
      if (!e || e.cw !== cw || e.ch !== ch) e = { canvas: makeCanvas(cw, ch), cw, ch };
      const c = e.canvas.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cw, ch);
      c.setTransform(view.z, 0, 0, view.z, view.px, view.py);
      build(c, { x0: -view.px / view.z, y0: -view.py / view.z, x1: (cw - view.px) / view.z, y1: (ch - view.py) / view.z });
      e.key = want; e.view = { z: view.z, px: view.px, py: view.py }; slots[slot] = e;
    }
    return e;
  }
  function blit(ctx, e, view) {
    const k = view.z / e.view.z; ctx.save();
    ctx.translate(view.px - e.view.px * k, view.py - e.view.py * k); ctx.scale(k, k);
    ctx.drawImage(e.canvas, 0, 0); ctx.restore();
  }
  const inVis = (v, x, y, pad) => x >= v.x0 - pad && x <= v.x1 + pad && y >= v.y0 - pad && y <= v.y1 + pad;

  function buildBase(ctx, map, L, opts, vis, noBg) {
    if (!noBg) { ctx.fillStyle = C.bg; ctx.fillRect(vis.x0, vis.y0, vis.x1 - vis.x0, vis.y1 - vis.y0); }
    const pad = L.unit, pal = regionPalette(map);
    for (let t = 0; t < map.W * map.H; t++) {
      const [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue;
      const ter = map.terrain[t];
      if (ter === '.') { tileHex(ctx, L, t, x, y, L.R * 0.96); ctx.fillStyle = (t * 7) % 5 ? '#0A1824' : '#0C1C2A'; ctx.fill(); continue; }
      tileHex(ctx, L, t, x, y, L.R + 0.4); ctx.fillStyle = pal.fill(t)[(t * 3 + ((t / map.W) | 0)) % 3]; ctx.fill();
      if (ter === 'm' && L.R > 4) { ctx.beginPath(); ctx.moveTo(x - L.R * 0.45, y + L.R * 0.3); ctx.lineTo(x, y - L.R * 0.4); ctx.lineTo(x + L.R * 0.45, y + L.R * 0.3); ctx.strokeStyle = 'rgba(231,238,246,0.25)'; ctx.lineWidth = 1; ctx.stroke(); }
    }
    // state / sector borders
    ctx.strokeStyle = 'rgba(7,16,24,0.8)'; ctx.lineWidth = Math.max(1.2, L.R * 0.18);
    ctx.beginPath();
    for (let t = 0; t < map.W * map.H; t++) {
      if (map.region[t] < 0) continue;
      const [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue;
      const q = t % map.W, r = (t / map.W) | 0, dirs = r & 1 ? DIR_ODD : DIR_EVEN;
      dirs.forEach(([dq, dr], k) => {
        const nq = q + dq, nr = r + dr; if (nq < 0 || nq >= map.W || nr < 0 || nr >= map.H) return;
        const u = nr * map.W + nq; if (map.region[u] < 0 || map.region[u] === map.region[t]) return;
        const [a0, a1] = EDGE_ANG[k].map((a) => (a * Math.PI) / 180);
        const p0 = rimXY(L, t, x, y, L.R, a0), p1 = rimXY(L, t, x, y, L.R, a1); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
      });
    }
    ctx.stroke();
    if (map.wheel && !opts.noWheel) { // Phase Lab wheel: live-spoke lanes + growth rings
      const cx = L.ox + (L.uw * L.unit) / 2, cy = L.oy + (L.uh * L.unit) / 2, rx = (L.uw * L.unit) / 2, ry = (L.uh * L.unit) / 2;
      ctx.strokeStyle = 'rgba(226,177,90,0.16)'; ctx.lineWidth = 1; ctx.setLineDash([3, 5]);
      for (const a of map.wheel.lanes) { const r = (a * Math.PI) / 180; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + rx * Math.cos(r), cy - ry * Math.sin(r)); ctx.stroke(); }
      for (const f of map.wheel.rings) { ctx.beginPath(); ctx.ellipse(cx, cy, rx * f, ry * f, 0, 0, Math.PI * 2); ctx.stroke(); }
      ctx.setLineDash([]);
    }
  }
  // territory tint, warfront wall and front lines: static for a frame, so cached per owner-string
  function buildOverlay(ctx, map, L, f, vis) {
    const pad = L.unit;
    for (let t = 0; t < f.owner.length; t++) {
      const o = +f.owner[t]; if (!o || map.terrain[t] === '.') continue;
      const [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue;
      tileHex(ctx, L, t, x, y, L.R * 0.98); ctx.fillStyle = o === 1 ? 'rgba(255,107,74,0.40)' : 'rgba(61,220,255,0.34)'; ctx.fill();
    }
    // glowing border around each side's territory (cached with the overlay: no per-frame cost, no shadowBlur)
    for (const o of [1, 2]) {
      const col = TEAM[o]; ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); let any = false;
      for (let t = 0; t < f.owner.length; t++) {
        if (+f.owner[t] !== o || map.terrain[t] === '.') continue;
        const [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue;
        const q = t % map.W, r = (t / map.W) | 0, dirs = r & 1 ? DIR_ODD : DIR_EVEN;
        dirs.forEach(([dq, dr], k) => {
          const nq = q + dq, nr = r + dr, u = nq < 0 || nq >= map.W || nr < 0 || nr >= map.H ? -1 : nr * map.W + nq;
          if (u >= 0 && +f.owner[u] === o) return;
          const [a0, a1] = EDGE_ANG[k].map((a) => (a * Math.PI) / 180);
          const p0 = rimXY(L, t, x, y, L.R * 0.9, a0), p1 = rimXY(L, t, x, y, L.R * 0.9, a1); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); any = true;
        });
      }
      if (any) { ctx.strokeStyle = rgba(col, 0.2); ctx.lineWidth = Math.max(2, L.R * 0.62); ctx.stroke(); ctx.strokeStyle = rgba(col, 0.55); ctx.lineWidth = Math.max(1.4, L.R * 0.3); ctx.stroke(); ctx.strokeStyle = rgba(col, 0.95); ctx.lineWidth = Math.max(1, L.R * 0.12); ctx.stroke(); }
      ctx.restore();
    }
    // warfront: the centre wall while it is closed (build phase)
    if (f.wall && map.wall) {
      const half = wallTiles(map);
      for (let t = 0; t < map.W * map.H; t++) { const q = t % map.W; if (half ? half[t] !== 0 : (q < map.wall.q0 || q > map.wall.q1)) continue; const [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue; tileHex(ctx, L, t, x, y, L.R * 0.98); ctx.fillStyle = (((t / map.W) | 0) % 2) ? 'rgba(226,177,90,0.75)' : 'rgba(120,90,40,0.85)'; ctx.fill(); }
    }
    // front lines (edges between red and blue tiles)
    ctx.save(); ctx.strokeStyle = C.gold; ctx.globalAlpha = 0.65; ctx.lineWidth = Math.max(1, L.R * 0.16); ctx.beginPath();
    for (let t = 0; t < f.owner.length; t++) {
      const o = +f.owner[t]; if (!o) continue;
      const [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue;
      const q = t % map.W, r = (t / map.W) | 0, dirs = r & 1 ? DIR_ODD : DIR_EVEN;
      dirs.forEach(([dq, dr], k) => {
        if (k > 2) return; const nq = q + dq, nr = r + dr; if (nq < 0 || nq >= map.W || nr < 0 || nr >= map.H) return;
        const u = nr * map.W + nq, ou = +f.owner[u]; if (!ou || ou === o) return;
        const [a0, a1] = EDGE_ANG[k].map((a) => (a * Math.PI) / 180);
        const p0 = rimXY(L, t, x, y, L.R, a0), p1 = rimXY(L, t, x, y, L.R, a1); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
      });
    }
    ctx.stroke(); ctx.restore();
  }
  // nearest tile to a point in layout (world) coordinates, or -1 when the point is off the map
  function pick(map, L, wx, wy) {
    if (L.wrapW) { const w = L.wrapW; wx = L.ox + ((((wx - L.ox) % w) + w) % w); }
    if (L.arch) { let best = -1, bd = Infinity; for (let t = 0; t < map.W * map.H; t++) { const p = tileXY(map, L, t), d = (p[0] - wx) * (p[0] - wx) + (p[1] - wy) * (p[1] - wy); if (d < bd) { bd = d; best = t; } } return bd <= (L.unit * 0.62) * (L.unit * 0.62) ? best : -1; }
    const rr = Math.round(((wy - L.oy) / L.unit - 0.5) / 0.8660254); let best = -1, bd = Infinity;
    for (let r = rr - 1; r <= rr + 1; r++) {
      if (r < 0 || r >= map.H) continue;
      const q0 = Math.round((wx - L.ox) / L.unit - 0.5 - 0.5 * (r & 1));
      for (let q = q0 - 1; q <= q0 + 1; q++) {
        if (q < 0 || q >= map.W) continue; const t = r * map.W + q, p = tileXY(map, L, t), d = (p[0] - wx) * (p[0] - wx) + (p[1] - wy) * (p[1] - wy);
        if (d < bd) { bd = d; best = t; }
      }
    }
    return bd <= (L.unit * 0.58) * (L.unit * 0.58) ? best : -1;
  }

  // ---- effects: layered strokes and radial gradients instead of shadowBlur (cheap on phones) ----
  function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }
  // soft glowing dot: white-hot core fading into the team colour
  function glowDot(ctx, x, y, r, col, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.6); g.addColorStop(0, 'rgba(255,255,255,' + (a == null ? 1 : a) + ')'); g.addColorStop(0.28, rgba(col, 0.85 * (a == null ? 1 : a))); g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2.6, 0, Math.PI * 2); ctx.fill();
  }
  // tracer: a faint full path plus a bright fading comet tail ending in a glowing head. Returns the head point.
  function arc(ctx, x0, y0, x1, y1, lift, color, width, prog, glow) {
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2 - lift, N = 24, p = Math.min(1, prog), upto = Math.max(1, Math.round(N * p));
    const pt = (t) => [(1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * mx + t * t * x1, (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * my + t * t * y1];
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = color;
    ctx.globalAlpha = 0.28; ctx.lineWidth = width * 0.8; ctx.beginPath(); ctx.moveTo(x0, y0); for (let i = 1; i <= upto; i++) { const q = pt(i / N); ctx.lineTo(q[0], q[1]); } ctx.stroke();
    const s0 = Math.max(0, upto - 9); // comet tail: the last ~9 segments, three passes (halo, body, white core)
    for (const [w, al, c] of [[3.4, 0.16, color], [1.9, 0.4, color], [1, 0.95, '#FFFFFF']]) {
      ctx.globalAlpha = al; ctx.strokeStyle = c; ctx.lineWidth = width * w; ctx.beginPath(); const a = pt(s0 / N); ctx.moveTo(a[0], a[1]);
      for (let i = s0 + 1; i <= upto; i++) { const q = pt(i / N); ctx.lineTo(q[0], q[1]); } ctx.stroke();
    }
    ctx.restore();
    return pt(p);
  }
  function ring(ctx, x, y, r, col) {
    ctx.save(); ctx.strokeStyle = col; ctx.globalAlpha = 0.18; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 0.9; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  function boom(ctx, x, y, r, col) {
    ctx.save(); ctx.fillStyle = col; ctx.globalAlpha = 0.8; ctx.beginPath();
    for (let k = 0; k < 16; k++) { const a = (k * Math.PI) / 8, rr = k % 2 ? r * 0.45 : r; ctx[k ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a)); }
    ctx.closePath(); ctx.fill(); ctx.restore();
    glowDot(ctx, x, y, r * 0.5, col, 0.9);
  }
  // impact: white-hot flash, expanding shockwave ring and a few sparks. p = 0..1 progress of the effect.
  function flash(ctx, x, y, r, col, p) {
    if (p >= 1) return; const fade = 1 - p;
    glowDot(ctx, x, y, r * (0.5 + 0.5 * (1 - fade * fade)) * 0.9, col, fade);
    ctx.save(); ctx.strokeStyle = col; ctx.lineCap = 'round'; ctx.globalAlpha = fade * 0.85; ctx.lineWidth = Math.max(1.2, r * 0.16 * fade);
    ctx.beginPath(); ctx.arc(x, y, r * (0.5 + 1.7 * p), 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = fade; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = Math.max(1, r * 0.1); ctx.beginPath();
    const seed = Math.abs(Math.sin(x * 12.9898 + y * 78.233)) * 6.283;
    for (let k = 0; k < 8; k++) { const a = seed + k * 0.785, r0 = r * (0.5 + 0.9 * p), r1 = r * (0.8 + 1.5 * p); ctx.moveTo(x + r0 * Math.cos(a), y + r0 * Math.sin(a)); ctx.lineTo(x + r1 * Math.cos(a), y + r1 * Math.sin(a)); }
    ctx.stroke(); ctx.restore();
  }

  // Draw one frame. anim in [0,1] animates the frame's events.
  // opts.view = {z, px, py} zooms/pans the map (canvas pixels); opts.cw/ch = canvas size; opts.settled = false while gesturing.
  function draw(ctx, rep, fi, rect, anim = 1, opts = {}) {
    const map = rep.map, f = rep.frames[fi]; const L = layout(map, rect);
    const view = opts.view || IDENT, cw = opts.cw || rect.x + rect.w, ch = opts.ch || rect.y + rect.h, settled = opts.settled !== false;
    const vis = { x0: -view.px / view.z, y0: -view.py / view.z, x1: (cw - view.px) / view.z, y1: (ch - view.py) / view.z };
    const KS = L.wrapW ? [-1, 0, 1, 2] : [0]; // cylinder: the strip repeats east-west, so panning sideways goes round and round
    const copies = (fn) => (c, v) => { for (const k of KS) { const dx = k * L.wrapW; if (L.wrapW && (L.ox + dx > v.x1 || L.ox + dx + L.wrapW < v.x0)) continue; c.save(); c.translate(dx, 0); fn(c, { x0: v.x0 - dx, y0: v.y0, x1: v.x1 - dx, y1: v.y1 }); c.restore(); } };
    const base = getLayer(map, 'base', rect.x + ',' + rect.y + ',' + rect.w + ',' + rect.h + (opts.noWheel ? 'n' : ''), cw, ch, view, settled, (c, v) => { c.fillStyle = C.bg; c.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0); copies((c2, v2) => { buildBase(c2, map, L, opts, v2, true); if (L.wrapW) seamLine(c2, L); })(c, v); }); // background once, then each copy's tiles (a per-copy fill would wipe its neighbour)
    blit(ctx, base, view);
    const ov = getLayer(map, 'ov', f.owner + (f.wall && map.wall ? 'w' : '') + '|' + rect.w + ',' + rect.h, cw, ch, view, settled, copies((c, v) => buildOverlay(c, map, L, f, v)));
    blit(ctx, ov, view);
    ctx.save(); ctx.translate(view.px, view.py); ctx.scale(view.z, view.z);
    const vis0 = vis;
    for (const k of KS) { const dx = k * L.wrapW; if (L.wrapW && (L.ox + dx > vis0.x1 || L.ox + dx + L.wrapW < vis0.x0)) continue; ctx.save(); ctx.translate(dx, 0); drawDynamic({ x0: vis0.x0 - dx, y0: vis0.y0, x1: vis0.x1 - dx, y1: vis0.y1 }); ctx.restore(); }
    ctx.restore();
    return L;
    function drawDynamic(vis) {
    const near = (a, b) => (L.wrapW && Math.abs(b[0] - a[0]) > L.wrapW / 2 ? [b[0] - Math.sign(b[0] - a[0]) * L.wrapW, b[1]] : b); // shortest way round the cylinder
    const pad = L.unit * 2;
    const depth = L.R > 9 ? 3 : L.R > 5 ? 2 : 1;
    // datacenters
    map.dcs.forEach((d, i) => {
      if (!f.dcs[i]) return; // datacenter built later in the match (warfront build phase)
      const [o, fw, fwMax, ids, black] = f.dcs[i]; const [x, y] = tileXY(map, L, d.t); const s = L.R * 2.1;
      ctx.save(); { const hc = o ? TEAM[o] : C.gold, g = ctx.createRadialGradient(x, y, s * 0.55, x, y, s * 1.35); g.addColorStop(0, rgba(hc, 0.4)); g.addColorStop(1, rgba(hc, 0)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, s * 1.35, 0, Math.PI * 2); ctx.fill(); }
      ctx.beginPath(); ctx.arc(x, y, s * 0.72, 0, Math.PI * 2); ctx.fillStyle = 'rgba(7,16,24,0.85)'; ctx.fill();
      ctx.lineWidth = Math.max(1.5, L.R * 0.28); ctx.strokeStyle = o ? TEAM[o] : C.dim; ctx.stroke(); ctx.restore();
      glyph(ctx, 'dc', x, y, s * 0.95, black ? '#5A6B7A' : C.gold, depth);
      const bw = s * 1.3, frac = Math.max(0, fw) / fwMax; // firewall HP bar
      ctx.fillStyle = 'rgba(7,16,24,0.9)'; ctx.fillRect(x - bw / 2, y + s * 0.8, bw, Math.max(2, L.R * 0.3));
      ctx.fillStyle = frac > 0.5 ? C.good : frac > 0.25 ? C.gold : C.danger; ctx.fillRect(x - bw / 2, y + s * 0.8, bw * frac, Math.max(2, L.R * 0.3));
      for (let k = 0; k < ids; k++) { ctx.fillStyle = C.text; ctx.fillRect(x - bw / 2 + k * L.R * 0.5, y - s * 0.95, L.R * 0.35, L.R * 0.35); }
      if (opts.labels) {
        const lz = Math.pow(view.z, 0.6); ctx.font = `600 ${Math.max(9 / view.z, (L.R * 1.05) / lz)}px system-ui, sans-serif`; ctx.textAlign = 'center';
        const ly = y + s * 0.8 + L.R * 1.4, lw = ctx.measureText(d.name).width;
        const lx = Math.max(rect.x + lw / 2 + 3, Math.min(rect.x + rect.w - lw / 2 - 3, x));
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(7,16,24,0.9)'; ctx.lineJoin = 'round'; ctx.strokeText(d.name, lx, ly);
        ctx.fillStyle = C.text; ctx.fillText(d.name, lx, ly);
      }
    });
    drawForts(ctx, map, L, f, vis, pad, opts); // structures sit under the units on their tile
    // units: group by tile+side so a stack shows one glyph with a count badge (light rendering)
    const prevPos = opts.prev && opts.prev.units ? prevUnitTiles(opts.prev) : null;
    if (opts.prev && anim < 1) { // a captured hex pulses: a bright flash and a rim that grows and fades in the new owner's colour
      const ch = ownerChanges(opts.prev, f), p = Math.min(1, anim), fade = 1 - p;
      for (let i = 0; i < ch.length && i < 240; i += 2) {
        const t = ch[i], [x, y] = tileXY(map, L, t); if (!inVis(vis, x, y, pad)) continue; const col = TEAM[ch[i + 1]];
        tileHex(ctx, L, t, x, y, L.R * (0.98 + 0.5 * p)); ctx.globalAlpha = fade * fade * 0.45; ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.globalAlpha = fade * 0.9; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5, L.R * 0.24); ctx.stroke(); ctx.globalAlpha = 1;
      }
    }
    const stacks = new Map();
    for (const [id, side, type, t, hp] of f.units) { const k = side + ':' + t; const e = stacks.get(k) || { side, t, types: [], ids: [], n: 0 }; e.types.push(type); e.ids.push(id); e.n++; stacks.set(k, e); }
    for (const e of stacks.values()) {
      let [x, y] = tileXY(map, L, e.t); const col = TEAM[e.side]; if (!inVis(vis, x, y, pad)) continue;
      let grow = 1;
      if (prevPos && anim < 1) { // smooth movement: glide from where the units stood last turn (with a short fading trail); new units pop in
        const kk = Math.min(1, anim / 0.7), ease = 1 - (1 - kk) * (1 - kk) * (1 - kk); let fx = 0, fy = 0, nm = 0, nw = 0;
        for (const id of e.ids) { const pt = prevPos.get(id); if (pt == null) nw++; else if (pt !== e.t) { const q = near([x, y], tileXY(map, L, pt)); fx += q[0]; fy += q[1]; nm++; } }
        if (nm === e.n) { fx /= nm; fy /= nm; const nx = fx + (x - fx) * ease, ny = fy + (y - fy) * ease;
          ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = col; ctx.globalAlpha = 0.5 * (1 - ease); ctx.lineWidth = Math.max(1.5, L.R * 0.4); ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(nx, ny); ctx.stroke(); ctx.restore(); x = nx; y = ny; }
        else if (nw === e.n) grow = 0.45 + 0.55 * ease;
      }
      const type = ['armor', 'inf', 'factory', 'fort', 'ship', 'drone', 'sat', 'cyber'].find((x) => e.types.includes(x)) || e.types[0];
      const off = type === 'drone' ? -L.R * 0.6 : 0;
      glyph(ctx, type, x + off, y + off, L.R * (type === 'drone' ? 1.5 : 1.85) * grow, col, depth);
      if (e.n > 1 && L.R > 4) {
        ctx.beginPath(); ctx.arc(x + L.R * 0.75, y - L.R * 0.75, L.R * 0.55, 0, Math.PI * 2); ctx.fillStyle = '#071018'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.stroke();
        ctx.fillStyle = '#E7EEF6'; ctx.font = `700 ${Math.max(8, L.R * 0.8)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(e.n), x + L.R * 0.75, y - L.R * 0.72); ctx.textBaseline = 'alphabetic';
      }
    }
    // stalemate-breaker safe zone (frame.brk = [level, centreTile, radiusHexes])
    if (f.brk && f.brk[1] != null) {
      const [cx, cy] = tileXY(map, L, f.brk[1]); ctx.beginPath(); ctx.arc(cx, cy, Math.max(L.R, f.brk[2] * L.R * 1.75), 0, Math.PI * 2);
      ctx.setLineDash([6, 5]); ctx.lineWidth = 2; ctx.strokeStyle = '#E2B15A'; ctx.stroke(); ctx.setLineDash([]);
    }
    // events
    const P = (t) => tileXY(map, L, t);
    for (const e of f.events || []) {
      if (e.k === 'hack' || e.k === 'disrupt') {
        const src = e.from != null ? P(map.dcs[e.from].t) : null; let dst = e.k === 'hack' ? P(map.dcs[e.dc].t) : e.to != null ? P(map.dcs[e.to].t) : null; if (src && dst) dst = near(src, dst);
        if (!src || !dst) continue; const col = e.side === 'red' ? C.red : C.blue;
        const head = arc(ctx, src[0], src[1], dst[0], dst[1], Math.hypot(dst[0] - src[0], dst[1] - src[1]) * 0.35, col, Math.max(1.5, L.R * 0.3), anim * 1.25, L.R * 2.2);
        glowDot(ctx, head[0], head[1], L.R * 0.5, col);
        if (e.ok && anim > 0.75) ring(ctx, dst[0], dst[1], L.R * (1.5 + 3 * (anim - 0.75)), col);
      } else if (e.k === 'missile' || e.k === 'drone') {
        const a = P(e.from), b = near(a, P(e.t));
        const head = arc(ctx, a[0], a[1], b[0], b[1], e.k === 'missile' ? Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.5 : L.R, C.shot, Math.max(1, L.R * 0.2), anim * 1.1, L.R);
        if (anim < 0.9) { ctx.fillStyle = C.shot; ctx.beginPath(); ctx.arc(head[0], head[1], L.R * 0.35, 0, Math.PI * 2); ctx.fill(); }
        else { boom(ctx, b[0], b[1], L.R * 1.6, C.shot); flash(ctx, b[0], b[1], L.R * 2.2, C.shot, Math.min(1, (anim - 0.9) / 0.1)); }
      } else if (e.k === 'battle') { const b = P(e.t); if (anim > 0.3) { boom(ctx, b[0], b[1], L.R * 1.1 * (0.6 + anim), C.danger); flash(ctx, b[0], b[1], L.R * 1.5, '#FFB36B', (anim - 0.3) / 0.7); } }
      else if (e.k === 'intercept' || e.k === 'fortfire') { // SAM / gunner-nest tracer from the structure
        const a = P(e.from), b = near(a, P(e.t)), col = e.side === 'red' ? C.red : C.blue;
        arc(ctx, a[0], a[1], b[0], b[1], e.k === 'intercept' ? Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.4 : 0, col, Math.max(1, L.R * 0.16), anim * 1.2, L.R * 0.8);
        if (anim > 0.85 && (e.k === 'fortfire' || e.ok)) boom(ctx, b[0], b[1], L.R * 0.9, col);
      } else if (e.k === 'breach' || e.k === 'fortdown') { const b = P(e.t); if (anim > 0.3) boom(ctx, b[0], b[1], L.R * (e.k === 'fortdown' ? 1.5 : 1) * (0.6 + anim), C.gold); }
      else if (e.k === 'trap') { const b = P(e.t); if (anim > 0.2) boom(ctx, b[0], b[1], L.R * 1.3 * (0.6 + anim), C.danger); }
      else if (e.k === 'capture' || e.k === 'flip') { const b = P(map.dcs[e.dc].t); ring(ctx, b[0], b[1], L.R * (1.5 + 4 * anim), C.gold); }
    }
    }
  }
  // the cylinder's seam (where the strip joins itself): a dashed gold line
  function seamLine(ctx, L) {
    ctx.save(); ctx.strokeStyle = 'rgba(226,177,90,0.55)'; ctx.lineWidth = Math.max(1, L.R * 0.15); ctx.setLineDash([L.R * 0.8, L.R * 0.6]);
    ctx.beginPath(); ctx.moveTo(L.ox + L.unit * 0.25, L.oy); ctx.lineTo(L.ox + L.unit * 0.25, L.oy + L.uh * L.unit); ctx.stroke(); ctx.restore();
  }
  G.CWRender = { C, draw, flash, glowDot, rgba, fortGlyph, trapVisible, HIDDEN_KINDS, regionPalette, REGION_HUES, layout, tileXY, hexPath, tileHex, pick, glyph, arc, ring, boom, TEAM, isWrap, isArch };
})(typeof window !== 'undefined' ? window : globalThis);
