'use strict';
// Bearded Skulls theme. The skull art is the established Bearded Skulls logo (viewer/public/logo*.webp|jpg, optimised copies of the
// original 1500x1520 logo.jpg), placed inside code-drawn team-coloured shield frames. The fractal frame vines, Koch header rule and
// Sierpinski background are static SVG built once here (deterministic). Nothing is redrawn per frame. DOM only, no innerHTML.
(function (root) {
  var NS = 'http://www.w3.org/2000/svg';
  var VER = '12';
  var TEAMCOL = { red: '#FF6B4A', blue: '#3DDCFF', gold: '#E2B15A' };
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function f(n) { return (Math.round(n * 10) / 10).toString(); }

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
    return '<svg xmlns="' + NS + '" width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="cw-fil" viewBox="0 0 100 100"><path d="' + filigreePath() + '" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><path d="M3 3H34M3 3V34" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></symbol>' +
      '<clipPath id="cw-shield" clipPathUnits="objectBoundingBox"><path d="M0.0667 0.0375H0.9333V0.525C0.9333 0.7375 0.7167 0.875 0.5 0.9625C0.2833 0.875 0.0667 0.7375 0.0667 0.525Z"/></clipPath></svg>';
  }
  function shieldFrame(team) {
    var col = TEAMCOL[team] || TEAMCOL.gold;
    return '<svg xmlns="' + NS + '" class="frame" viewBox="0 0 120 160" aria-hidden="true"><path d="M8 6H112V84C112 118 86 140 60 154C34 140 8 118 8 84Z" fill="none" stroke="' + col + '" stroke-width="4.5" stroke-linejoin="round"/><path d="M15 13H105V83C105 112 83 131 60 144C37 131 15 112 15 83Z" fill="none" stroke="#E2B15A" stroke-width="1.3" opacity=".85"/></svg>';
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

  var api = { kochTile: kochTile, triTile: triTile, filigreeSymbol: filigreeSymbol, shieldFrame: shieldFrame };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.Theme = api;

  // ---------------------------------------------------------------- DOM wiring (browser only)
  function node(svg) { return document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true); }
  // <picture> with the real logo: WebP first, JPG fallback. big = the 320px file (victory crest), else the 168px file.
  function logoPicture(big, cls) {
    var pic = document.createElement('picture'), src = document.createElement('source'), img = document.createElement('img');
    src.type = 'image/webp'; src.srcset = (big ? 'logo-lg.webp' : 'logo.webp') + '?v=' + VER;
    img.src = (big ? 'logo-lg.jpg' : 'logo.jpg') + '?v=' + VER; img.alt = ''; img.decoding = 'async';
    if (cls) pic.className = cls;
    pic.appendChild(src); pic.appendChild(img); return pic;
  }
  function crest(team, big) {
    var c = document.createElement('span'); c.className = 'crest ' + team + (big ? ' big' : ''); c.setAttribute('aria-hidden', 'true');
    c.appendChild(logoPicture(big)); c.appendChild(node(shieldFrame(team))); return c;
  }
  function init() {
    var de = document.documentElement; de.style.setProperty('--koch', dataUri(kochTile())); de.style.setProperty('--tri', dataUri(triTile()));
    document.body.classList.add('skull-theme');
    var board = document.getElementById('board'), cv = document.getElementById('cv');
    if (board) {
      board.appendChild(node(filigreeSymbol()));
      ['tl', 'tr', 'bl', 'br'].forEach(function (c) {
        var w = document.createElement('div'); w.className = 'fil ' + c; w.setAttribute('aria-hidden', 'true');
        var s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#cw-fil'); s.appendChild(u); w.appendChild(s);
        board.insertBefore(w, cv ? cv.nextSibling : null);
      });
    }
    ['red', 'blue'].forEach(function (t) {
      var team = document.querySelector('.score .team.' + t); if (team) team.insertBefore(crest(t, false), team.firstChild);
    });
    var banner = document.getElementById('banner'), bt = document.getElementById('bannerT'), shown = null;
    function sync() { // victory crest on the end-of-match banner; reads only the banner's own title text
      if (!banner || !bt) return;
      var hidden = banner.classList.contains('hidden'), m = hidden ? null : /^(RED|BLUE) WINS$/.exec(bt.textContent || ''), team = m ? m[1].toLowerCase() : hidden ? null : 'gold', old = banner.querySelector('.vcrest');
      if (team === shown && (old || !team)) return;
      shown = team; if (old) old.remove(); banner.classList.remove('victory', 'v-red', 'v-blue', 'v-gold'); if (!team) return;
      var c = crest(team, true); c.classList.add('vcrest'); banner.insertBefore(c, banner.firstChild); banner.classList.add('victory', 'v-' + team);
    }
    if (banner && bt && root.MutationObserver) { var mo = new MutationObserver(sync); mo.observe(banner, { attributes: true, attributeFilter: ['class'] }); mo.observe(bt, { childList: true, characterData: true, subtree: true }); sync(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
