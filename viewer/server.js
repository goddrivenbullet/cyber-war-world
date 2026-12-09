'use strict';
// Spectator web server: serves the viewer, proxies /ws and recorded matches from the engine,
// and lists one-way range feeds (data/*.jsonl, data/bloch/*.jsonl) read-only.
const http = require('http'), fs = require('fs'), path = require('path'), net = require('net');
const PORT = +(process.env.PORT || 8090), ENGINE = process.env.ENGINE_URL || 'http://engine:8080';
const PUB = path.join(__dirname, 'public'), DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const E = new URL(ENGINE);
// SCORE_FROM_ENGINE=1: take the scoreboard and the replay list from the engine itself (a remote engine, e.g. the Mac Mini show over the tailnet)
// instead of this container's own replay folder. SHOW_TITLE replaces the header subtitle.
const SCORE_FROM_ENGINE = process.env.SCORE_FROM_ENGINE === '1', SHOW_TITLE = process.env.SHOW_TITLE || null;
// ENGINE_SPECTATOR=1: every request this viewer forwards to the engine is marked read-only (X-CW-Spectator: 1) and any commander credential a browser sent is stripped,
// so the public viewer can never act as a commander even when its host IP is on the engine's commander allowlist. Default off (unchanged behaviour).
const ENGINE_SPECTATOR = process.env.ENGINE_SPECTATOR === '1';
const specHeaders = (h = {}) => { if (!ENGINE_SPECTATOR) return h; const o = { ...h }; for (const k of Object.keys(o)) if (/^(x-cw-commander-token|authorization)$/i.test(k)) delete o[k]; o['x-cw-spectator'] = '1'; return o; };
let lastEngineScore = null;
const fetchJson = async (url) => { const c = new AbortController(), t = setTimeout(() => c.abort(), 4000); try { return await (await fetch(url, { signal: c.signal, headers: specHeaders() })).json(); } finally { clearTimeout(t); } };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };
function feeds() {
  const out = [];
  for (const dir of ['', 'bloch']) {
    const d = path.join(DATA, dir); if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) if (f.endsWith('.jsonl')) out.push({ file: `feeds/${dir ? dir + '/' : ''}${f}`, title: `Range feed · ${dir ? dir + '/' : ''}${f}` });
  }
  return out;
}

