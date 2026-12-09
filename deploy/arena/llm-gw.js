'use strict';
// Sealed-arena LLM relay. The only container with a route off the internal "cyberwar-arena"
// network. It forwards ONE port (11434) to the native Windows Ollama and nothing else, so the
// commanders can ask the local model for hints without any route to the LAN or the internet.
const net = require('net');
const HOST = process.env.UPSTREAM_HOST || 'host.docker.internal', PORT = +(process.env.UPSTREAM_PORT || 11434);
net.createServer((c) => {
  const u = net.connect(PORT, HOST);
  c.pipe(u).pipe(c);
  const end = () => { c.destroy(); u.destroy(); };
  c.on('error', end); u.on('error', end);
}).listen(11434, '0.0.0.0', () => console.log(`llm-gw relaying :11434 -> ${HOST}:${PORT}`));
