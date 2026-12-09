'use strict';
// Fake local LLM server for testing the strategy layer: speaks both the Ollama
// (/api/chat) and OpenAI-compatible (/v1/chat/completions) shapes.
// usage: node tools/fake-llm.js [port] [delayMs]
const http = require('http');
function start(port = 11435, delayMs = 0) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c));
    req.on('end', () => setTimeout(() => {
      const body = JSON.parse(b || '{}'); calls.push({ url: req.url, model: body.model });
      const sys = (body.messages && body.messages[0] && body.messages[0].content) || '';
      // Design requests get an engineering proposal (one physical, or an impossible one with FAKE_LLM_DESIGN=ftl).
      const design = process.env.FAKE_LLM_DESIGN === 'ftl'
        ? { name: 'Warp tank', domain: 'land', mobility: 'tracked', power: { source: 'turbine', kw: 1100, storageJ: 9.5e10 }, armor: { material: 'composite', thicknessMm: 550, coverage: 0.25 }, weapon: { kind: 'kinetic', energyPerShotJ: 1e7, shotsPerTurn: 20, rangeKm: 4 }, crew: 4, count: 30, claims: { speedKmh: 2e9 } }
        : { name: 'Fake LLM light tank', domain: 'land', mobility: 'tracked', power: { source: 'diesel', kw: 900, storageJ: 6e10 }, armor: { material: 'ceramic', thicknessMm: 220, coverage: 0.3 }, weapon: { kind: 'kinetic', energyPerShotJ: 6e6, shotsPerTurn: 20, rangeKm: 4 }, sensors: { kw: 0.5 }, crew: 3, count: 30 };
      const reply = JSON.stringify(/military engineer/.test(sys) ? design : { doctrine: 'ground', cyberBias: 'disrupt', targetDc: 8, weight: 2, reason: 'fake advisor: mass armor toward Dallas' });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url.endsWith('/api/chat')) res.end(JSON.stringify({ message: { role: 'assistant', content: reply }, done: true }));
      else if (req.url.endsWith('/chat/completions')) res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: reply } }] }));
      else { res.writeHead(404); res.end('{}'); }
    }, delayMs));
  });
  return new Promise((resolve) => srv.listen(port, '127.0.0.1', () => resolve({ srv, calls, port: srv.address().port })));
}
if (require.main === module) start(+(process.argv[2] || 11435), +(process.argv[3] || 0)).then((s) => console.log('fake LLM on http://127.0.0.1:' + s.port));
module.exports = { start };
