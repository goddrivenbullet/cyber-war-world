// Runs the Worker + Durable Object logic in plain Node with small mocks of the Workers runtime (WebSocketPair, DO state,
// Analytics Engine, Rate Limiting bindings). No network, no Cloudflare account.
import test from 'node:test';
import assert from 'node:assert/strict';

// ---- Workers runtime mocks ----
class FakeWS {
  constructor() { this.sent = []; this.closed = null; this.peer = null; }
  send(s) { if (this.closed) throw new Error('closed'); this.sent.push(s); }
  close(code, reason) { this.closed = { code, reason }; }
}
globalThis.WebSocketPair = class { constructor() { const a = new FakeWS(), b = new FakeWS(); a.peer = b; b.peer = a; this[0] = a; this[1] = b; } };
const RealResponse = globalThis.Response;
globalThis.Response = class extends RealResponse { // Node's Response refuses status 101; the Workers runtime allows it with a webSocket
  constructor(body, init = {}) { if (init.status === 101) { super(null, { status: 200 }); this._s = 101; this.webSocket = init.webSocket; } else super(body, init); }
  get status() { return this._s || super.status; }
};
const { default: worker, LiveFeed, safeEqual, ipHash, ipKey, configError, vetPublished, _resetEdgeCache } = await import('../worker.js');

const TOKEN = 'p'.repeat(20) + 'ublish-token-for-tests-only-0123456789';
const ADMIN = 'a'.repeat(20) + 'dmin-token-for-tests-only-0123456789';
const SALT = 'salt-for-tests-0123456789';
const DENY_WORDS = 'Zebulon,Quixote';
const ORIGIN = 'https://goddrivenbullet.github.io';
function setup(vars = {}) {
  _resetEdgeCache();
  const points = [], sockets = [], store = new Map(), doCalls = [];
  let alarm = null;
  const state = { acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets.filter((s) => !s.closed),
    storage: { get: async (k) => store.get(k), put: async (k, v) => store.set(k, v), getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; } } };
  const env = { FEED_ENABLED: 'true', RELAY_PUBLISH_TOKEN: TOKEN, ADMIN_TOKEN: ADMIN, IP_HASH_SALT: SALT, FEED_DENY_WORDS: DENY_WORDS, FEED_ANALYTICS: { writeDataPoint: (p) => points.push(p) }, ...vars };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const dobj = new LiveFeed(state, env);
  env.LIVE_FEED = { idFromName: (n) => n, get: () => ({ fetch: (r) => { doCalls.push(new URL(r.url).pathname); return dobj.fetch(r); } }) };
  const call = (path, init = {}) => worker.fetch(new Request('https://relay.example.workers.dev' + path, init), env);
  const connect = (ip = '203.0.113.7', origin = ORIGIN) => call('/live', { headers: { upgrade: 'websocket', origin, 'cf-connecting-ip': ip } });
  const publish = (msg, token = TOKEN, extra = {}) => call('/publish', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...extra }, body: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  return { env, dobj, sockets, points, doCalls, call, connect, publish, alarm: () => alarm };
}
const MAP = { kind: 'warfront', W: 4, H: 1, seed: 1, terrain: 'pppp', region: [0, 0, 1, 1], dcs: [] };
const HELLO = { type: 'hello', meta: { matchId: 'm1', seed: 1, red: 'Red', blue: 'Blue' }, map: MAP, frames: [{ turn: 0, owner: '1002' }] };
const FRAME = (t) => ({ type: 'frame', frame: { turn: t, owner: '1102', units: [] } });
const limiter = (ok) => ({ calls: 0, limit: async function () { this.calls++; return { success: typeof ok === 'function' ? ok(this.calls) : ok }; } });

