// Cyber War World — public LIVE feed relay (Cloudflare Worker + one Durable Object doing WebSocket fan-out).
//
//   desktop publisher ──HTTPS POST /publish (Bearer publish token)──▶ Worker ──▶ LiveFeed DO ──WebSocket──▶ GitHub Pages viewers
//
// The desktop only ever makes OUTBOUND requests; nothing here can reach it. Viewers are read-only: any frame a viewer sends closes
// its socket. Secrets (RELAY_PUBLISH_TOKEN, ADMIN_TOKEN, IP_HASH_SALT, FEED_DENY_WORDS) are Worker secrets set with "wrangler secret put" and are
// never in wrangler.toml or this repo. Full viewer IPs are never stored or logged: limits and analytics use a salted, truncated hash.
//
// A published message is PARSED first (every \uXXXX escape is decoded by JSON.parse), every key and string of the decoded value is checked
// (NFKC + deny list + size/depth limits), the message is REBUILT with the same allowlist code the publisher uses (tools/live-allowlist.js),
// the rebuilt value is checked again, and only JSON.stringify(rebuilt) is ever broadcast. The raw request text is never forwarded.

import allow from '../tools/live-allowlist.js';

const DEFAULTS = {
  ALLOWED_ORIGIN: 'https://goddrivenbullet.github.io',
  MAX_VIEWERS: 500, // concurrent viewer sockets
  CONNECTS_PER_MIN_PER_IP: 12, // new viewer sockets per hashed IP per minute (inside the Durable Object)
  MAX_PUBLISH_BYTES: 524288, // one published hello (map + recent frames)
  MAX_FRAME_BYTES: 131072, // one published frame / end message
  MAX_OUT_BYTES: 524288, // one message sent to a viewer
  PUBLISH_PER_MIN: 240, // publisher messages per minute (a turn is ~1.8 s; build turns can be faster)
  HELLO_FRAMES: 30, // recent frames a newly joined viewer gets with the map
  STATUS_TTL_MS: 5000, // /status is answered from the edge; the Durable Object is asked at most this often per isolate
};
const TYPES = new Set(['hello', 'frame', 'end']);
const TOP_KEYS = { hello: ['type', 'meta', 'map', 'frames', 'resync'], frame: ['type', 'frame'], end: ['type', 'meta'] };

const cfg = (env, k) => { const v = env && env[k]; if (k === 'ALLOWED_ORIGIN') return typeof v === 'string' && v ? v : DEFAULTS[k]; const n = Number(v); return Number.isFinite(n) && n > 0 ? n : DEFAULTS[k]; };
const feedOn = (env) => String(env.FEED_ENABLED || '').toLowerCase() === 'true';
const json = (code, obj, extra = {}) => new Response(JSON.stringify(obj), { status: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });
const enc = new TextEncoder();
const byteLen = (s) => enc.encode(s).byteLength;

// Fail closed: the relay answers 503 to everything until its secrets are present and sane.
let denyKey = null;
export function configError(env) {
  const pub = env && env.RELAY_PUBLISH_TOKEN, adm = env && env.ADMIN_TOKEN, salt = env && env.IP_HASH_SALT;
  if (typeof pub !== 'string' || pub.length < 32) return 'publish token missing or shorter than 32 characters';
  if (typeof salt !== 'string' || salt.length < 16) return 'IP_HASH_SALT missing or shorter than 16 characters';
  if (adm != null && adm !== '') { if (typeof adm !== 'string' || adm.length < 32) return 'ADMIN_TOKEN shorter than 32 characters'; if (adm === pub) return 'ADMIN_TOKEN must differ from RELAY_PUBLISH_TOKEN'; }
  if (typeof env.FEED_DENY_WORDS !== 'string' || String(env.FEED_DENY_WORDS).split(',').filter((w) => w.trim().length >= 3).length < 1) return 'FEED_DENY_WORDS missing';
  if (denyKey !== env.FEED_DENY_WORDS) { allow.setExtraDeny(env.FEED_DENY_WORDS); denyKey = env.FEED_DENY_WORDS; }
  return null;
}

