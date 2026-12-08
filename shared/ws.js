'use strict';
// Minimal server->client WebSocket (RFC 6455) so the stack has zero npm dependencies.
const crypto = require('crypto');
function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return null; }
  const hash = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + hash + '\r\n\r\n');
  const client = {
    open: true,
    send(text) {
      if (!client.open) return;
      const payload = Buffer.from(text); const n = payload.length;
      const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x81; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
      try { socket.write(Buffer.concat([head, payload])); } catch (e) { client.open = false; }
    },
    close() { client.open = false; try { socket.end(Buffer.from([0x88, 0])); } catch (e) { /* ignore */ } },
  };
  socket.on('data', (buf) => { if ((buf[0] & 0x0f) === 0x8) { client.open = false; socket.destroy(); } });
  socket.on('close', () => { client.open = false; }); socket.on('error', () => { client.open = false; });
  return client;
}
module.exports = { accept };
