'use strict';
// Geography helper for tools/build-scenarios.js: rasterises real lon/lat features onto the game's odd-r hex grid.
// A tile centre sits at x = hexKm*(q + 0.5*(r&1) + 0.5), y = hexKm*(0.8660254*r + 0.5) km from the map's north-west corner.
class Geo {
  constructor({ W, H, hexKm, lon0, lat0, latMid }) {
    Object.assign(this, { W, H, hexKm, lon0, lat0 });
    this.kx = 111.32 * Math.cos(((latMid ?? lat0 - (H * hexKm * 0.866) / 220) * Math.PI) / 180); this.ky = 110.57;
    this.terrain = new Array(W * H).fill('.');
    this.own = new Array(W * H).fill('.');
    this.regionSeeds = []; this.used = new Set(); this.dcs = []; this.forces = { red: [], blue: [] };
    this.cx = []; this.cy = [];
    for (let t = 0; t < W * H; t++) { const q = t % W, r = (t / W) | 0; this.cx[t] = hexKm * (q + 0.5 * (r & 1) + 0.5); this.cy[t] = hexKm * (0.8660254 * r + 0.5); }
  }
  xy(lon, lat) { return [(lon - this.lon0) * this.kx, (this.lat0 - lat) * this.ky]; }
  inside(pts, x, y) { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }
  poly(ch, ll, target = this.terrain, only = null) { const pts = ll.map(([lo, la]) => this.xy(lo, la)); for (let t = 0; t < target.length; t++) if (this.inside(pts, this.cx[t], this.cy[t]) && (!only || only.includes(this.terrain[t]))) target[t] = ch; return this; }
  land(ll) { return this.poly('p', ll); }
  sea(ll) { return this.poly('.', ll); }
  over(ch, ll, only = null) { return this.poly(ch, ll, this.terrain, only ?? ['p', 'f', 'd', 'm', 'u']); } // paint onto land only
  disc(ch, lon, lat, rKm, only = ['p', 'f', 'd', 'm', 'u']) { const [x, y] = this.xy(lon, lat); for (let t = 0; t < this.terrain.length; t++) if (Math.hypot(this.cx[t] - x, this.cy[t] - y) <= rKm && only.includes(this.terrain[t])) this.terrain[t] = ch; return this; }
  band(ch, ll, widthKm, only = ['p', 'f', 'd', 'm', 'u']) { const pts = ll.map(([lo, la]) => this.xy(lo, la)); for (let t = 0; t < this.terrain.length; t++) { let best = 1e9; for (let i = 0; i + 1 < pts.length; i++) best = Math.min(best, segD(this.cx[t], this.cy[t], pts[i], pts[i + 1])); if (best <= widthKm / 2 && only.includes(this.terrain[t])) this.terrain[t] = ch; } return this; }
  ownPoly(side, ll) { const pts = ll.map(([lo, la]) => this.xy(lo, la)); for (let t = 0; t < this.own.length; t++) if (this.terrain[t] !== '.' && this.inside(pts, this.cx[t], this.cy[t])) this.own[t] = side === 'red' ? 'r' : 'b'; return this; }
  ownDisc(side, lon, lat, rKm) { const [x, y] = this.xy(lon, lat); for (let t = 0; t < this.own.length; t++) if (this.terrain[t] !== '.' && Math.hypot(this.cx[t] - x, this.cy[t] - y) <= rKm) this.own[t] = side === 'red' ? 'r' : 'b'; return this; }
  ownRest(side) { for (let t = 0; t < this.own.length; t++) if (this.terrain[t] !== '.' && this.own[t] === '.') this.own[t] = side === 'red' ? 'r' : 'b'; return this; }
  tileAt(lon, lat, wantLand = true) { const [x, y] = this.xy(lon, lat); let best = -1, bd = 1e18; for (let t = 0; t < this.terrain.length; t++) { if (wantLand && this.terrain[t] === '.') continue; const d = (this.cx[t] - x) ** 2 + (this.cy[t] - y) ** 2; if (d < bd) { bd = d; best = t; } } return best; }
  at(t) { return [t % this.W, (t / this.W) | 0]; }
  setTerrain(lon, lat, ch) { const t = this.tileAt(lon, lat, false); this.terrain[t] = ch; return t; }
  // Datacenter = city / objective. Its tile becomes urban unless keepTerrain is set.
  dc(name, lon, lat, owner = null, extra = {}) { let t = this.tileAt(lon, lat); if (this.dcs.some((d) => d.t === t)) { const [x, y] = this.xy(lon, lat); const free = []; for (let u = 0; u < this.terrain.length; u++) if (this.terrain[u] !== '.' && !this.dcs.some((d) => d.t === u)) free.push([Math.hypot(this.cx[u] - x, this.cy[u] - y), u]); free.sort((a, b) => a[0] - b[0]); t = free[0][1]; } if (!extra.keepTerrain) this.terrain[t] = 'u'; const { keepTerrain, ...rest } = extra; this.dcs.push({ name, t, owner, ...rest }); this.used.add(t); return this.dcs.length - 1; }
  region(name, lon, lat) { this.regionSeeds.push({ name, xy: this.xy(lon, lat) }); return this; }
  // Place one formation on the nearest free land tile (ground units never share a tile).
  unit(side, type, name, lon, lat) {
    const [x, y] = this.xy(lon, lat), air = ['drone', 'heli', 'jet', 'loiter'].includes(type);
    const order = []; for (let t = 0; t < this.terrain.length; t++) if (this.terrain[t] !== '.') order.push([Math.hypot(this.cx[t] - x, this.cy[t] - y), t]);
    order.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, t] of order) { if (!air && this.used.has(t)) continue; if (!air) this.used.add(t); this.forces[side].push({ type, at: this.at(t), name }); return t; }
    throw new Error('no free tile for ' + name);
  }
  // n formations of one type spread on successive free tiles around a point.
  line(side, type, name, n, lon, lat) { for (let i = 0; i < n; i++) this.unit(side, type, n > 1 ? name + ' ' + (i + 1) : name, lon, lat); return this; }
  rows(ch) { const out = []; for (let r = 0; r < this.H; r++) out.push(ch.slice(r * this.W, (r + 1) * this.W).join('')); return out; }
  regionRows() {
    const out = [];
    for (let r = 0; r < this.H; r++) { let row = ''; for (let q = 0; q < this.W; q++) { const t = r * this.W + q; if (this.terrain[t] === '.') { row += '.'; continue; } let bi = 0, bd = 1e18; this.regionSeeds.forEach((s, i) => { const d = (this.cx[t] - s.xy[0]) ** 2 + (this.cy[t] - s.xy[1]) ** 2; if (d < bd) { bd = d; bi = i; } }); row += String.fromCharCode(97 + bi); } out.push(row); }
    return out;
  }
  // The tile of each datacenter must keep its own owner colour (the 'owner' field), so paint it into the overlay too.
  finish() { for (const d of this.dcs) this.own[d.t] = d.owner ? (d.owner === 'red' ? 'r' : 'b') : '.'; return this; }
  mapJson(extra = {}) {
    this.finish();
    const dcs = this.dcs.map((d) => { const { t, ...rest } = d; const o = { name: d.name, at: this.at(t) }; for (const [k, v] of Object.entries(rest)) if (k !== 'name' && v != null && k !== 'at') o[k] = v; return o; });
    return { kind: 'grid', hexKm: this.hexKm, ...extra, terrain: this.rows(this.terrain), ownership: this.rows(this.own), ...(this.regionSeeds.length ? { regionNames: this.regionSeeds.map((s) => s.name), regionGrid: this.regionRows() } : {}), datacenters: dcs,
      geo: { lon0: this.lon0, lat0: this.lat0, widthKm: +(this.W * this.hexKm).toFixed(0), heightKm: +(this.H * this.hexKm * 0.866).toFixed(0) } };
  }
  ascii(side) { const m = { '.': ' ', p: '·', f: 'f', m: 'M', d: 'd', u: 'U' }; return this.rows(this.terrain).map((r, i) => r.split('').map((c, q) => { const t = i * this.W + q; const d = this.dcs.findIndex((x) => x.t === t); if (d >= 0) return String.fromCharCode(65 + d); return m[c]; }).join('')).join('\n'); }
}
function segD(px, py, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; const t = L ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L)) : 0; return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy)); }
module.exports = { Geo };
