'use strict';
// Authoritative world engine: runs the turn loop, serves fogged state to each AI
// commander, takes their orders, streams frames to spectators over WebSocket and
// saves replays (+ range-schema .jsonl). Everything is simulated; nothing touches a real network.
const http = require('http'), fs = require('fs'), path = require('path');
const R = require('../shared/rules');
const { generateMap } = require('../shared/gen');
const { replayOf } = require('../shared/match');
const { framesToRange, toJsonl } = require('../shared/rangefeed');
const WS = require('../shared/ws');
const { ZETA_SOURCE } = require('../shared/zeta');
const Mem = require('../shared/memory'), MB = require('../shared/mapbuilder');
const { config: llmConfig, StrategyAdvisor } = require('../shared/llm');

const env = (k, d) => process.env[k] ?? d;
const PORT = +env('PORT', 8080), DATA = env('DATA_DIR', path.join(__dirname, '..', 'data'));
const REPLAYS = path.join(DATA, 'replays'); fs.mkdirSync(REPLAYS, { recursive: true });
const CFG = { kind: env('MAP_KIND', 'us'), size: +env('MAP_SIZE', 40), maxTurns: +env('MAX_TURNS', 400), orderTimeout: +env('ORDER_TIMEOUT_MS', 10000),
  turnDelay: +env('TURN_DELAY_MS', 700), loop: env('LOOP', '1') === '1', loopPause: +env('LOOP_PAUSE_MS', 20000), maxMatches: +env('MAX_MATCHES', 0) };
let seed = +env('SEED', 1);
const MEMDIR = env('MEMORY_DIR', path.join(DATA, 'memory'));
const AUTO_MAP = env('AUTO_MAP', '0') === '1'; // winner of the last match designs the next fractal map
let nextParams = null, lastBuilder = null, matchNo = 0;

let M = null; // current match
const clients = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const broadcast = (msg) => { const s = JSON.stringify(msg); for (const c of clients) c.open ? c.send(s) : clients.delete(c); };
const log = (...a) => console.log(new Date().toISOString(), ...a);

function newMatch() {
  const map = nextParams ? generateMap({ kind: 'fractal', ...nextParams }) : generateMap({ kind: CFG.kind, size: CFG.size, seed });
  if (nextParams) seed = map.seed;
  const st = R.newGame(map, { seed, maxTurns: CFG.maxTurns });
  M = { id: `m${Date.now().toString(36)}-${seed}`, seed, map, st, frames: [R.frame(st, map)], orders: {}, registered: M ? M.registered : {}, phase: 'orders', done: false };
  log(`match ${M.id} kind=${CFG.kind} size=${map.W}x${map.H} land=${map.landCount} dcs=${map.dcs.length} zeros=${ZETA_SOURCE}`);
  broadcast(hello());
}
const meta = () => ({ matchId: M.id, seed: M.seed, kind: M.map.kind, size: M.map.W, red: M.registered.red?.doctrine || '?', blue: M.registered.blue?.doctrine || '?', winner: M.st.winner, reason: M.st.reason, turns: M.st.turn });
const hello = () => ({ type: 'hello', meta: meta(), map: replayOf({ map: M.map, cfg: { red: {}, blue: {} }, frames: [] }).map, frames: M.frames });

async function run() {
  let played = 0;
  for (;;) {
    newMatch();
    while (!(M.registered.red && M.registered.blue)) await sleep(250);
    log(`commanders ready: red=${M.registered.red.doctrine} blue=${M.registered.blue.doctrine}`);
    while (!M.st.winner) {
      M.orders = {}; M.phase = 'orders'; const t0 = Date.now();
      while (!(M.orders.red && M.orders.blue) && Date.now() - t0 < CFG.orderTimeout) await sleep(20);
      M.phase = 'resolving';
      R.resolveTurn(M.st, M.map, { red: M.orders.red || {}, blue: M.orders.blue || {} });
      const f = R.frame(M.st, M.map); M.frames.push(f);
      broadcast({ type: 'frame', frame: f });
      if (M.st.turn % 10 === 0 || M.st.winner) log(`T${M.st.turn} red dc=${f.stats.red.dcs} terr=${(f.stats.red.terr * 100).toFixed(1)}% | blue dc=${f.stats.blue.dcs} terr=${(f.stats.blue.terr * 100).toFixed(1)}%`);
      await sleep(CFG.turnDelay);
    }
    const rep = replayOf({ map: M.map, frames: M.frames, cfg: { red: M.registered.red, blue: M.registered.blue }, winner: M.st.winner, reason: M.st.reason, turns: M.st.turn }, { matchId: M.id, source: 'engine-live' });
    const base = `match-${CFG.kind}${M.map.W}-seed${M.seed}-${M.registered.red.doctrine}-vs-${M.registered.blue.doctrine}-${Date.now().toString(36)}`;
    fs.writeFileSync(path.join(REPLAYS, base + '.json'), JSON.stringify(rep));
    fs.writeFileSync(path.join(REPLAYS, base + '.range.jsonl'), toJsonl(framesToRange(M.map, M.frames)));
    log(`MATCH OVER: winner=${M.st.winner} (${M.st.reason}) in ${M.st.turn} turns -> ${base}.json`);
    broadcast({ type: 'end', meta: meta() }); M.done = true;
    played++;
    if (!CFG.loop || (CFG.maxMatches && played >= CFG.maxMatches)) { log('engine idle (LOOP off or MAX_MATCHES reached)'); return; }
    try { Mem.recordMatch(M.st, { red: M.registered.red.doctrine, blue: M.registered.blue.doctrine }, MEMDIR); } catch (e) { log('memory update failed: ' + e.message); }
    matchNo++;
    if (AUTO_MAP) {
      const builder = MB.pickBuilder(M.st.winner, lastBuilder); lastBuilder = builder;
      let sugg = null; const c = llmConfig();
      if (c.enabled) sugg = await new StrategyAdvisor(c, log).suggestMap({ winner: builder, doctrine: M.registered[builder].doctrine, lastParams: M.map.params || null });
      nextParams = MB.chooseParams({ doctrine: M.registered[builder].doctrine, prev: M.map.params || { seed: M.seed }, index: matchNo, builder, llm: sugg });
      log(`${builder.toUpperCase()} (${M.registered[builder].doctrine}) builds the next map: ${JSON.stringify(nextParams)}${sugg ? ' (LLM suggestion blended)' : ''}`);
    } else seed++;
    await sleep(CFG.loopPause);
  }
}

function body(req) { return new Promise((res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch (e) { res({}); } }); }); }
function send(res, code, obj, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'access-control-allow-origin': '*' });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
}
const server = http.createServer(async (req, res) => {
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
      M.orders[side] = b.orders || {}; return send(res, 200, { ok: true });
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
  if (!req.url.startsWith('/ws')) return socket.destroy();
  const c = WS.accept(req, socket); if (!c) return;
  clients.add(c); if (M) c.send(JSON.stringify(hello()));
});
server.listen(PORT, () => log(`engine listening on :${PORT}`));
run().catch((e) => { console.error(e); process.exit(1); });
