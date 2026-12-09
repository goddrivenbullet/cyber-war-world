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
const DENY = 'Zebulon,Quixote,Samwise';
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
  evil.meta = { ...evil.meta, host: 'desktop-abc123', logFile: 'C:\\Games\\x.log', prompt: 'You are a commander', show: { online: {} }, red: 'box.tail1234.ts.net', blue: '203.0.113.9' };
  evil.map = { ...evil.map, path: '/home/someone/data', regionNames: ['WA', 'http://x.example', '10.0.0.5'], dcs: [{ name: 'Quincy WA', t: 1, home: 'red', secret: 'abc' }] };
  evil.frames = [{ ...rep.frames[1], debug: { token: 'x' }, log: ['RED army seizes Reno NV', 'engine listening on 192.168.1.2:8080', 'read /workspace/data/replays'], events: [{ k: 'hack', from: 1, dc: 2, side: 'red', ok: true, bots: 3, prompt: 'x' }, { k: 'llm', text: 'system prompt' }] }];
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
  assert.throws(() => A.serialise({ type: 'frame', frame: { note: 'see 192.168.7.7' } }), { code: 'DENY' });
  A.setExtraDeny('Zebulon,Quixote');
  assert.throws(() => A.serialise({ type: 'end', meta: { red: 'zebulon' } }), { code: 'DENY' });
  const p = A.toPublic({ type: 'end', meta: { red: 'Quixote', blue: 'Blue' } }); assert.equal(p.meta.red, 'Red');
  A.setExtraDeny('');
});
test('config: https relay only, token from env (32+ chars), local engine only', () => {
  assert.ok(config({}).errors.length >= 2);
  assert.ok(config({ RELAY_URL: 'http://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY }).errors.some((e) => /https/.test(e)));
  assert.ok(config({ RELAY_URL: 'https://u:p@relay.example', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY }).errors.length);
  assert.ok(config({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: 'short' }).errors.some((e) => /TOKEN/.test(e)));
  assert.ok(config({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, ENGINE_WS: 'ws://203.0.113.9:8080/ws' }).errors.some((e) => /ENGINE_WS/.test(e)));
  const ok = config({ RELAY_URL: 'https://relay.example/', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY });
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
  const p = createPublisher({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY }, { WebSocket: FakeEngineWS, fetch: f, log: quiet }).start();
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
  const p = createPublisher({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY }, { WebSocket: FakeEngineWS, fetch: f, log: quiet }).start();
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
  const env = { FEED_ENABLED: 'true', RELAY_PUBLISH_TOKEN: TOKEN, IP_HASH_SALT: 's'.repeat(20), FEED_DENY_WORDS: DENY };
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
  const p = createPublisher({ RELAY_URL: 'http://127.0.0.1:' + relay.address().port, RELAY_ALLOW_INSECURE_LOCAL: '1', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY, ENGINE_WS: 'ws://127.0.0.1:' + engine.address().port + '/ws' }, { log: quiet }).start();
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

// ================= review fixes: M2 (text filter), L7 (queue/timers), L5 (resync), env rules =================
const text = (v) => A.metaOf({ red: v, blue: 'Blue' }).red; // 'Red' = the value was refused and replaced by the default label
test('M2: bypasses of the old filter are refused (NFKC first, Latin allow set, domain-like, digit/dot runs, host-name shapes, private words)', () => {
  A.setExtraDeny(DENY + ',desktop-qwerty7');
  const refused = ['ＤＥＳＫＴＯＰ-ＯＤＤＰＮＱＩ', 'ｔｏｋｅｎ', 'ｅｘａｍｐｌｅ．ｃｏｍ', 'example.com', 'foo.bar.net', 'my.host', 'a.io',
    'sams-mac-mini', 'bobs-mac-mini', 'carols-macbook-pro', "Dave's MacBook", "Dave’s MacBook Pro", 'desktop-abc123', 'laptop-xyz9', 'smith-pc', 'kims-iphone',
    '192 . 168 . 84 . 2', '1 9 2 . 1 6 8 . 8 4 . 2', '100.84.1', '1.2.3', '0x64.0x54.0x01.0x02', '1684013058', '100 dot 84 dot 1 dot 2', '100．84．1．2',
    'Rеd' /* Cyrillic e */, 'Ｒｅｄ‮', 'R\u200bed', 'Z e b u l o n', 'z.e.b.u.l.o.n', 'ZEBULON', 'zebulon', 'Zebu_lon', 'desktop qwerty7', 'C:\\Users\\x', '/home/x/y', 'a@b', '<b>x</b>'];
  for (const v of refused) assert.equal(text(v), 'Red', 'should be refused: ' + JSON.stringify(v));
  for (const ok of ['Windows', 'macOS', 'Overmind', 'Reno NV', 'Washington D.C.', 'Zürich', 'Strike drone sqn mk33', 'Zebulonia', 'cost 2.58', 'Cyber 7-1']) assert.equal(text(ok), ok, 'should pass: ' + ok);
  assert.equal(text('ＲＥＤ'), 'RED', 'fullwidth letters are normalised before the allow set (and the normalised text is what is sent)');
  A.setExtraDeny(DENY);
});
test('M2: the terrain field accepts only the real terrain alphabet (. p f m d u)', () => {
  const map = (terrain) => A.toPublic({ type: 'hello', meta: {}, map: { kind: 'us', W: terrain.length, H: 1, terrain, region: [], dcs: [] }, frames: [] }, {});
  assert.ok(map('.pfmdupp'));
  for (const bad of ['pfx.', 'PFPP', 'p1pp', 'p pp', 'ｐｐｐｐ', 'pp.\u0000']) assert.throws(() => map(bad), /terrain/, JSON.stringify(bad));
  assert.ok(A.TERRAIN_RE.test('.pfmdu') && !A.TERRAIN_RE.test('x'));
});
test('M2: AI-written design names are reduced to plain alphanumerics or replaced; log lines are rebuilt from a template', () => {
  A.setExtraDeny(DENY + ',desktop-qwerty7');
  const line = (name) => 'RED engineers field ' + name + ' (drone, 0.9 t, 397.2 km/h, cost 2.58)';
  const logOf = (...ls) => A.toPublic({ type: 'frame', frame: { turn: 1, owner: '', log: ls } }, {}).frame.log;
  assert.deepEqual(logOf(line('Strike drone sqn mk33')), [line('Strike drone sqn mk33')], 'normal names come out unchanged');
  assert.deepEqual(logOf(line('Evil.name 192.168.84.2')), [line('Design')]);
  assert.deepEqual(logOf(line('desktop-qwerty7')), [line('Design')]);
  assert.deepEqual(logOf(line('go to http://evil.example now')), [line('Design')]);
  assert.deepEqual(logOf(line('Mk-7 (alpha) <x>')), [line('Mk 7 alpha x')], 'punctuation is stripped, letters and digits kept');
  assert.deepEqual(logOf(line('ＦＵＬＬＷＩＤＴＨ')), [line('FULLWIDTH')]);
  assert.deepEqual(logOf('RED engineers field anything at all'), [], 'a design line that does not fit the template is dropped');
  assert.deepEqual(logOf('RED engineers field x (drone, 0.9 t, 397.2 km/h, cost 2.58) and 192.168.84.2'), []);
  assert.deepEqual(logOf('RED army seizes Reno NV'), ['RED army seizes Reno NV']);
  const ev = A.toPublic({ type: 'frame', frame: { turn: 1, owner: '', events: [{ k: 'design', side: 'red', id: 'x1', role: 'drone', name: '<script>alert(1)<\/script>', t: 900, kmh: 300, cost: 2, hp: 8, atk: 4 }] } }, {}).frame.events[0];
  assert.equal(ev.name, 'script alert 1 script');
  A.setExtraDeny(DENY);
});
test('M2/M1: the shared tree scan rejects decoded forbidden values in strings AND keys, and caps depth, array length and string length', () => {
  A.setExtraDeny(DENY);
  const decoded = (s) => JSON.parse(s); // JSON.parse resolves the escapes, like the Worker does
  for (const esc of ['desktop\\u002dqwerty7', 'ts\\u002enet', '100\\u002e84\\u002e1\\u002e2', 'http\\u003a//x', '\\u0074oken', 'sams\\u002dmac\\u002dmini'])
    for (const body of ['{"a":"' + esc + '"}', '{"' + esc + '":1}', '{"a":["x","' + esc + '"]}']) assert.ok(A.scanTree(decoded(body)), body);
  assert.equal(A.scanTree({ a: 'fine', b: [1, 2, { c: 'RED army seizes Reno NV' }] }), null);
  let deep = {}; let p = deep; for (let i = 0; i < 14; i++) { p.a = {}; p = p.a; }
  assert.equal(A.scanTree(deep), 'too deep'); assert.equal(A.scanTree({ a: Array(20001).fill(0) }), 'array too long'); assert.equal(A.scanTree({ a: 'x'.repeat(2001) }), 'string too long');
  assert.equal(A.scanTree({ terrain: '.pfpp.fp' , owner: '0120' }), null, 'terrain letters and owner digits are inert');
  assert.ok(A.scanTree({ terrain: 'abc.def' }), 'a terrain string outside the alphabet is not exempt');
});
test('env rules: FEED_DENY_WORDS is required, ADMIN_TOKEN must not be on the desktop (L1/M2)', () => {
  const base = { RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN };
  assert.ok(config({ ...base }).errors.some((e) => /FEED_DENY_WORDS/.test(e)), 'refuses to start without it');
  assert.ok(config({ ...base, FEED_DENY_WORDS: '' }).errors.some((e) => /FEED_DENY_WORDS/.test(e)));
  assert.ok(config({ ...base, FEED_DENY_WORDS: 'ab, ,' }).errors.some((e) => /FEED_DENY_WORDS/.test(e)), 'words under 3 letters do not count');
  assert.throws(() => createPublisher({ ...base }, { WebSocket: FakeEngineWS, fetch: fakeFetch([]), log: quiet }), /FEED_DENY_WORDS/);
  assert.ok(config({ ...base, FEED_DENY_WORDS: DENY, ADMIN_TOKEN: 'A'.repeat(40) }).errors.some((e) => /ADMIN_TOKEN/.test(e)), 'the kill-switch secret never lives on the desktop');
  assert.deepEqual(config({ ...base, FEED_DENY_WORDS: DENY }).errors, []);
});
test('L7: an oversize hello is dropped inside the guarded path (no throw), and a long pause keeps ONE pending pump timer', async () => {
  const calls = []; const live = new Set();
  const timers = { setTimeout: (fn, ms) => { calls.push(ms); const id = setTimeout(fn, ms); id.unref(); live.add(id); return id; }, clearTimeout: (id) => { live.delete(id); clearTimeout(id); }, setInterval: (fn, ms) => { const id = setInterval(fn, ms); id.unref(); return id; }, clearInterval };
  const f = async () => ({ status: 429, headers: { get: () => '30' } });
  const p = createPublisher({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY, RELAY_MAX_BYTES: '10000' }, { WebSocket: FakeEngineWS, fetch: f, log: quiet, timers }).start();
  const e = FakeEngineWS.last;
  const big = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/matches/globe-stage5-seed4-cyber-blitz-vs-drone-swarm.json'), 'utf8'));
  assert.doesNotThrow(() => e.emit(helloOf(big))); // the map alone is far above RELAY_MAX_BYTES: fit() throws SIZE inside the try/catch
  assert.equal(p.stats.dropped >= 1, true);
  e.emit({ type: 'hello', meta: { matchId: 'tiny', seed: 1, red: 'Red', blue: 'Blue' }, map: { kind: 'us', W: 4, H: 1, terrain: 'pppp', region: [0, 0, 0, 0], dcs: [] }, frames: [{ turn: 0, owner: '0000' }] });
  await tick();
  for (let i = 1; i <= 40; i++) e.emit({ type: 'frame', frame: { turn: i, owner: '0000', units: [] } });
  await tick();
  const pumpTimers = calls.filter((ms) => ms > 0 && ms < 10000 && ms !== 3000);
  assert.ok(pumpTimers.length <= 2, 'pending pump timers during the pause: ' + pumpTimers.length);
  assert.ok(p._queue.length >= 1);
  await p.stop(); assert.equal(p._timers().pump, false, 'the pump timer is cleared by stop');
});
test('L5: when the relay answers needHello the publisher sends a fresh map snapshot at once (after a re-enable or relay restart)', async () => {
  const bodies = []; let n = 0;
  const f = async (url, init) => { bodies.push(JSON.parse(init.body)); n++; return { status: 200, headers: { get: () => null }, json: async () => ({ ok: true, needHello: n === 2 }) }; };
  const p = createPublisher({ RELAY_URL: 'https://relay.example', RELAY_PUBLISH_TOKEN: TOKEN, FEED_DENY_WORDS: DENY }, { WebSocket: FakeEngineWS, fetch: f, log: quiet }).start();
  const e = FakeEngineWS.last;
  e.emit(helloOf(rep)); e.emit({ type: 'frame', frame: rep.frames[3] });
  await tick(); await tick(); await tick();
  assert.deepEqual(bodies.map((b) => b.type), ['hello', 'frame', 'hello']);
  assert.equal(bodies[2].resync, true); assert.ok(bodies[2].frames.length <= 2, 'the snapshot is small: map + 2 frames');
  await p.stop();
});

// ---- R3: numbers cannot smuggle an integer IPv4 ----
test('R3: integer-IPv4-sized numbers are clamped in the rebuilt message and rejected by the tree scan', () => {
  const IP = 1683351328; // 10 digits
  assert.equal(A.scanTree({ type: 'frame', frame: { turn: IP } }), 'big number');
  assert.equal(A.scanTree({ a: { b: [1, 2, -IP] } }), 'big number');
  assert.equal(A.scanTree({ a: 99999999 }), null, '8 digits is fine');
  const hello = { type: 'hello', meta: { matchId: 'm1', seed: IP }, map: { kind: 'warfront', W: 4, H: 1, seed: IP, terrain: 'pppp', params: { seed: IP, size: IP } }, frames: [] };
  const h = A.toPublic(hello, {});
  assert.equal(h.meta.seed, 99999999); assert.equal(h.map.seed, 99999999); assert.equal(h.map.params.seed, 99999999); assert.equal(h.map.params.size, 1e6);
  const fr = { type: 'frame', frame: { turn: 3, owner: '1002', events: [{ k: 'battle', from: IP, to: IP, t: IP, id: IP }, { k: 'design', t: IP, kmh: IP, cost: IP }], stats: { red: { credits: IP }, blue: {} } } };
  const f = A.toPublic(fr, { cells: 4 }).frame;
  for (const e of f.events) for (const k of ['from', 'to', 't', 'id', 'kmh', 'cost']) if (k in e) assert.ok(e[k] <= 1e7, k + ' clamped: ' + e[k]);
  assert.equal(f.stats.red.credits, 1e7);
  assert.doesNotThrow(() => A.serialise(h)); assert.doesNotThrow(() => A.serialise({ type: 'frame', frame: f }));
  assert.ok(!JSON.stringify(f).includes(String(IP)) && !JSON.stringify(h).includes(String(IP)));
});
