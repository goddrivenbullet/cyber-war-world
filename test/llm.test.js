'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { config, StrategyAdvisor, validate } = require('../shared/llm');
const { start } = require('../tools/fake-llm');
const R = require('../shared/rules');
const { prepareMap, generateMap } = require('../shared/gen');
const AI = require('../shared/ai');
const { runMatch } = require('../shared/match');

const map = prepareMap(generateMap({ size: 40, seed: 1 }));
const view = () => R.sideView(R.newGame(map, { seed: 1 }), map, 'red');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('LLM layer is off unless a URL and AI_MODEL are set', () => {
  assert.equal(config({}).enabled, false);
  assert.equal(config({ OLLAMA_URL: 'http://x' }).enabled, false);
  assert.equal(config({ OLLAMA_URL: 'http://x', AI_MODEL: 'm' }).backend, 'ollama');
  assert.equal(config({ LLM_BASE_URL: 'http://x/v1', AI_MODEL: 'm' }).backend, 'openai');
});
test('fake Ollama server: hint is fetched and validated', async () => {
  const s = await start(0);
  const a = new StrategyAdvisor(config({ OLLAMA_URL: `http://127.0.0.1:${s.port}`, AI_MODEL: 'fake', LLM_EVERY_N_TURNS: '3' }));
  a.maybeAsk(view(), map); await wait(300);
  assert.deepEqual({ d: a.hint.doctrine, c: a.hint.cyberBias, t: a.hint.targetDc, w: a.hint.weight }, { d: 'ground', c: 'disrupt', t: 8, w: 2 });
  assert.equal(s.calls[0].url, '/api/chat');
  s.srv.close();
});
test('fake OpenAI-compatible server', async () => {
  const s = await start(0);
  const a = new StrategyAdvisor(config({ LLM_BASE_URL: `http://127.0.0.1:${s.port}/v1`, AI_MODEL: 'fake' }));
  a.maybeAsk(view(), map); await wait(300);
  assert.equal(a.hint.doctrine, 'ground'); assert.equal(s.calls[0].url, '/v1/chat/completions');
  s.srv.close();
});
test('advisor only asks every N turns', async () => {
  const s = await start(0);
  const a = new StrategyAdvisor(config({ OLLAMA_URL: `http://127.0.0.1:${s.port}`, AI_MODEL: 'fake', LLM_EVERY_N_TURNS: '5' }));
  for (const t of [0, 1, 2, 3, 4]) { const v = view(); v.turn = t; a.maybeAsk(v, map); await wait(60); }
  assert.equal(s.calls.length, 1);
  const v5 = view(); v5.turn = 5; a.maybeAsk(v5, map); await wait(200);
  assert.equal(s.calls.length, 2);
  s.srv.close();
});
test('timeout and unreachable model fall back to heuristics without stalling', async () => {
  const slow = await start(0, 1500);
  const a = new StrategyAdvisor(config({ OLLAMA_URL: `http://127.0.0.1:${slow.port}`, AI_MODEL: 'fake', LLM_TIMEOUT_MS: '200' }));
  const t0 = Date.now(); a.maybeAsk(view(), map); assert.ok(Date.now() - t0 < 50, 'maybeAsk never blocks');
  await wait(500); assert.equal(a.hint, null); assert.equal(a.stats.timeouts, 1);
  slow.srv.close();
  const b = new StrategyAdvisor(config({ OLLAMA_URL: 'http://127.0.0.1:9', AI_MODEL: 'fake' }));
  b.maybeAsk(view(), map); await wait(500); assert.equal(b.hint, null); assert.equal(b.stats.errors, 1);
});
test('junk LLM answers are rejected', () => {
  assert.equal(validate({ doctrine: 'nuke' }, map), null);
  assert.equal(validate({ targetDc: 999 }, map), null);
  assert.deepEqual(validate({ doctrine: 'cyber', targetDc: 3, weight: 9 }, map), { doctrine: 'cyber', targetDc: 3, weight: 3 });
});
test('advisor cannot flip a doctrine: it only re-weights within the commander\'s own doctrine', () => {
  const v = view();
  const base = AI.decide(v, map, { doctrine: 'balanced' });
  const d = AI.decide(v, map, { doctrine: 'balanced', hint: { doctrine: 'cyber', targetDc: 8, cyberBias: 'hack', weight: 3 } });
  assert.equal(d.doctrine, 'balanced'); assert.equal(base.doctrine, 'balanced');
  assert.ok(d.orders && typeof d.score === 'number');
  const g = AI.decide(v, map, { doctrine: 'ground', hint: { cyberBias: 'disrupt', weight: 3 } });
  assert.equal(g.doctrine, 'ground');
});
test('deterministic when the LLM is off', () => {
  const a = runMatch({ seed: 6, maxTurns: 30, record: false }), b = runMatch({ seed: 6, maxTurns: 30, record: false });
  assert.equal(a.winner, b.winner); assert.equal(a.turns, b.turns);
});

test('LLM design proposals are validated by the physics before use (valid accepted, FTL rejected)', async () => {
  const { start } = require('../tools/fake-llm');
  const { StrategyAdvisor } = require('../shared/llm');
  const R = require('../shared/rules'); const { generateMap } = require('../shared/gen');
  const map = generateMap({ size: 30, seed: 2 }); const st = R.newGame(map, { seed: 2 });
  const srv = await start(0);
  try {
    const logs = []; const adv = new StrategyAdvisor({ enabled: true, backend: 'ollama', base: `http://127.0.0.1:${srv.port}`, model: 'fake', timeoutMs: 2000, every: 5, temperature: 0 }, (m) => logs.push(m));
    adv.maybeDesign(R.sideView(st, map, 'red'), { doctrine: 'ground' });
    for (let i = 0; i < 50 && adv.designInflight; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(adv.design, logs.join('\n')); assert.equal(adv.design.name, 'Fake LLM light tank');
    process.env.FAKE_LLM_DESIGN = 'ftl'; adv.design = null; adv.lastDesign = null;
    adv.maybeDesign(R.sideView(st, map, 'red'), { doctrine: 'ground' });
    for (let i = 0; i < 50 && adv.designInflight; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(adv.design, null); assert.ok(logs.some((l) => /rejected by physics: .*faster than light/.test(l)), logs.join('\n'));
  } finally { delete process.env.FAKE_LLM_DESIGN; srv.srv.close(); }
});
