'use strict';
// Authoritative world engine: runs the turn loop, serves fogged state to each AI
// commander, takes their orders, streams frames to spectators over WebSocket and
// saves replays (+ range-schema .jsonl). Everything is simulated; nothing touches a real network.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const R = require('../shared/rules');
const AI = require('../shared/ai');
const { generateMap } = require('../shared/gen');
const { replayOf } = require('../shared/match');
const { framesToRange, toJsonl } = require('../shared/rangefeed');
const WS = require('../shared/ws');
const { ZETA_SOURCE } = require('../shared/zeta');
const { loadScenario, newScenarioGame, checkScenarioVictory, scenarioCard } = require('../shared/scenario');
const { planMatch } = require('../shared/showplan'); // which battlefield each match uses: scenario > growth > curvature > flat
const { gameMargin } = require('../shared/scenario-pair');
const { OrderSources } = require('../shared/ordersrc');
const { validateOrders } = require('../shared/orders');
const Mem = require('../shared/memory'), MB = require('../shared/mapbuilder');
const { config: llmConfig, StrategyAdvisor } = require('../shared/llm');
const HW = require('../shared/hwstat');
const { SimPool } = require('../shared/simpool');

const env = (k, d) => process.env[k] ?? d;
const PORT = +env('PORT', 8080), DATA = env('DATA_DIR', path.join(__dirname, '..', 'data'));
const REPLAYS = path.join(DATA, 'replays'); fs.mkdirSync(REPLAYS, { recursive: true });
const CFG = { kind: env('MAP_KIND', 'us'), size: +env('MAP_SIZE', 40), maxTurns: +env('TURN_CEILING', 5000), orderTimeout: +env('ORDER_TIMEOUT_MS', 10000),
  turnDelay: +env('TURN_DELAY_MS', 700), buildDelay: +env('BUILD_DELAY_MS', 700), loop: env('LOOP', '1') === '1', loopPause: +env('LOOP_PAUSE_MS', 20000), maxMatches: +env('MAX_MATCHES', 0) };
