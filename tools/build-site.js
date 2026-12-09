'use strict';
// Builds the static GitHub Pages replay site in site-out/: plain HTML/JS, no server.
// usage: node tools/build-site.js [replay.json ...]   (defaults to replays in data/replays)
//   SITE_OUT=docs node tools/build-site.js --assets-only   refreshes only the viewer code in docs/ (what GitHub Pages serves) and keeps its replays
//   SITE_VERSION=N overrides the cache-bust number (default below).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..'), OUT = path.resolve(ROOT, process.env.SITE_OUT || 'site-out'), PUB = path.join(ROOT, 'viewer/public');
const ASSETS_ONLY = process.argv.includes('--assets-only');
const SITE_VERSION = process.env.SITE_VERSION || '13';
fs.mkdirSync(OUT, { recursive: true });
if (!ASSETS_ONLY) {
  fs.rmSync(path.join(OUT, 'matches'), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'matches'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'feeds'), { recursive: true });
}
for (const f of ['index.html', 'style.css', 'app.js', 'render.js', 'range.js', 'interact.js', 'units.js', 'forts.js', 'topo.js', 'globe.js', 'theme.js', 'theme.css', 'fx.js', 'fx.css', 'logo.webp', 'logo-lg.webp', 'logo-lg.jpg', 'favicon.png', 'apple-touch-icon.jpg', 'logo.jpg']) fs.copyFileSync(path.join(PUB, f), path.join(OUT, f));
// Cache-busting: rewrites every ?v=N in index.html to SITE_VERSION so browsers refetch scripts.
{ const f = path.join(OUT, 'index.html'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\?v=\d+/g, '?v=' + SITE_VERSION)); }
fs.writeFileSync(path.join(OUT, 'config.js'), "window.CW_CONFIG = { live: false, matchesIndex: 'matches/index.json' };\n");
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
if (ASSETS_ONLY) { console.log('assets refreshed in ' + path.relative(ROOT, OUT) + ' (v=' + SITE_VERSION + ')'); process.exit(0); }
let files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!files.length) {
  const dir = path.join(ROOT, 'data/replays');
  files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f));
}
const matches = [];
for (const f of files) {
  const r = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (r.format !== 'cyber-war-replay/1') continue;
  const name = path.basename(f);
  fs.copyFileSync(f, path.join(OUT, 'matches', name));
  const gz = zlib.gzipSync(fs.readFileSync(f)).length;
  matches.push({ file: 'matches/' + name, title: r.meta.names ? `${r.meta.kind}${r.meta.size} · seed ${r.meta.seed} · ${r.meta.names.red} (red) vs ${r.meta.names.blue} (blue) → ${r.meta.names[r.meta.winner] || String(r.meta.winner).toUpperCase()} wins (T${r.meta.turns})` : `${r.meta.kind}${r.meta.size} · seed ${r.meta.seed} · ${r.meta.red} vs ${r.meta.blue} → ${String(r.meta.winner).toUpperCase()} (T${r.meta.turns})`,
    seed: r.meta.seed, red: r.meta.red, blue: r.meta.blue, winner: r.meta.winner, turns: r.meta.turns, bytes: fs.statSync(f).size, gzipBytes: gz });
}
const feeds = [];
for (const [src, dst] of [['data/sample-range-events.jsonl', 'feeds/sample-range-events.jsonl'], ['data/bloch/bb84_lane_events.jsonl', 'feeds/bloch-bb84_lane_events.jsonl']]) {
  if (fs.existsSync(path.join(ROOT, src))) { fs.copyFileSync(path.join(ROOT, src), path.join(OUT, dst)); feeds.push({ file: dst, title: 'Range feed · ' + path.basename(dst) }); }
}
fs.writeFileSync(path.join(OUT, 'matches', 'index.json'), JSON.stringify({ matches, feeds }, null, 2));
console.log(`site-out: ${matches.length} matches, ${feeds.length} range feeds`);
