'use strict';
// AI commander container. Talks ONLY to the engine's HTTP API: reads its fogged view,
// plans with lookahead, posts orders. Never sees the enemy's hidden units.
// Optional: an LLM strategy advisor (OLLAMA_URL / LLM_BASE_URL + AI_MODEL) runs in the
// background and suggests doctrine/priorities; the planner validates them.
//   SIDE=red|blue  fixed seat.  SIDE=auto  ask the engine which seat is ours each match (colours swap in a DUEL show).
//   PLAN_FIRST=1 (default)  the Warfront war plan is requested BEFORE we register, so the engine's build clock has not started
//     (the plan for the next match is prefetched as soon as a match ends). PLAN_WAIT_MS (45000) caps the wait; a plan that is
//     still late is held until the wall drops and then only steers future production, so units already built are never wasted.
const AI = require('../shared/ai');
const { prepareMap } = require('../shared/gen');
const { config, StrategyAdvisor } = require('../shared/llm');
const HW = require('../shared/hwstat');
const { SimPool } = require('../shared/simpool');
// BRAIN=overmind: play with the SAME evolved Overmind commander the engine runs for its local fighter (genome from OVERMIND_GENOME / observer/champion.json), no LLM, so the fighters differ only in
// compute (search workers / width) and not in who trained the AI. Default (unset) = the arena doctrine + LLM war plan commander, exactly as before.
const OMX = process.env.BRAIN === 'overmind' ? require('../shared/overmind') : null, OM_CFG = OMX ? OMX.loadChampion(process.env.OVERMIND_GENOME) : null;
let omc = null;
// SEARCH_WORKERS>0: parallel iterative-deepening look-ahead on that many worker threads, inside the per-turn budget the engine reports
// (deadline = budget - time already used - SEARCH_SAFETY_MS). Without an engine budget it uses SEARCH_BUDGET_MS. Depth/width grow until time runs out.
const WORKERS = +(process.env.SEARCH_WORKERS || 0), SAFETY = +(process.env.SEARCH_SAFETY_MS || 200), FIXED_BUDGET = +(process.env.SEARCH_BUDGET_MS || 1400);
const MAXD = +(process.env.SEARCH_MAX_DEPTH || 0) || undefined, MAXW = +(process.env.SEARCH_MAX_WIDTH || 8), REPLIES = Math.max(1, +(process.env.SEARCH_REPLIES || 1)); // per-machine: how many opponent replies to average over with the spare time budget (1 = off) // widen first; deeper only on request (A/B: depth hurt)
const pool = WORKERS > 0 ? new SimPool(WORKERS) : null;
if (pool) console.log('search: ' + WORKERS + ' worker threads, safety ' + SAFETY + 'ms');
let SIDE = process.env.SIDE || 'red';
const ENGINE = process.env.ENGINE_URL || 'http://engine:8080', AUTO = SIDE === 'auto', FIGHTER = process.env.FIGHTER || null; // FIGHTER=<name>: king-of-the-hill show, the engine tells us when and on which colour we play
const DOCTRINE = process.env.DOCTRINE || 'balanced', DEPTH = +(process.env.LOOKAHEAD ?? 2), WIDTH = +(process.env.WIDTH ?? 3);
const PLAN_FIRST = (process.env.PLAN_FIRST ?? '1') === '1', PLAN_WAIT = +(process.env.PLAN_WAIT_MS || 45000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// COMMANDER_TOKEN (local env only, never logged): sent to the engine so this commander keeps full rights when the engine requires it.
const CMD_HDR = process.env.COMMANDER_TOKEN ? { 'x-cw-commander-token': process.env.COMMANDER_TOKEN } : {};
// One id per commander process. The engine lets only the newest process per seat play; an older duplicate gets 409 "superseded" and exits.
const CLIENT_ID = require('crypto').randomUUID();
CMD_HDR['x-cw-client'] = CLIENT_ID;
const get = async (p) => (await fetch(ENGINE + p, { headers: CMD_HDR })).json();
const post = async (p, b) => { const r = await fetch(ENGINE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...CMD_HDR }, body: JSON.stringify(b) }); const j = await r.json(); if (r.status === 409 && j && j.error === 'superseded') { console.log('superseded: a newer commander process owns this seat; exiting'); process.exit(3); } return j; };
const advisor = new StrategyAdvisor(config(), (m) => console.log(`[${SIDE}] ${m}`));
if (advisor.cfg.enabled) console.log(`[${SIDE}] LLM advisor on: ${advisor.cfg.backend} ${advisor.cfg.base} model=${advisor.cfg.model} every ${advisor.cfg.every} turns, timeout ${advisor.cfg.timeoutMs}ms`);
else console.log(`[${SIDE}] LLM advisor off: deterministic heuristics`);
(async () => {
  let matchId = null, map = null, lastTurn = -1, memory = null, strategy = null, lastPlan = null, pendingPlan = null, prefetch = null, prefetchFor = null;
  const ideas = Object.keys(AI.STRATEGIES).concat(['guerrilla raids', 'deep strike', 'layered air defence', 'electronic warfare', 'artillery creep', 'mass armour']);
  const askPlan = (lib) => advisor.planWar({ side: AUTO ? 'either' : SIDE, suggestion: ideas[Math.floor(Math.random() * ideas.length)], lib, lastPlan, memory: memory && memory.summary });
  for (;;) {
    try {
      if (AUTO) { // which seat is the remote commander this match?
        if (FIGHTER) { // named fighter: sit out until the engine seats us (the call is also our heartbeat)
          const seats = await get('/api/seats?who=' + encodeURIComponent(FIGHTER));
          if (!seats.side) { await sleep(1000); continue; }
          SIDE = seats.side;
        } else {
        const seats = await get('/api/seats'), mine = seats.ai || [];
        if (!mine.length) { await sleep(500); continue; }
        if (!mine.includes(SIDE) || (seats.matchId !== matchId && SIDE !== mine[0])) SIDE = mine[0];
        }
      }
      const s = await get(`/api/state?side=${SIDE}`);
      if (s.matchId !== matchId) {
        map = prepareMap((await get('/api/map')).map); if (pool) pool.setMap(map, s.matchId + ':' + map.dcs.length); matchId = s.matchId; lastTurn = -1; advisor.hint = null; advisor.lastAsked = -1e9; pendingPlan = null; strategy = null;
        try { memory = await get(`/api/memory?side=${SIDE}`); console.log(`[${SIDE}] memory: ${memory.summary}`); } catch (e) { memory = null; }
        const mid = matchId, lib = s.view && s.view.lib && s.view.lib[SIDE];
        let plan = null, late = null;
        if (OMX) omc = new OMX.OvermindCommander({ ...OM_CFG, unbound: false });
        if (map.kind === 'warfront' && lib && !OMX) { // ask the local model to design our side BEFORE the build clock starts
          const p = prefetch || askPlan(lib); prefetch = null;
          if (PLAN_FIRST) {
            const t0 = Date.now(); plan = await Promise.race([p, sleep(PLAN_WAIT).then(() => undefined)]);
            if (plan === undefined) { plan = null; late = p; console.log(`[${SIDE}] war plan not ready after ${PLAN_WAIT}ms: preset first, LLM plan applies after the wall drops`); }
            else console.log(`[${SIDE}] war plan ${plan ? 'ready' : 'unavailable'} in ${Date.now() - t0}ms before the build`);
          } else late = p;
        }
        if (plan) { plan = AI.normalizeStrategy({ ...plan }, lib) || plan; strategy = plan; lastPlan = { name: plan.name, mix: plan.mix }; console.log(`[${SIDE}] LLM war plan: ${JSON.stringify(plan)}`); }
        await post('/api/register', { side: SIDE, doctrine: DOCTRINE, depth: DEPTH, name: `ai-${SIDE}` });
        console.log(`[${SIDE}] joined ${matchId}`);
        if (late) late.then((p) => { if (matchId !== mid) return; if (p) { pendingPlan = p; console.log(`[${SIDE}] late LLM war plan held until the wall drops: ${p.name}`); } else console.log(`[${SIDE}] no LLM war plan; using a seeded preset`); });
        else if (!plan && map.kind === 'warfront' && lib) console.log(`[${SIDE}] no LLM war plan; using a seeded preset`);
      }
      if (pendingPlan && s.view && !s.view.wall) { // build phase is over: a late plan may steer production from here on
        const lib = s.view.lib && s.view.lib[SIDE]; strategy = (lib && AI.normalizeStrategy({ ...pendingPlan }, lib)) || pendingPlan; lastPlan = { name: strategy.name, mix: strategy.mix };
        console.log(`[${SIDE}] applying held LLM war plan from T${s.turn}: ${strategy.name}`); pendingPlan = null;
      }
      if (PLAN_FIRST && s.done && prefetchFor !== matchId && map && map.kind === 'warfront' && s.view && s.view.lib && s.view.lib[SIDE]) { // match over: have the next plan ready
        prefetchFor = matchId; prefetch = askPlan(s.view.lib[SIDE]); console.log(`[${SIDE}] prefetching the next match's war plan`);
      }
      if (s.awaiting && s.turn !== lastTurn) {
        const t0 = Date.now();
        const tRecv = Date.now();
        if (s.view && s.view.dcs.length !== map.dcs.length) { map = prepareMap((await get('/api/map')).map); if (pool) pool.setMap(map, matchId + ':' + map.dcs.length); } // datacenters were built: refresh the map
        if (!OMX) advisor.maybeAsk(s.view, map, { doctrine: DOCTRINE, memory: memory && memory.summary }); // async, never blocks the turn
        if (!OMX) advisor.maybeDesign(s.view, { doctrine: DOCTRINE });                                       // async engineering proposal
        const dcfg = { doctrine: DOCTRINE, depth: DEPTH, width: WIDTH, hint: advisor.hint, memory, designHint: advisor.design || null, strategy };
        let d;
        if (omc) { // BRAIN=overmind: same decision call as the engine's in-process Overmind (deadline = budget - safety, reserve 100 ms)
          const left = s.budgetMs > 0 ? s.budgetMs - (s.elapsedMs || 0) : FIXED_BUDGET;
          d = pool ? await omc.decideAsync(s.view, map, { pool, deadline: tRecv + left - SAFETY, maxDepth: MAXD, maxWidth: MAXW, replies: REPLIES, reserveMs: 100 }, null) : omc.decide(s.view, map, null);
        } else if (pool) { // all cores: parallel look-ahead until the deadline (engine budget minus what this turn already used and a safety margin)
          const left = s.budgetMs > 0 ? s.budgetMs - (s.elapsedMs || 0) : FIXED_BUDGET;
          d = await AI.decideAsync(s.view, map, { ...dcfg, search: { pool, deadline: tRecv + left - SAFETY, maxDepth: MAXD, maxWidth: MAXW, replies: REPLIES, reserveMs: 120 } });
        } else d = AI.decide(s.view, map, dcfg);
        const hs = HW.snapshot();
        const telemetry = { cpu: hs.cpu, gpu: hs.gpu, ram: hs.ram, cores: hs.cores, ...(d.search || {}), ms: Date.now() - tRecv, workers: WORKERS || null, model: advisor.cfg.enabled ? advisor.cfg.model : null, llm: !advisor.cfg.enabled ? null : advisor.hint ? 'hint active' : advisor.inflight ? 'asking' : 'idle' };
        await post(`/api/orders?side=${SIDE}`, { matchId, turn: s.turn, orders: d.orders, telemetry });
        lastTurn = s.turn;
        if (s.view.wall && s.turn % 5 === 0) console.log(`[${SIDE}] T${s.turn} BUILD plan=${d.macro.strategy} builds=${JSON.stringify(d.orders.builds.map((b) => b.place || b.design || b.upgrade))} ${Date.now() - t0}ms`);
        if (s.turn % 10 === 0) console.log(`[${SIDE}] T${s.turn} macro=${JSON.stringify(d.macro)} score=${d.score.toFixed(1)} doc=${d.doctrine}${advisor.hint ? ' llm' : ''}${d.search ? ' search=d' + d.search.depth + 'w' + d.search.width : ''} ${Date.now() - t0}ms`);
      }
    } catch (e) { console.log(`[${SIDE}] waiting for engine: ${e.message}`); await sleep(1500); }
    await sleep(120);
  }
})();