// ---- All-time RED vs BLUE scoreboard -------------------------------------------------------
// Source of truth: finished replay files in <DATA>/replays/match-*.json (meta.winner). Each file is
// read once (only its first 2 KB, where meta lives) and remembered in the persisted ledger
// STANDINGS_PATH, so the tally survives restarts/rebuilds and keeps growing. The ledger is stored
// outside /feeds (which is mounted read-only) in its own small writable bind mount.
const REPLAYS = path.join(DATA, 'replays');
const STANDINGS = process.env.STANDINGS_PATH || path.join(DATA, 'standings', 'standings.json');
const ledger = { counted: {}, updatedAt: null }; // counted: { "<replay file>": "red" | "blue" | "draw" }
try {
  const j = JSON.parse(fs.readFileSync(STANDINGS, 'utf8'));
  if (j && j.counted && typeof j.counted === 'object') { ledger.counted = j.counted; ledger.updatedAt = j.updatedAt || null; }
} catch (e) { /* no ledger yet: rebuilt from replays below */ }
function readHead(p, n = 2048) {
  const fd = fs.openSync(p, 'r');
  try { const b = Buffer.alloc(n); const k = fs.readSync(fd, b, 0, n, 0); return b.slice(0, k).toString('utf8'); } finally { fs.closeSync(fd); }
}
function winnerOf(file) {
  const h = readHead(path.join(REPLAYS, file));
  const meta = h.match(/"meta"\s*:\s*\{([^}]*)\}/); if (!meta) return null; // still being written / unreadable: retry next scan
  const w = meta[1].match(/"winner"\s*:\s*"([^"]*)"/); if (!w) return null;
  const v = w[1].toLowerCase(); return v === 'red' || v === 'blue' || v === 'draw' ? v : null;
}
function saveLedger() {
  const s = summary();
  const tmp = STANDINGS + '.tmp';
  fs.mkdirSync(path.dirname(STANDINGS), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ redWins: s.redWins, blueWins: s.blueWins, draws: s.draws, matches: s.matches, updatedAt: s.updatedAt, counted: ledger.counted }));
  fs.renameSync(tmp, STANDINGS);
}
let lastPersistError = null;
function scanReplays() {
  let added = 0;
  let names = []; try { names = fs.readdirSync(REPLAYS); } catch (e) { return; }
  for (const f of names) {
    if (!/^match-.*\.json$/.test(f) || ledger.counted[f]) continue;
    let w = null; try { w = winnerOf(f); } catch (e) { w = null; }
    if (!w) continue;
    ledger.counted[f] = w; added++;
  }
  if (added) {
    ledger.updatedAt = new Date().toISOString();
    try { saveLedger(); lastPersistError = null; } catch (e) { if (lastPersistError !== e.code) console.error('standings persist failed:', e.code || e.message); lastPersistError = e.code || e.message; }
  }
}
function summary() {
  let red = 0, blue = 0, draws = 0;
  for (const w of Object.values(ledger.counted)) { if (w === 'red') red++; else if (w === 'blue') blue++; else if (w === 'draw') draws++; }
  return { redWins: red, blueWins: blue, draws, matches: red + blue + draws, updatedAt: ledger.updatedAt, persisted: !lastPersistError };
}
scanReplays();
setInterval(scanReplays, 3000).unref();
// ---------------------------------------------------------------------------------------------

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/score' && SCORE_FROM_ENGINE) {
      try { lastEngineScore = await fetchJson(ENGINE + '/api/score'); } catch (e) { /* engine unreachable: keep the last tally */ }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(lastEngineScore || { redWins: 0, blueWins: 0, draws: 0, matches: 0, persisted: false }));
    }
    if (u.pathname === '/api/score') {
      scanReplays();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(summary()));
    }
    if (u.pathname === '/config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(`window.CW_CONFIG={live:true,matchesIndex:'matches/index.json',engineWs:(location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/ws',title:`+JSON.stringify(SHOW_TITLE)+`};`); }
    if (u.pathname === '/matches/index.json') {
      let list = [], titled = null; try { list = await (await fetch(ENGINE + '/api/replays', { headers: specHeaders() })).json(); } catch (e) { /* engine down */ }
      try { const ix = await fetchJson(ENGINE + '/api/index'); if (Array.isArray(ix)) titled = ix; } catch (e) { /* older engine: plain file names */ }
      const matches = titled ? titled.map((m) => ({ file: 'matches/' + m.file, title: m.title })) : list.filter((f) => f.endsWith('.json')).map((f) => ({ file: 'matches/' + f, title: f.replace(/^match-|\.json$/g, '') }));
      const rf = list.filter((f) => f.endsWith('.jsonl')).map((f) => ({ file: 'matches/' + f, title: 'Range feed · ' + f }));
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ matches, feeds: [...feeds(), ...rf] }));
    }
    if (u.pathname.startsWith('/matches/')) { const r = await fetch(ENGINE + '/api/replays/' + encodeURIComponent(path.basename(u.pathname)), { headers: specHeaders() }); res.writeHead(r.status, { 'content-type': r.headers.get('content-type') }); return res.end(await r.text()); }
    if (u.pathname.startsWith('/feeds/')) {
      const rel = u.pathname.slice(7).split('/').map((s) => path.basename(s)).join('/'); const p = path.join(DATA, rel);
      if (!p.startsWith(DATA) || !p.endsWith('.jsonl') || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' }); return res.end(fs.readFileSync(p));
    }
    const p = path.join(PUB, path.normalize(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!p.startsWith(PUB) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    if (p === path.join(PUB, 'index.html')) { // the page's CSP <meta> allows only 'self' (+ the pinned public relay); this viewer also talks ws(s) to its own origin, which older Safari does not match with 'self', so name it explicitly
      let html = fs.readFileSync(p, 'utf8'); const host = String(req.headers.host || '');
      if (/^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(host)) html = html.replace("connect-src 'self'", "connect-src 'self' ws://" + host + ' wss://' + host);
      res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-cache' }); return res.end(html);
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  } catch (e) { res.writeHead(502); res.end(String(e)); }
}).on('upgrade', (req, sock, head) => { // proxy the engine's WebSocket so one port serves everything
  const up = net.connect(+E.port || 80, E.hostname, () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(specHeaders(req.headers)).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n'); up.write(head);
    up.pipe(sock); sock.pipe(up);
  });
  up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
}).listen(PORT, () => console.log(`viewer on :${PORT} (engine ${ENGINE})`));
