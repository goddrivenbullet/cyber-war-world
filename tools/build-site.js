'use strict';
// Builds the static GitHub Pages replay site in site-out/: plain HTML/JS, no server.
// usage: node tools/build-site.js [replay.json ...]   (defaults to replays in data/replays)
//   SITE_OUT=docs node tools/build-site.js --assets-only   refreshes only the viewer code in docs/ (what GitHub Pages serves) and keeps its replays
//   SITE_VERSION=N overrides the cache-bust number (default below).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..'), OUT = path.resolve(ROOT, process.env.SITE_OUT || 'site-out'), PUB = path.join(ROOT, 'viewer/public');
const ASSETS_ONLY = process.argv.includes('--assets-only');
const SITE_VERSION = process.env.SITE_VERSION || '15';
const MERGE = process.argv.includes('--merge'); // add the listed replays to the existing matches/ and index.json instead of rebuilding them from scratch
fs.mkdirSync(OUT, { recursive: true });
if (!ASSETS_ONLY) {
  if (!MERGE) fs.rmSync(path.join(OUT, 'matches'), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'matches'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'feeds'), { recursive: true });
}
for (const f of ['index.html', 'style.css', 'app.js', 'render.js', 'range.js', 'interact.js', 'units.js', 'forts.js', 'topo.js', 'globe.js', 'theme.js', 'theme.css', 'fx.js', 'fx.css', 'live-relay.js', 'logo.webp', 'logo-lg.webp', 'logo-lg.jpg', 'favicon.png', 'apple-touch-icon.jpg', 'logo.jpg']) fs.copyFileSync(path.join(PUB, f), path.join(OUT, f));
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
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
// Globe battles (map.topo.shape === 'sphere') and historical scenarios get a labelled group in the dropdown and are listed first.
function describe(r) {
  const m = r.meta, win = String(m.winner || '').toUpperCase(), tp = r.map && r.map.topo;
  if (tp && tp.shape === 'sphere') return { group: 'Globe battles', rank: 0, order: (tp.stage || 0) * 1000 + (m.seed || 0), title: `Globe · stage ${tp.stage || '?'} · seed ${m.seed} · ${win} wins · ${m.red} vs ${m.blue} (T${m.turns})` };
  if (m.scenario) return { group: 'Historical battles (flat map)', rank: 1, order: 0, title: `Historical · ${(m.card && m.card.name) || cap(m.scenario)} · ${win} wins (T${m.turns})` };
  return null;
}
for (const f of files) {
  const r = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (r.format !== 'cyber-war-replay/1') continue;
  const name = path.basename(f);
  fs.copyFileSync(f, path.join(OUT, 'matches', name));
  const gz = zlib.gzipSync(fs.readFileSync(f)).length;
  const d = describe(r);
  matches.push({ file: 'matches/' + name, ...(d ? { group: d.group, rank: d.rank, order: d.order } : {}), title: d ? d.title : r.meta.names ? `${r.meta.kind}${r.meta.size} · seed ${r.meta.seed} · ${r.meta.names.red} (red) vs ${r.meta.names.blue} (blue) → ${r.meta.names[r.meta.winner] || String(r.meta.winner).toUpperCase()} wins (T${r.meta.turns})` : `${r.meta.kind}${r.meta.size} · seed ${r.meta.seed} · ${r.meta.red} vs ${r.meta.blue} → ${String(r.meta.winner).toUpperCase()} (T${r.meta.turns})`,
    seed: r.meta.seed, red: r.meta.red, blue: r.meta.blue, winner: r.meta.winner, turns: r.meta.turns, bytes: fs.statSync(f).size, gzipBytes: gz });
}
const feeds = [];
for (const [src, dst] of [['data/sample-range-events.jsonl', 'feeds/sample-range-events.jsonl'], ['data/bloch/bb84_lane_events.jsonl', 'feeds/bloch-bb84_lane_events.jsonl']]) {
  if (fs.existsSync(path.join(ROOT, src))) { fs.copyFileSync(path.join(ROOT, src), path.join(OUT, dst)); feeds.push({ file: dst, title: 'Range feed · ' + path.basename(dst) }); }
}
let all = matches;
if (MERGE) { // keep what the site already lists (same file name = replaced by the new entry)
  const ip = path.join(OUT, 'matches', 'index.json'), old = fs.existsSync(ip) ? JSON.parse(fs.readFileSync(ip, 'utf8')) : { matches: [], feeds: [] };
  const names = new Set(matches.map((m) => m.file)); all = old.matches.filter((m) => !names.has(m.file)).concat(matches);
  if (!feeds.length) feeds.push(...(old.feeds || []));
}
// grouped entries first (globe battles, then historical), each group in its own order; everything else keeps its order below
const grouped = all.filter((m) => m.group).sort((a, b) => (a.rank || 0) - (b.rank || 0) || (a.order || 0) - (b.order || 0) || a.file.localeCompare(b.file)), rest = all.filter((m) => !m.group);
const idx = grouped.concat(rest).map((m) => { const { rank, order, ...o } = m; return o; });
fs.writeFileSync(path.join(OUT, 'matches', 'index.json'), JSON.stringify({ matches: idx, feeds }, null, 2));
console.log(`site-out: ${idx.length} matches, ${feeds.length} range feeds`);