test('constant-time compare accepts only the exact secret', async () => {
  assert.equal(await safeEqual(TOKEN, TOKEN), true);
  assert.equal(await safeEqual(TOKEN, TOKEN + 'x'), false);
  assert.equal(await safeEqual('', TOKEN), false);
  assert.equal(await safeEqual(TOKEN, undefined), false);
});
test('ip hash is salted, truncated and never contains the address; IPv6 hashes by /64 (L2)', async () => {
  const env = { IP_HASH_SALT: SALT };
  const h = await ipHash('203.0.113.7', env);
  assert.match(h, /^[0-9a-f]{16}$/); assert.ok(!h.includes('203'));
  assert.notEqual(h, await ipHash('203.0.113.7', { IP_HASH_SALT: SALT + 'x' }));
  assert.equal(await ipHash('2001:db8:1:2:aaaa:bbbb:cccc:dddd', env), await ipHash('2001:db8:1:2::1', env), 'same /64 = same key');
  assert.equal(await ipHash('2001:0db8:0001:0002:1:2:3:4', env), await ipHash('2001:db8:1:2::9', env));
  assert.notEqual(await ipHash('2001:db8:1:3::1', env), await ipHash('2001:db8:1:2::1', env), 'another /64 differs');
  assert.equal(await ipHash('::ffff:203.0.113.7', env), h, 'IPv4-mapped IPv6 is the IPv4 address');
  assert.equal(ipKey('2001:db8::1'), '2001:0db8:0000:0000::/64'); assert.equal(ipKey('fe80::1%eth0'), 'fe80:0000:0000:0000::/64');
  assert.equal(ipKey('1:2:3'), 'unknown');
});
test('publish needs the token; viewers get hello then frames', async () => {
  const t = setup();
  assert.equal((await t.publish(HELLO, 'wrong'.repeat(10))).status, 401);
  assert.equal((await t.publish(HELLO, '')).status, 401);
  assert.equal((await t.publish(HELLO)).status, 200);
  const r = await t.connect(); assert.equal(r.status, 101);
  const server = t.sockets[0];
  assert.equal(JSON.parse(server.sent[0]).type, 'hello', 'a joining viewer gets the cached map + recent frames');
  assert.equal((await t.publish(FRAME(1))).status, 200);
  assert.equal(JSON.parse(server.sent[1]).frame.turn, 1);
  assert.ok(t.points.some((p) => p.blobs[0] === 'publish_ok') && t.points.some((p) => p.blobs[0] === 'connect_ok'));
  for (const p of t.points) assert.ok(!JSON.stringify(p).includes('203.0.113'), 'analytics never hold a full IP');
});

// ---- M4 / L1: fail closed ----
test('M4: IP_HASH_SALT missing or shorter than 16 characters = 503 on every path', async () => {
  for (const salt of [undefined, '', 'short-15-chars!']) {
    const t = setup({ IP_HASH_SALT: salt });
    assert.equal((await t.connect()).status, 503); assert.equal((await t.publish(HELLO)).status, 503);
    assert.equal((await t.call('/status', { headers: { origin: ORIGIN } })).status, 503); assert.equal((await t.call('/admin/feed?enabled=0', { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN } })).status, 503);
    assert.deepEqual(t.doCalls, [], 'the Durable Object is never woken while misconfigured');
  }
  assert.equal(configError({ RELAY_PUBLISH_TOKEN: TOKEN, IP_HASH_SALT: 'x'.repeat(16), FEED_DENY_WORDS: DENY_WORDS }), null);
});
test('L1: ADMIN_TOKEN equal to the publish token (or short) = the relay refuses to run', async () => {
  const t = setup({ ADMIN_TOKEN: TOKEN });
  assert.equal((await t.publish(HELLO)).status, 503); assert.equal((await t.connect()).status, 503);
  assert.match(configError({ RELAY_PUBLISH_TOKEN: TOKEN, ADMIN_TOKEN: TOKEN, IP_HASH_SALT: SALT, FEED_DENY_WORDS: DENY_WORDS }), /differ/);
  assert.match(configError({ RELAY_PUBLISH_TOKEN: TOKEN, ADMIN_TOKEN: 'short', IP_HASH_SALT: SALT, FEED_DENY_WORDS: DENY_WORDS }), /ADMIN_TOKEN/);
  assert.equal((await setup({ ADMIN_TOKEN: undefined }).publish(HELLO)).status, 200, 'no admin token at all is allowed (kill switch 2 is then off)');
});
test('a missing or short publish token, or missing FEED_DENY_WORDS, also fails closed', async () => {
  assert.equal((await setup({ RELAY_PUBLISH_TOKEN: undefined }).publish(HELLO)).status, 503);
  assert.equal((await setup({ RELAY_PUBLISH_TOKEN: 'short' }).publish(HELLO, 'short')).status, 503);
  assert.equal((await setup({ FEED_DENY_WORDS: undefined }).publish(HELLO)).status, 503);
});

