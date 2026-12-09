'use strict';
// Bearded Skulls theme: all art is drawn here in code (no images, fonts or CDNs). Static SVG strings are built once
// (deterministic, no Math.random) and inserted via DOMParser. Nothing is redrawn per frame.
(function (root) {
  var TEAMS = {
    red: { hi: '#FFC08A', mid: '#FF6B4A', lo: '#B8321A', line: '#FFD2A8', glow: '#FF6B4A' },
    blue: { hi: '#D4F8FF', mid: '#3DDCFF', lo: '#16789F', line: '#E6FCFF', glow: '#3DDCFF' },
    gold: { hi: '#FFE9B0', mid: '#E2B15A', lo: '#8A6420', line: '#FFF1CC', glow: '#E2B15A' }
  };
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function f(n) { return (Math.round(n * 10) / 10).toString(); }
  var NS = 'http://www.w3.org/2000/svg';

  // Recursive strand: each strand flows toward the beard tip and splits in two; children are shorter and thinner.
  function strands(tx, ty, roots, depth, seed) {
    var R = rng(seed), out = []; for (var d = 0; d <= depth; d++) out.push('');
    function go(x, y, a, len, dep, lvl) {
      var pull = Math.atan2(tx - x, ty - y); a = a + (pull - a) * 0.28;
      var ex = x + Math.sin(a) * len, ey = y + Math.cos(a) * len, side = R() < 0.5 ? -1 : 1;
      var cx = (x + ex) / 2 + Math.cos(a) * len * 0.22 * side, cy = (y + ey) / 2 - Math.sin(a) * len * 0.22 * side;
      out[lvl] += 'M' + f(x) + ' ' + f(y) + 'Q' + f(cx) + ' ' + f(cy) + ' ' + f(ex) + ' ' + f(ey);
      if (dep > 0) { go(ex, ey, a + 0.2 + R() * 0.15, len * 0.7, dep - 1, lvl + 1); go(ex, ey, a - 0.2 - R() * 0.15, len * 0.66, dep - 1, lvl + 1); }
    }
    for (var i = 0; i < roots.length; i++) go(roots[i][0], roots[i][1], roots[i][2], roots[i][3], depth, 0);
    return out;
  }
  // Fractal crack on the brow: branching line.
  function crack(x, y, a, len, dep, R) {
    var ex = x + Math.sin(a) * len, ey = y + Math.cos(a) * len, mx = (x + ex) / 2 + (R() - 0.5) * 3, my = (y + ey) / 2;
    var s = 'M' + f(x) + ' ' + f(y) + 'L' + f(mx) + ' ' + f(my) + 'L' + f(ex) + ' ' + f(ey);
    if (dep > 0) { s += crack(ex, ey, a + 0.55, len * 0.62, dep - 1, R) + crack(ex, ey, a - 0.5, len * 0.58, dep - 1, R); if (R() < 0.7) s += crack(mx, my, a - 0.9, len * 0.4, dep - 2, R); }
    return s;
  }

  // The bearded skull in a 120x150 box. detail: 0 = emblem (small sizes), 1 = full.
  function skullBody(id, team, detail) {
    var T = TEAMS[team] || TEAMS.gold, B = 'M24 66C9 98 22 126 60 148C98 126 111 98 96 66C92 80 84 87 74 89C68 86 52 86 46 89C36 87 28 80 24 66Z';
    var s = '<defs><radialGradient id="' + id + 'b" cx=".42" cy=".28" r=".85"><stop offset="0" stop-color="#FBF6E6"/><stop offset=".6" stop-color="#D9CFB4"/><stop offset="1" stop-color="#8E846B"/></radialGradient>' +
      '<linearGradient id="' + id + 'h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + T.hi + '"/><stop offset=".45" stop-color="' + T.mid + '"/><stop offset="1" stop-color="' + T.lo + '"/></linearGradient>' +
      '<clipPath id="' + id + 'c"><path d="' + B + '"/></clipPath></defs>';
    // skull: cranium, cheeks, brow
    s += '<path d="M60 5C85 5 99 23 97 47C96 57 92 61 95 67C96 72 91 76 87 77L85 88H35L33 77C29 76 24 72 25 67C28 61 24 57 23 47C21 23 35 5 60 5Z" fill="url(#' + id + 'b)" stroke="#2A2118" stroke-width="1.4"/>';
    // eye sockets, nose, brow shade
    s += '<path d="M29 45C40 45 51 50 58 58C59 65 53 71 45 70C36 69 29 62 29 45ZM91 45C80 45 69 50 62 58C61 65 67 71 75 70C84 69 91 62 91 45Z" fill="#07090D"/>';
    s += '<path d="M60 62L52 77L57.5 74.5L60 77.5L62.5 74.5L68 77Z" fill="#07090D"/>';
    s += '<path d="M26 44C38 36 54 42 60 54C50 46 38 44 29 48ZM94 44C82 36 66 42 60 54C70 46 82 44 91 48Z" fill="#6E634C" opacity=".6"/><path d="M26 58C28 66 30 72 36 76M94 58C92 66 90 72 84 76" stroke="#8E846B" stroke-width="1.2" fill="none" opacity=".6"/>';
    s += '<path d="M42 80v5M47.2 80v5M52.4 80v5M57.6 80v5M62.8 80v5M68 80v5M73.2 80v5M78 80v5" stroke="#CFC5A8" stroke-width="4" stroke-linecap="round"/>';
    if (detail) {
      s += '<path d="' + crack(60, 8, 0, 11, 3, rng(7)) + '" fill="none" stroke="#3A2E20" stroke-width=".9" stroke-linecap="round" opacity=".75"/>';
      s += '<path d="M30 56L36 60M33 66L40 63M90 56L84 60M87 66L80 63M45 20L50 26M76 24L71 30" stroke="#5A4E3A" stroke-width=".7" opacity=".6"/>';
      s += '<path d="M44.6 79v6M49.8 79v6M55 79v6M60.2 79v6M65.4 79v6M70.6 79v6M75.8 79v6" stroke="#3A2E20" stroke-width=".6" opacity=".7"/>';
    }
    // beard body, then recursive strands clipped inside it
    s += '<path d="' + B + '" fill="url(#' + id + 'h)" stroke="#2A1208" stroke-width="1.2"/>';
    var roots = [], k; for (k = 0; k < 6; k++) roots.push([27 + k * 2.2, 70 + k * 3, -0.25 - 0.02 * k, 22]); for (k = 0; k < 6; k++) roots.push([93 - k * 2.2, 70 + k * 3, 0.25 + 0.02 * k, 22]);
    roots.push([50, 90, -0.1, 20], [70, 90, 0.1, 20], [60, 94, 0, 22]);
    var st = strands(60, 146, roots, detail ? 3 : 2, 11), w = detail ? [1.5, 1.1, .8, .55] : [3, 2.2, 1.6];
    s += '<g clip-path="url(#' + id + 'c)" fill="none" stroke-linecap="round">';
    for (k = st.length - 1; k >= 0; k--) s += '<path d="' + st[k] + '" stroke="' + (k % 2 ? T.lo : T.line) + '" stroke-opacity="' + (k % 2 ? .6 : .6) + '" stroke-width="' + w[k] + '"/>';
    s += '</g>';
    // moustache over the mouth
    s += '<path d="M60 90C52 83 38 85 30 93C36 102 53 102 60 96C67 102 84 102 90 93C82 85 68 83 60 90Z" fill="url(#' + id + 'h)" stroke="#2A1208" stroke-width="1.1"/>';
    if (detail) s += '<path d="M58 91C50 89 42 91 36 94M62 91C70 89 78 91 84 94M58 95C51 96 45 96 41 95M62 95C69 96 75 96 79 95" stroke="' + T.line + '" stroke-opacity=".6" stroke-width=".8" fill="none" stroke-linecap="round"/>';
    return s;
  }

  function skullSvg(team, opts) {
    opts = opts || {}; var id = opts.id || 'sk', T = TEAMS[team] || TEAMS.gold;
    return '<svg xmlns="' + NS + '" viewBox="0 0 120 150" width="' + (opts.w || 120) + '" height="' + (opts.h || 150) + '" role="img" aria-label="Bearded skull">' +
      '<defs><radialGradient id="' + id + 'g"><stop offset="0" stop-color="' + T.glow + '" stop-opacity=".35"/><stop offset="1" stop-color="' + T.glow + '" stop-opacity="0"/></radialGradient></defs><ellipse cx="60" cy="105" rx="60" ry="46" fill="url(#' + id + 'g)"/>' + skullBody(id, team, opts.detail == null ? 1 : opts.detail) + '</svg>';
  }
  // Team crest: heart-shaped shield, team-coloured rim, fractal bearded skull.
  function crestSvg(team, opts) {
    opts = opts || {}; var id = opts.id || 'cr', T = TEAMS[team] || TEAMS.gold, S = 'M8 6H112V84C112 118 86 140 60 154C34 140 8 118 8 84Z';
    return '<svg xmlns="' + NS + '" viewBox="0 0 120 160" width="' + (opts.w || 60) + '" height="' + (opts.h || 80) + '" role="img" aria-label="' + (team === 'red' ? 'Red' : team === 'blue' ? 'Blue' : 'Bearded Skulls') + ' crest">' +
      '<defs><linearGradient id="' + id + 's" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14263A"/><stop offset="1" stop-color="#060C13"/></linearGradient></defs>' +
      '<path d="' + S + '" fill="url(#' + id + 's)" stroke="' + T.mid + '" stroke-width="5" stroke-linejoin="round"/><path d="M15 13H105V83C105 112 83 131 60 144C37 131 15 112 15 83Z" fill="none" stroke="#E2B15A" stroke-width="1.4" opacity=".8"/>' +
      '<g transform="translate(16 15) scale(.74)">' + skullBody(id, team, opts.detail == null ? 0 : opts.detail) + '</g></svg>';
  }

  // Fractal vine for the map-frame corners: curls and branches growing from the corner.
  function filigreePath() {
    var R = rng(5), d = '';
    function vine(x, y, a, len, dep, side) {
      var ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len, cx = (x + ex) / 2 - Math.sin(a) * len * 0.2 * side, cy = (y + ey) / 2 + Math.cos(a) * len * 0.2 * side;
      d += 'M' + f(x) + ' ' + f(y) + 'Q' + f(cx) + ' ' + f(cy) + ' ' + f(ex) + ' ' + f(ey);
      if (dep > 0) { vine(ex, ey, a + 0.75, len * 0.62, dep - 1, -side); vine(ex, ey, a - 0.6, len * 0.6, dep - 1, side); if (R() < 0.8) vine((x + ex) / 2, (y + ey) / 2, a + 1.1 * side, len * 0.4, dep - 2, side); }
      else d += 'M' + f(ex + 1.6) + ' ' + f(ey) + 'a1.6 1.6 0 1 1 -.1 0';
    }
    vine(3, 3, 0.04, 62, 4, 1); vine(3, 3, Math.PI / 2 - 0.04, 62, 4, -1); vine(3, 3, Math.PI / 4, 40, 3, 1);
    return d;
  }
  function filigreeSymbol() {
    return '<svg xmlns="' + NS + '" width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="cw-fil" viewBox="0 0 100 100"><path d="' + filigreePath() + '" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><path d="M3 3H34M3 3V34" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></symbol></svg>';
  }

  // Seamless Koch-curve strip (header rule) and Sierpinski triangle tile (faint background).
  function kochTile() {
    var W = 54, H = 9;
    function koch(x1, y1, x2, y2, n) {
      if (!n) return [[x2, y2]];
      var dx = (x2 - x1) / 3, dy = (y2 - y1) / 3, ax = x1 + dx, ay = y1 + dy, bx = x1 + 2 * dx, by = y1 + 2 * dy;
      var px = ax + dx * 0.5 + dy * 0.866, py = ay + dy * 0.5 - dx * 0.866;
      return koch(x1, y1, ax, ay, n - 1).concat(koch(ax, ay, px, py, n - 1), koch(px, py, bx, by, n - 1), koch(bx, by, x2, y2, n - 1));
    }
    var pts = [[0, 0]].concat(koch(0, 0, W, 0, 3)), d = '', i;
    for (i = 0; i < pts.length; i++) d += (i ? 'L' : 'M') + f(pts[i][0]) + ' ' + f(H - 1.5 + pts[i][1] * 0.32);
    return '<svg xmlns="' + NS + '" width="' + W + '" height="' + H + '"><path d="' + d + '" fill="none" stroke="#E2B15A" stroke-width="1" stroke-opacity=".55"/></svg>';
  }
  function triTile() {
    var d = '';
    function tri(x, y, s, n) { if (!n) { d += 'M' + f(x) + ' ' + f(y) + 'h' + f(s) + 'l' + f(-s / 2) + ' ' + f(-s * 0.866) + 'z'; return; } var h = s / 2; tri(x, y, h, n - 1); tri(x + h, y, h, n - 1); tri(x + h / 2, y - h * 0.866, h, n - 1); }
    tri(4, 58, 56, 3);
    return '<svg xmlns="' + NS + '" width="64" height="64"><path d="' + d + '" fill="#E2B15A" fill-opacity=".04"/></svg>';
  }
  function dataUri(svg) { return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")'; }

  var api = { skullSvg: skullSvg, crestSvg: crestSvg, kochTile: kochTile, triTile: triTile, filigreeSymbol: filigreeSymbol, TEAMS: TEAMS };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.Theme = api;

  // ---------------------------------------------------------------- DOM wiring (browser only)
  var seq = 0;
  function node(svg) { return document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true); }
  function crest(team, w, opts) { opts = opts || {}; opts.id = 'c' + (seq++); opts.w = w; opts.h = Math.round(w * 4 / 3); return node(crestSvg(team, opts)); }
  function init() {
    var de = document.documentElement; de.style.setProperty('--koch', dataUri(kochTile())); de.style.setProperty('--tri', dataUri(triTile()));
    document.body.classList.add('skull-theme');
    var board = document.getElementById('board'), cv = document.getElementById('cv');
    if (board && cv) {
      board.appendChild(node(filigreeSymbol()));
      ['tl', 'tr', 'bl', 'br'].forEach(function (c) {
        var w = document.createElement('div'); w.className = 'fil ' + c; w.setAttribute('aria-hidden', 'true');
        var s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#cw-fil'); s.appendChild(u); w.appendChild(s);
        board.insertBefore(w, cv.nextSibling);
      });
    }
    ['red', 'blue'].forEach(function (t) {
      var team = document.querySelector('.score .team.' + t); if (!team) return;
      var c = crest(t, 38); c.setAttribute('class', 'crest'); team.insertBefore(c, team.firstChild);
    });
    var banner = document.getElementById('banner'), bt = document.getElementById('bannerT'), shown = null;
    function sync() { // victory crest on the end-of-match banner; reads only the banner's own title text
      if (!banner || !bt) return;
      var m = banner.classList.contains('hidden') ? null : /^(RED|BLUE) WINS$/.exec(bt.textContent || ''), team = m ? m[1].toLowerCase() : banner.classList.contains('hidden') ? null : 'gold', old = banner.querySelector('.vcrest');
      if (team === shown && (old || !team)) return;
      shown = team; if (old) old.remove(); banner.classList.remove('victory', 'v-red', 'v-blue', 'v-gold'); if (!team) return;
      var c = crest(team, 84, { detail: 1 }); c.setAttribute('class', 'vcrest'); banner.insertBefore(c, banner.firstChild); banner.classList.add('victory', 'v-' + team);
    }
    if (banner && bt && root.MutationObserver) { var mo = new MutationObserver(sync); mo.observe(banner, { attributes: true, attributeFilter: ['class'] }); mo.observe(bt, { childList: true, characterData: true, subtree: true }); sync(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
