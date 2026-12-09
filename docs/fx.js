// Viewer polish: match-start intro, compact result / build / next-match pill (never covers the map), animated score numbers.
// Plain script, no dependencies. Every string that comes from match data goes in with textContent.
(function (root) {
  'use strict';
  var doc = root.document; if (!doc) return;
  var mq = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var api = { reduced: function () { return !!(mq && mq.matches); } };
  root.CWFx = api;
  var $ = function (id) { return doc.getElementById(id); };

  // ---- pause every CSS effect while the tab is hidden (the canvas loop already stops with requestAnimationFrame) ----
  function vis() { if (doc.body) doc.body.classList.toggle('tab-hidden', !!doc.hidden); }
  doc.addEventListener('visibilitychange', vis);

  // ---- animated score numbers: a short pop and glow when a value changes ----
  api.num = function (el, v) {
    if (!el) return; var t = String(v); if (el.textContent === t) return;
    var had = el.dataset.fx === '1'; el.textContent = t; el.dataset.fx = '1';
    if (!had || api.reduced()) return; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  };

  var board, banner, bt, bs, ring, txt, intro, iN, iR, iB, introTimer = 0;
  var B = { kind: null, key: '', phase: '', timer: 0, p: -1 };

  function init() {
    vis(); board = $('board'); banner = $('banner'); bt = $('bannerT'); bs = $('bannerS'); if (!board || !banner || !bt || !bs) return;
    // keep the banner's own ids; put the two text lines in a column next to a progress ring
    txt = doc.createElement('div'); txt.className = 'btxt'; ring = doc.createElement('span'); ring.className = 'bring hidden'; ring.setAttribute('aria-hidden', 'true');
    banner.appendChild(ring); banner.appendChild(txt); txt.appendChild(bt); txt.appendChild(bs); banner.setAttribute('role', 'status');
    intro = doc.createElement('div'); intro.id = 'intro'; intro.className = 'intro hidden'; intro.setAttribute('aria-hidden', 'true');
    iN = doc.createElement('b'); iN.className = 'i-n'; iR = doc.createElement('span'); iR.className = 'i-r'; var vs = doc.createElement('i'); vs.className = 'i-vs'; vs.textContent = 'VS'; iB = doc.createElement('span'); iB.className = 'i-b';
    intro.appendChild(iN); intro.appendChild(iR); intro.appendChild(vs); intro.appendChild(iB); board.appendChild(intro);
    intro.addEventListener('animationend', function () { intro.classList.add('hidden'); intro.classList.remove('run'); });
  }

  // ---- match-start intro: "MATCH 42 · RED vs BLUE" sweeps in along the top edge, then out again (about 2.6 s) ----
  api.intro = function (o) {
    if (!intro) return; o = o || {};
    iN.textContent = String(o.label || 'MATCH').slice(0, 24); iR.textContent = String(o.red || 'RED').slice(0, 18); iB.textContent = String(o.blue || 'BLUE').slice(0, 18);
    intro.classList.remove('hidden', 'run'); void intro.offsetWidth; intro.classList.add('run');
  };

  // ---- result / build-phase / next-match pill ----
  // s = null | { kind: 'win' | 'build', title, sub, color, p }   p = 0..1 ring fill (build phase time left)
  function showPill(on) { banner.classList.toggle('hidden', !on); if (board) board.classList.toggle('hasbanner', on); }
  function setMode(mode) { banner.classList.remove('card', 'pill', 'leaving'); banner.classList.add(mode); B.phase = mode; }
  api.banner = function (s) {
    if (!banner) return;
    if (!s || !s.title) { clearTimeout(B.timer); B.kind = null; B.key = ''; B.next = null; showPill(false); ring.classList.add('hidden'); return; }
    var key = s.kind + '|' + s.title; bt.textContent = s.title; B.sub = s.sub || ''; banner.style.color = s.color || ''; B.color = s.color;
    if (!B.next || s.kind !== 'win') bs.textContent = B.sub;
    var fresh = key !== B.key; B.kind = s.kind; B.key = key; showPill(true);
    if (s.kind === 'build') { clearTimeout(B.timer); setMode('pill'); api.ring(s.p); return; }
    if (fresh) { // a result shows as a card for a moment, then shrinks into the pill and leaves the map clear
      clearTimeout(B.timer); ring.classList.add('hidden'); B.p = -1;
      if (api.reduced()) { setMode('pill'); return; }
      setMode('card'); B.timer = setTimeout(function () { banner.classList.add('leaving'); B.timer = setTimeout(function () { setMode('pill'); if (B.next) api.next(B.next); }, 260); }, 2600);
    } else if (!B.phase) setMode('pill');
  };
  api.ring = function (p) {
    if (!ring) return; if (p == null) { ring.classList.add('hidden'); B.p = -1; return; }
    var q = Math.max(0, Math.min(1, p)), r = Math.round(q * 100) / 100; ring.classList.remove('hidden'); if (r !== B.p) { B.p = r; ring.style.setProperty('--p', String(r)); }
  };
  // seconds until the live viewer moves on to the next match (null = not waiting). Shown in the pill's second line with a draining ring.
  api.next = function (n) {
    B.next = n || null; if (!banner || B.kind !== 'win') return;
    if (!n) { bs.textContent = B.sub; if (B.phase === 'pill') api.ring(null); return; }
    var sec = Math.max(0, Math.ceil(n.ms / 1000)), tx = n.waiting ? 'next match loading…' : 'next match in ' + sec + 's'; if (bs.textContent !== tx) bs.textContent = tx;
    if (B.phase === 'pill') api.ring(n.waiting ? null : n.ms / n.total);
  };
  if ($('board')) init(); else doc.addEventListener('DOMContentLoaded', init); // scripts sit at the end of <body>, so the DOM is already there
})(typeof window !== 'undefined' ? window : globalThis);
