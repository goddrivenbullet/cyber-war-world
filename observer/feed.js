'use strict';
// ONE-WAY observer of the live arena: HTTP GET only, to the spectator viewer's public read endpoints
// (/matches/index.json, /matches/<replay>.json, /api/score). It never POSTs, never opens a websocket to the
// engine, never registers as a commander: the arena cannot tell it exists.
const R = require('../shared/rules');
const ALLOWED = [/^\/matches\/index\.json$/, /^\/matches\/[\w.\-]+\.json$/, /^\/api\/score$/];

async function get(base, p, { timeoutMs = 60000, maxBytes = 120e6 } = {}) {
  const u = new URL(p, base);
  if (!ALLOWED.some((re) => re.test(u.pathname))) throw new Error('observer: path not on the read-only allowlist: ' + u.pathname);
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(u, { method: 'GET', signal: ctl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u.pathname);
    const len = +r.headers.get('content-length') || 0; if (len > maxBytes) throw new Error('too large ' + len);
    return await r.json();
  } finally { clearTimeout(tm); }
}
// Reduce a live replay to the strategy-DB record (openings at the moment the wall dropped).
function summarizeReplay(rep, file) {
  const m = rep.map, meta = rep.meta || {}, F = rep.frames || [];
  if (!m || m.kind !== 'warfront' || !m.wall || !F.length) return null;
  let open = F.findIndex((f, i) => i > 0 && !f.wall && F[i - 1].wall);
  if (open < 0) open = F.findIndex((f) => !f.wall); if (open < 0) open = F.length - 1;
  const f = F[open], sides = {};
  for (const s of R.SIDES) {
    const id = R.SIDE_ID[s], by = {};
    for (const u of f.units || []) if (u[1] === id && u[4] > 0) by[u[5] || u[2]] = (by[u[5] || u[2]] || 0) + 1;
    const factories = by.factory || 0; delete by.factory;
    const depths = [];
    (f.dcs || []).forEach((d, i) => { if (d[0] === id && m.dcs[i]) { const q = m.dcs[i].t % m.W; depths.push(s === 'red' ? m.wall.q0 - q : q - m.wall.q1); } });
    sides[s] = { who: String(meta[s] || '?').slice(0, 24), opening: { mix: by, units: Object.values(by).reduce((a, b) => a + b, 0), dcs: depths.length, factories, dcDepth: depths.length ? +(depths.reduce((a, b) => a + b, 0) / depths.length).toFixed(1) : 0 } };
  }
  const winner = meta.winner || F[F.length - 1].winner;
  return { src: 'live', file, seed: meta.seed, size: m.W, winner, reason: meta.reason, turns: meta.turns, buildTurns: f.turn, sides };
}
class LiveFeed {
  constructor(base, db, seen, log) { this.base = base; this.db = db; this.seen = new Set(seen || []); this.log = log; this.score = null; this.lastErr = null; this.ok = 0; }
  async poll(max = 12) {
    try {
      this.score = await get(this.base, '/api/score', { timeoutMs: 15000 }).catch(() => this.score);
      const idx = await get(this.base, '/matches/index.json', { timeoutMs: 20000 });
      const files = (idx.matches || []).map((x) => String(x.file || '')).filter((f) => /warfront/.test(f) && !this.seen.has(f));
      let got = 0;
      for (const file of files.slice(0, max)) {
        this.seen.add(file);
        try { const rep = await get(this.base, '/' + file.replace(/^\/+/, '')); const rec = summarizeReplay(rep, file); if (rec) { this.db.add(rec); got++; } }
        catch (e) { this.log('feed: ' + file + ': ' + e.message); }
      }
      this.lastErr = null; this.ok++; return got;
    } catch (e) { this.lastErr = e.message; return 0; }
  }
}
module.exports = { LiveFeed, summarizeReplay, get, ALLOWED };