let seed = +env('SEED', 1);
const MEMDIR = env('MEMORY_DIR', path.join(DATA, 'memory'));
const AUTO_MAP = env('AUTO_MAP', '0') === '1'; // winner of the last match designs the next fractal map
const BUILD_MS = +env('BUILD_MS', 30000); // WARFRONT: real-time build phase before the centre wall opens
const WARFRONT = CFG.kind === 'warfront';
// MAP_GROWTH=1 (Warfront only, off by default so the live show and old replays are unchanged): every successive match is played on
// a bigger and more curved battlefield (shared/topo.js STAGES: curved band 50, deep curve 60, cylinder 72, globe ~76, globe ~88 = cap).
// The match index is the game number inside the current KOTH round (KOTH), else the engine's match counter. MAP_STAGE=1..5 pins one
// stage. MAP_GROWTH_BY=show grows across the whole show instead (Warfront games played, kept in koth.json) so the field reaches the
// globe and stays there. MAP_CURV=<number> (with MAP_SIZE) plays a fixed curvature instead: 0 flat, 0..1 band, 1 cylinder, 2 globe.
// SCENARIO / SCENARIO_ROTATION (historical maps) take precedence over all of these: shared/showplan.js.
const TP = require('../shared/topo');
const GROWTH = WARFRONT && env('MAP_GROWTH', '0') === '1', GROWTH_STAGE = env('MAP_STAGE', ''), FIXED_CURV = WARFRONT && process.env.MAP_CURV != null ? +process.env.MAP_CURV : 0;
// DUEL="Windows,macOS": a live two-machine show. The first name is the remote commander (a process on another machine
// that joins with SIDE=auto), the second is the in-engine Overmind. Seats swap colour every match and every label,
// replay title and score uses these names instead of red/blue doctrines.
const DUEL = (process.env.DUEL || '').split(',').map((x) => x.trim()).filter(Boolean), DUEL_ON = DUEL.length === 2;
const DUEL_FLIP = Math.random() < 0.5 ? 1 : 0; // which colour the remote commander starts on
// KOTH="Windows,macOS,Desktop": king-of-the-hill. KOTH_LOCAL (macOS) is played inside the engine by Overmind, every other fighter is a remote
// commander that joins with FIGHTER=<name>. Round 1 = the first two online fighters; after that the champion defends against the fighter that sat
// out (else the last loser). A round is first to KOTH_WINS game wins (best-of-3 by default), colours swap every game, draws are replayed (KOTH_MAX_GAMES cap:
// the champion keeps the throne). A remote fighter that never registers within JOIN_TIMEOUT_MS forfeits the round. State survives restarts (koth.json).
const KOTH = (process.env.KOTH || '').split(',').map((x) => x.trim()).filter(Boolean), KOTH_ON = KOTH.length >= 2;
const KOTH_LOCAL = env('KOTH_LOCAL', 'macOS'), KOTH_WINS = +env('KOTH_WINS', 2), KOTH_MAX_GAMES = +env('KOTH_MAX_GAMES', 5), JOIN_TIMEOUT = +env('JOIN_TIMEOUT_MS', 90000);
const NAMES = KOTH_ON ? KOTH : DUEL_ON ? DUEL : null;
const K = { round: 1, game: 0, champion: null, pair: null, lastSat: null, series: {}, history: [], flip: Math.random() < 0.5 ? 1 : 0 };
const KOTH_FILE = path.join(DATA, 'koth.json');
if (KOTH_ON) { try { Object.assign(K, JSON.parse(fs.readFileSync(KOTH_FILE, 'utf8'))); } catch (e) { /* first run */ } }
const saveK = () => { try { fs.writeFileSync(KOTH_FILE, JSON.stringify(K)); } catch (e) { /* read-only data dir: state just will not survive a restart */ } };
const BOOT = Date.now();
const hb = {}; // fighter -> last time its commander asked /api/seats (heartbeat)
const online = (f) => f === KOTH_LOCAL || !!(hb[f] && Date.now() - hb[f] < 20000);
function pickPair() {
  if (K.champion && !online(K.champion)) { console.log(new Date().toISOString(), 'champion ' + K.champion + ' is offline: the throne is vacant'); K.champion = null; }
  const on = KOTH.filter(online);
  if (!K.champion) { // opening round: the first two names (Windows vs macOS) get 60 s to show up before anyone else may take the seats
    const first = KOTH.slice(0, 2);
    if (!K.history.length && first.every(online)) return first;
    if (!K.history.length && Date.now() - BOOT < 60000) return null;
    return on.length >= 2 ? [on[0], on[1]] : null;
  }
  const cands = on.filter((f) => f !== K.champion); if (!cands.length) return null;
  return [K.champion, cands.includes(K.lastSat) ? K.lastSat : cands[0]];
}
function showState() {
  if (!KOTH_ON) return undefined;
  return { format: 'koth', fighters: KOTH, local: KOTH_LOCAL, round: K.round, game: K.game + 1, winsToTake: KOTH_WINS, maxGames: KOTH_MAX_GAMES, champion: K.champion, pair: K.pair, series: K.series, history: K.history.slice(-8), waiting: !K.pair, online: Object.fromEntries(KOTH.map((f) => [f, online(f)])) };
}
function kothAfterGame(winnerSide, names) {
  const [a, b] = K.pair; K.game++;
  const wf = winnerSide === 'red' || winnerSide === 'blue' ? names[winnerSide] : null;
  if (wf) K.series[wf] = (K.series[wf] || 0) + 1;
  const decided = !!wf && K.series[wf] >= KOTH_WINS;
  if (decided || K.game >= KOTH_MAX_GAMES) {
    const w = decided ? wf : K.champion || a, sa = K.series[a] || 0, sb = K.series[b] || 0;
    K.history.push({ round: K.round, a, b, winner: w, score: sa + '-' + sb });
    K.lastSat = KOTH.find((f) => f !== a && f !== b) || null;
    K.champion = w; K.round++; K.pair = null; K.game = 0; K.series = {};
  }
  saveK();
}
function kothForfeit(missing) {
  for (const f of missing) hb[f] = 0;
  if (K.champion && missing.includes(K.champion)) K.champion = null;
  K.history.push({ round: K.round, a: K.pair[0], b: K.pair[1], winner: null, score: 'no-show: ' + missing.join(',') });
  K.pair = null; K.game = 0; K.series = {}; saveK();
}
// BUDGET_PCT>0: the ENGINE enforces one per-turn compute budget for every non-human commander = BUDGET_PCT x BUILD_DELAY_MS (wall up) or TURN_DELAY_MS (war).
// Orders that miss it are discarded and the side repeats its last orders (minus builds). Turn pace stays max(delay, compute).
// SEARCH_WORKERS>0: the in-engine Overmind searches with that many worker threads (parallel iterative-deepening look-ahead inside its budget).
const BUDGET_PCT = +env('BUDGET_PCT', 0), SEARCH_WORKERS = +env('SEARCH_WORKERS', 0), SEARCH_MAX_DEPTH = +env('SEARCH_MAX_DEPTH', 0) || undefined, SEARCH_MAX_WIDTH = +env('SEARCH_MAX_WIDTH', 8), SEARCH_REPLIES = Math.max(1, +env('SEARCH_REPLIES', 1)), OM_SAFETY = +env('OVERMIND_SAFETY_MS', 60);
const POOL = SEARCH_WORKERS > 0 ? new SimPool(SEARCH_WORKERS) : null;
const OM_LLM = env('OVERMIND_LLM', '0') === '1' ? new StrategyAdvisor(llmConfig({ ...process.env, AI_MODEL: env('OVERMIND_MODEL', 'qwen3:8b'), OLLAMA_URL: env('OVERMIND_OLLAMA_URL', 'http://127.0.0.1:11434'), LLM_TIMEOUT_MS: env('OVERMIND_LLM_TIMEOUT_MS', '20000'), LLM_EVERY_N_TURNS: env('OVERMIND_LLM_EVERY', '5') }), (m) => console.log(new Date().toISOString(), '[overmind-llm] ' + m)) : null;
let omLlmMatch = null;
const slug = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');
function sideSummary(s) {
  const st = M.st, u = st.units.filter((x) => x.side === s && x.hp > 0), by = {};
  for (const x of u) by[x.d] = (by[x.d] || 0) + 1;
  return `${s.toUpperCase()} dcs=${R.dcCount(st, s)} factories=${by.factory || 0} units=${u.length} credits=${Math.round(st.sides[s].credits)} ${JSON.stringify(by)}`;
}
let nextParams = null, lastBuilder = null, matchNo = 0;
const SCENARIO = process.env.SCENARIO ? loadScenario(process.env.SCENARIO) : null;
const SRC = new OrderSources(); // per-side order source: ai (default) | human | replay
SRC.searchProvider = () => { // same clock as the remote commander: the turn's budget, minus a small safety margin
  if (!POOL || !M || !M.budget) return null;
  POOL.setMap(M.map, M.id + ':' + M.map.dcs.length);
  return { pool: POOL, deadline: M.turnT0 + M.budget - OM_SAFETY, maxDepth: SEARCH_MAX_DEPTH, maxWidth: SEARCH_MAX_WIDTH, replies: SEARCH_REPLIES, reserveMs: 100 };
};
SRC.advisorFor = (side, matchId) => { if (!OM_LLM) return null; if (omLlmMatch !== matchId) { omLlmMatch = matchId; OM_LLM.hint = null; OM_LLM.lastAsked = -1e9; } return OM_LLM; };

