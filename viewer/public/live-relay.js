// Public LIVE feed (read-only). The relay address is FIXED HERE IN CODE: it is never taken from the page URL, a query string,
// storage or any other input. Empty = no live feed (replays only). The viewer only ever RECEIVES on this socket; it never sends.
// Set RELAY_WS to the deployed Worker, e.g. 'wss://cyber-war-live.<account-subdomain>.workers.dev/live', after the security review.
(function () {
  'use strict';
  const RELAY_WS = '';
  const ALLOWED_HOSTS = []; // optional custom domain(s) for the relay, e.g. ['live.example.com']
  const BAD = [/\.ts\.net$/i, /\btail[0-9a-f]{4,}\b/i, /\bdesktop-/i, /^localhost$/i, /^\d{1,3}(\.\d{1,3}){3}$/, /^\[/, /\.(local|lan|internal|home)$/i];
  function check(u) {
    if (typeof u !== 'string' || !u || u.length > 200) return null;
    let x; try { x = new URL(u); } catch (e) { return null; }
    if (x.protocol !== 'wss:' || x.username || x.password || (x.port && x.port !== '443') || x.pathname !== '/live' || x.search || x.hash) return null;
    const h = x.hostname.toLowerCase();
    if (BAD.some((re) => re.test(h))) return null;
    const ok = /^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.workers\.dev$/.test(h) || ALLOWED_HOSTS.includes(h);
    return ok ? 'wss://' + h + '/live' : null;
  }
  const api = {
    check,
    url: () => check(RELAY_WS),
    statusUrl: () => { const u = check(RELAY_WS); return u ? u.replace(/^wss:/, 'https:').replace(/\/live$/, '/status') : null; },
    MAX_MSG: 600000, // ignore anything bigger than the relay's own outbound cap
    TYPES: ['hello', 'frame', 'end'], // compute/show/anything else from the feed is ignored
  };
  if (typeof window !== 'undefined') window.CWLive = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
