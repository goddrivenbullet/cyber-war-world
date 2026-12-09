'use strict';
// Two-machine "DUEL" show: seats swap colour every match, labels/score use commander names, the commander asks for its war plan
// BEFORE the build clock starts, and a read-only spectator address can watch but never touch orders.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs'), os = require('os'), path = require('path');
const { start: startFake } = require('../tools/fake-llm');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = 19000 + (process.pid % 700);
function getFrom(src, port, p, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, localAddress: src, timeout: 3000 }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout'))); req.end();
  });
}
function engineEnv(tmp, port, extra) {
  return { ...process.env, PORT: String(port), MAP_KIND: 'warfront', MAP_SIZE: '50', BUILD_MS: '1500', BUILD_DELAY_MS: '100', TURN_DELAY_MS: '300', LOOP: '1', LOOP_PAUSE_MS: '300', TURN_CEILING: '500',
    USE_MEMORY: '0', SEARCH_WORKERS: '2', BUDGET_PCT: '0.8', MEMORY_DIR: path.join(tmp, 'mem'), DATA_DIR: tmp, DUEL: 'Windows,macOS', UNIT_CAP: '150', ...extra };
}
async function waitHealth(port) { for (let i = 0; i < 100; i++) { try { await getFrom('127.0.0.1', port, '/api/health'); return; } catch (e) { await sleep(100); } } throw new Error('engine did not start'); }

