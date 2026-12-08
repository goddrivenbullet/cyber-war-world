'use strict';
// Record a headless in-process match (optionally with LLM hints for a side) to a replay JSON
// plus a range-schema .jsonl. usage:
//   node tools/record.js --seed 3 --red cyber --blue ground [--kind us|fractal] [--size 40] --out file.json
//   LLM (optional, for red/blue): OLLAMA_URL=... AI_MODEL=... node tools/record.js --llm red ...
const fs = require('fs');
const R = require('../shared/rules');
const AI = require('../shared/ai');
const { generateMap } = require('../shared/gen');
const { replayOf } = require('../shared/match');
const { framesToRange, toJsonl } = require('../shared/rangefeed');
const { config, StrategyAdvisor } = require('../shared/llm');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? [...a, [x.slice(2), arr[i + 1]]] : a), []));

async function main() {
  const seed = +(args.seed ?? 1), kind = args.kind || 'us';
  const map = generateMap({ kind, size: +(args.size || 40), seed });
  const st = R.newGame(map, { seed, maxTurns: +(args.maxTurns || 5000) });
  const cfg = { red: { doctrine: args.red || 'cyber', depth: +(args.depth ?? 2) }, blue: { doctrine: args.blue || 'ground', depth: +(args.depth ?? 2) } };
  const llmSides = (args.llm || '').split(',').filter(Boolean);
  const advisors = {}; const llmLog = [];
  for (const s of llmSides) advisors[s] = new StrategyAdvisor(config(), (m) => { llmLog.push(m); console.log(m); });
  const frames = [R.frame(st, map)];
  while (!st.winner) {
    const orders = {};
    for (const s of R.SIDES) {
      const v = R.sideView(st, map, s); const adv = advisors[s];
      if (adv) { adv.maybeAsk(v, map); await new Promise((r) => setTimeout(r, 30)); }
      orders[s] = AI.decide(v, map, { ...cfg[s], hint: adv ? adv.hint : null }).orders;
    }
    R.resolveTurn(st, map, orders);
    frames.push(R.frame(st, map));
  }
  const res = { map, frames, cfg, winner: st.winner, reason: st.reason, turns: st.turn };
  const out = args.out || `data/replays/rec-${kind}${map.W}-seed${seed}.json`;
  fs.writeFileSync(out, JSON.stringify(replayOf(res, llmSides.length ? { llm: advisors } && Object.fromEntries(llmSides.map((s) => [s, advisors[s].stats])) : {})));
  fs.writeFileSync(out.replace(/\.json$/, '.range.jsonl'), toJsonl(framesToRange(map, frames)));
  console.log(`recorded ${out}: winner=${st.winner} (${st.reason}) turns=${st.turn}`);
}
main();
