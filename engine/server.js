'use strict';
// Authoritative world engine: runs the turn loop, serves fogged state to each AI
// commander, takes their orders, streams frames to spectators over WebSocket and
// saves replays (+ range-schema .jsonl). Everything is simulated; nothing touches a real network.
const http = require('http'), fs = require('fs'), path = require('path');
const R = require('../shared/rules');
const AI = require('../shared/ai');
const { generateMap } = require('../shared/gen');
const { replayOf } = require('../shared/match');
const { framesToRange, toJsonl } = require('../shared/rangefeed');
const WS = require('../shared/ws');
const { ZETA_SOURCE } = require('../shared/zeta');
const { loadScenario, newScenarioGame, checkScenarioVictory } = require('../shared/scenario');
const { OrderSources } = require('../shared/ordersrc');
const { validateOrders } = require('../shared/orders');
const Mem = require('../shared/memory'), MB = require('../shared/mapbuilder');
const { config: llmConfig, StrategyAdvisor } = require('../shared/llm');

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
function sideSummary(s) {
  const st = M.st, u = st.units.filter((x) => x.side === s && x.hp > 0), by = {};
  for (const x of u) by[x.d] = (by[x.d] || 0) + 1;
  return `${s.toUpperCase()} dcs=${R.dcCount(st, s)} factories=${by.factory || 0} units=${u.length} credits=${Math.round(st.sides[s].credits)} ${JSON.stringify(by)}`;
}
let nextParams = null, lastBuilder = null, matchNo = 0;
const SCENARIO = process.env.SCENARIO ? loadScenario(process.env.SCENARIO) : null;
const SRC = new OrderSources(); // per-side order source: ai (default) | human | replay

let M = null; // current match
const clients = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const broadcast = (msg) => { const s = JSON.stringify(msg); for (const c of clients) c.open ? c.send(s) : clients.delete(c); };
const log = (...a) => console.log(new Date().toISOString(), ...a);

function newMatch() {
  let map, st;
  if (SCENARIO) { ({ map, state: st } = newScenarioGame(SCENARIO)); }
  else {
    map = nextParams ? generateMap({ kind: 'fractal', ...nextParams }) : generateMap({ kind: CFG.kind, size: CFG.size, seed });
    if (nextParams) seed = map.seed;
    st = R.newGame(map, { seed, maxTurns: CFG.maxTurns });
  }
  M = { id: `m${Date.now().toString(36)}-${seed}`, seed, map, st, frames: [R.frame(st, map)], orders: {}, registered: M ? M.registered : {}, phase: 'starting', done: false, buildEnds: null, mapRev: st.mapRev | 0 };
  log(`match ${M.id} kind=${map.kind} size=${map.W}x${map.H} land=${map.landCount} dcs=${map.dcs.length} zeros=${ZETA_SOURCE}`);
  broadcast(hello());
}
// Resolve a non-AI side's orders (human: waits up to HUMAN_TIMEOUT_MS then falls back to AI or hold; replay: recorded orders).
async function collectFromSource(side, aiFallback) { return SRC.get(side, M.st, M.map, M.id, aiFallback, sleep); }

const meta = () => ({ wall: !!M.st.wall, matchId: M.id, seed: M.seed, kind: M.map.kind, size: M.map.W, red: M.registered.red?.doctrine || '?', blue: M.registered.blue?.doctrine || '?', winner: M.st.winner, reason: M.st.reason, turns: M.st.turn });
const hello = () => ({ type: 'hello', meta: meta(), map: replayOf({ map: M.map, cfg: { red: {}, blue: {} }, frames: [] }).map, frames: M.frames });

