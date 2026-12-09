'use strict';
// Public live feed publisher (desktop side, OUTBOUND ONLY).
//   local engine spectator socket (read-only) ──▶ tools/live-allowlist.js (rebuild every field) ──▶ HTTPS POST <RELAY_URL>/publish
// It opens no port and accepts no connections. It never sends anything to the engine socket.
//
// Environment (read once at start; nothing is read from files or argv):
//   RELAY_URL            https://<worker>.workers.dev        (required; https only)
//   RELAY_PUBLISH_TOKEN  the publish token                    (required; >= 32 chars; from the process environment / OS secret store ONLY)
//   ENGINE_WS            local spectator socket, default ws://127.0.0.1:8090/ws (the viewer container's read-only proxy)
//   FEED_DENY_WORDS      REQUIRED comma list of private words (names, host names) that must never be published; kept out of the public repo.
//                        The publisher refuses to start without it. Spelled-out variants ("j.a.m.e.s") and host-name shapes are caught as well.
//   RESYNC_MS            how often a fresh map snapshot is sent for late joiners (default 60000, no broadcast)
// ADMIN_TOKEN (the relay kill-switch secret) must NOT be present: it never lives on the desktop, and the publisher refuses to start if it is.
// Stop: Ctrl+C, or SIGTERM (docker stop / Stop-ScheduledTask / kill). It exits 0 after the in-flight request.
const A = require('./live-allowlist');

const LOCAL_HOSTS = new Set(['127.0.0.1', '::1', '[::1]', 'localhost', 'engine', 'viewer']);
function config(env) {
  const errors = [];
  const relay = String(env.RELAY_URL || '').replace(/\/+$/, '');
  let ru = null; try { ru = new URL(relay); } catch (e) { /* below */ }
  const insecureOk = env.RELAY_ALLOW_INSECURE_LOCAL === '1' && ru && (ru.hostname === '127.0.0.1' || ru.hostname === 'localhost'); // tests only
  if (!ru || (ru.protocol !== 'https:' && !insecureOk) || ru.username || ru.password || ru.search || ru.hash) errors.push('RELAY_URL must be an https:// URL with no credentials or query');
  const token = String(env.RELAY_PUBLISH_TOKEN || '');
  if (token.length < 32 || !/^[A-Za-z0-9._~+\/=-]+$/.test(token)) errors.push('RELAY_PUBLISH_TOKEN must be set in the environment (32+ URL-safe characters)');
  const engine = String(env.ENGINE_WS || 'ws://127.0.0.1:8090/ws');
  let eu = null; try { eu = new URL(engine); } catch (e) { /* below */ }
  if (!eu || eu.protocol !== 'ws:' || !LOCAL_HOSTS.has(eu.hostname)) errors.push('ENGINE_WS must be a local ws:// address (127.0.0.1, localhost, engine or viewer)');
  const deny = String(env.FEED_DENY_WORDS || '');
  if (deny.split(',').filter((w) => w.trim().length >= 3).length < 1) errors.push('FEED_DENY_WORDS is required (comma list of private words, 3+ letters each)');
  if (env.ADMIN_TOKEN) errors.push('ADMIN_TOKEN must not be set in the publisher environment (it lives only in the owner\'s password manager / phone shortcut)');
  return { errors, publishUrl: ru ? ru.origin + ru.pathname.replace(/\/+$/, '') + '/publish' : null, token, engine, resyncMs: Math.max(10000, +env.RESYNC_MS || 60000), maxBytes: Math.max(10000, +env.RELAY_MAX_BYTES || 500000), maxFrameBytes: Math.max(10000, +env.RELAY_MAX_FRAME_BYTES || 131072), helloFrames: 2, deny };
}

