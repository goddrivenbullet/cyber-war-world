// Runs the Worker + Durable Object logic in plain Node with small mocks of the Workers runtime (WebSocketPair, DO state,
// Analytics Engine). No network, no Cloudflare account.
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
const { default: worker, LiveFeed, safeEqual, ipHash, checkPublished } = await import('../worker.js');

const TOKEN = 'p'.repeat(20) + 'ublish-token-for-tests-only-0123456789';
const ADMIN = 'a'.repeat(40);
const ORIGIN = 'https://goddrivenbullet.github.io';
function setup(vars = {}) {
  const points = [];
  const sockets = [];
  const store = new Map();
  const state = { acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets.filter((s) => !s.closed), storage: { get: async (k) => store.get(k), put: async (k, v) => store.set(k, v) } };
  const env = { FEED_ENABLED: 'true', RELAY_PUBLISH_TOKEN: TOKEN, ADMIN_TOKEN: ADMIN, IP_HASH_SALT: 'salt', FEED_ANALYTICS: { writeDataPoint: (p) => points.push(p) }, ...vars };
  const dobj = new LiveFeed(state, env);
  env.LIVE_FEED = { idFromName: (n) => n, get: () => ({ fetch: (r) => dobj.fetch(r) }) };
  const call = (path, init = {}) => worker.fetch(new Request('https://relay.example.workers.dev' + path, init), env);
  const connect = (ip = '203.0.113.7', origin = ORIGIN) => call('/live', { headers: { upgrade: 'websocket', origin, 'cf-connecting-ip': ip } });
  const publish = (msg, token = TOKEN, extra = {}) => call('/publish', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...extra }, body: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  return { env, dobj, sockets, points, call, connect, publish };
}
const MAP = { kind: 'warfront', W: 4, H: 1, seed: 1, terrain: 'pppp', region: [0, 0, 1, 1], dcs: [] };
const HELLO = { type: 'hello', meta: { matchId: 'm1', seed: 1, red: 'Red', blue: 'Blue' }, map: MAP, frames: [{ turn: 0, owner: '1002' }] };
const FRAME = (t) => ({ type: 'frame', frame: { turn: t, owner: '1102', units: [] } });