let M = null; // current match
const clients = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const broadcast = (msg) => { const s = JSON.stringify(msg); for (const c of clients) c.open ? c.send(s) : clients.delete(c); };
const log = (...a) => console.log(new Date().toISOString(), ...a);

function newMatch() {
  let map, st, card = null;
  // SCENARIO_ROTATION wiring (docs-dev/SCENARIO-SHOW-INTEGRATION.md): shared/showplan.js calls scenarioForMatch(env, matchIndex)
  const plan = planMatch({ env: process.env, koth: KOTH_ON ? { round: K.round, game: K.game, fieldGames: K.fieldGames | 0 } : null, duel: DUEL_ON, matchNo, warfront: WARFRONT });
  if (SCENARIO) { ({ map, state: st } = newScenarioGame(SCENARIO)); card = scenarioCard(SCENARIO); }
  else if (plan.source === 'scenario') {
    ({ map, state: st } = newScenarioGame(plan.pick.scenario)); card = scenarioCard(plan.pick.scenario);
    log('historical scenario: ' + card.name + ' (rotation round ' + plan.pick.round + (plan.pick.swapped ? ', colours swapped' : '') + '): red = ' + card.red.short + ', blue = ' + card.blue.short);
  } else {
    const g = GROWTH && plan.source === 'growth' ? plan.stage : null;
    map = nextParams ? generateMap({ kind: 'fractal', ...nextParams })
      : g ? generateMap({ kind: CFG.kind, size: g.size, seed, curv: g.curv, stage: g.stage })
        : generateMap({ kind: CFG.kind, size: CFG.size, seed, ...(FIXED_CURV > 0 ? { curv: FIXED_CURV } : {}) });
    if (nextParams) seed = map.seed;
    st = R.newGame(map, { seed, maxTurns: CFG.maxTurns });
  }
  let names = null;
  if (KOTH_ON) {
    const [a, b] = K.pair, aRed = (K.game + K.flip) % 2 === 0;
    names = { red: aRed ? a : b, blue: aRed ? b : a };
    for (const s of R.SIDES) SRC.sources[s] = names[s] === KOTH_LOCAL ? 'overmind' : 'ai';
  } else if (DUEL_ON) { // alternate seats: the remote commander is 'ai' (waits for a registration), Overmind is played inside the engine
    const remoteRed = (matchNo + DUEL_FLIP) % 2 === 0;
    SRC.sources.red = remoteRed ? 'ai' : 'overmind'; SRC.sources.blue = remoteRed ? 'overmind' : 'ai';
    names = { red: remoteRed ? DUEL[0] : DUEL[1], blue: remoteRed ? DUEL[1] : DUEL[0] };
  }
  M = { id: `m${Date.now().toString(36)}-${seed}`, seed, map, st, card, frames: [R.frame(st, map)], orders: {}, registered: M && !DUEL_ON && !KOTH_ON ? M.registered : {}, names, phase: 'starting', done: false, buildEnds: null, mapRev: st.mapRev | 0 };
  if (map.topo) log(`map growth: stage ${map.topo.stage || '-'} ${map.topo.shape} curvature ${map.topo.curv} cells ${map.W * map.H} unit cap ${R.wfOf(map).unitCap}`);
  log(`match ${M.id} kind=${map.kind} size=${map.W}x${map.H} land=${map.landCount} dcs=${map.dcs.length} zeros=${ZETA_SOURCE}`);
  broadcast(hello());
}
// Resolve a non-AI side's orders (human: waits up to HUMAN_TIMEOUT_MS then falls back to AI or hold; replay: recorded orders).
async function collectFromSource(side, aiFallback) { return SRC.get(side, M.st, M.map, M.id, aiFallback, sleep); }

