'use strict';
// OVERMIND daemon (runs on the Mac Mini under launchd). Loop:
//   1. observe: read new live-arena replays one-way (observer/feed.js) into the strategy database
//   2. learn:   one generation of evolutionary self-play vs the arena's commanders (worker threads, capped)
//   3. measure: every CKPT_EVERY generations, benchmark the champion vs the arena's best commander -> checkpoint
//   4. think:   every LLM_EVERY_MIN minutes the local Ollama model analyses the database and proposes a genome
//   5. boss:    occasionally play the separate UNBOUND boss mode (labelled, never mixed into the fair stats)
//   6. report:  status.json + summary.md
const fs = require('fs'), path = require('path'), os = require('os');
const OM = require('../shared/overmind');
const { pool } = require('./sim');
const { StrategyDB } = require('./strategydb');
const { LiveFeed } = require('./feed');
const EV = require('./evolve');
const AN = require('./analyst');
const BOSS = require('./boss');

const env = (k, d) => (process.env[k] != null && process.env[k] !== '' ? process.env[k] : d);
const HOME = env('OVERMIND_HOME', path.join(os.homedir(), 'overmind'));
const C = { workers: +env('OVERMIND_WORKERS', Math.max(2, Math.min(6, os.cpus().length - 4))), pop: +env('OVERMIND_POP', 10), games: +env('OVERMIND_GAMES', 12),
  ckptEvery: +env('OVERMIND_CKPT_EVERY', 4), benchSeeds: +env('OVERMIND_BENCH_SEEDS', 20), pauseMs: +env('OVERMIND_PAUSE_MS', 3000), size: +env('OVERMIND_MAP_SIZE', 50),
  feed: env('OVERMIND_FEED', ''), feedEveryS: +env('OVERMIND_FEED_EVERY_S', 120),   // OVERMIND_FEED: live-arena viewer URL, e.g. http://<desktop-host>.<tailnet>.ts.net:8090; empty = live observation off
  ollama: env('OLLAMA_URL', 'http://127.0.0.1:11434'), model: env('OVERMIND_MODEL', 'qwen3:8b'), llmEveryMin: +env('OVERMIND_LLM_EVERY_MIN', 30),
  bossEvery: +env('OVERMIND_BOSS_EVERY', 2), bossGames: +env('OVERMIND_BOSS_GAMES', 10), maxGens: +env('OVERMIND_MAX_GENS', 0) };
for (const d of ['checkpoints', 'db', 'analysis', 'boss', 'logs']) fs.mkdirSync(path.join(HOME, d), { recursive: true });
const log = (...a) => console.log(new Date().toISOString(), ...a);
const P = (...a) => path.join(HOME, ...a);
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const writeJ = (f, o) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o, null, 1)); fs.renameSync(t, f); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// single instance
const PID = P('daemon.pid');
try { const old = +fs.readFileSync(PID, 'utf8'); if (old && old !== process.pid) { try { process.kill(old, 0); log('already running as', old); process.exit(0); } catch (e) { /* stale */ } } } catch (e) { /* none */ }
fs.writeFileSync(PID, String(process.pid));

const S = readJ(P('state.json'), null) || { started: new Date().toISOString(), gen: 0, pop: null, arenaBest: null, checkpoints: [], hall: [], seen: [], selfplay: 0, bench: 0, llm: { calls: 0, ok: 0, last: null, lastTs: 0 }, boss: { games: 0, wins: 0, runs: [] }, pending: [], imitated: [], lastErr: null };
const db = new StrategyDB(P('db'));
const feed = new LiveFeed(C.feed, db, S.seen, log);
const W = pool(C.workers, 384);
let lastFeed = 0;
const recordGame = (src, r, who) => { if (r.error || !r.opening) return; db.add({ src, seed: r.seed, size: r.size, winner: r.winner, turns: r.turns, reason: r.reason, sides: { red: { who: who.red, opening: r.opening.red }, blue: { who: who.blue, opening: r.opening.blue } } }); };
const label = (spec) => (spec.kind === 'overmind' ? 'overmind:' + spec.genome.name : spec.kind === 'preset' ? spec.doctrine + '/' + spec.plan : 'arena:' + spec.doctrine);
const buildTurns = () => Math.max(5, Math.min(120, db.liveBuildTurns(30)));
const score = (rs, side) => rs.reduce((a, r) => a + (r.winner === side(r) ? 1 : r.winner === 'draw' ? 0.5 : 0), 0);

