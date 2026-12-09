'use strict';
// Live publisher + allowlist: game state only, rebuilt field by field; outbound only; token from env only; reconnect/backoff; clean stop.
// The last test runs the whole chain locally: a fake engine socket -> tools/live-publisher.js -> HTTP -> relay/worker.js (mocked
// Durable Object) -> a viewer socket. No network beyond 127.0.0.1, no Cloudflare account.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), http = require('http');
const A = require('../tools/live-allowlist');
const { createPublisher, config } = require('../tools/live-publisher');
const WSsrv = require('../shared/ws');
const ROOT = path.join(__dirname, '..');
const TOKEN = 'T'.repeat(48);
const rep = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/matches/rec-us40-seed4.json'), 'utf8'));
const helloOf = (r, extra = {}) => ({ type: 'hello', meta: { ...r.meta, matchId: 'm1-4' }, map: r.map, frames: r.frames.slice(0, 3), ...extra });

test('allowlist rebuilds every replay without losing what the viewer draws', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'docs/matches')).filter((x) => x.endsWith('.json') && x !== 'index.json')) {
    const r = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/matches', f), 'utf8')), ctx = {};
    const h = A.toPublic({ type: 'hello', meta: r.meta, map: r.map, frames: [] }, ctx); A.serialise(h);
    for (const k of ['W', 'H', 'terrain', 'region', 'regionNames', 'homeRegions', 'wheel']) assert.deepEqual(h.map[k], r.map[k], f + ' map.' + k);
    for (const fr of r.frames) { const p = A.toPublic({ type: 'frame', frame: fr }, ctx); A.serialise(p); for (const k of Object.keys(fr)) assert.deepEqual(p.frame[k], fr[k], f + ' frame.' + k); } // deepEqual ignores key order
  }
});
test('allowlist drops everything that is not game state', () => {
  const evil = helloOf(rep);
  evil.meta = { ...evil.meta, host: 'desktop-abc123', logFile: 'C:\\Games\\x.log', prompt: 'You are a commander', show: { online: {} }, red: 'box.tail1234.ts.net', blue: '100.101.102.103' };
  evil.map = { ...evil.map, path: '/home/someone/data', regionNames: ['WA', 'http://x.example', '10.0.0.5'], dcs: [{ name: 'Quincy WA', t: 1, home: 'red', secret: 'abc' }] };
  evil.frames = [{ ...rep.frames[1], debug: { token: 'x' }, log: ['RED army seizes Reno NV', 'engine listening on 100.64.1.2:8080', 'read /workspace/data/replays'], events: [{ k: 'hack', from: 1, dc: 2, side: 'red', ok: true, bots: 3, prompt: 'x' }, { k: 'llm', text: 'system prompt' }] }];
  const p = A.toPublic(evil, {}), s = A.serialise(p);
  for (const bad of ['desktop-', 'prompt', 'tail1234', '100.101', '/home/', 'http://', '10.0.0.5', 'secret', 'debug', 'llm', '100.64', '/workspace']) assert.ok(!s.includes(bad), 'leaked ' + bad);
  assert.equal(p.meta.red, 'Red'); assert.equal(p.meta.blue, 'Blue');
  assert.deepEqual(p.frames[0].log, ['RED army seizes Reno NV']);
  assert.deepEqual(p.frames[0].events, [{ k: 'hack', side: 'red', from: 1, dc: 2, bots: 3, ok: true }]);
  assert.deepEqual(Object.keys(p).sort(), ['frames', 'map', 'meta', 'type']);
  assert.equal(A.toPublic({ type: 'compute', compute: { red: { cpu: 5, model: 'm' } } }), null, 'machine telemetry is never published');
  assert.equal(A.toPublic({ type: 'show', show: { online: {} } }), null);
});
test('the last-chance guard refuses a message that still contains a deny pattern, and extra private words come from env', () => {
  assert.throws(() => A.serialise({ type: 'frame', frame: { note: 'see 100.100.1.1' } }), { code: 'DENY' });
  A.setExtraDeny('Zebulon,Quixote');
  assert.throws(() => A.serialise({ type: 'end', meta: { red: 'zebulon' } }), { code: 'DENY' });
  const p = A.toPublic({ type: 'end', meta: { red: 'Quixote', blue: 'Blue' } }); assert.equal(p.meta.red, 'Red');
  A.setExtraDeny('');
});
test('config: https relay only, token from env (32+ chars), local engine only', () => {
  assert.ok(config({}).errors.length >= 2);
  assert.ok(config({ RELAY_URL: 'http://relay.example', RELAY_PUBLISH_TOKEN: TOKEN }).errors.some((e) => /https/.test(e)));
  assert.ok(config({ RELAY_URL: 'https://u:p@relay.example', RELAY_PUBLISH_TOKEN: TOKEN }).errors.length);
  assert.ok(config({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: 'short' }).errors.some((e) => /TOKEN/.test(e)));
  assert.ok(config({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, ENGINE_WS: 'ws://203.0.113.9:8080/ws' }).errors.some((e) => /ENGINE_WS/.test(e)));
  const ok = config({ RELAY_URL: 'https://relay.example/', RELAY_PUBLISH_TOKEN: TOKEN });
  assert.deepEqual(ok.errors, []); assert.equal(ok.publishUrl, 'https://relay.example/publish'); assert.equal(ok.engine, 'ws://127.0.0.1:8090/ws');
});
test('publisher source never logs, writes or argv-reads the token', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools/live-publisher.js'), 'utf8');
  assert.ok(!/writeFile|appendFile|createWriteStream/.test(src), 'no file writes');
  assert.ok(!/process\.argv/.test(src), 'no argv secrets');
  assert.ok(!/log\([^)]*token/i.test(src), 'token never logged');
  assert.ok(/delete process\.env\.RELAY_PUBLISH_TOKEN/.test(src));
});