const topoMeta = (m) => (m.topo ? { shape: m.topo.shape, stage: m.topo.stage || null, curv: m.topo.curv, cells: m.W * m.H, size: (m.params && m.params.size) || m.W, unitCap: R.wfOf(m).unitCap } : undefined);
const meta = () => ({ wall: !!M.st.wall, fortify: !!M.st.fortify, matchId: M.id, seed: M.seed, kind: M.map.kind, size: (M.map.topo && M.map.params && M.map.params.size) || M.map.W, topo: topoMeta(M.map), scenario: M.card || undefined, red: M.names ? M.names.red : M.registered.red?.doctrine || '?', blue: M.names ? M.names.blue : M.registered.blue?.doctrine || '?', names: M.names || undefined, show: showState(), winner: M.st.winner, reason: M.st.reason, turns: M.st.turn });
// Live "compute" readout: per side, what the machine behind it is doing (remote commander reports its own numbers with its orders).
const num = (v, lo, hi) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : null);
function cleanTele(t) { t = t && typeof t === 'object' ? t : {}; return { cpu: num(t.cpu, 0, 100), gpu: num(t.gpu, 0, 100), ram: num(t.ram, 0, 100), cores: num(t.cores, 1, 512), depth: num(t.depth, 0, 99), width: num(t.width, 0, 99), macros: num(t.macros, 0, 9999), ms: num(t.ms, 0, 600000), workers: num(t.workers, 0, 512), replies: num(t.replies, 0, 99), llm: typeof t.llm === 'string' ? t.llm.slice(0, 40) : null, model: typeof t.model === 'string' ? t.model.slice(0, 30) : null }; }
function computeOut(took) {
  const out = {};
  for (const s of R.SIDES) {
    const name = M.names ? M.names[s] : (M.registered[s]?.doctrine || SRC.sources[s]);
    let t;
    if (SRC.sources[s] === 'ai') t = { ...(M.tele[s] || {}), ms: M.orderMs[s] ?? null };
    else { const info = SRC.lastInfo[s] || {}, hs = HW.snapshot(); t = { cpu: hs.cpu, gpu: hs.gpu, ram: hs.ram, cores: hs.cores, ...(info.search || {}), ms: took && took[s] != null ? took[s] : null, workers: POOL ? POOL.size : null, llm: info.llm ? (info.llm.hint ? 'hint active' : 'asking') : null, model: info.llm ? OM_LLM && OM_LLM.cfg.model : null }; }
    out[s] = { name, src: SRC.sources[s], budget: M.budget || null, late: !!(M.late && M.late[s]), lateTurns: (M.lateCount && M.lateCount[s]) || 0, ...t };
  }
  return out;
}
const hello = () => ({ type: 'hello', meta: meta(), map: replayOf({ map: M.map, cfg: { red: {}, blue: {} }, frames: [] }).map, frames: M.frames });