// Play genome g vs opponent on seeds, both colours. Returns { wr, n, rs }.
async function duel(g, opp, seeds, src, extra = {}) {
  const om = { kind: 'overmind', genome: g, counters: db.counters(), ...extra };
  const jobs = [];
  for (const seed of seeds) { jobs.push({ seed, size: C.size, buildTurns: buildTurns(), red: om, blue: opp, tag: 'red' }); jobs.push({ seed, size: C.size, buildTurns: buildTurns(), red: opp, blue: om, tag: 'blue' }); }
  const rs = await W.all(jobs);
  for (const r of rs) recordGame(src, r, r.tag === 'red' ? { red: label(om), blue: label(opp) } : { red: label(opp), blue: label(om) });
  return { wr: score(rs, (r) => r.tag) / Math.max(1, rs.length), n: rs.length, rs };
}
// Which arena commander (doctrine) is strongest: round robin, both colours.
async function findArenaBest() {
  const D = ['cyber', 'ground', 'balanced'], pts = { cyber: 0, ground: 0, balanced: 0 }, games = { cyber: 0, ground: 0, balanced: 0 }; const jobs = [];
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) for (let s = 0; s < 10; s++) { const seed = 700001 + s;
    jobs.push({ seed, size: C.size, buildTurns: buildTurns(), red: { kind: 'arena', doctrine: D[i] }, blue: { kind: 'arena', doctrine: D[j] }, a: D[i], b: D[j] });
    jobs.push({ seed, size: C.size, buildTurns: buildTurns(), red: { kind: 'arena', doctrine: D[j] }, blue: { kind: 'arena', doctrine: D[i] }, a: D[j], b: D[i] }); }
  const rs = await W.all(jobs.map((j, k) => ({ ...j, tag: k })));
  rs.forEach((r, k) => { const j = jobs[k]; games[j.a]++; games[j.b]++; if (r.winner === 'red') pts[j.a]++; else if (r.winner === 'blue') pts[j.b]++; else { pts[j.a] += 0.5; pts[j.b] += 0.5; } recordGame('self', r, { red: 'arena:' + j.a, blue: 'arena:' + j.b }); });
  const table = Object.fromEntries(D.map((d) => [d, +(pts[d] / games[d]).toFixed(3)]));
  const best = D.slice().sort((a, b) => table[b] - table[a])[0];
  S.selfplay += rs.length; return { doctrine: best, table, games: rs.length, at: new Date().toISOString() };
}
async function benchmark(g, id) {
  const seeds = Array.from({ length: C.benchSeeds }, (_, i) => 900001 + i), others = ['cyber', 'ground', 'balanced'].filter((d) => d !== S.arenaBest.doctrine);
  const best = await duel(g, { kind: 'arena', doctrine: S.arenaBest.doctrine }, seeds, 'bench');
  const half = seeds.slice(0, Math.ceil(C.benchSeeds / 2)); let gw = best.wr * best.n, gn = best.n; const per = { [S.arenaBest.doctrine]: +best.wr.toFixed(3) };
  for (const d of others) { const r = await duel(g, { kind: 'arena', doctrine: d }, half, 'bench'); gw += r.wr * r.n; gn += r.n; per[d] = +r.wr.toFixed(3); }
  S.bench += gn;
  const avgTurns = Math.round(best.rs.reduce((a, r) => a + r.turns, 0) / best.rs.length);
  return { id, epoch: S.epoch || 0, rules: S.rulesHash, gen: S.gen, t: new Date().toISOString(), genome: g.name, wrBest: +best.wr.toFixed(3), nBest: best.n, wrGauntlet: +(gw / gn).toFixed(3), nGauntlet: gn, perOpponent: per, avgTurns, buildTurns: buildTurns() };
}
function imitationGenome() {
  // Learn from the live arena: copy the opening of a recent live winner that has not been tried yet.
  try {
    const lines = fs.readFileSync(db.file, 'utf8').trim().split('\n').slice(-3000).map((l) => JSON.parse(l)).filter((r) => r.src === 'live' && (r.winner === 'red' || r.winner === 'blue') && !S.imitated.includes(r.file));
    const r = lines[lines.length - 1]; if (!r) return null; S.imitated.push(r.file); if (S.imitated.length > 500) S.imitated.shift();
    const o = r.sides[r.winner].opening, m = OM.norm(o.mix || {}), mix = {}; for (const [k, v] of Object.entries(m)) mix[k] = v * 5;
    return OM.sanitizeGenome({ ...OM.baseGenome(), name: 'live-' + String(r.seed), origin: 'live', plan: { mix, dcs: o.dcs || 4, factories: o.factories, dcPlace: o.dcDepth < 8 ? 'forward' : o.dcDepth < 14 ? 'spread' : 'rear', facPlace: 'spread', posture: 'forward' }, adapt: 0.3 });
  } catch (e) { return null; }
}
async function generation() {
  const r = EV.rngFrom(1000 + S.gen * 7919);
  if (!S.pop) S.pop = EV.initialPopulation(C.pop, 42).map((g) => ({ g, fit: null }));
  // opponents this generation: mostly the arena's best commander, the rest of the arena, fixed presets, past champions
  const seeds = Array.from({ length: Math.ceil(C.games / 2) }, (_, i) => 100000 + S.gen * 101 + i);
  const presets = Object.keys(require('../shared/ai').STRATEGIES);
  // Curriculum: once the population beats the arena easily (fitness >= 0.85), lean on the strongest openings in the
  // strategy database and on past champions so selection keeps finding real improvements.
  const hard = S.pop.some((p) => p.fit != null && p.fit >= 0.85);
  const strong = db.top(db.a.byClass, 30, 3).map((c) => c.name).filter((n) => presets.includes(n));
  const opps = seeds.map(() => { const x = r(), cut = hard ? [0.3, 0.4, 0.65] : [0.45, 0.7, 0.88];
    if (x < cut[0]) return { kind: 'arena', doctrine: S.arenaBest.doctrine };
    if (x < cut[1]) return { kind: 'arena', doctrine: ['cyber', 'ground', 'balanced'][Math.floor(r() * 3)] };
    if (x < cut[2] || !S.hall.length) { const pool = hard && strong.length ? strong : presets; return { kind: 'preset', doctrine: S.arenaBest.doctrine, plan: pool[Math.floor(r() * pool.length)] }; }
    return { kind: 'overmind', genome: S.hall[Math.floor(r() * S.hall.length)] }; });
  const jobs = [];
  S.pop.forEach((p, pi) => seeds.forEach((seed, si) => {
    const om = { kind: 'overmind', genome: p.g, counters: db.counters() };
    jobs.push({ seed, size: C.size, buildTurns: buildTurns(), red: om, blue: opps[si], tag: pi + ':red' });
    jobs.push({ seed, size: C.size, buildTurns: buildTurns(), red: opps[si], blue: om, tag: pi + ':blue' });
  }));
  const rs = await W.all(jobs); S.selfplay += rs.length;
  const pts = S.pop.map(() => 0), n = S.pop.map(() => 0);
  rs.forEach((x, k) => { const [pi, side] = String(x.tag).split(':'); n[pi]++; pts[pi] += x.winner === side ? 1 : x.winner === 'draw' ? 0.5 : 0;
    const j = jobs[k]; recordGame('self', x, { red: label(j.red), blue: label(j.blue) }); if (x.error) S.lastErr = x.error; });
  S.pop.forEach((p, i) => { const f = pts[i] / Math.max(1, n[i]); p.fit = p.fit == null ? f : 0.5 * p.fit + 0.5 * f; p.games = (p.games || 0) + n[i]; });
  S.pop.sort((a, b) => b.fit - a.fit);
  const elite = S.pop.slice(0, Math.max(2, Math.round(C.pop * 0.4)));
  const kids = [];
  while (S.pending.length && kids.length < 2) kids.push({ g: OM.sanitizeGenome(S.pending.shift()), fit: null });
  if (S.gen % 3 === 2) { const im = imitationGenome(); if (im) kids.push({ g: im, fit: null }); }
  while (elite.length + kids.length < C.pop) {
    const a = elite[Math.floor(r() * elite.length)].g, b = elite[Math.floor(r() * elite.length)].g;
    const c = r() < 0.5 ? EV.mutate(EV.crossover(a, b, r), r, 0.7) : EV.mutate(a, r, 1);
    c.name = 'g' + (S.gen + 1) + '-' + kids.length; c.parent = a.name; kids.push({ g: c, fit: null });
  }
  const top = S.pop[0];
  S.pop = elite.concat(kids); S.gen++;
  log('gen', S.gen, 'best', top.g.name, 'fit', top.fit.toFixed(3), 'games', rs.length, 'buildTurns', buildTurns());
  return top;
}
async function checkpoint() {
  const champ = S.pop.slice().filter((p) => p.fit != null).sort((a, b) => b.fit - a.fit)[0] || { g: OM.baseGenome() };
  const id = S.checkpoints.length, g = champ.g;
  const res = await benchmark(g, id);
  const file = P('checkpoints', 'ckpt-' + String(id).padStart(4, '0') + '.json');
  writeJ(file, { ...res, genome: g, counters: db.counters() }); res.file = path.basename(file);
  S.checkpoints.push(res); S.hall.push(g); if (S.hall.length > 6) S.hall.shift();
  const bestSoFar = S.checkpoints.filter((c) => (c.epoch || 0) === (S.epoch || 0)).reduce((a, c) => (!a || c.wrBest > a.wrBest || (c.wrBest === a.wrBest && c.wrGauntlet > a.wrGauntlet) ? c : a), null);
  if (bestSoFar === res) writeJ(P('champion.json'), { mode: 'normal (physics-bounded, fair rules)', checkpoint: id, ...res, genome: g, counters: db.counters() });
  log('CHECKPOINT', id, g.name, 'vs arena-best', S.arenaBest.doctrine, res.wrBest, 'gauntlet', res.wrGauntlet);
  return res;
}
async function think() {
  S.llm.lastTs = Date.now();
  if (!AN.localOnly(C.ollama)) { S.llm.last = 'refused: OLLAMA_URL must be local'; return; }
  S.llm.calls++;
  try {
    const champ = readJ(P('champion.json'), null);
    const out = await AN.analyse({ url: C.ollama, model: C.model, brief: db.brief(), champion: champ && { genome: champ.genome, wrBest: champ.wrBest }, recent: S.checkpoints.slice(-4).map((c) => ({ id: c.id, wrBest: c.wrBest, wrGauntlet: c.wrGauntlet })) });
    S.llm.ok++; S.llm.last = new Date().toISOString(); S.pending.push(out.genome);
    fs.appendFileSync(P('analysis', new Date().toISOString().slice(0, 10) + '.md'), '\n## ' + new Date().toISOString() + ' (' + C.model + ')\n' + out.analysis + '\n\nProposed genome (must prove itself in self-play): ' + JSON.stringify(out.genome) + '\n');
    log('analyst ok:', out.genome.name);
  } catch (e) { S.llm.last = 'error: ' + e.message; log('analyst failed', e.message); }
}
async function boss() {
  const champ = readJ(P('champion.json'), null); if (!champ) return;
  const res = await BOSS.run(W, { genome: champ.genome, counters: champ.counters, opponent: S.arenaBest.doctrine, games: C.bossGames, size: C.size, buildTurns: buildTurns(), seed0: 800001 + S.boss.runs.length * 50 });
  S.boss.games += res.n; S.boss.wins += res.wins; S.boss.runs.push({ t: res.t, ckpt: champ.checkpoint, n: res.n, wr: res.wr, avgTurns: res.avgTurns }); if (S.boss.runs.length > 50) S.boss.runs.shift();
  fs.appendFileSync(P('boss', 'results.jsonl'), JSON.stringify({ note: 'beyond-physics boss mode; NOT fair, NOT part of arena or balance stats', ...res }) + '\n');
  log('BOSS (UNBOUND)', res.wins + '/' + res.n);
}
function report(phase) {
  S.seen = Array.from(feed.seen).slice(-5000);
  writeJ(P('state.json'), S); db.save();
  const ck = S.checkpoints, first = ck[0], last = ck[ck.length - 1];
  const status = { updated: new Date().toISOString(), phase, pid: process.pid, workers: C.workers, generation: S.gen, selfPlayGames: S.selfplay, benchmarkGames: S.bench,
    liveMatchesObserved: db.a.live.n, feed: { url: C.feed, polls: feed.ok, lastError: feed.lastErr, score: feed.score && { red: feed.score.redWins, blue: feed.score.blueWins, matches: feed.score.matches } },
    arenaBest: S.arenaBest, epoch: S.epoch || 0, rules: S.rulesHash, checkpoints: ck.map((c) => ({ id: c.id, epoch: c.epoch || 0, note: c.note, gen: c.gen, wrBest: c.wrBest, wrGauntlet: c.wrGauntlet, n: c.nBest + '/' + c.nGauntlet, genome: c.genome })),
    llm: S.llm, model: C.model, bossUNBOUND: { games: S.boss.games, wins: S.boss.wins, note: 'separate boss mode, beyond physics, excluded from fair stats' }, db: db.brief(), lastError: S.lastErr };
  writeJ(P('status.json'), status);
  const L = [];
  L.push('# OVERMIND status', '', 'Updated ' + new Date().toString() + ' | phase: ' + phase + ' | generation ' + S.gen + ' | workers ' + C.workers, '');
  L.push('- Self-play games: ' + S.selfplay + ' | benchmark games: ' + S.bench + ' | live arena matches observed: ' + db.a.live.n + ' (feed polls ' + feed.ok + (feed.lastErr ? ', last error: ' + feed.lastErr : '') + ')');
  if (S.arenaBest) L.push('- Arena best commander (headless round robin): **' + S.arenaBest.doctrine + '** ' + JSON.stringify(S.arenaBest.table));
  L.push('- Local analyst (' + C.model + '): ' + S.llm.ok + '/' + S.llm.calls + ' analyses, last ' + S.llm.last, '- Build-phase turns used (learned from live): ' + buildTurns(), '');
  L.push('## Fair win rate by checkpoint (normal mode, same physics as everyone)', '', '| ckpt | rules epoch | gen | vs arena best | vs all arena commanders | genome |', '|---|---|---|---|---|---|');
  for (const c of ck) L.push('| ' + c.id + ' | ' + (c.epoch || 0) + ' | ' + c.gen + ' | ' + (100 * c.wrBest).toFixed(0) + '% (n=' + c.nBest + ') | ' + (100 * c.wrGauntlet).toFixed(0) + '% (n=' + c.nGauntlet + ') | ' + c.genome + (c.note ? ' (' + c.note + ')' : '') + ' |');
  const ep = ck.filter((c) => (c.epoch || 0) === (S.epoch || 0)), e0 = ep[0], e1 = ep[ep.length - 1];
  if (e0 && e1 && ep.length > 1) L.push('', 'Change within the current rules epoch (' + (S.epoch || 0) + '): ' + ((e1.wrBest - e0.wrBest) * 100).toFixed(0) + ' points vs arena best (ckpt ' + e0.id + ' -> ' + e1.id + ').');
  const champ = readJ(P('champion.json'), null);
  if (champ) L.push('', '## Champion (ckpt ' + champ.checkpoint + ')', '', JSON.stringify(champ.genome));
  const b = db.brief(); L.push('', '## Strategy database', '', 'Matches: ' + b.matches + ' ' + JSON.stringify(b.bySrc), '', 'Opening classes (win rate): ' + b.classes.map((c) => c.name + ' ' + (100 * c.wr).toFixed(0) + '% (n=' + c.n + ')').join(', '), '', 'Best layouts: ' + b.layouts.map((c) => c.name + ' ' + (100 * c.wr).toFixed(0) + '%').join(', '), '', 'Learned counters for: ' + Object.keys(b.counters).join(', '));
  L.push('', '## BOSS MODE (UNBOUND: beyond physics, NOT fair, excluded from all stats above)', '', 'Games ' + S.boss.games + ', Overmind wins ' + S.boss.wins);
  fs.writeFileSync(P('summary.md'), L.join('\n') + '\n');
}
// Rules fingerprint: when the shared rules change (git pull), the old benchmarks no longer apply, so a new epoch
// starts: re-find the arena's best commander and re-benchmark the arena-level genome and the current champion.
function rulesHash() { const h = require('crypto').createHash('sha1'); for (const f of ['rules', 'ai', 'designs', 'physics', 'gen', 'orders', 'breaker']) { try { h.update(fs.readFileSync(path.join(__dirname, '..', 'shared', f + '.js'))); } catch (e) { /* */ } } return h.digest('hex').slice(0, 10); }
async function newEpochIfRulesChanged() {
  const h = rulesHash(); if (S.rulesHash === h) return;
  // (state from before fingerprinting: its checkpoints are epoch 0 on unknown older rules, so this is a change too)
  const had = S.checkpoints.length > 0; for (const c of S.checkpoints) if (c.epoch == null) { c.epoch = 0; c.rules = S.rulesHash || 'pre-fingerprint'; }
  S.rulesHash = h; if (!had) return;
  S.epoch = (S.epoch || 0) + 1; log('RULES CHANGED -> epoch', S.epoch, h);
  S.arenaBest = await findArenaBest(); log('arena best', JSON.stringify(S.arenaBest));
  const base = await benchmark(OM.baseGenome(), S.checkpoints.length); base.note = 'epoch baseline (arena level)'; S.checkpoints.push(base);
  writeJ(P('checkpoints', 'ckpt-' + String(base.id).padStart(4, '0') + '.json'), { ...base, genome: OM.baseGenome() });
  const champ = readJ(P('champion.json'), null);
  if (champ && champ.genome) { const c = await benchmark(champ.genome, S.checkpoints.length); c.note = 'previous champion re-measured on new rules'; S.checkpoints.push(c);
    writeJ(P('checkpoints', 'ckpt-' + String(c.id).padStart(4, '0') + '.json'), { ...c, genome: champ.genome, counters: db.counters() });
    writeJ(P('champion.json'), { mode: 'normal (physics-bounded, fair rules)', checkpoint: c.id, ...c, genome: champ.genome, counters: db.counters() }); }
  for (const p of S.pop || []) p.fit = null;
  report('new rules epoch ' + S.epoch);
}
async function main() {
  log('OVERMIND starting', JSON.stringify({ ...C, home: HOME }));
  if (!C.feed) log('OVERMIND_FEED not set: live-arena observation is off (self-play and benchmarks continue)');
  process.on('SIGTERM', () => { try { report('stopped'); } catch (e) { /* */ } W.close(); try { fs.unlinkSync(PID); } catch (e) { /* */ } process.exit(0); });
  for (;;) {
    try {
      if (C.feed && Date.now() - lastFeed > C.feedEveryS * 1000) { lastFeed = Date.now(); const got = await feed.poll(); if (got) log('observed', got, 'live matches'); }
      if (S.arenaBest && S.checkpoints.length) await newEpochIfRulesChanged();
      if (!S.arenaBest) { report('finding the arena best commander'); S.arenaBest = await findArenaBest(); log('arena best', JSON.stringify(S.arenaBest)); report('baseline'); }
      if (!S.checkpoints.length) { S.pop = S.pop || EV.initialPopulation(C.pop, 42).map((g) => ({ g, fit: null })); const g0 = OM.baseGenome();
        S.rulesHash = rulesHash(); const res = await benchmark(g0, 0); writeJ(P('checkpoints', 'ckpt-0000.json'), { ...res, genome: g0 }); res.file = 'ckpt-0000.json'; S.checkpoints.push(res); writeJ(P('champion.json'), { mode: 'normal', checkpoint: 0, ...res, genome: g0, counters: {} }); report('checkpoint 0'); }
      // be polite: if the Mac is busy with other things, back off
      const load = os.loadavg()[0], ncpu = os.cpus().length;
      if (load > ncpu * 0.9) { report('paused (Mac busy, load ' + load.toFixed(1) + ')'); await sleep(60000); continue; }
      let free = Infinity; try { const s = fs.statfsSync(HOME); free = s.bavail * s.bsize; } catch (e) { /* */ }
      if (free < 2e9) { report('paused (disk under 2 GB free)'); await sleep(300000); continue; }
      await generation(); report('learning');
      if (S.gen % C.ckptEvery === 0) { await checkpoint(); report('checkpoint');
        if (C.bossEvery && (S.checkpoints.length - 1) % C.bossEvery === 0) { await boss(); report('boss'); } }
      if (Date.now() - S.llm.lastTs > C.llmEveryMin * 60000) { await think(); report('analysed'); }
      if (C.maxGens && S.gen >= C.maxGens) { log('max gens reached'); report('done (max gens)'); W.close(); try { fs.unlinkSync(PID); } catch (e) { /* */ } return; }
      await sleep(C.pauseMs);
    } catch (e) { S.lastErr = String(e && e.stack || e).slice(0, 500); log('loop error', S.lastErr); try { report('error'); } catch (x) { /* */ } await sleep(30000); }
  }
}
if (require.main === module) main();
module.exports = { C, HOME };