test('publish from a browser (Origin header) is refused', async () => {
  assert.equal((await setup().publish(HELLO, TOKEN, { origin: ORIGIN })).status, 403);
});
test('origin check on viewer sockets', async () => {
  const t = setup();
  assert.equal((await t.connect('203.0.113.8', 'https://evil.example')).status, 403);
  assert.equal((await t.call('/live', { headers: { upgrade: 'websocket', 'cf-connecting-ip': '203.0.113.8' } })).status, 403, 'no Origin = refused');
  assert.equal((await t.call('/live', { headers: { origin: ORIGIN } })).status, 426, 'plain GET is not a socket');
  assert.equal((await t.call('/live?url=x', { headers: { upgrade: 'websocket', origin: ORIGIN } })).status, 400);
  assert.deepEqual(t.doCalls, [], 'rejected requests never reach the Durable Object');
});
test('viewers are read-only: any client message closes the socket', async () => {
  const t = setup(); await t.connect();
  t.dobj.webSocketMessage(t.sockets[0], 'hi');
  assert.equal(t.sockets[0].closed.code, 1008);
});
test('per-IP connect rate limit inside the Durable Object', async () => {
  const t = setup({ CONNECTS_PER_MIN_PER_IP: '3' });
  for (let i = 0; i < 3; i++) assert.equal((await t.connect('198.51.100.1')).status, 101);
  assert.equal((await t.connect('198.51.100.1')).status, 429);
  assert.equal((await t.connect('198.51.100.2')).status, 101, 'another address is not affected');
  assert.equal((await t.connect('2001:db8:5:5::1')).status, 101); assert.equal((await t.connect('2001:db8:5:5::2')).status, 101); assert.equal((await t.connect('2001:db8:5:5::3')).status, 101);
  assert.equal((await t.connect('2001:db8:5:5:ffff::9')).status, 429, 'the whole /64 shares one budget');
});
test('concurrent viewer cap', async () => {
  const t = setup({ MAX_VIEWERS: '2' });
  assert.equal((await t.connect('192.0.2.1')).status, 101); assert.equal((await t.connect('192.0.2.2')).status, 101);
  assert.equal((await t.connect('192.0.2.3')).status, 503);
});
test('publish size cap (hello), frame cap (L9) and outbound size cap', async () => {
  const t = setup({ MAX_PUBLISH_BYTES: '1000', MAX_FRAME_BYTES: '600', MAX_OUT_BYTES: '1200' });
  assert.equal((await t.publish({ ...HELLO, map: { ...MAP, regionNames: ['x'.repeat(40)].concat(Array(60).fill('Alpha Beta')) } })).status, 413, 'raw body over MAX_PUBLISH_BYTES');
  assert.equal((await t.publish(HELLO)).status, 200);
  await t.connect();
  const fr = FRAME(2); fr.frame.units = Array.from({ length: 30 }, (_, i) => [i, 1, 'inf', 0, 10, 'inf']);
  assert.ok(JSON.stringify(fr).length > 600);
  assert.equal((await t.publish(fr)).status, 413, 'a frame over MAX_FRAME_BYTES is refused');
  assert.ok(t.sockets[0].sent.every((s) => s.length <= 1200), 'nothing larger than MAX_OUT_BYTES goes to a viewer');
  const t2 = setup({ MAX_OUT_BYTES: '300' }); await t2.connect(); await t2.publish(HELLO);
  assert.equal(t2.sockets[0].sent.length, 0, 'a hello that cannot fit MAX_OUT_BYTES is never sent');
  const t3 = setup({ MAX_OUT_BYTES: '100' }); await t3.connect(); await t3.publish(HELLO); await t3.publish(FRAME(1));
  assert.ok(t3.points.some((p) => p.blobs[0] === 'broadcast_dropped'), 'an oversize frame broadcast is dropped, not sent');
});
test('publish rate limit', async () => {
  const t = setup({ PUBLISH_PER_MIN: '3' });
  for (let i = 0; i < 3; i++) assert.equal((await t.publish(FRAME(i))).status, 200);
  assert.equal((await t.publish(FRAME(9))).status, 429);
});