// ---- fakes for the unit tests ----
class FakeEngineWS { constructor(url) { this.url = url; FakeEngineWS.last = this; FakeEngineWS.count = (FakeEngineWS.count || 0) + 1; this.sent = []; } send(x) { this.sent.push(x); } close() { this.closed = true; if (this.onclose) this.onclose(); } emit(o) { this.onmessage({ data: JSON.stringify(o) }); } }
const quiet = () => {};
const tick = () => new Promise((r) => setTimeout(r, 15));
function fakeFetch(statuses) { const calls = []; const f = async (url, init) => { calls.push({ url, init }); const s = statuses.length ? statuses.shift() : 200; return { status: s, headers: { get: () => null } }; }; f.calls = calls; return f; }

test('publisher: posts allowlisted messages with the bearer token, never sends to the engine, skips compute/show', async () => {
  const f = fakeFetch([]);
  const p = createPublisher({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN }, { WebSocket: FakeEngineWS, fetch: f, log: quiet }).start();
  const e = FakeEngineWS.last;
  e.emit(helloOf(rep)); e.emit({ type: 'compute', compute: { red: { cpu: 1 } } }); e.emit({ type: 'show', show: {} }); e.emit({ type: 'frame', frame: rep.frames[3] }); e.emit({ type: 'end', meta: rep.meta });
  await tick(); await tick();
  assert.deepEqual(f.calls.map((c) => JSON.parse(c.init.body).type), ['hello', 'frame', 'end']);
  for (const c of f.calls) {
    assert.equal(c.url, 'https://relay.example/publish'); assert.equal(c.init.method, 'POST'); assert.equal(c.init.redirect, 'error');
    assert.equal(c.init.headers.authorization, 'Bearer ' + TOKEN); assert.ok(!c.init.body.includes(TOKEN), 'token only in the header');
  }
  assert.deepEqual(e.sent, [], 'nothing is ever sent upstream to the engine');
  await p.stop();
});
test('publisher: backs off on 429/503/401, drops 422, reconnects to the engine with backoff, stops cleanly', async () => {
  const f = fakeFetch([422, 429, 200]);
  const p = createPublisher({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN }, { WebSocket: FakeEngineWS, fetch: f, log: quiet }).start();
  const e = FakeEngineWS.last, before = FakeEngineWS.count;
  e.emit(helloOf(rep)); e.emit({ type: 'frame', frame: rep.frames[3] });
  await tick();
  assert.equal(f.calls.length, 2, 'hello rejected (dropped), frame hit 429 and is waiting');
  assert.equal(p._queue.length, 1);
  e.close(); await new Promise((r) => setTimeout(r, 1400));
  assert.ok(FakeEngineWS.count > before, 'reconnected after the engine socket closed');
  await p.stop();
  assert.equal(p._queue.length, 0);
  const n = FakeEngineWS.count; await new Promise((r) => setTimeout(r, 50)); assert.equal(FakeEngineWS.count, n, 'no reconnect after stop');
});

