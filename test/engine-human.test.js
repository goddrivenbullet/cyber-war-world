'use strict';
// End-to-end: the engine with RED_SOURCE=human, driven by scripted orders over HTTP (same schema as the AI).
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const PORT = 18000 + (process.pid % 1000);
const E = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('engine: scripted human drives red on the tiny-corridor scenario; illegal orders are rejected', { timeout: 90000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cww-eng-'));
  const eng = spawn(process.execPath, ['engine/server.js'], { env: { ...process.env, PORT: String(PORT), SCENARIO: 'tiny-corridor', RED_SOURCE: 'human', BLUE_SOURCE: 'ai',
    HUMAN_TIMEOUT_MS: '4000', HUMAN_FALLBACK: 'hold', MEMORY_DIR: path.join(tmp, 'mem'), DATA_DIR: tmp, MAX_MATCHES: '1', LOOP: '0', TURN_DELAY_MS: '0', ORDER_TIMEOUT_MS: '500' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; eng.stdout.on('data', (d) => (log += d)); eng.stderr.on('data', (d) => (log += d));
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(`${E}/api/health`); break; } catch (e) { await sleep(100); } }
    await fetch(`${E}/api/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ side: 'blue', doctrine: 'ground' }) });
    const posted = new Set(); let rejectedIllegal = 0, turnsHuman = 0, lastTurn = -1;
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      const s = await (await fetch(`${E}/api/state?side=red`)).json();
      if (s.done) break;
      if (s.awaiting && !posted.has(s.turn)) {
        posted.add(s.turn);
        const armor = s.view.units.find((u) => u.side === 'red' && u.type === 'armor');
        const orders = { moves: [...(armor ? [{ id: armor.id, to: 22 }] : []), { id: 424242, to: 5 }] };
        const r = await (await fetch(`${E}/api/orders?side=red`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ matchId: s.matchId, turn: s.turn, orders }) })).json();
        assert.strictEqual(r.ok, true);
        if ((r.rejected || []).some((e) => /not yours/.test(e))) rejectedIllegal++;
      }
      lastTurn = s.turn;
      await sleep(50);
    }
    turnsHuman = (log.match(/red orders from human/g) || []).length;
    assert.ok(turnsHuman >= 3, `expected scripted human orders to be used on several turns, got ${turnsHuman}\n${log}`);
    assert.ok(rejectedIllegal >= 1, 'illegal move (unit 424242) should be reported as rejected');
    assert.ok(lastTurn >= 3, 'turns should advance');
  } finally { eng.kill('SIGKILL'); }
});
