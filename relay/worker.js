// Cyber War World — public LIVE feed relay (Cloudflare Worker + one Durable Object doing WebSocket fan-out).
//
//   desktop publisher ──HTTPS POST /publish (Bearer publish token)──▶ Worker ──▶ LiveFeed DO ──WebSocket──▶ GitHub Pages viewers
//
// The desktop only ever makes OUTBOUND requests; nothing here can reach it. Viewers are read-only: any frame a viewer sends closes
// its socket. Secrets (RELAY_PUBLISH_TOKEN, ADMIN_TOKEN, IP_HASH_SALT) are Worker secrets set with "wrangler secret put" and are never
// in wrangler.toml or this repo. Full viewer IPs are never stored or logged: rate limiting and analytics use a salted, truncated hash.

const DEFAULTS = {
  ALLOWED_ORIGIN: 'https://goddrivenbullet.github.io',
  MAX_VIEWERS: 500, // concurrent viewer sockets
  CONNECTS_PER_MIN_PER_IP: 12, // new viewer sockets per hashed IP per minute
  MAX_PUBLISH_BYTES: 524288, // one published message
  MAX_OUT_BYTES: 524288, // one message sent to a viewer
  PUBLISH_PER_MIN: 240, // publisher messages per minute (a turn is ~1.8 s; build turns can be faster)
  HELLO_FRAMES: 30, // recent frames a newly joined viewer gets with the map
};
const TYPES = new Set(['hello', 'frame', 'end']);
// Last-chance guard, mirrors tools/live-allowlist.js: a published message containing any of these is rejected (422), never fanned out.
const DENY = [/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /\.ts\.net\b/i, /\btail[0-9a-f]{4,}\b/i, /\bdesktop-[a-z0-9]{4,}\b/i, /\blocalhost\b/i,
  /[a-z][a-z0-9+.-]*:\/\//i, /\b[A-Za-z]:\\/, /(^|[\s"'])\/(home|Users|workspace|root|etc|var|tmp|mnt|opt|srv|data)\//, /\b(bearer|password|passwd|secret|api[_-]?key|token)\b/i];

const cfg = (env, k) => { const v = env && env[k]; if (k === 'ALLOWED_ORIGIN') return typeof v === 'string' && v ? v : DEFAULTS[k]; const n = Number(v); return Number.isFinite(n) && n > 0 ? n : DEFAULTS[k]; };
const feedOn = (env) => String(env.FEED_ENABLED || '').toLowerCase() === 'true';
const json = (code, obj, extra = {}) => new Response(JSON.stringify(obj), { status: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });
const enc = new TextEncoder();

// Constant-time secret check: both sides are hashed to 32 bytes first, so neither the content nor the length leaks through timing.
export async function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  if (typeof crypto.subtle.timingSafeEqual === 'function') return crypto.subtle.timingSafeEqual(u, v); // Workers runtime
  let d = 0; for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i]; return d === 0;
}
const bearer = (req) => { const h = req.headers.get('authorization') || ''; const m = /^Bearer ([A-Za-z0-9._~+\/=-]{32,512})$/.exec(h); return m ? m[1] : ''; };
let fallbackSalt = null;
export async function ipHash(ip, env) { // salted SHA-256, first 16 hex chars; the raw IP never leaves this function
  if (!fallbackSalt) { const r = new Uint8Array(16); crypto.getRandomValues(r); fallbackSalt = Array.from(r, (b) => b.toString(16).padStart(2, '0')).join(''); }
  const salt = (env && env.IP_HASH_SALT) || fallbackSalt;
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(salt + '|' + String(ip || 'unknown'))));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
// Workers Analytics Engine (optional binding FEED_ANALYTICS). blobs: [event, detail]; doubles: [count, bytes, viewers]; index: hashed IP or event.
function metric(env, event, detail = '', bytes = 0, viewers = 0, index = '') {
  try { if (env && env.FEED_ANALYTICS) env.FEED_ANALYTICS.writeDataPoint({ blobs: [event, String(detail).slice(0, 64)], doubles: [1, bytes, viewers], indexes: [String(index || event).slice(0, 32)] }); } catch (e) { /* analytics must never break the feed */ }
}
async function readLimited(req, max) {
  const len = Number(req.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader(); const parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.byteLength; if (n > max) { try { await reader.cancel(); } catch (e) { /* ignore */ } return null; } parts.push(value); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(all);
}
// Minimal structural check of a published message (the publisher already rebuilt it from an allowlist; this is defense in depth).
export function checkPublished(text) {
  let m; try { m = JSON.parse(text); } catch (e) { return { error: 'bad json' }; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || !TYPES.has(m.type)) return { error: 'bad type' };
  const allowedTop = { hello: ['type', 'meta', 'map', 'frames', 'resync'], frame: ['type', 'frame'], end: ['type', 'meta'] }[m.type];
  for (const k of Object.keys(m)) if (!allowedTop.includes(k)) return { error: 'unexpected field' };
  if (m.type === 'hello') {
    const map = m.map; if (!map || typeof map !== 'object' || !Number.isInteger(map.W) || !Number.isInteger(map.H) || map.W * map.H > 20000 || typeof map.terrain !== 'string' || !Array.isArray(m.frames)) return { error: 'bad hello' };
  }
  if (m.type === 'frame' && (!m.frame || typeof m.frame !== 'object' || !Number.isInteger(m.frame.turn))) return { error: 'bad frame' };
  for (const re of DENY) if (re.test(text)) return { error: 'deny pattern' };
  return { msg: m };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('origin'), allowed = cfg(env, 'ALLOWED_ORIGIN');
    const cors = { 'access-control-allow-origin': allowed, vary: 'Origin' };
    const stub = () => env.LIVE_FEED.get(env.LIVE_FEED.idFromName('global'));
    if (url.pathname === '/live') { // viewer WebSocket
      if (req.method !== 'GET' || (req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json(426, { error: 'websocket only' });
      if (origin !== allowed) { metric(env, 'connect_rejected', 'origin'); return json(403, { error: 'origin not allowed' }); }
      if (!feedOn(env)) { metric(env, 'connect_rejected', 'disabled'); return json(503, { error: 'feed off' }); }
      if (url.search) return json(400, { error: 'no parameters' });
      const h = await ipHash(req.headers.get('cf-connecting-ip'), env);
      return stub().fetch(new Request('https://do/ws', { headers: { upgrade: 'websocket', 'x-ip-hash': h } }));
    }
    if (url.pathname === '/status') { // public, read-only, tiny: lets the viewer fall back to replays without opening a socket
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' } });
      if (req.method !== 'GET') return json(405, { error: 'method' }, cors);
      if (origin && origin !== allowed) return json(403, { error: 'origin not allowed' });
      if (!feedOn(env)) return json(200, { feed: 'off' }, cors);
      const r = await stub().fetch(new Request('https://do/status')); const s = await r.json();
      return json(200, { feed: s.enabled && s.live ? 'on' : 'off' }, cors); // no viewer counts or other internals
    }
    if (url.pathname === '/publish') { // the desktop publisher only; never a browser
      if (req.method !== 'POST') return json(405, { error: 'method' });
      if (origin) { metric(env, 'publish_rejected', 'browser'); return json(403, { error: 'not for browsers' }); }
      const tok = bearer(req), want = env.RELAY_PUBLISH_TOKEN;
      if (!want || String(want).length < 32 || !(await safeEqual(tok, String(want)))) { metric(env, 'publish_rejected', 'auth'); return json(401, { error: 'unauthorized' }); }
      if (!feedOn(env)) { metric(env, 'publish_rejected', 'disabled'); return json(503, { error: 'feed off' }); }
      if (!/^application\/json\b/i.test(req.headers.get('content-type') || '')) return json(415, { error: 'json only' });
      const text = await readLimited(req, cfg(env, 'MAX_PUBLISH_BYTES'));
      if (text == null) { metric(env, 'publish_rejected', 'size'); return json(413, { error: 'too large' }); }
      const c = checkPublished(text);
      if (c.error) { metric(env, 'publish_rejected', c.error); return json(422, { error: c.error }); }
      return stub().fetch(new Request('https://do/publish', { method: 'POST', body: text, headers: { 'content-type': 'application/json' } }));
    }
    if (url.pathname === '/admin/feed') { // kill switch #2 (kill switch #1 is the FEED_ENABLED var). Separate secret; 404 when ADMIN_TOKEN is unset.
      if (!env.ADMIN_TOKEN) return json(404, { error: 'not found' });
      if (req.method !== 'POST' || origin) return json(405, { error: 'method' });
      if (!(await safeEqual(bearer(req), String(env.ADMIN_TOKEN)))) { metric(env, 'admin_rejected', 'auth'); return json(401, { error: 'unauthorized' }); }
      const on = url.searchParams.get('enabled'); if (on !== '0' && on !== '1') return json(400, { error: 'enabled=0|1' });
      return stub().fetch(new Request('https://do/admin?enabled=' + on, { method: 'POST' }));
    }
    return json(404, { error: 'not found' });
  },
};

// One global instance fans every published message out to all viewer sockets (WebSocket Hibernation API).
export class LiveFeed {
  constructor(state, env) {
    this.state = state; this.env = env;
    this.hello = null; this.recent = []; // last map snapshot + the frames published after it, for viewers who join mid-match
    this.connects = new Map(); // hashed IP -> recent connect times (ms)
    this.pubTimes = []; this.enabled = null; this.lastPublish = 0;
  }
  async isEnabled() { if (this.enabled == null) { const v = await this.state.storage.get('enabled'); this.enabled = v !== false; } return this.enabled; }
  viewers() { return this.state.getWebSockets().length; }
  rateOk(h, now) {
    const win = 60000, lim = cfg(this.env, 'CONNECTS_PER_MIN_PER_IP');
    const list = (this.connects.get(h) || []).filter((t) => now - t < win);
    if (list.length >= lim) { this.connects.set(h, list); return false; }
    list.push(now); this.connects.set(h, list);
    if (this.connects.size > 20000) for (const [k, v] of this.connects) if (!v.length || now - v[v.length - 1] > win) this.connects.delete(k);
    return true;
  }
  joinMessage() {
    if (!this.hello) return null;
    const max = cfg(this.env, 'MAX_OUT_BYTES');
    let frames = this.hello.frames.concat(this.recent).slice(-cfg(this.env, 'HELLO_FRAMES'));
    for (;;) { const s = JSON.stringify({ type: 'hello', meta: this.hello.meta, map: this.hello.map, frames }); if (enc.encode(s).byteLength <= max || frames.length <= 1) return enc.encode(s).byteLength <= max ? s : null; frames = frames.slice(Math.ceil(frames.length / 2)); }
  }
  broadcast(s) {
    const bytes = enc.encode(s).byteLength; if (bytes > cfg(this.env, 'MAX_OUT_BYTES')) { metric(this.env, 'broadcast_dropped', 'size', bytes); return 0; }
    let n = 0; for (const ws of this.state.getWebSockets()) { try { ws.send(s); n++; } catch (e) { try { ws.close(1011, 'send failed'); } catch (e2) { /* gone */ } } }
    metric(this.env, 'broadcast', '', bytes * n, n); return n;
  }
  async fetch(req) {
    const url = new URL(req.url), now = Date.now();
    if (url.pathname === '/status') return json(200, { enabled: await this.isEnabled(), live: !!this.hello && now - this.lastPublish < 120000 });
    if (url.pathname === '/admin') {
      this.enabled = url.searchParams.get('enabled') === '1'; await this.state.storage.put('enabled', this.enabled);
      if (!this.enabled) { for (const ws of this.state.getWebSockets()) { try { ws.close(4001, 'feed off'); } catch (e) { /* gone */ } } this.hello = null; this.recent = []; }
      metric(this.env, 'kill_switch', this.enabled ? 'on' : 'off'); return json(200, { enabled: this.enabled });
    }
    if (url.pathname === '/ws') {
      const h = req.headers.get('x-ip-hash') || 'unknown';
      if (!(await this.isEnabled())) { metric(this.env, 'connect_rejected', 'killswitch', 0, 0, h); return json(503, { error: 'feed off' }); }
      if (!this.rateOk(h, now)) { metric(this.env, 'connect_rejected', 'rate', 0, 0, h); return json(429, { error: 'slow down' }, { 'retry-after': '60' }); }
      if (this.viewers() >= cfg(this.env, 'MAX_VIEWERS')) { metric(this.env, 'connect_rejected', 'cap', 0, 0, h); return json(503, { error: 'full' }, { 'retry-after': '30' }); }
      const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      const j = this.joinMessage(); if (j) server.send(j);
      metric(this.env, 'connect_ok', '', 0, this.viewers(), h);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/publish') {
      if (!(await this.isEnabled())) { metric(this.env, 'publish_rejected', 'killswitch'); return json(503, { error: 'feed off' }); }
      this.pubTimes = this.pubTimes.filter((t) => now - t < 60000);
      if (this.pubTimes.length >= cfg(this.env, 'PUBLISH_PER_MIN')) { metric(this.env, 'publish_rejected', 'rate'); return json(429, { error: 'slow down' }, { 'retry-after': '5' }); }
      this.pubTimes.push(now);
      const text = await req.text(); const m = JSON.parse(text); this.lastPublish = now;
      let sent = 0;
      if (m.type === 'hello') {
        const resync = m.resync === true; delete m.resync;
        this.hello = { meta: m.meta, map: m.map, frames: m.frames }; this.recent = [];
        const j = this.joinMessage(); if (!resync && j) sent = this.broadcast(j);
      } else if (m.type === 'frame') {
        if (this.hello) { this.recent.push(m.frame); if (this.recent.length > cfg(this.env, 'HELLO_FRAMES')) this.recent.shift(); }
        sent = this.broadcast(text);
      } else sent = this.broadcast(text);
      metric(this.env, 'publish_ok', m.type, enc.encode(text).byteLength, this.viewers());
      return json(200, { ok: true, viewers: sent });
    }
    return json(404, { error: 'not found' });
  }
  // Viewers are read-only: any message at all closes that socket (policy violation).
  webSocketMessage(ws) { metric(this.env, 'client_msg_closed'); try { ws.close(1008, 'read-only feed'); } catch (e) { /* gone */ } }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch (e) { /* already closed */ } }
  webSocketError(ws) { try { ws.close(1011, 'error'); } catch (e) { /* gone */ } }
}
