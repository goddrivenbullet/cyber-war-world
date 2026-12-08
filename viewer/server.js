'use strict';
// Spectator web server: serves the viewer, proxies /ws and recorded matches from the engine,
// and lists one-way range feeds (data/*.jsonl, data/bloch/*.jsonl) read-only.
const http = require('http'), fs = require('fs'), path = require('path'), net = require('net');
const PORT = +(process.env.PORT || 8090), ENGINE = process.env.ENGINE_URL || 'http://engine:8080';
const PUB = path.join(__dirname, 'public'), DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const E = new URL(ENGINE);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson', '.jpg': 'image/jpeg', '.png': 'image/png' };
function feeds() {
  const out = [];
  for (const dir of ['', 'bloch']) {
    const d = path.join(DATA, dir); if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) if (f.endsWith('.jsonl')) out.push({ file: `feeds/${dir ? dir + '/' : ''}${f}`, title: `Range feed · ${dir ? dir + '/' : ''}${f}` });
  }
  return out;
}
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(`window.CW_CONFIG={live:true,matchesIndex:'matches/index.json',engineWs:(location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/ws'};`); }
    if (u.pathname === '/matches/index.json') {
      let list = []; try { list = await (await fetch(ENGINE + '/api/replays')).json(); } catch (e) { /* engine down */ }
      const matches = list.filter((f) => f.endsWith('.json')).map((f) => ({ file: 'matches/' + f, title: f.replace(/^match-|\.json$/g, '') }));
      const rf = list.filter((f) => f.endsWith('.jsonl')).map((f) => ({ file: 'matches/' + f, title: 'Range feed · ' + f }));
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ matches, feeds: [...feeds(), ...rf] }));
    }
    if (u.pathname.startsWith('/matches/')) { const r = await fetch(ENGINE + '/api/replays/' + encodeURIComponent(path.basename(u.pathname))); res.writeHead(r.status, { 'content-type': r.headers.get('content-type') }); return res.end(await r.text()); }
    if (u.pathname.startsWith('/feeds/')) {
      const rel = u.pathname.slice(7).split('/').map((s) => path.basename(s)).join('/'); const p = path.join(DATA, rel);
      if (!p.startsWith(DATA) || !p.endsWith('.jsonl') || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' }); return res.end(fs.readFileSync(p));
    }
    const p = path.join(PUB, path.normalize(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!p.startsWith(PUB) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  } catch (e) { res.writeHead(502); res.end(String(e)); }
}).on('upgrade', (req, sock, head) => { // proxy the engine's WebSocket so one port serves everything
  const up = net.connect(+E.port || 80, E.hostname, () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n'); up.write(head);
    up.pipe(sock); sock.pipe(up);
  });
  up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
}).listen(PORT, () => console.log(`viewer on :${PORT} (engine ${ENGINE})`));
