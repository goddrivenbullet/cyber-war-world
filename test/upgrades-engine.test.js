'use strict';
// Engine wiring for SCENARIO_ROTATION (shared/showplan.js -> scenarioForMatch) in a two-machine DUEL with FORTIFY on.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs'), os = require('os'), path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 21000 + (process.pid % 700);
function get(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, timeout: 3000 }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout'))); req.end();
  });
}

test('engine: SCENARIO_ROTATION beats MAP_GROWTH, one scenario per duel pair, seats swap, FORTIFY applies', { timeout: 200000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cww-upg-'));
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', MAP_KIND: 'warfront', MAP_SIZE: '50', BUILD_MS: '1500', BUILD_DELAY_MS: '50', TURN_DELAY_MS: '50', LOOP: '1', LOOP_PAUSE_MS: '200',
    TURN_CEILING: '800', USE_MEMORY: '0', SEARCH_WORKERS: '0', BUDGET_PCT: '0', MEMORY_DIR: path.join(tmp, 'mem'), DATA_DIR: tmp, DUEL: 'Windows,macOS', MAX_MATCHES: '2',
    SCENARIO_ROTATION: 'agincourt,thermopylae', MAP_GROWTH: '1', FORTIFY: '1' };
  delete env.SCENARIO;
  const eng = spawn(process.execPath, ['engine/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let elog = ''; eng.stdout.on('data', (d) => (elog += d)); eng.stderr.on('data', (d) => (elog += d));
  const ag = spawn(process.execPath, ['ai/agent.js'], { env: { ...process.env, SIDE: 'auto', ENGINE_URL: 'http://127.0.0.1:' + PORT, DOCTRINE: 'balanced', SEARCH_WORKERS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let alog = ''; ag.stdout.on('data', (d) => (alog += d)); ag.stderr.on('data', (d) => (alog += d));
  try {
    let meta = null;
    const t0 = Date.now(); while (Date.now() - t0 < 180000 && (elog.match(/MATCH OVER/g) || []).length < 2) {
      await sleep(300);
      if (!meta) try { const h = JSON.parse((await get(PORT, '/api/health')).body); if (h && h.match) meta = h.match; } catch (e) { /* starting */ }
    }
    assert.strictEqual((elog.match(/MATCH OVER/g) || []).length, 2, 'two matches finish\n' + elog.slice(-2000) + '\n' + alog.slice(-800));
    const picks = elog.match(/historical scenario: [^\n]*/g) || [];
    assert.strictEqual(picks.length, 2, elog.slice(0, 2000));
    assert.ok(picks.every((l) => /Agincourt/i.test(l) && !/colours swapped/.test(l)), picks.join('\n'));
    assert.ok(!/map growth: stage/.test(elog), 'a scenario match does not use the growth stage');
    assert.match(elog, /strength margin/);
    const files = fs.readdirSync(path.join(tmp, 'replays')).filter((f) => f.endsWith('.json') && f.startsWith('match-')).sort();
    const reps = files.map((f) => JSON.parse(fs.readFileSync(path.join(tmp, 'replays', f), 'utf8')));
    assert.strictEqual(reps.length, 2);
    for (const r of reps) assert.strictEqual(r.map.kind, 'grid', 'historical map');
    const m = reps.map((r) => r.meta).sort((a, b) => a.created.localeCompare(b.created));
    assert.notStrictEqual(m[0].names.red, m[1].names.red, 'seats swap colour inside the pair');
    assert.ok(reps.some((r) => r.frames.some((f) => Array.isArray(f.forts))), 'FORTIFY frames carry the structures');
    assert.ok(meta, "health carried the match meta");
    { assert.ok(meta.scenario && meta.scenario.id === 'agincourt', JSON.stringify(meta).slice(0, 400)); assert.strictEqual(meta.fortify, true); }
  } finally { eng.kill('SIGKILL'); ag.kill('SIGKILL'); }
});
