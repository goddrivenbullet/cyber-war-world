'use strict';
// Builds the static GitHub Pages replay site in site-out/: plain HTML/JS, no server.
// usage: node tools/build-site.js [replay.json ...]   (defaults to replays in data/replays)
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'site-out'), PUB = path.join(ROOT, 'viewer/public');
fs.rmSync(path.join(OUT, 'matches'), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'matches'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'feeds'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app.js', 'render.js', 'range.js', 'interact.js', 'units.js', 'logo.jpg']) fs.copyFileSync(path.join(PUB, f), path.join(OUT, f));
// Cache-busting: SITE_VERSION=N rewrites every ?v=N in index.html so browsers refetch scripts.
if (process.env.SITE_VERSION) { const f = path.join(OUT, 'index.html'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\?v=\d+/g, '?v=' + process.env.SITE_VERSION)); }
fs.writeFileSync(path.join(OUT, 'config.js'), "window.CW_CONFIG = { live: false, matchesIndex: 'matches/index.json' };\n");
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
let files = process.argv.slice(2);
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
  matches.push({ file: 'matches/' + name, title: `${r.meta.kind}${r.meta.size} · seed ${r.meta.seed} · ${r.meta.red} vs ${r.meta.blue} → ${String(r.meta.winner).toUpperCase()} (T${r.meta.turns})`,
    seed: r.meta.seed, red: r.meta.red, blue: r.meta.blue, winner: r.meta.winner, turns: r.meta.turns, bytes: fs.statSync(f).size, gzipBytes: gz });
}
const feeds = [];
for (const [src, dst] of [['data/sample-range-events.jsonl', 'feeds/sample-range-events.jsonl'], ['data/bloch/bb84_lane_events.jsonl', 'feeds/bloch-bb84_lane_events.jsonl']]) {
  if (fs.existsSync(path.join(ROOT, src))) { fs.copyFileSync(path.join(ROOT, src), path.join(OUT, dst)); feeds.push({ file: dst, title: 'Range feed · ' + path.basename(dst) }); }
}
fs.writeFileSync(path.join(OUT, 'matches', 'index.json'), JSON.stringify({ matches, feeds }, null, 2));
console.log(`site-out: ${matches.length} matches, ${feeds.length} range feeds`);