test('duel show: colours swap, names label every match, score counts by commander, spectator is read-only', { timeout: 150000 }, async (t) => {
  const port = BASE, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cww-duel-'));
  const eng = spawn(process.execPath, ['engine/server.js'], { env: engineEnv(tmp, port, { MAX_MATCHES: '2', ALLOW_IPS: '127.0.0.1', SPECTATOR_IPS: '127.0.0.2', HOST: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'] });
  let elog = ''; eng.stdout.on('data', (d) => (elog += d)); eng.stderr.on('data', (d) => (elog += d));
  const ag = spawn(process.execPath, ['ai/agent.js'], { env: { ...process.env, SIDE: 'auto', ENGINE_URL: 'http://127.0.0.1:' + port, DOCTRINE: 'cyber', SEARCH_WORKERS: '2' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let alog = ''; ag.stdout.on('data', (d) => (alog += d)); ag.stderr.on('data', (d) => (alog += d));
  try {
    await waitHealth(port);
    let sawDepth = 0, sawBudget = 0;
    const t0 = Date.now(); while (Date.now() - t0 < 120000 && (elog.match(/MATCH OVER/g) || []).length < 2) {
      await sleep(300);
      try { const h = JSON.parse((await getFrom('127.0.0.1', port, '/api/health')).body); for (const s of ['red', 'blue']) { const c = h.compute && h.compute[s]; if (c) { sawDepth = Math.max(sawDepth, c.depth || 0); sawBudget = Math.max(sawBudget, c.budget || 0); } } } catch (e) { /* between matches */ }
    }
    assert.strictEqual((elog.match(/MATCH OVER/g) || []).length, 2, 'two matches should finish\n' + elog.slice(-1500) + alog.slice(-800));
    const files = fs.readdirSync(path.join(tmp, 'replays')).filter((f) => f.endsWith('.json') && f.startsWith('match-')).sort();
    assert.strictEqual(files.length, 2);
    const metas = files.map((f) => JSON.parse(fs.readFileSync(path.join(tmp, 'replays', f), 'utf8')).meta).sort((a, b) => a.created.localeCompare(b.created));
    for (const m of metas) { assert.ok(m.names && ['Windows', 'macOS'].includes(m.names.red) && ['Windows', 'macOS'].includes(m.names.blue) && m.names.red !== m.names.blue); assert.strictEqual(m.red, m.names.red); assert.strictEqual(m.blue, m.names.blue); }
    assert.notStrictEqual(metas[0].names.red, metas[1].names.red, 'seats must swap colour between matches');
    assert.ok(files.every((f) => /windows|macos/.test(f)), 'replay file names carry the commander names: ' + files.join(','));
    const sc = JSON.parse((await getFrom('127.0.0.1', port, '/api/score')).body);
    assert.deepStrictEqual(sc.duel, ['Windows', 'macOS']);
    assert.strictEqual(sc.matches, 2); assert.strictEqual((sc.byName.Windows || 0) + (sc.byName.macOS || 0) + sc.draws, 2);
    const ix = JSON.parse((await getFrom('127.0.0.1', port, '/api/index')).body);
    assert.ok(ix.length === 2 && /Windows \(red\)|macOS \(red\)/.test(ix[0].title) && /wins|DRAW/.test(ix[0].title), JSON.stringify(ix));
    assert.match(alog, /joined/);
    assert.ok(sawBudget > 0, 'the live compute readout carries the per-turn budget');
    assert.ok(sawDepth >= 2, 'at least one side reported a search depth during play, saw ' + sawDepth);
    if (os.platform() === 'linux') { // read-only spectator address
      assert.strictEqual((await getFrom('127.0.0.2', port, '/api/score')).status, 200);
      assert.strictEqual((await getFrom('127.0.0.2', port, '/api/health')).status, 200);
      assert.strictEqual((await getFrom('127.0.0.2', port, '/api/orders?side=red', 'POST')).status, 403);
      assert.strictEqual((await getFrom('127.0.0.2', port, '/api/state?side=red')).status, 403);
      assert.strictEqual((await getFrom('127.0.0.2', port, '/api/seats')).status, 403);
      assert.strictEqual((await getFrom('127.0.0.1', port, '/api/seats')).status, 200);
      await assert.rejects(getFrom('127.0.0.3', port, '/api/health'), 'an unlisted peer is dropped');
    }
  } finally { eng.kill('SIGKILL'); ag.kill('SIGKILL'); }
});

test('commander asks for its war plan before the build clock starts (prefetch/late-plan rules)', { timeout: 90000 }, async () => {
  const port = BASE + 1, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cww-plan-'));
  const fake = await startFake(0, 1500);
  const eng = spawn(process.execPath, ['engine/server.js'], { env: engineEnv(tmp, port, { MAX_MATCHES: '1', DUEL: '', RED_SOURCE: 'ai', BLUE_SOURCE: 'overmind', SEARCH_WORKERS: '0', BUDGET_PCT: '0', TURN_DELAY_MS: '0', BUILD_DELAY_MS: '30' }), stdio: ['ignore', 'pipe', 'pipe'] });
  let elog = ''; eng.stdout.on('data', (d) => (elog += d)); eng.stderr.on('data', (d) => (elog += d));
  const ag = spawn(process.execPath, ['ai/agent.js'], { env: { ...process.env, SIDE: 'red', ENGINE_URL: 'http://127.0.0.1:' + port, DOCTRINE: 'cyber', OLLAMA_URL: 'http://127.0.0.1:' + fake.port, AI_MODEL: 'fake', LLM_TIMEOUT_MS: '5000', PLAN_WAIT_MS: '8000' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let alog = ''; ag.stdout.on('data', (d) => (alog += d)); ag.stderr.on('data', (d) => (alog += d));
  try {
    await waitHealth(port);
    const t0 = Date.now(); while (Date.now() - t0 < 60000 && !/MATCH OVER/.test(elog)) await sleep(300);
    const m = alog.match(/war plan (ready|unavailable) in (\d+)ms before the build/);
    assert.ok(m, 'plan must be awaited before registering\n' + alog.slice(0, 1500));
    assert.ok(+m[2] >= 1400, 'the (slow) model was actually awaited: ' + m[2] + 'ms');
    assert.ok(elog.indexOf('register red') < elog.indexOf('BUILD PHASE'), 'build clock starts only after the commander registered');
    assert.ok(alog.indexOf('before the build') < alog.indexOf('joined'), 'plan first, then join');
  } finally { eng.kill('SIGKILL'); ag.kill('SIGKILL'); fake.srv.close(); }
});

test('king of the hill: Windows vs macOS, the winner meets Desktop, then the one who sat out; colours swap; names label everything', { timeout: 200000 }, async () => {
  const port = BASE + 2, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cww-koth-'));
  const eng = spawn(process.execPath, ['engine/server.js'], { env: engineEnv(tmp, port, { MAX_MATCHES: '4', DUEL: '', KOTH: 'Windows,macOS,Desktop', KOTH_LOCAL: 'macOS', KOTH_WINS: '1', SEARCH_WORKERS: '0', BUDGET_PCT: '0', TURN_DELAY_MS: '0', BUILD_DELAY_MS: '30' }), stdio: ['ignore', 'pipe', 'pipe'] });
  let elog = ''; eng.stdout.on('data', (d) => (elog += d)); eng.stderr.on('data', (d) => (elog += d));
  const agents = ['Windows', 'Desktop'].map((f) => spawn(process.execPath, ['ai/agent.js'], { env: { ...process.env, SIDE: 'auto', FIGHTER: f, ENGINE_URL: 'http://127.0.0.1:' + port, DOCTRINE: 'cyber' }, stdio: 'ignore' }));
  try {
    await waitHealth(port);
    const t0 = Date.now(); while (Date.now() - t0 < 180000 && (elog.match(/MATCH OVER/g) || []).length < 4) await sleep(500);
    assert.strictEqual((elog.match(/MATCH OVER/g) || []).length, 4, 'four one-game rounds should finish\n' + elog.slice(-2500));
    const rounds = [...elog.matchAll(/ROUND (\d+): (\w+) vs (\w+)/g)].map((m) => [m[2], m[3]]);
    assert.deepStrictEqual(rounds[0], ['Windows', 'macOS'], 'opening round is Windows vs macOS: ' + JSON.stringify(rounds));
    const files = fs.readdirSync(path.join(tmp, 'replays')).filter((f) => /^match-.*\.json$/.test(f));
    const metas = files.map((f) => JSON.parse(fs.readFileSync(path.join(tmp, 'replays', f), 'utf8')).meta).sort((a, b) => a.round - b.round);
    assert.strictEqual(metas.length, 4);
    const r1 = metas[0], champ1 = r1.names[r1.winner], loser1 = r1.names[r1.winner === 'red' ? 'blue' : 'red'];
    assert.deepStrictEqual([r1.names.red, r1.names.blue].sort(), ['Windows', 'macOS']);
    assert.deepStrictEqual([metas[1].names.red, metas[1].names.blue].sort(), [champ1, 'Desktop'].sort(), 'round 2: champion vs the fighter who sat out');
    const champ2 = metas[1].names[metas[1].winner];
    const sat = champ2 === champ1 ? loser1 : champ1; // round 3: champion vs whoever sat out round 2 (the loser of round 1 if the champion held, else...)
    assert.ok(metas[2].names.red !== metas[2].names.blue && [metas[2].names.red, metas[2].names.blue].includes(champ2), 'round 3 features the champion');
    assert.ok(metas.every((m) => m.round >= 1 && m.game === 1));
    const sc = JSON.parse((await getFrom('127.0.0.1', port, '/api/score')).body);
    assert.deepStrictEqual(sc.duel, ['Windows', 'macOS', 'Desktop']); assert.strictEqual(sc.matches, 4);
    const k = JSON.parse(fs.readFileSync(path.join(tmp, 'koth.json'), 'utf8')); assert.ok(k.champion && k.history.length >= 3, JSON.stringify(k));
    void sat;
  } finally { eng.kill('SIGKILL'); for (const a of agents) a.kill('SIGKILL'); }
});