// ---- M1: decoded-value checks, rebuild, never broadcast raw text ----
const withMark = (obj, mark) => JSON.stringify(obj).replace('MARK', () => mark); // mark is inserted RAW, so '\u002d' stays a JSON escape in the request body
const ESCAPES = {
  'desktop\\u002dqwerty7': 'desktop-qwerty7', 'box\\u002etail1234\\u002ets\\u002enet': 'a tailnet name', 'ts\\u002enet': 'ts.net', '100\\u002e84\\u002e1\\u002e2': 'a 100.x address',
  'http\\u003a//x': 'a URL', '\\u0074oken': 'token', 'sams\\u002dmac\\u002dmini': 'a host name', '\\uff54\\uff4f\\uff4b\\uff45\\uff4e': 'fullwidth token', 'x\\u002ecom': 'a domain',
  'Zebu\\u006con': 'a private word', '\\u0043:\\u005cUsers\\u005cx': 'a Windows path',
};
test('M1: every escaped spelling of a forbidden value is refused (decoded values are checked, not raw text)', async () => {
  for (const [esc, what] of Object.entries(ESCAPES)) {
    const t = setup(); await t.connect();
    const body = withMark({ ...HELLO, meta: { ...HELLO.meta, red: 'MARK' } }, esc);
    assert.ok(body.includes('\\u') || esc.includes('Zebu'), 'the body really carries an escape for ' + what);
    const r = await t.publish(body);
    assert.equal(r.status, 422, what + ' in a value'); assert.equal(t.sockets[0].sent.length, 0, what + ' was not broadcast');
    assert.equal((await t.publish(withMark({ ...HELLO, frames: [{ turn: 0, owner: '1002', log: ['MARK'] }] }, esc))).status, 422, what + ' in a log line');
    assert.equal((await t.publish(withMark({ ...HELLO, meta: { ...HELLO.meta, ['MARK']: 1 } }, esc).replace('"MARK"', '"' + esc + '"'))).status, 422, what + ' as a key');
  }
});
test('M1 control: harmless text spelled with escapes is accepted and decoded', async () => {
  const t = setup(); await t.connect();
  assert.equal((await t.publish(withMark({ ...HELLO, meta: { ...HELLO.meta, red: 'MARK' } }, 'R\\u0065d \\u0041'))).status, 200);
  assert.equal(JSON.parse(t.sockets[0].sent[0]).meta.red, 'Red A');
});
test('M1: escapes in an unknown top-level key, and nested keys, are refused too', async () => {
  const t = setup();
  assert.equal((await t.publish('{"type":"hello","x\\u0074oken":1,"meta":{},"map":{},"frames":[]}')).status, 422);
  assert.equal((await t.publish('{"type":"frame","frame":{"turn":1,"owner":"1102","units":[],"a":{"b\\u002ets\\u002enet":1}}}')).status, 422);
});
test('M1: what viewers receive is JSON.stringify of the rebuilt message, not the request text', async () => {
  const t = setup(); await t.publish(HELLO); await t.connect();
  const raw = '{ "type" : "frame", "frame" : { "turn" : 5, "owner":"1102", "units":[], "extra":"ignored", "debug":{"a":1}, "log":["RED army seizes Reno NV"] } }';
  assert.equal((await t.publish(raw)).status, 200);
  const sent = t.sockets[0].sent.at(-1);
  assert.notEqual(sent, raw); assert.ok(!sent.includes('extra') && !sent.includes('debug') && !sent.includes(' : '));
  const m = JSON.parse(sent); assert.equal(m.frame.turn, 5); assert.deepEqual(m.frame.log, ['RED army seizes Reno NV']);
  assert.equal(sent, JSON.stringify(m), 'canonical serialisation');
});
test('M1: NFKC is applied (fullwidth text is normalised or refused, never passed as-is)', async () => {
  const t = setup(); await t.connect();
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: 'ＲＥＤ' } })).status, 200);
  assert.equal(JSON.parse(t.sockets[0].sent[0]).meta.red, 'RED', 'fullwidth letters were normalised to plain ASCII');
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: 'ｔｏｋｅｎ' } })).status, 422);
});
test('M1: nesting depth, array length and string length are capped', async () => {
  const t = setup();
  let deep = {}; let p = deep; for (let i = 0; i < 14; i++) { p.a = {}; p = p.a; }
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, deep } })).status, 422, 'too deep');
  assert.equal((await t.publish({ ...HELLO, frames: [{ turn: 0, owner: '1002', events: Array.from({ length: 20001 }, () => 0) }] })).status, 422, 'array too long');
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: 'x'.repeat(3000) } })).status, 422, 'string too long');
  assert.equal((await t.publish({ ...HELLO, map: { ...MAP, terrain: 'pxpp' } })).status, 422, 'terrain outside the terrain alphabet');
});
test('published messages: type allowlist and no extra top-level fields', async () => {
  const t = setup();
  assert.equal((await t.publish({ type: 'compute', compute: {} })).status, 422);
  assert.equal((await t.publish({ ...HELLO, logs: ['x'] })).status, 422);
  assert.equal((await t.publish('not json')).status, 422);
  assert.equal(vetPublished(JSON.stringify(HELLO), t.env).error, undefined);
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: 'http://x' } })).status, 422);
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: '203.0.113.9' } })).status, 422);
});
test('a frame whose owner string does not match the current map is refused by the Durable Object', async () => {
  const t = setup(); await t.publish(HELLO);
  assert.equal((await t.publish({ type: 'frame', frame: { turn: 1, owner: '110', units: [] } })).status, 422);
});