function createPublisher(env, deps = {}) {
  const cfg = config(env);
  if (cfg.errors.length) { const e = new Error(cfg.errors.join('; ')); e.code = 'CONFIG'; throw e; }
  const token = cfg.token; // kept in this closure only; never logged, never written anywhere
  const WS = deps.WebSocket || globalThis.WebSocket, fetchFn = deps.fetch || globalThis.fetch, log = deps.log || ((...a) => console.log(new Date().toISOString(), '[live-publisher]', ...a));
  const timers = deps.timers || { setTimeout, clearTimeout, setInterval, clearInterval };
  A.setExtraDeny(cfg.deny);
  const ctx = { helloFrames: cfg.helloFrames }; // allowlist context (map size of the current match)
  const mirror = { hello: null, frames: [] }; // last public hello + frames since, for resync snapshots
  let sock = null, stopping = false, engineBackoff = 1000, relayPauseUntil = 0, sending = null, resyncTimer = null, reconnectTimer = null, pumpTimer = null;
  const queue = []; const MAXQ = 60;
  const stats = { engineMsgs: 0, published: 0, dropped: 0, denied: 0, relayErrors: 0 };

  function fit(hello) { // keep a hello under the size cap by sending fewer recent frames
    let h = hello, s = A.serialise(h);
    while (Buffer.byteLength(s) > cfg.maxBytes && h.frames.length > 1) { h = { ...h, frames: h.frames.slice(Math.ceil(h.frames.length / 2)) }; s = A.serialise(h); }
    if (Buffer.byteLength(s) > cfg.maxBytes) throw Object.assign(new Error('hello too large'), { code: 'SIZE' });
    return s;
  }
  function enqueue(pub, resync = false) {
    let body;
    try { body = pub.type === 'hello' ? fit(resync ? { ...pub, resync: true } : pub) : A.serialise(pub); }
    catch (e) { if (e.code === 'DENY') stats.denied++; else stats.dropped++; log('dropped one ' + pub.type + ' message (' + (e.code || 'error') + ')'); return; }
    if (Buffer.byteLength(body) > (pub.type === 'hello' ? cfg.maxBytes : cfg.maxFrameBytes)) { stats.dropped++; log('dropped one oversize ' + pub.type + ' message'); return; }
    if (pub.type === 'hello' && !resync) queue.length = 0; // a new map supersedes everything queued before it
    queue.push({ type: pub.type, body, resync });
    if (queue.length > MAXQ) { queue.length = 0; stats.dropped += MAXQ; snapshot(); } // fell behind: one fresh snapshot instead
    pump();
  }
  function snapshot() { if (mirror.hello && !queue.some((q) => q.resync)) enqueue({ ...mirror.hello, frames: mirror.frames.slice(-cfg.helloFrames) }, true); }
  function later(wait) { if (pumpTimer || stopping) return; pumpTimer = timers.setTimeout(() => { pumpTimer = null; pump(); }, wait); } // ONE pending timer however often pump() is called during a pause
  async function pump() {
    if (sending || stopping && !queue.length) return;
    while (queue.length && !sending) {
      const wait = relayPauseUntil - Date.now();
      if (wait > 0) { later(wait); return; }
      const item = queue[0];
      sending = (async () => {
        const c = new AbortController(), t = timers.setTimeout(() => c.abort(), 10000);
        try {
          const r = await fetchFn(cfg.publishUrl, { method: 'POST', redirect: 'error', signal: c.signal, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: item.body });
          if (r.status === 200) { queue.shift(); stats.published++; let need = false; try { need = !!(r.json && (await r.json()).needHello); } catch (e) { /* no body: fine */ } if (need) snapshot(); return; } // relay lost its map (restart, kill switch): send a fresh one now
          stats.relayErrors++;
          if (r.status === 413 || r.status === 422 || r.status === 415) { queue.shift(); log('relay rejected one ' + item.type + ' message (' + r.status + ')'); return; }
          if (r.status === 401 || r.status === 403) { relayPauseUntil = Date.now() + 300000; log('relay refused the publish credential (' + r.status + '); pausing 5 min'); return; }
          if (r.status === 503) { queue.length = 0; relayPauseUntil = Date.now() + 60000; log('relay feed is off (kill switch); pausing 60 s'); return; }
          const ra = +((r.headers && r.headers.get && r.headers.get('retry-after')) || 0);
          relayPauseUntil = Date.now() + (ra > 0 ? ra * 1000 : 5000); log('relay busy (' + r.status + '); retrying');
        } catch (e) { stats.relayErrors++; relayPauseUntil = Date.now() + 5000; log('relay unreachable (' + (e.name || 'error') + '); retrying in 5 s'); }
        finally { timers.clearTimeout(t); }
      })();
      await sending; sending = null;
      if (stopping) break;
    }
  }
  function onEngine(text) {
    stats.engineMsgs++;
    let msg; try { msg = JSON.parse(text); } catch (e) { return; }
    let pub; try { pub = A.toPublic(msg, ctx); } catch (e) { stats.dropped++; log('dropped one ' + String(msg && msg.type).slice(0, 12) + ' message (' + e.message + ')'); return; }
    if (!pub) return; // compute, show and anything unknown are never published
    if (pub.type === 'hello') { mirror.hello = pub; mirror.frames = pub.frames.slice(); engineBackoff = 1000; }
    else if (pub.type === 'frame' && mirror.hello) { mirror.frames.push(pub.frame); if (mirror.frames.length > cfg.helloFrames) mirror.frames.shift(); }
    else if (pub.type === 'end' && mirror.hello) mirror.hello = { ...mirror.hello, meta: pub.meta };
    enqueue(pub);
  }
  function connect() {
    if (stopping) return;
    let ws;
    try { ws = new WS(cfg.engine, { headers: { 'x-cw-spectator': '1' } }); } catch (e) { ws = new WS(cfg.engine); }
    sock = ws;
    ws.onopen = () => log('connected to the local engine feed');
    ws.onmessage = (m) => { if (typeof m.data === 'string' && m.data.length < 8e6) onEngine(m.data); };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => {
      if (sock !== ws) return; sock = null; if (stopping) return;
      const wait = Math.round(engineBackoff * (0.8 + Math.random() * 0.4)); engineBackoff = Math.min(30000, engineBackoff * 2);
      log('engine feed closed; reconnecting in ' + Math.round(wait / 1000) + ' s'); reconnectTimer = timers.setTimeout(connect, wait);
    };
  }
  function start() {
    log('publishing game state only to ' + new URL(cfg.publishUrl).host);
    connect();
    resyncTimer = timers.setInterval(() => { if (!queue.length) snapshot(); }, cfg.resyncMs);
    return api;
  }
  async function stop() {
    if (stopping) return; stopping = true;
    timers.clearInterval(resyncTimer); timers.clearTimeout(reconnectTimer); timers.clearTimeout(pumpTimer); pumpTimer = null;
    if (sock) { const s = sock; sock = null; try { s.close(); } catch (e) { /* ignore */ } }
    if (sending) await Promise.race([sending, new Promise((r) => timers.setTimeout(r, 3000))]);
    queue.length = 0; log('stopped (' + JSON.stringify(stats) + ')');
  }
  const api = { start, stop, stats, _queue: queue, _onEngine: onEngine, _timers: () => ({ pump: !!pumpTimer }) };
  return api;
}

function main() {
  let p;
  try { p = createPublisher(process.env); } catch (e) { console.error('[live-publisher] ' + e.message); process.exit(2); }
  delete process.env.RELAY_PUBLISH_TOKEN; // not inherited by anything this process might spawn, not visible in later env dumps
  p.start();
  let n = 0; const quit = async () => { if (n++) process.exit(1); await p.stop(); process.exit(0); };
  process.on('SIGINT', quit); process.on('SIGTERM', quit);
}
module.exports = { createPublisher, config };
if (require.main === module) main();
