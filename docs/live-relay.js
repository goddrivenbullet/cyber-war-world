// Public LIVE feed (read-only). The relay host is PINNED HERE IN CODE: it is never taken from the page URL, a query string, storage or any
// other input, and only this exact host is accepted. Empty = no live feed (replays only). The viewer only ever RECEIVES on this socket.
// After deploy: set RELAY_HOST to the deployed Worker's host, e.g. 'cyber-war-live.<subdomain>.workers.dev', and put the SAME host in the
// connect-src of the Content-Security-Policy <meta> in index.html (test/viewer-live-relay.test.js fails if the two differ).
(function () {
  'use strict';
  const RELAY_HOST = ''; // placeholder until the relay is deployed and reviewed
  const BAD = [/\.ts\.net$/i, /\btail[0-9a-f]{4,}\b/i, /\bdesktop-/i, /^localhost$/i, /^\d{1,3}(\.\d{1,3}){3}$/, /^\[/, /\.(local|lan|internal|home)$/i];
  const hostOk = (h) => typeof h === 'string' && /^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(h) && !BAD.some((re) => re.test(h));
  // Accepts only wss://<pinnedHost>/live (no credentials, port, query or fragment).
  function checkFor(u, pinned) {
    if (typeof u !== 'string' || !u || u.length > 200 || !hostOk(pinned)) return null;
    let x; try { x = new URL(u); } catch (e) { return null; }
    if (x.protocol !== 'wss:' || x.username || x.password || x.port || x.pathname !== '/live' || x.search || x.hash) return null;
    return x.hostname.toLowerCase() === pinned ? 'wss://' + pinned + '/live' : null;
  }
  const url = () => (RELAY_HOST ? checkFor('wss://' + RELAY_HOST + '/live', RELAY_HOST) : null);
  const api = {
    RELAY_HOST,
    checkFor,
    url,
    statusUrl: () => { const u = url(); return u ? u.replace(/^wss:/, 'https:').replace(/\/live$/, '/status') : null; },
    MAX_MSG: 600000, // ignore anything bigger than the relay's own outbound cap
    TYPES: ['hello', 'frame', 'end'], // compute/show/anything else from the feed is ignored
  };
  if (typeof window !== 'undefined') window.CWLive = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