// Constant-time secret check: both sides are hashed to 32 bytes first, so neither the content nor the length leaks through timing.
export async function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  if (typeof crypto.subtle.timingSafeEqual === 'function') return crypto.subtle.timingSafeEqual(u, v); // Workers runtime
  let d = 0; for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i]; return d === 0;
}
const bearer = (req) => { const h = req.headers.get('authorization') || ''; const m = /^Bearer ([A-Za-z0-9._~+\/=-]{32,512})$/.exec(h); return m ? m[1] : ''; };

// IPv4 stays as is; IPv6 (and IPv4-mapped IPv6) is reduced to its /64 so one household cannot rotate through its whole prefix.
export function ipKey(ip) {
  let s = String(ip || 'unknown').trim().toLowerCase().replace(/%.*$/, '');
  if (!s.includes(':')) return s || 'unknown';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s); if (mapped) return mapped[1];
  const parts = s.split('::'); if (parts.length > 2) return 'unknown';
  const head = parts[0] ? parts[0].split(':') : [], tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  if (parts.length === 1 && head.length !== 8) return 'unknown';
  const fill = parts.length === 2 ? 8 - head.length - tail.length : 0; if (fill < 0) return 'unknown';
  const g = [...head, ...Array(fill).fill('0'), ...tail];
  if (g.length !== 8 || g.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return 'unknown';
  return g.slice(0, 4).map((x) => x.padStart(4, '0')).join(':') + '::/64';
}
export async function ipHash(ip, env) { // salted SHA-256 of the (v6: /64) address, first 16 hex chars; the raw IP never leaves this function
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(env.IP_HASH_SALT) + '|' + ipKey(ip))));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
// Workers Analytics Engine (optional binding FEED_ANALYTICS). blobs: [event, detail]; doubles: [count, bytes, viewers]; index: hashed IP or event.
function metric(env, event, detail = '', bytes = 0, viewers = 0, index = '') {
  try { if (env && env.FEED_ANALYTICS) env.FEED_ANALYTICS.writeDataPoint({ blobs: [event, String(detail).slice(0, 64)], doubles: [1, bytes, viewers], indexes: [String(index || event).slice(0, 32)] }); } catch (e) { /* analytics must never break the feed */ }
}
// Workers Rate Limiting binding, evaluated at the edge BEFORE a Durable Object is woken. Unbound (local tests) = no edge limit.
async function edgeAllowed(env, binding, key) {
  const b = env && env[binding]; if (!b || typeof b.limit !== 'function') return true;
  try { const r = await b.limit({ key: String(key).slice(0, 64) }); return !!(r && r.success); } catch (e) { return true; }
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
// Parse, scan the decoded value, rebuild from the allowlist, scan the rebuilt value. Returns { text } (what may be fanned out) or { error, status }.
export function vetPublished(raw, env) {
  let m; try { m = JSON.parse(raw); } catch (e) { return { error: 'bad json', status: 422 }; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || !TYPES.has(m.type)) return { error: 'bad type', status: 422 };
  for (const k of Object.keys(m)) if (!TOP_KEYS[m.type].includes(k)) return { error: 'unexpected field', status: 422 };
  const bad = allow.scanTree(m); if (bad) return { error: 'rejected: ' + bad, status: 422 };
  let out;
  try { out = allow.toPublic(m, { helloFrames: cfg(env, 'HELLO_FRAMES') }); } catch (e) { return { error: 'bad message', status: 422 }; }
  if (!out) return { error: 'bad type', status: 422 };
  if (m.type === 'hello' && m.resync === true) out.resync = true;
  let text; try { text = allow.serialise(out); } catch (e) { return { error: 'rejected after rebuild', status: 422 }; }
  const max = m.type === 'hello' ? cfg(env, 'MAX_PUBLISH_BYTES') : cfg(env, 'MAX_FRAME_BYTES');
  if (byteLen(text) > max) return { error: 'too large', status: 413 };
  return { text, type: m.type };
}

let statusCache = { at: 0, v: null };
export function _resetEdgeCache() { statusCache = { at: 0, v: null }; denyKey = null; }

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('origin'), allowed = cfg(env, 'ALLOWED_ORIGIN');
    const cors = { 'access-control-allow-origin': allowed, vary: 'Origin' };
    const stub = () => env.LIVE_FEED.get(env.LIVE_FEED.idFromName('global'));
    const bad = configError(env);
    if (bad) { metric(env, 'misconfigured', bad.slice(0, 40)); return json(503, { error: 'unavailable' }); } // never echo which secret is wrong
    if (url.pathname === '/live') { // viewer WebSocket
      if (req.method !== 'GET' || (req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json(426, { error: 'websocket only' });
      if (origin !== allowed) { metric(env, 'connect_rejected', 'origin'); return json(403, { error: 'origin not allowed' }); }
      if (!feedOn(env)) { metric(env, 'connect_rejected', 'disabled'); return json(503, { error: 'feed off' }); }
      if (url.search) return json(400, { error: 'no parameters' });
      const h = await ipHash(req.headers.get('cf-connecting-ip'), env);
      if (!(await edgeAllowed(env, 'CONNECT_LIMITER', h))) { metric(env, 'connect_rejected', 'edge_rate', 0, 0, h); return json(429, { error: 'slow down' }, { 'retry-after': '60' }); }
      return stub().fetch(new Request('https://do/ws', { headers: { upgrade: 'websocket', 'x-ip-hash': h } }));
    }
    if (url.pathname === '/status') { // public, read-only, tiny, answered at the edge: lets the viewer fall back to replays without opening a socket
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' } });
      if (req.method !== 'GET') return json(405, { error: 'method' }, cors);
      if (origin && origin !== allowed) return json(403, { error: 'origin not allowed' });
      const pub = { 'cache-control': 'public, max-age=5', ...cors };
      if (!feedOn(env)) return json(200, { feed: 'off' }, pub);
      const h = await ipHash(req.headers.get('cf-connecting-ip'), env);
      if (!(await edgeAllowed(env, 'STATUS_LIMITER', h))) { metric(env, 'status_rejected', 'edge_rate', 0, 0, h); return json(429, { error: 'slow down' }, { ...cors, 'retry-after': '10' }); }
      const now = Date.now(), ttl = cfg(env, 'STATUS_TTL_MS');
      if (!statusCache.v || now - statusCache.at >= ttl) { // at most one Durable Object wake-up per isolate per TTL, however many requests arrive
        statusCache = { at: now, v: { feed: 'off' } };
        try { const s = await (await stub().fetch(new Request('https://do/status'))).json(); statusCache = { at: now, v: { feed: s.enabled && s.live ? 'on' : 'off' } }; } catch (e) { /* stays off until the TTL passes */ }
      }
      return json(200, statusCache.v, pub); // no viewer counts or other internals
    }
    if (url.pathname === '/publish') { // the desktop publisher only; never a browser
      if (req.method !== 'POST') return json(405, { error: 'method' });
      if (origin) { metric(env, 'publish_rejected', 'browser'); return json(403, { error: 'not for browsers' }); }
      // R1: the token is checked FIRST. Unauthenticated / wrong-token requests are limited per (salted) IP hash, so a flood of bad-token
      // POSTs can only exhaust that IP's own bucket. The global 'publisher' bucket is spent only by requests that proved the token.
      if (!(await safeEqual(bearer(req), String(env.RELAY_PUBLISH_TOKEN)))) {
        const h = await ipHash(req.headers.get('cf-connecting-ip'), env);
        if (!(await edgeAllowed(env, 'PUBLISH_LIMITER', 'bad:' + h))) { metric(env, 'publish_rejected', 'edge_rate_unauth', 0, 0, h); return json(429, { error: 'slow down' }, { 'retry-after': '5' }); }
        metric(env, 'publish_rejected', 'auth', 0, 0, h); return json(401, { error: 'unauthorized' });
      }
      if (!(await edgeAllowed(env, 'PUBLISH_LIMITER', 'publisher'))) { metric(env, 'publish_rejected', 'edge_rate'); return json(429, { error: 'slow down' }, { 'retry-after': '5' }); }
      if (!feedOn(env)) { metric(env, 'publish_rejected', 'disabled'); return json(503, { error: 'feed off' }); }
      if (!/^application\/json\b/i.test(req.headers.get('content-type') || '')) return json(415, { error: 'json only' });
      const text = await readLimited(req, cfg(env, 'MAX_PUBLISH_BYTES'));
      if (text == null) { metric(env, 'publish_rejected', 'size'); return json(413, { error: 'too large' }); }
      const v = vetPublished(text, env);
      if (v.error) { metric(env, 'publish_rejected', v.error.slice(0, 40)); return json(v.status, { error: v.error }); }
      return stub().fetch(new Request('https://do/publish', { method: 'POST', body: v.text, headers: { 'content-type': 'application/json' } })); // the rebuilt text, never the raw body
    }
    if (url.pathname === '/admin/feed') { // kill switch #2 (kill switch #1 is the FEED_ENABLED var). Separate secret; 404 when ADMIN_TOKEN is unset.
      if (!env.ADMIN_TOKEN) return json(404, { error: 'not found' });
      if (req.method !== 'POST' || origin) return json(405, { error: 'method' });
      const h = await ipHash(req.headers.get('cf-connecting-ip'), env);
      if (!(await edgeAllowed(env, 'STATUS_LIMITER', 'admin:' + h))) return json(429, { error: 'slow down' }, { 'retry-after': '10' });
      if (!(await safeEqual(bearer(req), String(env.ADMIN_TOKEN)))) { metric(env, 'admin_rejected', 'auth', 0, 0, h); return json(401, { error: 'unauthorized' }); }
      const on = url.searchParams.get('enabled'); if (on !== '0' && on !== '1') return json(400, { error: 'enabled=0|1' });
      statusCache = { at: 0, v: null };
      return stub().fetch(new Request('https://do/admin?enabled=' + on, { method: 'POST' }));
    }
    return json(404, { error: 'not found' });
  },
};

// One global instance fans every published message out to all viewer sockets (WebSocket Hibernation API).
export class LiveFeed {
  constructor(state, env) {
    this.state = state; this.env = env;
    this.hello = null; this.recent = []; this.cells = 0; this.joinCache = null; // last map snapshot + the frames published after it, for viewers who join mid-match
    this.connects = new Map(); // hashed IP -> recent connect times (ms); purged by alarm()
    this.pubTimes = []; this.enabled = null; this.lastPublish = 0;
  }
  async isEnabled() { if (this.enabled == null) { const v = await this.state.storage.get('enabled'); this.enabled = v !== false; } return this.enabled; }
  viewers() { return this.state.getWebSockets().length; }
  ensureAlarm() { // wake once a minute while the rate map has entries, so it cannot grow without bound
    const st = this.state.storage; if (!st || !st.setAlarm) return;
    Promise.resolve(st.getAlarm ? st.getAlarm() : null).then((a) => { if (!a) return st.setAlarm(Date.now() + 60000); }).catch(() => {});
  }
  async alarm() {
    const now = Date.now();
    for (const [k, v] of this.connects) { const keep = v.filter((t) => now - t < 60000); if (keep.length) this.connects.set(k, keep); else this.connects.delete(k); }
    if (this.connects.size && this.state.storage.setAlarm) await this.state.storage.setAlarm(now + 60000);
  }
  rateOk(h, now) {
    const win = 60000, lim = cfg(this.env, 'CONNECTS_PER_MIN_PER_IP');
    const list = (this.connects.get(h) || []).filter((t) => now - t < win);
    if (list.length >= lim) { this.connects.set(h, list); return false; }
    list.push(now); this.connects.set(h, list); this.ensureAlarm();
    if (this.connects.size > 20000) for (const [k, v] of this.connects) if (!v.length || now - v[v.length - 1] > win) this.connects.delete(k);
    return true;
  }
  joinMessage() {
    if (!this.hello) return null;
    if (this.joinCache != null) return this.joinCache || null; // rebuilt only after a new map, frame or kill-switch change
    const max = cfg(this.env, 'MAX_OUT_BYTES');
    let frames = this.hello.frames.concat(this.recent).slice(-cfg(this.env, 'HELLO_FRAMES')), out = null;
    for (;;) { const s = JSON.stringify({ type: 'hello', meta: this.hello.meta, map: this.hello.map, frames }); const n = byteLen(s); if (n <= max) { out = s; break; } if (frames.length <= 1) break; frames = frames.slice(Math.ceil(frames.length / 2)); }
    this.joinCache = out || ''; return out;
  }
  broadcast(s) {
    const bytes = byteLen(s); if (bytes > cfg(this.env, 'MAX_OUT_BYTES')) { metric(this.env, 'broadcast_dropped', 'size', bytes); return 0; }
    let n = 0; for (const ws of this.state.getWebSockets()) { try { ws.send(s); n++; } catch (e) { try { ws.close(1011, 'send failed'); } catch (e2) { /* gone */ } } }
    metric(this.env, 'broadcast', '', bytes * n, n); return n;
  }
  async fetch(req) {
    const url = new URL(req.url), now = Date.now();
    if (url.pathname === '/status') return json(200, { enabled: await this.isEnabled(), live: !!this.hello && now - this.lastPublish < 120000 });
    if (url.pathname === '/admin') {
      this.enabled = url.searchParams.get('enabled') === '1'; await this.state.storage.put('enabled', this.enabled);
      if (!this.enabled) { for (const ws of this.state.getWebSockets()) { try { ws.close(4001, 'feed off'); } catch (e) { /* gone */ } } }
      this.hello = null; this.recent = []; this.cells = 0; this.joinCache = null; // after a re-enable the next publish answers needHello and the publisher sends a fresh map at once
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
      const text = await req.text(); const m = JSON.parse(text); // already vetted and rebuilt by the Worker
      if (m.type === 'frame' && this.cells && m.frame.owner && m.frame.owner.length !== this.cells) { metric(this.env, 'publish_rejected', 'owner length'); return json(422, { error: 'frame does not match the map' }); }
      this.pubTimes.push(now); this.lastPublish = now;
      let sent = 0;
      if (m.type === 'hello') {
        const resync = m.resync === true; delete m.resync;
        const last = m.frames.length ? m.frames[m.frames.length - 1].turn : -1, sameMatch = resync && this.hello && this.hello.meta.matchId === m.meta.matchId;
        this.recent = sameMatch ? this.recent.filter((f) => f.turn > last) : []; // a resync keeps the frames newer than its own
        this.hello = { meta: m.meta, map: m.map, frames: m.frames }; this.cells = m.map.W * m.map.H; this.joinCache = null;
        const j = this.joinMessage(); if (!resync && j) sent = this.broadcast(j);
      } else if (m.type === 'frame') {
        if (this.hello) { this.recent.push(m.frame); if (this.recent.length > cfg(this.env, 'HELLO_FRAMES')) this.recent.shift(); this.joinCache = null; }
        sent = this.broadcast(text);
      } else sent = this.broadcast(text);
      metric(this.env, 'publish_ok', m.type, byteLen(text), this.viewers());
      return json(200, { ok: true, viewers: sent, needHello: !this.hello });
    }
    return json(404, { error: 'not found' });
  }
  // Viewers are read-only: any message at all closes that socket (policy violation).
  webSocketMessage(ws) { metric(this.env, 'client_msg_closed'); try { ws.close(1008, 'read-only feed'); } catch (e) { /* gone */ } }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch (e) { /* already closed */ } }
  webSocketError(ws) { try { ws.close(1011, 'error'); } catch (e) { /* gone */ } }
}
