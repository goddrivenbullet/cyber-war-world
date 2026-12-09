'use strict';
// Viewer "Live (public feed)" mode: pinned relay host, fixed validated URL, read-only socket, textContent only, CSP that allows only 'self' + that host.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const L = require('../viewer/public/live-relay.js');
const PUB = path.join(__dirname, '..', 'viewer/public');
const app = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8'), lr = fs.readFileSync(path.join(PUB, 'live-relay.js'), 'utf8'), html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const HOST = 'cyber-war-live.example.workers.dev';

test('relay host is an empty placeholder by default (replays only until the reviewed relay is configured)', () => {
  assert.equal(L.RELAY_HOST, ''); assert.equal(L.url(), null); assert.equal(L.statusUrl(), null);
  assert.match(lr, /const RELAY_HOST = '';/);
});
test('L6: only the exact pinned host is accepted (not any *.workers.dev), wss on /live only', () => {
  assert.equal(L.checkFor('wss://' + HOST + '/live', HOST), 'wss://' + HOST + '/live');
  assert.equal(L.checkFor('wss://' + HOST.toUpperCase() + '/live', HOST), 'wss://' + HOST + '/live');
  for (const bad of ['wss://other.example.workers.dev/live', 'wss://evil.workers.dev/live', 'wss://' + HOST + '.evil.example/live', 'wss://x' + HOST + '/live', 'ws://' + HOST + '/live', 'https://' + HOST + '/live',
    'wss://' + HOST + '/other', 'wss://' + HOST + '/live?u=1', 'wss://' + HOST + '/live#a', 'wss://u:p@' + HOST + '/live', 'wss://' + HOST + ':8443/live',
    'wss://203.0.113.9/live', 'wss://box.tail1234.ts.net/live', 'wss://desktop-abc123/live', 'wss://localhost/live', 'javascript:alert(1)', '', null, 42]) assert.equal(L.checkFor(bad, HOST), null, String(bad));
  for (const badPin of ['', 'localhost', '203.0.113.9', 'box.tail1234.ts.net', 'desktop-abc.example.com', 'a b.example.com', null]) assert.equal(L.checkFor('wss://' + badPin + '/live', badPin), null, 'bad pin ' + badPin);
  assert.ok(!/ALLOWED_HOSTS|\\.workers\\.dev\\$/.test(lr), 'no wildcard host list');
});
test('the relay host is never taken from the page: no location/query/storage input reaches it', () => {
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
  assert.ok(/<script src="live-relay\.js\?v=\d+"><\/script>/.test(html));
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'tools/build-site.js'), 'utf8').includes("'live-relay.js'"));
});

// ---- L6: Content-Security-Policy ----
const cspOf = (h) => { const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(h); assert.ok(m, 'CSP meta present'); return Object.fromEntries(m[1].split(';').map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(/\s+/); return [k, v]; })); };
test('L6: index.html has a CSP meta that allows only self (+ the single pinned relay host in connect-src)', () => {
  const c = cspOf(html);
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'CSP comes before any script');
  assert.deepEqual(c['default-src'], ["'none'"]); assert.deepEqual(c['script-src'], ["'self'"]); assert.deepEqual(c['object-src'], ["'none'"]); assert.deepEqual(c['base-uri'], ["'none'"]);
  assert.deepEqual(c['img-src'], ["'self'", 'data:']); assert.deepEqual(c['style-src'], ["'self'", "'unsafe-inline'"]);
  const conn = c['connect-src'];
  for (const [k, v] of Object.entries(c)) for (const s of v) assert.ok(!/^(\*|https?:|wss?:|blob:|'unsafe-eval'|'unsafe-hashes')$/.test(s) || (k === 'img-src' && s === 'data:'), k + ' must not allow ' + s);
  if (L.RELAY_HOST) assert.deepEqual(conn, ["'self'", 'https://' + L.RELAY_HOST, 'wss://' + L.RELAY_HOST], 'connect-src names exactly the pinned relay host');
  else assert.deepEqual(conn, ["'self'"], 'no relay configured = no outside connection allowed');
  assert.ok(!/script-src[^;]*(unsafe-inline|unsafe-eval)/.test(html), 'scripts stay strictly self');
});
test('L6: the page has no inline scripts, inline handlers or outside resources the CSP would block', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), 'no inline <script>');
  assert.ok(!/\son[a-z]+\s*=/.test(html.replace(/<meta[^>]*>/g, '')), 'no inline event handlers');
  assert.ok(!/(src|href)="https?:/.test(html), 'no outside resources');
  for (const f of fs.readdirSync(PUB).filter((x) => x.endsWith('.js'))) assert.ok(!/\beval\(|new Function\(|importScripts|new Worker\(|createObjectURL|setTimeout\(\s*['"]/.test(fs.readFileSync(path.join(PUB, f), 'utf8')), f + ' uses nothing CSP would block');
});
function get(port, p, host) { return new Promise((res, rej) => { http.get({ host: '127.0.0.1', port, path: p, headers: host ? { host } : {} }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b })); }).on('error', rej); }); }
test('L6: the desktop viewer server adds ws(s) to its own origin to connect-src (and nothing else); the Pages build keeps plain self', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const p = spawn(process.execPath, ['viewer/server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), ENGINE_URL: 'http://127.0.0.1:9', DATA_DIR: fs.mkdtempSync(path.join(require('os').tmpdir(), 'cwv-')) }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await get(port, '/'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
    const r = await get(port, '/', '127.0.0.1:' + port);
    assert.equal(r.status, 200); const c = cspOf(r.body);
    assert.deepEqual(c['connect-src'], ["'self'", 'ws://127.0.0.1:' + port, 'wss://127.0.0.1:' + port]);
    assert.deepEqual(c['script-src'], ["'self'"]);
    const funnel = await get(port, '/', 'viewer.example.net'); assert.deepEqual(cspOf(funnel.body)['connect-src'], ["'self'", 'ws://viewer.example.net', 'wss://viewer.example.net']);
    const evil = await get(port, '/', 'a b;script-src *'); assert.deepEqual(cspOf(evil.body)['connect-src'], ["'self'"], 'an odd Host header cannot inject policy text');
    assert.deepEqual(cspOf(html)['connect-src'], ["'self'"], 'the static page (Pages build) is plain self');
    const js = await get(port, '/app.js'); assert.equal(js.status, 200);
  } finally { p.kill(); }
});

test('R4: the Pages site (docs/) and site-out/ carry the same CSP meta as viewer/public/index.html, and the same cache-bust number', () => {
  const root = path.join(__dirname, '..');
  const meta = (h) => (/<meta http-equiv="Content-Security-Policy" content="[^"]*">/.exec(h) || [])[0];
  const want = meta(html); assert.ok(want, 'source page has a CSP');
  for (const d of ['docs', 'site-out']) {
    const h = fs.readFileSync(path.join(root, d, 'index.html'), 'utf8');
    assert.equal(meta(h), want, d + '/index.html CSP equals the source CSP');
    assert.ok(h.indexOf('Content-Security-Policy') < h.indexOf('<script'), d + ': CSP before any script');
    assert.ok(fs.existsSync(path.join(root, d, 'live-relay.js')), d + ' ships live-relay.js');
    const vs = new Set([...h.matchAll(/\?v=(\d+)/g)].map((m) => m[1]));
    assert.equal(vs.size, 1, d + ' uses one cache-bust number');
    assert.deepEqual([...vs], [...new Set([...html.matchAll(/\?v=(\d+)/g)].map((m) => m[1]))], d + ' cache-bust equals the source');
  }
});
