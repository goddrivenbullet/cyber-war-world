'use strict';
// Viewer "Live (public feed)" mode: fixed, validated relay URL; read-only socket; textContent only.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const L = require('../viewer/public/live-relay.js');
const PUB = path.join(__dirname, '..', 'viewer/public');
const app = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8'), lr = fs.readFileSync(path.join(PUB, 'live-relay.js'), 'utf8');

test('relay URL is empty by default (replays only until the reviewed relay is configured)', () => {
  assert.equal(L.url(), null); assert.equal(L.statusUrl(), null);
  assert.match(lr, /const RELAY_WS = '';/);
});
test('relay URL validation: wss to a workers.dev host on /live only', () => {
  assert.equal(L.check('wss://cyber-war-live.example.workers.dev/live'), 'wss://cyber-war-live.example.workers.dev/live');
  for (const bad of ['ws://cyber-war-live.example.workers.dev/live', 'https://cyber-war-live.example.workers.dev/live', 'wss://evil.example/live',
    'wss://x.workers.dev/other', 'wss://x.workers.dev/live?u=1', 'wss://x.workers.dev/live#a', 'wss://u:p@x.workers.dev/live', 'wss://x.workers.dev:8443/live',
    'wss://100.101.102.103/live', 'wss://box.tail1234.ts.net/live', 'wss://desktop-abc123/live', 'wss://localhost/live', 'javascript:alert(1)', '', null, 42]) assert.equal(L.check(bad), null, String(bad));
});
test('the relay URL is never taken from the page: no location/query/storage input reaches it', () => {
  assert.ok(!/location|URLSearchParams|localStorage|sessionStorage|document\./.test(lr));
  assert.ok(/RELAY = !CFG\.live && LIVE \? LIVE\.url\(\) : null/.test(app));
});
test('the viewer never sends on any socket and never uses innerHTML', () => {
  assert.ok(!/\bws\.send\(|sock\.send\(/.test(app));
  for (const f of fs.readdirSync(PUB).filter((x) => x.endsWith('.js'))) assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|document\.write/.test(fs.readFileSync(path.join(PUB, f), 'utf8')), f);
});
test('public feed messages are filtered by type and size before use', () => {
  assert.deepEqual(L.TYPES, ['hello', 'frame', 'end']);
  assert.ok(/LIVE\.MAX_MSG/.test(app) && /LIVE\.TYPES\.includes\(msg\.type\)/.test(app));
});
test('the page loads live-relay.js and the site build ships it', () => {
  assert.ok(/<script src="live-relay\.js\?v=\d+"><\/script>/.test(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')));
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'tools/build-site.js'), 'utf8').includes("'live-relay.js'"));
});