// ---- kill switches ----
test('kill switch 1: FEED_ENABLED=false stops viewers and publishing', async () => {
  const t = setup({ FEED_ENABLED: 'false' });
  assert.equal((await t.connect()).status, 503);
  assert.equal((await t.publish(HELLO)).status, 503);
  assert.deepEqual(await (await t.call('/status', { headers: { origin: ORIGIN } })).json(), { feed: 'off' });
});
test('kill switch 2: admin endpoint (separate secret) closes every viewer and blocks publishing until re-enabled; L5 resync after re-enable', async () => {
  const t = setup(); await t.publish(HELLO); await t.connect();
  assert.equal((await t.call('/admin/feed?enabled=0', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN } })).status, 401, 'the publish token is not the admin token');
  assert.equal((await t.call('/admin/feed?enabled=0', { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN } })).status, 200);
  assert.equal(t.sockets[0].closed.code, 4001);
  assert.equal((await t.publish(FRAME(3))).status, 503);
  assert.equal((await t.connect('203.0.113.50')).status, 503);
  assert.equal((await t.call('/admin/feed?enabled=1', { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN } })).status, 200);
  const r = await t.publish(FRAME(4)); assert.equal(r.status, 200);
  assert.equal((await r.json()).needHello, true, 'after a re-enable the relay asks the publisher for a fresh map immediately (L5)');
  const r2 = await t.publish({ ...HELLO, resync: true }); assert.equal((await r2.json()).needHello, false);
  assert.equal((await setup({ ADMIN_TOKEN: undefined }).call('/admin/feed?enabled=0', { method: 'POST' })).status, 404);
});
test('resync hellos refresh the cache without re-sending the map to everyone', async () => {
  const t = setup(); await t.publish(HELLO); await t.connect();
  const n = t.sockets[0].sent.length;
  await t.publish({ ...HELLO, resync: true });
  assert.equal(t.sockets[0].sent.length, n);
  await t.publish(HELLO); assert.equal(t.sockets[0].sent.length, n + 1, 'a real hello (new match / map change) is broadcast');
});

// ---- M3: edge limits before the Durable Object ----
test('M3: /status is answered at the edge (Cache-Control max-age=5), and the Durable Object is asked at most once per TTL', async () => {
  const t = setup(); await t.publish(HELLO); t.doCalls.length = 0;
  let last;
  for (let i = 0; i < 25; i++) last = await t.call('/status', { headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.' + i } });
  assert.equal(last.headers.get('cache-control'), 'public, max-age=5');
  assert.equal(last.headers.get('access-control-allow-origin'), ORIGIN);
  assert.deepEqual(await last.json(), { feed: 'on' });
  assert.equal(t.doCalls.filter((p) => p === '/status').length, 1, '25 requests, one Durable Object wake-up');
  assert.equal(JSON.stringify(await (await t.call('/status', { headers: { origin: ORIGIN } })).json()), '{"feed":"on"}', 'no internals');
  assert.equal((await t.call('/status', { headers: { origin: 'https://evil.example' } })).status, 403);
  const off = setup({ FEED_ENABLED: 'false' }); await off.call('/status', { headers: { origin: ORIGIN } }); assert.deepEqual(off.doCalls, [], 'feed off is answered without the Durable Object');
});
test('M3: the Rate Limiting binding sits in front of the Durable Object for /live, /status and /publish', async () => {
  const c = limiter(false), s = limiter(false), p = limiter(false);
  const t = setup({ CONNECT_LIMITER: c, STATUS_LIMITER: s, PUBLISH_LIMITER: p });
  assert.equal((await t.connect()).status, 429); assert.equal(c.calls, 1);
  assert.equal((await t.call('/status', { headers: { origin: ORIGIN } })).status, 429); assert.equal(s.calls, 1);
  assert.equal((await t.publish(HELLO)).status, 429); assert.equal(p.calls, 1);
  assert.deepEqual(t.doCalls, [], 'limited requests never wake the Durable Object');
  const ok = setup({ CONNECT_LIMITER: limiter(true), PUBLISH_LIMITER: limiter(true) });
  assert.equal((await ok.publish(HELLO)).status, 200); assert.equal((await ok.connect()).status, 101);
  const spoof = setup({ CONNECT_LIMITER: limiter((n) => n <= 2) });
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await spoof.connect('203.0.113.9')).status);
  assert.deepEqual(codes, [101, 101, 429, 429, 429], 'origin-spoofing scripts are cut off at the edge');
  assert.equal(spoof.doCalls.length, 2);
});
test('a wrong publish token is refused before anything else touches the Durable Object', async () => {
  const t = setup(); await t.publish(HELLO, 'z'.repeat(40)); assert.deepEqual(t.doCalls, []);
});