async function run() {
  let played = 0;
  for (;;) {
    if (KOTH_ON) { // pick the next pair (first two online fighters, then champion vs challenger); wait while nobody can challenge
      while (!K.pair) {
        const p = pickPair();
        if (p) { K.pair = p; K.game = 0; K.series = {}; K.flip = Math.random() < 0.5 ? 1 : 0; saveK(); log(`ROUND ${K.round}: ${p[0]} vs ${p[1]} (first to ${KOTH_WINS}; champion: ${K.champion || 'none yet'})`); break; }
        if (M) broadcast({ type: 'show', show: showState() });
        await sleep(2000);
      }
    }
    newMatch();
    const joinT0 = Date.now(); let noShow = null;
    while (!R.SIDES.every((s) => M.registered[s] || SRC.sources[s] !== 'ai')) { // human/replay/overmind sides need no AI commander
      await sleep(250);
      if (KOTH_ON && Date.now() - joinT0 > JOIN_TIMEOUT) { noShow = R.SIDES.filter((s) => SRC.sources[s] === 'ai' && !M.registered[s]).map((s) => M.names[s]); break; }
    }
    if (noShow) { log(`no-show after ${JOIN_TIMEOUT / 1000}s: ${noShow.join(', ')}; round abandoned`); kothForfeit(noShow); broadcast({ type: 'show', show: showState() }); continue; }
    var doc = (s) => (M.registered[s] ? M.registered[s].doctrine : SRC.sources[s]);
    log(`commanders ready: red=${doc('red')} blue=${doc('blue')}`);
    if (M.st.wall) { M.buildEnds = Date.now() + BUILD_MS; log(`BUILD PHASE: ${BUILD_MS / 1000}s, wall closed; each side builds its own half (${M.map.topo ? M.map.topo.shape + ' ' + M.map.W * M.map.H + ' cells' : M.map.W + 'x' + M.map.H + ', wall cols ' + M.map.wall.q0 + '-' + M.map.wall.q1})`); }
    let wallNote = null;
    while (!M.st.winner) {
      if (M.st.wall && Date.now() >= M.buildEnds) { // build phase over: the wall comes down
        M.st.wall = false;
        log(`WALL OPEN at T${M.st.turn} after ${BUILD_MS / 1000}s build phase`); for (const s of R.SIDES) log('  built ' + sideSummary(s));
        wallNote = 'THE WALL IS DOWN: war begins';
      }
      const delayMs = M.st.wall ? CFG.buildDelay : CFG.turnDelay, budget = BUDGET_PCT > 0 ? Math.round(BUDGET_PCT * delayMs) : 0;
      M.orders = {}; M.phase = 'orders'; const t0 = Date.now(); M.turnT0 = t0; M.budget = budget; M.orderMs = {}; M.tele = M.tele || {}; M.late = {}; M.lastOrders = M.lastOrders || {};
      const aiSides = R.SIDES.filter((s) => SRC.sources[s] === 'ai');
      // Non-AI sides (Overmind, human, replay) start computing NOW, on the same clock as the remote commander.
      const pend = {}, took = {};
      for (const s of R.SIDES) {
        if (SRC.sources[s] === 'ai') continue;
        const aiFallback = () => AI.decide(R.sideView(M.st, M.map, s), M.map, { doctrine: M.registered[s]?.doctrine || 'balanced' }).orders;
        pend[s] = collectFromSource(s, aiFallback).then((g) => { took[s] = Date.now() - t0; return g; });
      }
      const limit = budget || CFG.orderTimeout;
      while (!aiSides.every((s) => M.orders[s]) && Date.now() - t0 < limit) await sleep(10); // only AI commanders are awaited here
      // Non-AI sides: human orders submitted over HTTP (validated like AI orders) or replay orders.
      for (const s of R.SIDES) {
        if (SRC.sources[s] === 'ai') continue;
        const got = await pend[s];
        M.orders[s] = got.orders; if (got.from !== s) log(`T${M.st.turn} ${s} orders from ${got.from}`);
        if (budget && got.from === 'overmind') { M.orderMs[s] = took[s]; if (took[s] > budget + 100) { delete M.orders[s]; M.late[s] = took[s]; } }
      }
      if (budget) for (const s of aiSides) if (!M.orders[s]) M.late[s] = M.late[s] || Date.now() - t0; // remote commander missed the clock
      for (const s of Object.keys(M.late)) { // over budget: repeat last orders (no new builds), never wait
        const lo = M.lastOrders[s]; M.orders[s] = lo ? { ...lo, builds: [] } : {};
        if (M.st.turn % 10 === 0) log(`T${M.st.turn} ${s} over its ${budget}ms budget (${M.late[s]}ms): repeating last orders`);
        M.lateCount = M.lateCount || {}; M.lateCount[s] = (M.lateCount[s] || 0) + 1;
      }
      M.phase = 'resolving';
      const clean = {};
      for (const s of R.SIDES) { clean[s] = validateOrders(M.orders[s] || {}, M.st, M.map, s).orders; M.lastOrders[s] = clean[s]; }
      R.resolveTurn(M.st, M.map, clean);
      if (!M.st.winner) { const v = checkScenarioVictory(M.st, M.map); if (v) { M.st.winner = v.winner; M.st.reason = v.reason; } }
      const f = R.frame(M.st, M.map);
      if (M.st.wall) f.buildLeft = Math.max(0, Math.ceil((M.buildEnds - Date.now()) / 1000));
      if (wallNote) { f.log.unshift(wallNote); f.events.push({ k: 'wallopen' }); wallNote = null; }
      M.frames.push(f);
      if ((M.st.mapRev | 0) !== M.mapRev) { M.mapRev = M.st.mapRev | 0; broadcast(hello()); } // new datacenters: viewers reload the map
      else broadcast({ type: 'frame', frame: f });
      M.lastCompute = computeOut(took); broadcast({ type: 'compute', compute: M.lastCompute }); if (KOTH_ON) broadcast({ type: 'show', show: showState() });
      if (M.st.wall && M.st.turn % 5 === 0) log(`BUILD T${M.st.turn} (${f.buildLeft}s left) | ${sideSummary('red')} | ${sideSummary('blue')}`);
      if (M.st.turn % 10 === 0 || M.st.winner) log(`T${M.st.turn} red dc=${f.stats.red.dcs} terr=${(f.stats.red.terr * 100).toFixed(1)}% | blue dc=${f.stats.blue.dcs} terr=${(f.stats.blue.terr * 100).toFixed(1)}%`);
      await sleep(budget ? Math.max(0, delayMs - (Date.now() - t0)) : delayMs); // BUILD_DELAY_MS paces wall-up turns (so ~BUILD_MS/BUILD_DELAY_MS build turns fit); TURN_DELAY_MS paces the war
    }
    const rep = replayOf({ map: M.map, frames: M.frames, cfg: M.names ? { red: { doctrine: M.names.red }, blue: { doctrine: M.names.blue } } : { red: M.registered.red || { doctrine: SRC.sources.red }, blue: M.registered.blue || { doctrine: SRC.sources.blue } }, winner: M.st.winner, reason: M.st.reason, turns: M.st.turn }, { matchId: M.id, source: 'engine-live', ...(M.names ? { names: M.names } : {}), ...(KOTH_ON ? { round: K.round, game: K.game + 1 } : {}) });
    const base = `match-${CFG.kind}${M.map.topo ? M.map.topo.shape + ((M.map.params && M.map.params.size) || M.map.W) : M.map.W}-seed${M.seed}-${M.names ? slug(M.names.red) : doc('red')}-vs-${M.names ? slug(M.names.blue) : doc('blue')}-${Date.now().toString(36)}`;
    fs.writeFileSync(path.join(REPLAYS, base + '.json'), JSON.stringify(rep));
    fs.writeFileSync(path.join(REPLAYS, base + '.range.jsonl'), toJsonl(framesToRange(M.map, M.frames)));
    log(`MATCH OVER: winner=${M.st.winner} (${M.st.reason}) in ${M.st.turn} turns -> ${base}.json`);
    if (M.card) { try { M.card.margin = +gameMargin(M.st, M.map).toFixed(4); log('scenario ' + M.card.id + ': strength margin ' + M.card.margin + ' (red-positive; the pair tie-break)'); } catch (e) { /* margin is informational */ } }
    else if (KOTH_ON) K.fieldGames = (K.fieldGames | 0) + 1; // MAP_GROWTH_BY=show counts Warfront games across the whole show (koth.json)
    broadcast({ type: 'end', meta: meta() }); M.done = true;
    if (KOTH_ON) { kothAfterGame(M.st.winner, M.names); log(`ROUND ${K.round}${K.pair ? ' game ' + (K.game + 1) : ''}: champion ${K.champion || 'none yet'}; series ${JSON.stringify(K.series)}`); broadcast({ type: 'show', show: showState() }); }
    played++;
    if (!CFG.loop || (CFG.maxMatches && played >= CFG.maxMatches)) { log('engine idle (LOOP off or MAX_MATCHES reached)'); return; }
    try { Mem.recordMatch(M.st, { red: doc('red'), blue: doc('blue') }, MEMDIR); } catch (e) { log('memory update failed: ' + e.message); }
    matchNo++;
    if (AUTO_MAP && !WARFRONT) {
      const builder = MB.pickBuilder(M.st.winner, lastBuilder); lastBuilder = builder;
      let sugg = null; const c = llmConfig();
      if (c.enabled) sugg = await new StrategyAdvisor(c, log).suggestMap({ winner: builder, doctrine: M.registered[builder].doctrine, lastParams: M.map.params || null });
      nextParams = MB.chooseParams({ doctrine: M.registered[builder].doctrine, prev: M.map.params || { seed: M.seed }, index: matchNo, builder, llm: sugg });
      log(`${builder.toUpperCase()} (${M.registered[builder].doctrine}) builds the next map: ${JSON.stringify(nextParams)}${sugg ? ' (LLM suggestion blended)' : ''}`);
    } else if (WARFRONT) { seed = ((seed * 48271 + 12345 + matchNo * 7919) % 999983) + 1; log(`next warfront battlefield: seed ${seed} (fresh terrain; both sides design their own half)`); }
    else seed++;
    await sleep(CFG.loopPause);
  }
}