async function run() {
  let played = 0;
  for (;;) {
    newMatch();
    while (!R.SIDES.every((s) => M.registered[s] || SRC.sources[s] !== 'ai')) await sleep(250); // human/replay sides need no AI commander
    var doc = (s) => (M.registered[s] ? M.registered[s].doctrine : SRC.sources[s]);
    log(`commanders ready: red=${doc('red')} blue=${doc('blue')}`);
    if (M.st.wall) { M.buildEnds = Date.now() + BUILD_MS; log(`BUILD PHASE: ${BUILD_MS / 1000}s, wall closed; each side builds its own half (${M.map.W}x${M.map.H}, wall cols ${M.map.wall.q0}-${M.map.wall.q1})`); }
    let wallNote = null;
    while (!M.st.winner) {
      if (M.st.wall && Date.now() >= M.buildEnds) { // build phase over: the wall comes down
        M.st.wall = false;
        log(`WALL OPEN at T${M.st.turn} after ${BUILD_MS / 1000}s build phase`); for (const s of R.SIDES) log('  built ' + sideSummary(s));
        wallNote = 'THE WALL IS DOWN: war begins';
      }
      M.orders = {}; M.phase = 'orders'; const t0 = Date.now();
      const aiSides = R.SIDES.filter((s) => SRC.sources[s] === 'ai');
      while (!aiSides.every((s) => M.orders[s]) && Date.now() - t0 < CFG.orderTimeout) await sleep(20); // only AI commanders are awaited here
      // Non-AI sides: human orders submitted over HTTP (validated like AI orders) or replay orders.
      for (const s of R.SIDES) {
        if (SRC.sources[s] === 'ai') continue;
        const aiFallback = () => AI.decide(R.sideView(M.st, M.map, s), M.map, { doctrine: M.registered[s]?.doctrine || 'balanced' }).orders;
        const got = await collectFromSource(s, aiFallback);
        M.orders[s] = got.orders; if (got.from !== s) log(`T${M.st.turn} ${s} orders from ${got.from}`);
      }
      M.phase = 'resolving';
      const clean = {};
      for (const s of R.SIDES) clean[s] = validateOrders(M.orders[s] || {}, M.st, M.map, s).orders;
      R.resolveTurn(M.st, M.map, clean);
      if (!M.st.winner) { const v = checkScenarioVictory(M.st, M.map); if (v) { M.st.winner = v.winner; M.st.reason = v.reason; } }
      const f = R.frame(M.st, M.map);
      if (M.st.wall) f.buildLeft = Math.max(0, Math.ceil((M.buildEnds - Date.now()) / 1000));
      if (wallNote) { f.log.unshift(wallNote); f.events.push({ k: 'wallopen' }); wallNote = null; }
      M.frames.push(f);
      if ((M.st.mapRev | 0) !== M.mapRev) { M.mapRev = M.st.mapRev | 0; broadcast(hello()); } // new datacenters: viewers reload the map
      else broadcast({ type: 'frame', frame: f });
      if (M.st.wall && M.st.turn % 5 === 0) log(`BUILD T${M.st.turn} (${f.buildLeft}s left) | ${sideSummary('red')} | ${sideSummary('blue')}`);
      if (M.st.turn % 10 === 0 || M.st.winner) log(`T${M.st.turn} red dc=${f.stats.red.dcs} terr=${(f.stats.red.terr * 100).toFixed(1)}% | blue dc=${f.stats.blue.dcs} terr=${(f.stats.blue.terr * 100).toFixed(1)}%`);
      await sleep(M.st.wall ? CFG.buildDelay : CFG.turnDelay); // BUILD_DELAY_MS paces wall-up turns (so ~BUILD_MS/BUILD_DELAY_MS build turns fit); TURN_DELAY_MS paces the war
    }
    const rep = replayOf({ map: M.map, frames: M.frames, cfg: { red: M.registered.red || { doctrine: SRC.sources.red }, blue: M.registered.blue || { doctrine: SRC.sources.blue } }, winner: M.st.winner, reason: M.st.reason, turns: M.st.turn }, { matchId: M.id, source: 'engine-live' });
    const base = `match-${CFG.kind}${M.map.W}-seed${M.seed}-${doc('red')}-vs-${doc('blue')}-${Date.now().toString(36)}`;
    fs.writeFileSync(path.join(REPLAYS, base + '.json'), JSON.stringify(rep));
    fs.writeFileSync(path.join(REPLAYS, base + '.range.jsonl'), toJsonl(framesToRange(M.map, M.frames)));
    log(`MATCH OVER: winner=${M.st.winner} (${M.st.reason}) in ${M.st.turn} turns -> ${base}.json`);
    broadcast({ type: 'end', meta: meta() }); M.done = true;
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
const ALLOW = (process.env.ALLOW_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
const peerOk = (sock) => !ALLOW.length || ALLOW.includes(String(sock.remoteAddress || '').replace(/^::ffff:/, ''));
const server = http.createServer(async (req, res) => {
  if (!peerOk(req.socket)) return req.socket.destroy();
  const u = new URL(req.url, 'http://x'), side = u.searchParams.get('side');
  try {
    if (u.pathname === '/api/health') return send(res, 200, { ok: true, match: M && meta(), clients: clients.size });
    if (!M) return send(res, 503, { error: 'starting' });
    if (u.pathname === '/api/map') return send(res, 200, { matchId: M.id, map: hello().map });
    if (u.pathname === '/api/state') {
      if (!R.SIDES.includes(side)) return send(res, 400, { error: 'side' });
      return send(res, 200, { matchId: M.id, turn: M.st.turn, done: !!M.st.winner, awaiting: M.phase === 'orders' && !M.orders[side] && !M.st.winner, view: R.sideView(M.st, M.map, side) });
    }
    if (u.pathname === '/api/register' && req.method === 'POST') {
      const b = await body(req); if (!R.SIDES.includes(b.side)) return send(res, 400, { error: 'side' });
      M.registered[b.side] = { doctrine: String(b.doctrine || 'balanced').slice(0, 20), depth: b.depth, name: String(b.name || '').slice(0, 40) };
      log(`register ${b.side}: ${JSON.stringify(M.registered[b.side])}`);
      return send(res, 200, { ok: true, matchId: M.id });
    }
    if (u.pathname === '/api/orders' && req.method === 'POST') {
      const b = await body(req);
      if (!R.SIDES.includes(side) || b.matchId !== M.id || b.turn !== M.st.turn || M.phase !== 'orders') return send(res, 409, { error: 'stale' });
      const v = validateOrders(b.orders || {}, M.st, M.map, side);
      if (SRC.sources[side] === 'human' || SRC.sources[side] === 'replay') SRC.pending[side] = { matchId: M.id, turn: M.st.turn, orders: v.orders };
      M.orders[side] = v.orders; return send(res, 200, { ok: true, rejected: v.errors });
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
  if (!peerOk(socket) || !req.url.startsWith('/ws')) return socket.destroy();
  const c = WS.accept(req, socket); if (!c) return;
  clients.add(c); if (M) c.send(JSON.stringify(hello()));
});
server.listen(PORT, process.env.HOST || undefined, () => log(`engine listening on ${process.env.HOST || '*'}:${PORT}${ALLOW.length ? ' (peers allowed: ' + ALLOW.join(',') + ')' : ''}`));
run().catch((e) => { console.error(e); process.exit(1); });
