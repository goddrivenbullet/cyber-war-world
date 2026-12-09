'use strict';
// Self-running arena loop (npm run loop): load both memories -> play -> save replay + range-event
// feed -> update memories -> the WINNER (alternating on a draw) designs the next fractal map.
// Everything is simulated; needs no network except an optional OLLAMA_URL / LLM_BASE_URL.
// Env: MAX_MATCHES (default unlimited), RED_DOCTRINE, BLUE_DOCTRINE, SEED, FIRST_MAP=fractal|us, LOOKAHEAD,
//      MEMORY_DIR, USE_MEMORY=0 to ignore memory, OUT_DIR (default data/replays), TURN_CEILING (anti-loop only, default 5000), BREAKER_TURNS, AI_MODEL + OLLAMA_URL (optional).
const fs = require('fs'), path = require('path');
const R = require('../shared/rules'), AI = require('../shared/ai');
const { generateMap } = require('../shared/gen');
const { replayOf } = require('../shared/match');
const { framesToRange, toJsonl } = require('../shared/rangefeed');
const { config, StrategyAdvisor } = require('../shared/llm');
const Mem = require('../shared/memory');
const B = require('../shared/mapbuilder');

const env = (k, d) => process.env[k] ?? d;
const ROOT = path.join(__dirname, '..');
const OUT = env('OUT_DIR', path.join(ROOT, 'data', 'replays'));
const MAX = env('MAX_MATCHES') ? +env('MAX_MATCHES') : Infinity;
const DOC = { red: env('RED_DOCTRINE', 'cyber'), blue: env('BLUE_DOCTRINE', 'ground') };
const DEPTH = +env('LOOKAHEAD', 2), USE_MEM = env('USE_MEMORY', '1') !== '0';
const log = (...a) => console.log(new Date().toISOString(), ...a);
let stop = false; process.on('SIGINT', () => { stop = true; log('stopping after this match'); });

async function playMatch(map, seed, memory, advisors) {
  const st = R.newGame(map, { seed, maxTurns: +env('TURN_CEILING', 5000) });
  const frames = [R.frame(st, map)];
  while (!st.winner) {
    const orders = {};
    for (const s of R.SIDES) {
      const v = R.sideView(st, map, s), adv = advisors[s], mem = memory[s];
      if (adv) { adv.maybeAsk(v, map, { doctrine: DOC[s], memory: mem && mem.summary }); adv.maybeDesign(v, { doctrine: DOC[s] }); await new Promise((r) => setTimeout(r, 20)); }
      orders[s] = AI.decide(v, map, { doctrine: DOC[s], depth: DEPTH, memory: mem, hint: adv ? adv.hint : null, designHint: adv ? adv.design || null : null }).orders;
    }
    R.resolveTurn(st, map, orders); frames.push(R.frame(st, map));
  }
  return { st, frames };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const cfg = config(); const advisors = cfg.enabled ? { red: new StrategyAdvisor(cfg, () => {}), blue: new StrategyAdvisor(cfg, () => {}) } : {};
  log(`loop start: red=${DOC.red} blue=${DOC.blue} depth=${DEPTH} memory=${USE_MEM ? Mem.dir() : 'off'} llm=${cfg.enabled ? cfg.backend + ':' + cfg.model : 'off'} max=${MAX}`);
  let params = null, lastBuilder = null, n = 0;
  const firstSeed = +env('SEED', 1);
  while (n < MAX && !stop) {
    n++;
    let map;
    if (n === 1 && env('FIRST_MAP', 'fractal') === 'us') map = generateMap({ kind: 'us', size: +env('MAP_SIZE', 40), seed: firstSeed });
    else {
      if (!params) params = B.chooseParams({ doctrine: DOC.red, prev: { seed: firstSeed }, index: 0, builder: 'red' });
      map = generateMap({ kind: 'fractal', ...params });
    }
    const memory = USE_MEM ? { red: Mem.forAI(Mem.load('red'), DOC.red), blue: Mem.forAI(Mem.load('blue'), DOC.blue) } : {};
    for (const a of Object.values(advisors)) { a.hint = null; a.lastAsked = -1e9; }
    const t0 = Date.now();
    const { st, frames } = await playMatch(map, map.seed, memory, advisors);
    const res = { map, frames, cfg: { red: { doctrine: DOC.red }, blue: { doctrine: DOC.blue } }, winner: st.winner, reason: st.reason, turns: st.turn };
    const builder = B.pickBuilder(st.winner, lastBuilder);
    const base = `loop-${String(Date.now()).slice(-8)}-${map.kind}${map.W}-seed${map.seed}-${DOC.red}-vs-${DOC.blue}`;
    fs.writeFileSync(path.join(OUT, base + '.json'), JSON.stringify(replayOf(res, { source: 'loop', matchNo: n, mapParams: map.params || null, builtBy: n === 1 ? null : lastBuilder, memoryUsed: USE_MEM })));
    fs.writeFileSync(path.join(OUT, base + '.range.jsonl'), toJsonl(framesToRange(map, frames)));
    if (USE_MEM) Mem.recordMatch(st, DOC);
    let sugg = null;
    if (advisors[builder]) sugg = await advisors[builder].suggestMap({ winner: builder, doctrine: DOC[builder], lastParams: map.params || null });
    params = B.chooseParams({ doctrine: DOC[builder], prev: map.params || { seed: map.seed }, index: n, builder, llm: sugg });
    lastBuilder = builder;
    const line = { n, file: base + '.json', winner: st.winner, reason: st.reason, turns: st.turn, seconds: +((Date.now() - t0) / 1000).toFixed(1), builder, nextMap: params, llmMapSuggestion: !!sugg };
    fs.appendFileSync(path.join(OUT, '..', 'loop-log.jsonl'), JSON.stringify({ t: new Date().toISOString(), ...line }) + '\n');
    log(`#${n} ${map.kind}${map.W} seed ${map.seed}: ${String(st.winner).toUpperCase()} (${st.reason}) T${st.turn} ${line.seconds}s -> ${builder} builds next: ${JSON.stringify(params)}`);
  }
  log('loop done');
})();
