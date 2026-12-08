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
      const reply = JSON.stringify({ doctrine: 'ground', cyberBias: 'disrupt', targetDc: 8, weight: 2, reason: 'fake advisor: mass armor toward Dallas' });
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
