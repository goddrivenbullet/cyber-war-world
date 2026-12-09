#!/usr/bin/env node
'use strict';
// AI beta testers for WARFRONT (Atlas's 50x50 split-map build-phase mode): plays the exact engine rules
// (shared/rules.js WF block via shared/warfront.js, the same driver the phone app vendors) AI-vs-AI
// nonstop across seeds, map sizes and every pairing of the 7 preset war plans, and writes beta reports
// to results/beta/ (JSON + summary.md): crashes (with seed + replay command), rule-invariant violations,
// ceiling hits, stuck units, per-turn timings by map size, balance, most-built designs, and a list of
// likely exploits / degenerate strategies.
// Env: BETA_GAMES (per batch, default 98), BETA_LOOP=1 (run batches forever), BETA_SIZES ("24,50,80,120,160x100"),
// BETA_PLANS, BETA_SEED, BETA_DEPTH (AI look-ahead, default 1), BUILD_MS / BUILD_DELAY_MS (build turns =
// ceil(BUILD_MS / BUILD_DELAY_MS), 43 by default), BETA_PAUSE_MS, BETA_OUT, BETA_GAME_MS (per-game guard).
// Replay one game: node tools/beta.js --replay <seed> <W>x<H> <red plan> <blue plan>
const fs = require('fs'), path = require('path');
const WF = require('../shared/warfront');
const R = WF.R;
const Q = '\u0060';
const env = process.env;
const OUT = env.BETA_OUT || path.join(__dirname, '..', 'results', 'beta');
const SIZES = (env.BETA_SIZES || '24,50,50,50,80,120').split(',').map((s) => { const [w, h] = s.trim().split('x').map(Number); return { W: w, H: h || w }; });
const PLANS = (env.BETA_PLANS || WF.PRESETS.join(',')).split(',').map((s) => s.trim()).filter((s) => WF.PRESETS.includes(s));
const PAIRS = []; for (const a of PLANS) for (const b of PLANS) PAIRS.push([a, b]);
const DEPTH = +(env.BETA_DEPTH || 1);
const BUILD_TURNS = WF.buildTurnsFor(+(env.BUILD_MS || WF.BUILD_MS), +(env.BUILD_DELAY_MS || WF.TURN_DELAY_MS)); // the engine paces wall-up turns with BUILD_DELAY_MS
const STUCK_TURNS = +(env.BETA_STUCK_TURNS || 25), GAME_MS = +(env.BETA_GAME_MS || 300000);
const norm = (v) => v.replace(/\d+(\.\d+)?/g, 'N');
const CEILING_MAX = +(env.BETA_TURN_CEILING || 5000);