// ---- L3 / L4 ----
test('L3: the connect-rate map is purged by a Durable Object alarm', async () => {
  const t = setup(); await t.connect('198.51.100.9'); await new Promise((r) => setTimeout(r, 5));
  assert.ok(t.alarm() > Date.now(), 'an alarm was scheduled');
  assert.ok(t.dobj.connects.size >= 1);
  const now = Date.now; Date.now = () => now() + 61000;
  try { await t.dobj.alarm(); } finally { Date.now = now; }
  assert.equal(t.dobj.connects.size, 0, 'expired entries are gone');
});
test('L4: the join message is cached until the next hello or frame', async () => {
  const t = setup(); await t.publish(HELLO);
  const a = t.dobj.joinMessage(), b = t.dobj.joinMessage(); assert.equal(a, b); assert.ok(t.dobj.joinCache);
  await t.publish(FRAME(1)); assert.equal(t.dobj.joinCache, null, 'a frame invalidates it');
  assert.equal(JSON.parse(t.dobj.joinMessage()).frames.at(-1).turn, 1);
});
test('unknown paths 404', async () => { assert.equal((await setup().call('/')).status, 404); });

// ---- R1: unauthenticated publish floods must not starve the real publisher ----
test('R1: a flood of bad-token POSTs is limited per IP and never causes 429 for a valid-token publish', async () => {
  const buckets = new Map(), keys = [];
  const rl = { limit: async ({ key }) => { keys.push(key); const n = (buckets.get(key) || 0) + 1; buckets.set(key, n); return { success: n <= 5 }; } }; // 5 per key
  const t = setup({ PUBLISH_LIMITER: rl });
  const bad = [];
  for (let i = 0; i < 40; i++) bad.push((await t.publish(HELLO, 'z'.repeat(40), { 'cf-connecting-ip': '198.51.100.66' })).status);
  assert.ok(bad.includes(401) && bad.includes(429), 'bad-token flood: some 401 then 429 for that IP');
  assert.ok(keys.every((k) => k.startsWith('bad:')), 'bad-token requests only touch per-IP "bad:" buckets: ' + keys.join(','));
  assert.ok(!keys.includes('publisher'), 'the global publisher bucket was never spent by unauthenticated requests');
  const good = await t.publish(HELLO, TOKEN, { 'cf-connecting-ip': '203.0.113.50' });
  assert.equal(good.status, 200, 'the real publisher still gets through');
  // a second attacker IP gets its own bucket
  const other = await t.publish(HELLO, 'y'.repeat(40), { 'cf-connecting-ip': '198.51.100.67' });
  assert.equal(other.status, 401);
  // and the global limit still applies to authenticated publishes
  const codes = []; for (let i = 0; i < 8; i++) codes.push((await t.publish(FRAME(i + 1))).status);
  assert.ok(codes.includes(429), 'authenticated publishes are still globally limited');
});

test('R3: a published message carrying an integer-IPv4-sized number is refused by the Worker (422) and never broadcast', async () => {
  const t = setup(); await t.connect();
  const IP = 1683351328;
  for (const msg of [
    { type: 'frame', frame: { turn: 1, owner: '1002', events: [{ k: 'battle', from: IP }] } },
    { type: 'frame', frame: { turn: 1, owner: '1002', events: [{ k: 'battle', t: IP }] } },
    { ...HELLO, meta: { ...HELLO.meta, seed: IP } },
  ]) { const r = await t.publish(msg); assert.equal(r.status, 422); }
  assert.equal(t.sockets[0].sent.length, 0);
  assert.equal((await t.publish(HELLO)).status, 200, 'normal numbers still pass');
});