function body(req) { return new Promise((res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch (e) { res({}); } }); }); }
function send(res, code, obj, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'access-control-allow-origin': '*' });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
}
// Optional private-network hardening (off by default, so the sealed docker arena is unchanged):
//   HOST=<ip>       bind only that interface (e.g. a Tailscale 100.x address) instead of every interface
//   ALLOW_IPS=a,b   answer only these peer addresses (IPv4, ::ffff: prefix ignored); every other peer is dropped
//   SPECTATOR_IPS=c  read-only peers (e.g. the public viewer's host): they may GET health, map, frames, replays, score and /ws, nothing else
const ALLOW = (process.env.ALLOW_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
const SPEC = (process.env.SPECTATOR_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
const peerRole = (sock) => {
  if (!ALLOW.length && !SPEC.length) return 'full';
  const ip = String(sock.remoteAddress || '').replace(/^::ffff:/, '');
  return ALLOW.includes(ip) ? 'full' : SPEC.includes(ip) ? 'spec' : null;
};
// Per-CONNECTION role (a viewer and a commander can share one IP, e.g. the desktop). Two optional, independent downgrades to read-only:
//   X-CW-Spectator: 1        the viewer proxy adds this to every request it forwards and strips any commander credential, so its connections are read-only
//   COMMANDER_TOKEN=<secret> when set on the engine, commander (full) rights also need the same secret in the X-CW-Commander-Token header
//                            (or Authorization: Bearer <secret>). Kept in local env only, never committed or logged. Unset = old behaviour.
const CMD_TOKEN = process.env.COMMANDER_TOKEN || '';
const sameSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const connRole = (req) => {
  const base = peerRole(req.socket);
  if (base !== 'full') return base;
  if (String(req.headers['x-cw-spectator'] || '') === '1') return 'spec';
  if (CMD_TOKEN) {
    const h = req.headers['x-cw-commander-token'], auth = String(req.headers['authorization'] || '');
    const got = typeof h === 'string' ? h : auth.replace(/^Bearer\s+/i, '') === auth ? '' : auth.replace(/^Bearer\s+/i, '');
    if (!got || !sameSecret(got, CMD_TOKEN)) return 'spec';
  }
  return base;
};
const SPEC_OK = (p) => p === '/api/health' || p === '/api/map' || p === '/api/frames' || p === '/api/score' || p === '/api/index' || p === '/api/range-events' || p === '/api/replays' || p.startsWith('/api/replays/');
// Finished-match ledger straight from the replay files on disk (meta sits at the head of each file; read once, remembered).
const metaCache = {};
function replayMeta(f) {
  if (metaCache[f]) return metaCache[f];
  try {
    const fd = fs.openSync(path.join(REPLAYS, f), 'r'); const b = Buffer.alloc(4096); const n = fs.readSync(fd, b, 0, 4096, 0); fs.closeSync(fd);
    const t = b.slice(0, n).toString('utf8'), i = t.indexOf('"meta"'); if (i < 0) return null;
    const j = t.indexOf('{', i); let depth = 0, k = j; for (; k < t.length; k++) { if (t[k] === '{') depth++; else if (t[k] === '}' && --depth === 0) break; }
    if (j < 0 || depth) return null; return (metaCache[f] = JSON.parse(t.slice(j, k + 1)));
  } catch (e) { return null; }
}
const matchFiles = () => fs.readdirSync(REPLAYS).filter((f) => /^match-.*\.json$/.test(f)).map((f) => ({ f, t: fs.statSync(path.join(REPLAYS, f)).mtimeMs })).sort((a, b) => b.t - a.t);
function scoreSummary() {
  let red = 0, blue = 0, draws = 0; const byName = {}; if (NAMES) for (const n of NAMES) byName[n] = 0;
  for (const { f } of matchFiles()) {
    const m = replayMeta(f); if (!m) continue; const w = String(m.winner || '').toLowerCase();
    if (w === 'red') red++; else if (w === 'blue') blue++; else if (w === 'draw') draws++; else continue;
    const nm = m.names && m.names[w]; if (nm) byName[nm] = (byName[nm] || 0) + 1;
  }
  return { redWins: red, blueWins: blue, draws, matches: red + blue + draws, updatedAt: new Date().toISOString(), persisted: true, duel: NAMES, byName };
}
function replayIndex() {
  return matchFiles().slice(0, 80).map(({ f }) => {
    const m = replayMeta(f); if (!m) return { file: f, title: f.replace(/^match-|\.json$/g, '') };
    const w = String(m.winner || '').toLowerCase(), nm = m.names && m.names[w];
    return { file: f, title: (m.round ? 'R' + m.round + ' G' + m.game + ' · ' : '') + m.kind + m.size + ' · seed ' + m.seed + ' · ' + m.red + ' (red) vs ' + m.blue + ' (blue) → ' + (w === 'draw' ? 'DRAW' : (nm || w.toUpperCase()) + ' wins') + ' (T' + m.turns + ')' };
  });
}

// Duplicate-commander guard: each commander process sends its own X-CW-Client id. The newest process that registers for a seat owns it;
// orders from a different id for that seat are refused (409 superseded) so two commanders never play the same seat. Clients without the header (older commanders) are unaffected
// unless a newer one with an id has registered for that seat.
const seatOwner = {}; // side -> { id, at }
function clientId(req) { const h = req.headers['x-cw-client']; return typeof h === 'string' && h.length <= 80 ? h : null; }
function claimSeat(side, req) { const id = clientId(req); if (id) seatOwner[side] = { id, at: Date.now() }; } // a register without an id (older commander) does not displace a newer owner
function seatTakenByOther(side, req) { const o = seatOwner[side]; if (!o) return false; const id = clientId(req); return id !== o.id; }
const server = http.createServer(async (req, res) => {
  const role = connRole(req);
  if (!role) return req.socket.destroy();
  if (role === 'spec' && !(req.method === 'GET' && SPEC_OK(new URL(req.url, 'http://x').pathname))) return send(res, 403, { error: 'read-only spectator' });
  const u = new URL(req.url, 'http://x'), side = u.searchParams.get('side');
  try {
    if (u.pathname === '/api/health') return send(res, 200, { ok: true, match: M && meta(), clients: clients.size, compute: (M && M.lastCompute) || null, show: showState() });
    if (u.pathname === '/api/score') return send(res, 200, scoreSummary());
    if (u.pathname === '/api/index') return send(res, 200, replayIndex());
    if (u.pathname === '/api/seats') { // a remote commander asks which colour (if any) it has this match; the call doubles as its heartbeat
      const who = u.searchParams.get('who'); if (who && KOTH.includes(who)) hb[who] = Date.now();
      if (!M) return send(res, 200, { matchId: null, side: null, ai: [] });
      const side = who && M.names ? R.SIDES.find((s) => M.names[s] === who && SRC.sources[s] === 'ai') || null : null;
      return send(res, 200, { matchId: M.id, done: !!M.st.winner, side, ai: R.SIDES.filter((s) => SRC.sources[s] === 'ai'), names: M.names || null });
    }
    if (!M) return send(res, 503, { error: 'starting' });
    if (u.pathname === '/api/map') return send(res, 200, { matchId: M.id, map: hello().map });
    if (u.pathname === '/api/state') {
      if (!R.SIDES.includes(side)) return send(res, 400, { error: 'side' });
      return send(res, 200, { matchId: M.id, turn: M.st.turn, done: !!M.st.winner, awaiting: M.phase === 'orders' && !M.orders[side] && !M.st.winner, budgetMs: M.budget || 0, elapsedMs: M.turnT0 ? Date.now() - M.turnT0 : 0, view: R.sideView(M.st, M.map, side) });
    }
    if (u.pathname === '/api/register' && req.method === 'POST') {
      const b = await body(req); if (!R.SIDES.includes(b.side)) return send(res, 400, { error: 'side' });
      claimSeat(b.side, req);
      M.registered[b.side] = { doctrine: String(b.doctrine || 'balanced').slice(0, 20), depth: b.depth, name: String(b.name || '').slice(0, 40) };
      log(`register ${b.side}: ${JSON.stringify(M.registered[b.side])}`);
      return send(res, 200, { ok: true, matchId: M.id });
    }
    if (u.pathname === '/api/orders' && req.method === 'POST') {
      const b = await body(req);
      if (R.SIDES.includes(side) && seatTakenByOther(side, req)) return send(res, 409, { error: 'superseded' });
      if (!R.SIDES.includes(side) || b.matchId !== M.id || b.turn !== M.st.turn || M.phase !== 'orders') return send(res, 409, { error: 'stale' });
      const v = validateOrders(b.orders || {}, M.st, M.map, side);
      if (SRC.sources[side] === 'human' || SRC.sources[side] === 'replay') SRC.pending[side] = { matchId: M.id, turn: M.st.turn, orders: v.orders };
      if (b.telemetry) { M.tele[side] = cleanTele(b.telemetry); }
      M.orderMs[side] = Date.now() - M.turnT0; M.orders[side] = v.orders; return send(res, 200, { ok: true, rejected: v.errors });
    }
    if (u.pathname === '/api/memory') {
      if (!R.SIDES.includes(side)) return send(res, 400, { error: 'side' });
      const doc = M.registered[side]?.doctrine || 'balanced';
      return send(res, 200, process.env.USE_MEMORY === '0' ? { weights: {}, summary: 'memory off' } : Mem.forAI(Mem.load(side, MEMDIR), doc));
    }
    if (u.pathname === '/api/frames') return send(res, 200, { meta: meta(), frames: M.frames });
    if (u.pathname === '/api/range-events') return send(res, 200, toJsonl(framesToRange(M.map, M.frames)), 'application/x-ndjson');
    if (u.pathname === '/api/replays') return send(res, 200, fs.readdirSync(REPLAYS).filter((f) => f.endsWith('.json') || f.endsWith('.jsonl')).sort().reverse());
    if (u.pathname.startsWith('/api/replays/')) {
      const f = path.basename(decodeURIComponent(u.pathname.slice(13))); const p = path.join(REPLAYS, f);
      if (!fs.existsSync(p)) return send(res, 404, { error: 'nf' });
      return send(res, 200, fs.readFileSync(p, 'utf8'), f.endsWith('.jsonl') ? 'application/x-ndjson' : 'application/json');
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: String(e) }); }
});
server.on('upgrade', (req, socket) => {
  if (!connRole(req) || !req.url.startsWith('/ws')) return socket.destroy();
  const c = WS.accept(req, socket); if (!c) return;
  clients.add(c); if (M) c.send(JSON.stringify(hello()));
});
server.listen(PORT, process.env.HOST || undefined, () => log(`engine listening on ${process.env.HOST || '*'}:${PORT}${ALLOW.length ? ' (peers allowed: ' + ALLOW.join(',') + ')' : ''}`));
run().catch((e) => { console.error(e); process.exit(1); });