function playOne(g) {
  const rec = { seed: g.seed, W: g.W, H: g.H, red: g.red, blue: g.blue, depth: DEPTH, buildTurns: BUILD_TURNS };
  const viol = new Map(), stuckIds = new Set(), still = new Map(); let tickMs = 0, tickMax = 0, ticks = 0; const samples = [];
  const t0 = Date.now(); let m;
  const note = (turn, list) => { for (const v of list) { const k = norm(v); if (!viol.has(k)) rec.firstViolation = rec.firstViolation || { turn, msg: v }; viol.set(k, (viol.get(k) || 0) + 1); } };
  try {
    m = WF.newWarfront({ seed: g.seed, size: g.stage ? undefined : g.W, H: g.stage ? undefined : g.H, buildTurns: BUILD_TURNS, ...(g.stage ? { stage: g.stage } : {}) });
    if (g.stage) rec.stage = g.stage;
    m.st.maxTurns = CEILING_MAX;
    rec.W = m.map.W; rec.H = m.map.H;
    const plan = { red: WF.presetPlan(g.red, m, 'red'), blue: WF.presetPlan(g.blue, m, 'blue') };
    let wallTurn = null, sites = { red: 0, blue: 0 };
    while (!m.st.winner) {
      const a = performance.now();
      const orders = { red: WF.aiOrders(m, 'red', { plan: plan.red, depth: DEPTH }), blue: WF.aiOrders(m, 'blue', { plan: plan.blue, depth: DEPTH }) };
      const wasWall = m.st.wall;
      WF.step(m, orders);
      const dt = performance.now() - a; tickMs += dt; if (dt > tickMax) tickMax = dt; ticks++;
      if (samples.length < 300) samples.push(dt); else samples[(m.st.turn * 7919) % 300] = dt;
      if (wasWall && !m.st.wall) wallTurn = m.st.turn;
      for (const e of m.st.events) if (e.k === 'dcbuilt' || e.k === 'factory') sites[e.side]++;
      note(m.st.turn, WF.checkInvariants(m));
      // Stuck: a unit ordered to move somewhere else that has not moved for STUCK_TURNS turns.
      const pos = new Map(m.st.units.map((u) => [u.side + u.id, u]));
      for (const s of R.SIDES) for (const mv of orders[s].moves || []) {
        const u = pos.get(s + mv.id); if (!u || mv.to == null || mv.to === u.t) { still.delete(s + mv.id); continue; }
        const k = s + mv.id, prev = still.get(k);
        if (prev && prev.t === u.t) { prev.n++; if (prev.n >= STUCK_TURNS && !stuckIds.has(k)) { stuckIds.add(k); if (m.st.wall) rec.stuckBuild = (rec.stuckBuild || 0) + 1; else rec.stuckBattle = (rec.stuckBattle || 0) + 1; (rec.stuckSamples ||= []).length < 3 && rec.stuckSamples.push({ id: u.id, d: u.d, side: s, t: u.t, to: mv.to, turn: m.st.turn, wall: !!m.st.wall }); } }
        else still.set(k, { t: u.t, n: 1 });
      }
      if (Date.now() - t0 > GAME_MS) { rec.timeout = true; break; }
    }
    const capHit = (s) => m.st.units.filter((u) => u.side === s).length >= R.WF.unitCap;
    Object.assign(rec, { winner: m.st.winner, reason: m.st.reason, anomaly: !!m.st.anomaly, turns: m.st.turn, wallTurn, battleTurns: wallTurn != null ? m.st.turn - wallTurn : 0, breaker: m.st.brk ? m.st.brk.level : 0,
      built: m.st.built, sites, dcs: { red: m.map.dcs.filter((d) => d.home === 'red' && d.built != null).length, blue: m.map.dcs.filter((d) => d.home === 'blue' && d.built != null).length }, kills: { red: m.st.sides.red.kills, blue: m.st.sides.blue.kills }, capHit: capHit('red') || capHit('blue'), hash: WF.stateHash(m) });
  } catch (e) {
    rec.crash = { message: String(e && e.message), stack: String(e && e.stack).split('\n').slice(0, 4).join(' | '), turn: m ? m.st.turn : null, wall: m ? !!m.st.wall : null };
  }
  rec.violations = Object.fromEntries(viol); rec.stuck = stuckIds.size;
  rec.ms = Date.now() - t0; rec.tickMsAvg = ticks ? tickMs / ticks : 0; rec.tickMsMax = tickMax; rec.samples = samples;
  return rec;
}
function gameAt(i, base) {
  const size = SIZES[i % SIZES.length], pair = PAIRS[(i * 5 + Math.floor(i / PAIRS.length)) % PAIRS.length]; // 5 is coprime with 49: every pairing, both colours
  return { seed: base + i, ...size, red: pair[0], blue: pair[1] };
}
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);
function p95(arr) { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]; }
function count(a) { const o = {}; for (const x of a) o[x] = (o[x] || 0) + 1; return o; }
function pick(g) { return { seed: g.seed, size: g.W + 'x' + g.H, red: g.red, blue: g.blue }; }
function replayCmd(g) { return 'node tools/beta.js --replay ' + g.seed + ' ' + g.W + 'x' + g.H + ' ' + g.red + ' ' + g.blue; }
function analyse(games) {
  const done = games.filter((g) => !g.crash && !g.timeout);
  const A = { games: games.length, finished: done.length, crashes: games.filter((g) => g.crash).map((g) => ({ ...pick(g), crash: g.crash, replay: replayCmd(g) })), timeouts: games.filter((g) => g.timeout).map((g) => ({ ...pick(g), replay: replayCmd(g) })) };
  A.violations = {}; for (const g of games) for (const [k, n] of Object.entries(g.violations || {})) { const v = (A.violations[k] ||= { count: 0, games: 0, example: null }); v.count += n; v.games++; v.example ||= { ...pick(g), first: g.firstViolation, replay: replayCmd(g) }; }
  A.ceiling = done.filter((g) => g.anomaly || g.winner === 'draw').map((g) => ({ ...pick(g), reason: g.reason, replay: replayCmd(g) }));
  A.stuck = { games: games.filter((g) => g.stuck).length, units: games.reduce((a, g) => a + (g.stuck || 0), 0), duringBuild: games.reduce((a, g) => a + (g.stuckBuild || 0), 0), duringBattle: games.reduce((a, g) => a + (g.stuckBattle || 0), 0), examples: games.filter((g) => g.stuckBattle).concat(games.filter((g) => g.stuck && !g.stuckBattle)).slice(0, 5).map((g) => ({ ...pick(g), units: g.stuckSamples, replay: replayCmd(g) })) };
  A.reasons = count(done.map((g) => g.reason));
  const decided = done.filter((g) => g.winner === 'red' || g.winner === 'blue');
  A.redWin = pct(decided.filter((g) => g.winner === 'red').length, decided.length);
  const bt = done.map((g) => g.battleTurns).sort((a, b) => a - b);
  A.battleTurns = { median: bt[Math.floor(bt.length / 2)] || 0, p95: bt[Math.floor(bt.length * 0.95)] || 0, max: bt[bt.length - 1] || 0, under5: done.filter((g) => g.battleTurns < 5).length };
  A.breakerDecided = pct(done.filter((g) => g.breaker > 0).length, done.length);
  A.capHit = pct(done.filter((g) => g.capHit).length, done.length);
  const m = {}, ov = {};
  for (const g of decided) for (const [me, foe, side] of [[g.red, g.blue, 'red'], [g.blue, g.red, 'blue']]) {
    if (me === foe) continue; const c = ((m[me] ||= {})[foe] ||= { w: 0, n: 0 }); c.n++; if (g.winner === side) c.w++;
    const o = (ov[me] ||= { w: 0, n: 0 }); o.n++; if (g.winner === side) o.w++;
  }
  A.planWin = Object.fromEntries(Object.entries(ov).map(([k, v]) => [k, { win: pct(v.w, v.n), n: v.n }]));
  A.matrix = Object.fromEntries(Object.entries(m).map(([k, row]) => [k, Object.fromEntries(Object.entries(row).map(([f, c]) => [f, { win: pct(c.w, c.n), n: c.n }]))]));
  const built = {}; let dcs = 0, sites = 0; for (const g of done) { for (const s of ['red', 'blue']) { for (const [k, n] of Object.entries((g.built || {})[s] || {})) built[k] = (built[k] || 0) + n; dcs += g.dcs[s]; sites += g.sites[s]; } }
  const tot = Object.values(built).reduce((a, b) => a + b, 0) || 1;
  A.mostBuilt = Object.entries(built).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ design: k, total: n, share: pct(n, tot) }));
  A.sitesPerSide = { datacenters: +(dcs / Math.max(1, done.length * 2)).toFixed(2), sites: +(sites / Math.max(1, done.length * 2)).toFixed(2) };
  const bySize = {}; for (const g of games) { if (!g.samples) continue; const k = g.W + 'x' + g.H; const b = (bySize[k] ||= { games: 0, avg: 0, max: 0, samples: [], turns: 0, ms: 0 }); b.games++; b.avg += g.tickMsAvg; b.max = Math.max(b.max, g.tickMsMax); for (const x of g.samples) b.samples.push(x); b.turns += g.turns || 0; b.ms += g.ms; }
  A.turnTiming = Object.fromEntries(Object.entries(bySize).sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([k, b]) => [k, { games: b.games, avgMs: +(b.avg / b.games).toFixed(2), p95Ms: +p95(b.samples).toFixed(2), maxMs: +b.max.toFixed(1), avgTurns: Math.round(b.turns / b.games), avgGameS: +(b.ms / b.games / 1000).toFixed(1) }]));
  const ex = [];
  for (const [k, v] of Object.entries(A.planWin)) if (v.n >= 10 && v.win >= 65) ex.push(['dominant war plan', k + ' wins ' + v.win + '% of ' + v.n + ' games']);
  for (const [k, row] of Object.entries(A.matrix)) for (const [f, c] of Object.entries(row)) if (c.n >= 6 && c.win >= 85) ex.push(['hard counter', k + ' beats ' + f + ' ' + c.win + '% (n=' + c.n + ')']);
  for (const [k, v] of Object.entries(A.planWin)) if (v.n >= 10 && v.win <= 25) ex.push(['dead war plan', k + ' wins only ' + v.win + '%']);
  for (const u of A.mostBuilt) if (u.share >= 35) ex.push(['design spam', u.design + ' is ' + u.share + '% of everything produced']);
  if (done.length >= 20 && A.battleTurns.under5 / done.length > 0.1) ex.push(['instant collapse', A.battleTurns.under5 + ' games ended within 5 turns of the wall opening']);
  if (A.breakerDecided > 25) ex.push(['stall-prone', A.breakerDecided + '% of games needed the stalemate-breaker']);
  if (decided.length >= 30 && (A.redWin < 40 || A.redWin > 60)) ex.push(['colour bias', 'red wins ' + A.redWin + '%']);
  if (A.capHit > 50) ex.push(['unit cap saturation', A.capHit + '% of games ended with a side at the ' + R.WF.unitCap + '-unit cap']);
  if (A.ceiling.length) ex.push(['ceiling / draw', A.ceiling.length + ' games hit the turn ceiling or ended in a draw']);
  A.exploits = ex.map(([kind, detail]) => ({ kind, detail }));
  return A;
}
const code = (s) => Q + s + Q;
function summaryMd(A, meta) {
  const L = [];
  L.push('# Warfront AI beta report', '', 'Generated ' + meta.when + ' by ' + code('npm run beta') + ' (batch ' + meta.batch + ', ' + Math.round(meta.ms / 1000) + ' s). Rules: shared/rules.js WF block (unit cap ' + R.WF.unitCap + ', DC ' + R.WF.dcCost + ' cr, max ' + R.WF.maxDcs + ' DCs ' + R.WF.dcSpacing + ' hexes apart, factory ' + R.WF.factoryCost + ' cr, max ' + R.WF.maxFactories + ', start ' + R.WF.startCredits + ' cr), ' + BUILD_TURNS + ' build turns, AI depth ' + DEPTH + '. Same driver the phone app ships. Totals cover this run (last 5000 games).', '');
  L.push('**Games:** ' + A.games + ' (finished ' + A.finished + ') · **crashes:** ' + A.crashes.length + ' · **invariant violations:** ' + Object.keys(A.violations).length + ' kinds · **ceiling/draws:** ' + A.ceiling.length + ' · **stuck units:** ' + A.stuck.units + ' in ' + A.stuck.games + ' games (' + A.stuck.duringBuild + ' while the wall was up, ' + A.stuck.duringBattle + ' in battle) · **timeouts:** ' + A.timeouts.length, '');
  L.push('**Outcomes:** ' + Object.entries(A.reasons).map(([k, v]) => k + ' ' + v).join(', ') + ' · red wins ' + A.redWin + '% · battle turns after the wall median ' + A.battleTurns.median + ', p95 ' + A.battleTurns.p95 + ', max ' + A.battleTurns.max + ' · breaker needed in ' + A.breakerDecided + '% · unit cap hit in ' + A.capHit + '% · per side ' + A.sitesPerSide.datacenters + ' datacenters built', '');
  L.push('## Exploits / degenerate strategies', ''); if (!A.exploits.length) L.push('None flagged.'); for (const e of A.exploits) L.push('- **' + e.kind + ':** ' + e.detail); L.push('');
  L.push('## War plan win rates', '', '| war plan | win % | games |', '|---|---|---|'); for (const [k, v] of Object.entries(A.planWin).sort((a, b) => b[1].win - a[1].win)) L.push('| ' + k + ' | ' + v.win + ' | ' + v.n + ' |'); L.push('');
  const ks = Object.keys(A.matrix).sort(); L.push('Row vs column (row win %, games):', '', '| | ' + ks.join(' | ') + ' |', '|---' + '|---'.repeat(ks.length) + '|');
  for (const a of ks) L.push('| ' + a + ' | ' + ks.map((b) => (A.matrix[a][b] ? A.matrix[a][b].win + ' (' + A.matrix[a][b].n + ')' : '–')).join(' | ') + ' |'); L.push('');
  L.push('## Most-built designs', '', '| design | produced | share % |', '|---|---|---|'); for (const u of A.mostBuilt) L.push('| ' + u.design + ' | ' + u.total + ' | ' + u.share + ' |'); L.push('');
  L.push('## Per-turn timing by map size (one turn incl. both AIs, this machine)', '', '| size | games | avg ms | p95 ms | max ms | avg turns | avg game s |', '|---|---|---|---|---|---|---|'); for (const [k, v] of Object.entries(A.turnTiming)) L.push('| ' + k + ' | ' + v.games + ' | ' + v.avgMs + ' | ' + v.p95Ms + ' | ' + v.maxMs + ' | ' + v.avgTurns + ' | ' + v.avgGameS + ' |'); L.push('');
  L.push('## Crashes', ''); if (!A.crashes.length) L.push('None.'); for (const c of A.crashes.slice(0, 20)) L.push('- seed ' + c.seed + ' ' + c.size + ' ' + c.red + ' vs ' + c.blue + ': ' + c.crash.message + ' (turn ' + c.crash.turn + ') · ' + code(c.replay)); L.push('');
  L.push('## Invariant violations', ''); if (!Object.keys(A.violations).length) L.push('None.'); for (const [k, v] of Object.entries(A.violations)) L.push('- ' + code(k) + ': ' + v.count + ' times in ' + v.games + ' games · first at turn ' + (v.example.first ? v.example.first.turn : '?') + ' · ' + code(v.example.replay)); L.push('');
  L.push('## Ceiling hits, draws and stuck units', ''); if (!A.ceiling.length) L.push('No game hit the turn ceiling or ended in a draw.'); for (const c of A.ceiling.slice(0, 10)) L.push('- ' + c.reason + ': ' + code(c.replay));
  if (!A.stuck.examples.length) L.push('No stuck units (ordered to move but still for ' + STUCK_TURNS + '+ turns).'); for (const s of A.stuck.examples) L.push('- stuck: ' + JSON.stringify(s.units) + ' · ' + code(s.replay)); L.push('');
  return L.join('\n');
}
function writeReports(all, batchGames, meta) {
  fs.mkdirSync(OUT, { recursive: true });
  const A = analyse(all), B = analyse(batchGames);
  const strip = (g) => { const { samples, ...rest } = g; return rest; };
  fs.writeFileSync(path.join(OUT, 'batch-' + meta.stamp + '.json'), JSON.stringify({ meta, report: B, games: batchGames.map(strip) }, null, 1));
  fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify({ meta, report: A }, null, 1));
  fs.writeFileSync(path.join(OUT, 'summary.md'), summaryMd(A, meta));
  for (const c of B.crashes) fs.appendFileSync(path.join(OUT, 'crashes.jsonl'), JSON.stringify(c) + '\n');
  const files = fs.readdirSync(OUT).filter((f) => f.startsWith('batch-')).sort(); for (const f of files.slice(0, Math.max(0, files.length - 50))) fs.unlinkSync(path.join(OUT, f));
  return A;
}
function replay(argv) {
  const [seed, size, red, blue] = argv; const [w, h] = size.split('x').map(Number);
  const r = playOne({ seed: +seed, W: w, H: h || w, red, blue }); const { samples, ...rest } = r; console.log(JSON.stringify(rest, null, 1));
}
async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--replay') return replay(argv.slice(1));
  const N = +(env.BETA_GAMES || 98), loop = env.BETA_LOOP === '1', pause = +(env.BETA_PAUSE_MS || 0);
  let base = +(env.BETA_SEED || 1), batch = 0, all = [];
  let stop = false; process.on('SIGINT', () => { stop = true; }); process.on('SIGTERM', () => { stop = true; });
  do {
    batch++; const t0 = Date.now(), games = [];
    for (let i = 0; i < N && !stop; i++) { games.push(playOne(gameAt(i, base))); await new Promise((r) => setTimeout(r, pause)); }
    all = all.concat(games).slice(-5000); base += N;
    const when = new Date().toISOString();
    const A = writeReports(all, games, { when, stamp: when.replace(/[:.]/g, '-'), batch, ms: Date.now() - t0, seedsFrom: base - N, games: games.length });
    console.log('[beta] batch ' + batch + ': ' + games.length + ' games, crashes ' + A.crashes.length + ', violation kinds ' + Object.keys(A.violations).length + ', ceiling/draw ' + A.ceiling.length + ', stuck ' + A.stuck.units + ', red ' + A.redWin + '% -> ' + path.join(OUT, 'summary.md'));
  } while (loop && !stop);
}
if (require.main === module) main();
module.exports = { playOne, analyse, gameAt };
