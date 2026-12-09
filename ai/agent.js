'use strict';
// AI commander container. Talks ONLY to the engine's HTTP API: reads its fogged view,
// plans with lookahead, posts orders. Never sees the enemy's hidden units.
// Optional: an LLM strategy advisor (OLLAMA_URL / LLM_BASE_URL + AI_MODEL) runs in the
// background and suggests doctrine/priorities; the planner validates them.
const AI = require('../shared/ai');
const { prepareMap } = require('../shared/gen');
const { config, StrategyAdvisor } = require('../shared/llm');
const SIDE = process.env.SIDE || 'red', ENGINE = process.env.ENGINE_URL || 'http://engine:8080';
const DOCTRINE = process.env.DOCTRINE || 'balanced', DEPTH = +(process.env.LOOKAHEAD ?? 2), WIDTH = +(process.env.WIDTH ?? 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (p) => (await fetch(ENGINE + p)).json();
const post = async (p, b) => (await fetch(ENGINE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
const advisor = new StrategyAdvisor(config(), (m) => console.log(`[${SIDE}] ${m}`));
if (advisor.cfg.enabled) console.log(`[${SIDE}] LLM advisor on: ${advisor.cfg.backend} ${advisor.cfg.base} model=${advisor.cfg.model} every ${advisor.cfg.every} turns, timeout ${advisor.cfg.timeoutMs}ms`);
else console.log(`[${SIDE}] LLM advisor off: deterministic heuristics`);
(async () => {
  let matchId = null, map = null, lastTurn = -1, memory = null, strategy = null, lastPlan = null;
  console.log(`[${SIDE}] commander doctrine=${DOCTRINE} lookahead=${DEPTH}x${WIDTH} engine=${ENGINE}`);
  for (;;) {
    try {
      const s = await get(`/api/state?side=${SIDE}`);
      if (s.matchId !== matchId) {
        map = prepareMap((await get('/api/map')).map); matchId = s.matchId; lastTurn = -1; advisor.hint = null; advisor.lastAsked = -1e9;
        try { memory = await get(`/api/memory?side=${SIDE}`); console.log(`[${SIDE}] memory: ${memory.summary}`); } catch (e) { memory = null; }
        await post('/api/register', { side: SIDE, doctrine: DOCTRINE, depth: DEPTH, name: `ai-${SIDE}` });
        console.log(`[${SIDE}] joined ${matchId}`);
        strategy = null;
        if (map.kind === 'warfront' && s.view && s.view.lib) { // ask the local model to design our side (non-blocking)
          const mid = matchId;
          const ideas = Object.keys(AI.STRATEGIES).concat(['guerrilla raids', 'deep strike', 'layered air defence', 'electronic warfare', 'artillery creep', 'mass armour']);
          advisor.planWar({ side: SIDE, suggestion: ideas[Math.floor(Math.random() * ideas.length)], lib: s.view.lib[SIDE], lastPlan, memory: memory && memory.summary }).then((p) => {
            if (p && matchId === mid) { strategy = p; lastPlan = { name: p.name, mix: p.mix }; console.log(`[${SIDE}] LLM war plan: ${JSON.stringify(p)}`); }
            else if (matchId === mid) console.log(`[${SIDE}] no LLM war plan; using a seeded preset`);
          });
        }
      }
      if (s.awaiting && s.turn !== lastTurn) {
        const t0 = Date.now();
        if (s.view && s.view.dcs.length !== map.dcs.length) map = prepareMap((await get('/api/map')).map); // datacenters were built: refresh the map
        advisor.maybeAsk(s.view, map, { doctrine: DOCTRINE, memory: memory && memory.summary }); // async, never blocks the turn
        advisor.maybeDesign(s.view, { doctrine: DOCTRINE });                                       // async engineering proposal
        const d = AI.decide(s.view, map, { doctrine: DOCTRINE, depth: DEPTH, width: WIDTH, hint: advisor.hint, memory, designHint: advisor.design || null, strategy });
        await post(`/api/orders?side=${SIDE}`, { matchId, turn: s.turn, orders: d.orders });
        lastTurn = s.turn;
        if (s.view.wall && s.turn % 5 === 0) console.log(`[${SIDE}] T${s.turn} BUILD plan=${d.macro.strategy} builds=${JSON.stringify(d.orders.builds.map((b) => b.place || b.design || b.upgrade))} ${Date.now() - t0}ms`);
        if (s.turn % 10 === 0) console.log(`[${SIDE}] T${s.turn} macro=${JSON.stringify(d.macro)} score=${d.score.toFixed(1)} doc=${d.doctrine}${advisor.hint ? ' llm' : ''} ${Date.now() - t0}ms`);
      }
    } catch (e) { console.log(`[${SIDE}] waiting for engine: ${e.message}`); await sleep(1500); }
    await sleep(120);
  }
})();