test('end to end on localhost: engine socket -> publisher -> worker relay -> viewer socket', async () => {
  // Workers runtime mocks
  class FakeWS { constructor() { this.sent = []; this.closed = null; } send(s) { this.sent.push(s); } close(code) { this.closed = { code }; } }
  globalThis.WebSocketPair = class { constructor() { this[0] = new FakeWS(); this[1] = new FakeWS(); } };
  const RealResponse = globalThis.Response;
  globalThis.Response = class extends RealResponse { constructor(b, i = {}) { if (i.status === 101) { super(null, { status: 200 }); this._s = 101; this.webSocket = i.webSocket; } else super(b, i); } get status() { return this._s || super.status; } };
  const W = await import('../relay/worker.js');
  const sockets = [], store = new Map();
  const env = { FEED_ENABLED: 'true', RELAY_PUBLISH_TOKEN: TOKEN, IP_HASH_SALT: 's' };
  const dobj = new W.LiveFeed({ acceptWebSocket: (w) => sockets.push(w), getWebSockets: () => sockets.filter((s) => !s.closed), storage: { get: async (k) => store.get(k), put: async (k, v) => store.set(k, v) } }, env);
  env.LIVE_FEED = { idFromName: (n) => n, get: () => ({ fetch: (r) => dobj.fetch(r) }) };
  const relay = http.createServer(async (req, res) => { // adapts Node HTTP to the Worker's fetch handler
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await W.default.fetch(new Request('https://relay.local' + req.url, { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }), env);
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(await r.text());
  });
  const clients = new Set();
  const engine = http.createServer((q, s) => { s.writeHead(404); s.end(); });
  engine.on('upgrade', (req, socket) => { const c = WSsrv.accept(req, socket); if (c) clients.add(c); });
  await new Promise((r) => relay.listen(0, '127.0.0.1', r)); await new Promise((r) => engine.listen(0, '127.0.0.1', r));
  const p = createPublisher({ RELAY_URL: 'http://127.0.0.1:' + relay.address().port, RELAY_ALLOW_INSECURE_LOCAL: '1', RELAY_PUBLISH_TOKEN: TOKEN, ENGINE_WS: 'ws://127.0.0.1:' + engine.address().port + '/ws' }, { log: quiet }).start();
  try {
    for (let i = 0; i < 100 && !clients.size; i++) await tick();
    assert.equal(clients.size, 1, 'publisher connected to the engine socket');
    const send = (o) => { for (const c of clients) c.send(JSON.stringify(o)); };
    send(helloOf(rep, { secretField: 'x' }));
    for (let i = 0; i < 100 && !dobj.hello; i++) await tick();
    assert.ok(dobj.hello, 'relay cached the map');
    const v = await W.default.fetch(new Request('https://relay.local/live', { headers: { upgrade: 'websocket', origin: 'https://goddrivenbullet.github.io', 'cf-connecting-ip': '203.0.113.1' } }), env);
    assert.equal(v.status, 101);
    send({ type: 'compute', compute: { red: { cpu: 99 } } }); send({ type: 'frame', frame: rep.frames[4] }); send({ type: 'end', meta: rep.meta });
    const viewer = sockets[0];
    for (let i = 0; i < 100 && viewer.sent.length < 3; i++) await tick();
    const got = viewer.sent.map((s) => JSON.parse(s));
    assert.deepEqual(got.map((m) => m.type), ['hello', 'frame', 'end']);
    assert.equal(got[0].map.W, rep.map.W); assert.equal(got[1].frame.turn, rep.frames[4].turn);
    assert.ok(!viewer.sent.join('').includes('secretField') && !viewer.sent.join('').includes('cpu'));
  } finally {
    await p.stop(); for (const c of clients) c.close(); relay.close(); engine.close(); globalThis.Response = RealResponse;
  }
});