test('constant-time compare accepts only the exact secret', async () => {
  assert.equal(await safeEqual(TOKEN, TOKEN), true);
  assert.equal(await safeEqual(TOKEN, TOKEN + 'x'), false);
  assert.equal(await safeEqual('', TOKEN), false);
  assert.equal(await safeEqual(TOKEN, undefined), false);
});
test('ip hash is salted, truncated and never contains the address', async () => {
  const h = await ipHash('203.0.113.7', { IP_HASH_SALT: 's1' });
  assert.match(h, /^[0-9a-f]{16}$/); assert.ok(!h.includes('203'));
  assert.notEqual(h, await ipHash('203.0.113.7', { IP_HASH_SALT: 's2' }));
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
test('a missing or short Worker secret disables publishing', async () => {
  assert.equal((await setup({ RELAY_PUBLISH_TOKEN: undefined }).publish(HELLO)).status, 401);
  assert.equal((await setup({ RELAY_PUBLISH_TOKEN: 'short' }).publish(HELLO, 'short')).status, 401);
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
});
test('viewers are read-only: any client message closes the socket', async () => {
  const t = setup(); await t.connect();
  t.dobj.webSocketMessage(t.sockets[0], 'hi');
  assert.equal(t.sockets[0].closed.code, 1008);
});
test('per-IP connect rate limit', async () => {
  const t = setup({ CONNECTS_PER_MIN_PER_IP: '3' });
  for (let i = 0; i < 3; i++) assert.equal((await t.connect('198.51.100.1')).status, 101);
  assert.equal((await t.connect('198.51.100.1')).status, 429);
  assert.equal((await t.connect('198.51.100.2')).status, 101, 'another address is not affected');
});
test('concurrent viewer cap', async () => {
  const t = setup({ MAX_VIEWERS: '2' });
  assert.equal((await t.connect('192.0.2.1')).status, 101); assert.equal((await t.connect('192.0.2.2')).status, 101);
  assert.equal((await t.connect('192.0.2.3')).status, 503);
});
test('publish size cap and outbound size cap', async () => {
  const t = setup({ MAX_PUBLISH_BYTES: '1000', MAX_OUT_BYTES: '400' });
  const big = { ...HELLO, map: { ...MAP, regionNames: ['x'.repeat(2000)] } };
  assert.equal((await t.publish(big)).status, 413);
  await t.connect(); await t.publish(HELLO);
  const fr = FRAME(2); fr.frame.units = Array.from({ length: 30 }, (_, i) => [i, 1, 'inf', 0, 10, 'inf']);
  assert.ok(JSON.stringify(fr).length > 400 && JSON.stringify(fr).length < 1000);
  assert.equal((await t.publish(fr)).status, 200);
  assert.ok(t.sockets[0].sent.every((s) => s.length <= 400), 'nothing larger than MAX_OUT_BYTES goes to a viewer');
  assert.ok(t.points.some((p) => p.blobs[0] === 'broadcast_dropped'));
});
test('publish rate limit', async () => {
  const t = setup({ PUBLISH_PER_MIN: '3' });
  for (let i = 0; i < 3; i++) assert.equal((await t.publish(FRAME(i))).status, 200);
  assert.equal((await t.publish(FRAME(9))).status, 429);
});
test('published messages are checked: type allowlist, no extra fields, deny patterns', async () => {
  const t = setup();
  assert.equal((await t.publish({ type: 'compute', compute: {} })).status, 422);
  assert.equal((await t.publish({ ...HELLO, logs: ['x'] })).status, 422);
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: 'http://x' } })).status, 422);
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: '100.101.102.103' } })).status, 422);
  assert.equal((await t.publish({ ...HELLO, meta: { ...HELLO.meta, red: 'box.tail1234.ts.net' } })).status, 422);
  assert.equal((await t.publish('not json')).status, 422);
  assert.equal(checkPublished(JSON.stringify(HELLO)).error, undefined);
});
test('kill switch 1: FEED_ENABLED=false stops viewers and publishing', async () => {
  const t = setup({ FEED_ENABLED: 'false' });
  assert.equal((await t.connect()).status, 503);
  assert.equal((await t.publish(HELLO)).status, 503);
  assert.deepEqual(await (await t.call('/status', { headers: { origin: ORIGIN } })).json(), { feed: 'off' });
});
test('kill switch 2: admin endpoint (separate secret) closes every viewer and blocks publishing until re-enabled', async () => {
  const t = setup(); await t.publish(HELLO); await t.connect();
  assert.equal((await t.call('/admin/feed?enabled=0', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN } })).status, 401, 'the publish token is not the admin token');
  assert.equal((await t.call('/admin/feed?enabled=0', { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN } })).status, 200);
  assert.equal(t.sockets[0].closed.code, 4001);
  assert.equal((await t.publish(FRAME(3))).status, 503);
  assert.equal((await t.connect('203.0.113.50')).status, 503);
  assert.equal((await t.call('/admin/feed?enabled=1', { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN } })).status, 200);
  assert.equal((await t.publish(HELLO)).status, 200);
  assert.equal((await setup({ ADMIN_TOKEN: undefined }).call('/admin/feed?enabled=0', { method: 'POST' })).status, 404);
});
test('status: CORS only for the Pages origin, no internals', async () => {
  const t = setup(); await t.publish(HELLO);
  const r = await t.call('/status', { headers: { origin: ORIGIN } });
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  assert.deepEqual(await r.json(), { feed: 'on' });
  assert.equal((await t.call('/status', { headers: { origin: 'https://evil.example' } })).status, 403);
});
test('resync hellos refresh the cache without re-sending the map to everyone', async () => {
  const t = setup(); await t.publish(HELLO); await t.connect();
  const n = t.sockets[0].sent.length;
  await t.publish({ ...HELLO, resync: true });
  assert.equal(t.sockets[0].sent.length, n);
  await t.publish(HELLO); assert.equal(t.sockets[0].sent.length, n + 1, 'a real hello (new match / map change) is broadcast');
});
test('unknown paths 404', async () => { assert.equal((await setup().call('/')).status, 404); });
