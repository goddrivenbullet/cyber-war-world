(function () {
  'use strict';
  const CFG = window.CW_CONFIG || {};
  // Public read-only relay feed (GitHub Pages only; the desktop viewer keeps its own engine socket). URL is fixed in live-relay.js and validated there.
  const LIVE = window.CWLive || null, RELAY = !CFG.live && LIVE ? LIVE.url() : null;
  const $ = (id) => document.getElementById(id);
  const cv = $('cv'), ctx = cv.getContext('2d');
  const R = window.CWRender, RG = window.CWRange, I = window.CWInteract;
  const FX = window.CWFx || { reduced: () => false, num: (e, v) => { e.textContent = v; }, banner() {}, next() {}, intro() {} }; // fx.js: intro, result pill, animated numbers
  const TURN_MS = 1800; // one turn at 1x (was 900 ms: the viewer is now twice as slow by default)
  let rep = null, scene = null, fi = 0, anim = 1, playing = true, speed = 1, last = performance.now(), clock = 0, dirty = true;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode: ignore */ } },
  };
  // ---- speed (saved) ----
  const SPEEDS = [0.25, 0.5, 1, 2, 4];
  { const s = +store.get('cw.speed', '1'); speed = SPEEDS.includes(s) ? s : 1; $('speed').value = String(speed); }

  // ---- canvas / view (zoom + pan) ----
  const view = { z: 1, px: 0, py: 0 }; let gestureUntil = 0, wasSettled = true;
  const dpr = () => window.devicePixelRatio || 1;
  function resize() { const r = cv.getBoundingClientRect(), d = dpr(); cv.width = Math.max(1, Math.round(r.width * d)); cv.height = Math.max(1, Math.round(r.height * d)); clampView(); dirty = true; }
  window.addEventListener('resize', resize);
  const mapRect = () => { const d = dpr(); return { x: 8 * d, y: 8 * d, w: cv.width - 16 * d, h: cv.height - 16 * d }; };
  const maxZoom = () => Math.max(8, Math.min(40, rep ? rep.map.W / 3 : 8));
  function clampView() {
    view.z = Math.max(1, Math.min(maxZoom(), view.z));
    if (rep && R.isWrap(rep.map)) { const w = R.layout(rep.map, mapRect()).wrapW * view.z; if (w > 0) { while (view.px > 0) view.px -= w; while (view.px < -w) view.px += w; } } // cylinder: sideways pan wraps around
    else view.px = Math.max(cv.width * 0.25 - cv.width * view.z, Math.min(cv.width * 0.75, view.px));
    view.py = Math.max(cv.height * 0.25 - cv.height * view.z, Math.min(cv.height * 0.75, view.py));
  }
  const touchView = () => { gestureUntil = performance.now() + 170; dirty = true; };
  function resetView() { view.z = 1; view.px = 0; view.py = 0; if (globe) globe.reset(); touchView(); updateTip(); }
  // ---- globe view (MAP_GROWTH stages 4-5): a WebGL canvas over the 2D one; drag rotates, pinch / wheel zooms, tap pins a cell ----
  const glcv = $('gl'); let globe = null;
  const isGlobe = () => !!(rep && rep.map && rep.map.topo && rep.map.topo.shape === 'sphere' && globe);
  function setupGlobe() {
    const want = !!(rep && rep.map && rep.map.topo && rep.map.topo.shape === 'sphere');
    if (want && !globe && window.CWGlobe) { try { globe = window.CWGlobe.create(glcv, () => { dirty = true; }); } catch (e) { globe = null; } }
    const on = want && !!globe; glcv.classList.toggle('hidden', !on); cv.classList.toggle('hidden', on);
    $('board').classList.toggle('globe', on);
    const hint = document.querySelector('.board .hint');
    if (hint) hint.textContent = on ? 'Drag to spin the globe (the camera follows the action until you do) · pinch or scroll to zoom · tap a cell for details' : rep && R.isWrap(rep.map) ? 'Drag sideways to go around the cylinder · pinch or scroll to zoom · tap anything for details' : 'Scroll or pinch to zoom · drag to pan · hover or tap anything for details';
    const b = $('stage'), tp = rep && rep.map && rep.map.topo;
    if (!b) return;
    if (!tp) { b.classList.add('hidden'); return; }
    const S = (window.CWTopo && window.CWTopo.STAGES) || [], st = S.find((x) => x.stage === tp.stage);
    const cells = tp.shape === 'sphere' ? (10 * tp.f * tp.f + 2) : tp.W * tp.H;
    b.textContent = (tp.stage ? 'Stage ' + tp.stage + '/' + S.length + ' · ' : '') + (st ? st.label : tp.shape) + ' · ' + (tp.shape === 'sphere' ? cells.toLocaleString() + ' cells' : tp.W + '×' + tp.H) + (tp.shape === 'sphere' ? '' : ' · curvature ' + tp.curv);
    b.classList.remove('hidden');
    if (want && !globe) b.textContent += ' · (this device has no WebGL: globe view unavailable)';
  }
  const glToCv = (x, y) => [x * cv.width / Math.max(1, glcv.width), y * cv.height / Math.max(1, glcv.height)];
  { const gp = new Map(); let gdrag = null, gpinch = null;
    const toGl = (e) => { const r = glcv.getBoundingClientRect(); return [(e.clientX - r.left) * (glcv.width / r.width), (e.clientY - r.top) * (glcv.height / r.height)]; };
    glcv.addEventListener('pointerdown', (e) => { glcv.setPointerCapture(e.pointerId); if (globe) globe.grab(); const [x, y] = toGl(e); gp.set(e.pointerId, { x, y }); if (gp.size === 1) gdrag = { x0: e.clientX, y0: e.clientY, moved: false }; else if (gp.size === 2) { const [a, b] = [...gp.values()]; gpinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; if (gdrag) gdrag.moved = true; } });
    glcv.addEventListener('pointermove', (e) => {
      const [x, y] = toGl(e), p = gp.get(e.pointerId);
      if (p && globe) {
        const dx = x - p.x, dy = y - p.y; p.x = x; p.y = y;
        if (gp.size >= 2 && gpinch) { const [a, b] = [...gp.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1; globe.zoom(d / gpinch.d); gpinch.d = d; dirty = true; }
        else if (gdrag) { if (!gdrag.moved && Math.hypot(e.clientX - gdrag.x0, e.clientY - gdrag.y0) > 5) gdrag.moved = true; if (gdrag.moved) { globe.rotate(dx, dy); hoverT = -1; updateTip(); dirty = true; } }
      } else if (e.pointerType === 'mouse' && globe) { const t = globe.pick(x, y); if (t !== hoverT) { hoverT = t; const c = glToCv(x, y); updateTip(c[0], c[1]); } }
    });
    const gend = (e) => {
      if (!gp.has(e.pointerId)) return; gp.delete(e.pointerId);
      if (!gp.size && gdrag && !gdrag.moved && e.type === 'pointerup' && globe) { const [x, y] = toGl(e), t = globe.pick(x, y); if (t < 0 || t === pinT) { pinT = -1; hlPin = null; } else { pinT = t; hlPin = null; } hoverT = e.pointerType === 'mouse' ? t : -1; const c = glToCv(x, y); updateTip(c[0], c[1]); }
      if (!gp.size && globe && e.type === 'pointerup') { globe.release(); dirty = true; }
      if (gp.size < 2) gpinch = null; if (!gp.size) gdrag = null; else gdrag = { x0: 0, y0: 0, moved: true };
    };
    glcv.addEventListener('pointerup', gend); glcv.addEventListener('pointercancel', gend);
    glcv.addEventListener('wheel', (e) => { e.preventDefault(); if (!globe) return; const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; globe.zoom(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016))); dirty = true; }, { passive: false });
  }
  function zoomAt(cx, cy, k) { const nz = Math.max(1, Math.min(maxZoom(), view.z * k)), k2 = nz / view.z; view.px = cx - (cx - view.px) * k2; view.py = cy - (cy - view.py) * k2; view.z = nz; clampView(); touchView(); }
  const toCanvas = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)]; };
  const toWorld = (cx, cy) => [(cx - view.px) / view.z, (cy - view.py) / view.z];
  const toScreen = (wx, wy) => [wx * view.z + view.px, wy * view.z + view.py];
  function tileAt(cx, cy) { if (!rep) return -1; const L = R.layout(rep.map, mapRect()); const [wx, wy] = toWorld(cx, cy); return R.pick(rep.map, L, wx, wy); }

  // ---- hover / tap tooltip ----
  let hoverT = -1, pinT = -1, tipKey = '', hlHover = null, hlPin = null; // highlights from the action log: { tiles, arrow }
  const tip = $('tip');
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function buildTip(d) {
    tip.textContent = '';
    const head = el('div', 'tip-head'); head.appendChild(el('b', null, 'Hex ' + d.hex.coord)); head.appendChild(el('span', null, ' · ' + d.hex.terrain + (d.hex.region ? ' · ' + d.hex.region : '')));
    const own = el('span', 'own ' + d.hex.owner, d.hex.owner === 'neutral' ? 'neutral' : d.hex.owner.toUpperCase() + ' territory'); head.appendChild(own);
    const x = el('button', 'tip-x', '×'); x.title = 'Close'; x.onclick = () => { pinT = -1; hlPin = null; updateTip(); }; if (pinT >= 0) head.appendChild(x);
    tip.appendChild(head);
    if (d.hex.wall) tip.appendChild(el('div', 'tip-note', 'The wall is closed here (build phase): nothing crosses it.'));
    if (d.hex.hexKm) tip.appendChild(el('div', 'tip-note', '1 hex ≈ ' + Math.round(d.hex.hexKm) + ' km'));
    if (!d.items.length) tip.appendChild(el('div', 'tip-note', 'Empty ground'));
    d.items.slice(0, 4).forEach((it) => {
      const box = el('div', 'tip-item ' + it.side);
      const h = el('div', 'tip-title'); h.appendChild(el('b', null, it.title)); h.appendChild(el('span', null, ' ' + it.sub + (it.side === 'neutral' ? '' : ' · ' + it.side.toUpperCase()))); box.appendChild(h);
      if (it.hp != null) { const bar = el('div', 'hpbar'); const fill = el('i'); fill.style.width = Math.max(0, Math.min(100, it.hp * 100)) + '%'; bar.appendChild(fill); box.appendChild(bar); }
      const dl = el('dl'); for (const [k, v] of it.rows) { dl.appendChild(el('dt', null, k)); dl.appendChild(el('dd', null, v)); } box.appendChild(dl);
      if (it.did.length) { const w = el('div', 'tip-did'); w.appendChild(el('b', null, 'This turn')); for (const t of it.did.slice(0, 3)) w.appendChild(el('div', null, t)); if (it.did.length > 3) w.appendChild(el('div', 'dim', '+' + (it.did.length - 3) + ' more')); box.appendChild(w); }
      tip.appendChild(box);
    });
    if (d.items.length > 4) tip.appendChild(el('div', 'tip-note', '+' + (d.items.length - 4) + ' more here'));
  }
  function placeTip(cx, cy) {
    const b = $('board').getBoundingClientRect(), r = cv.getBoundingClientRect();
    let x = (cx / cv.width) * r.width + 14, y = (cy / cv.height) * r.height + 14;
    tip.style.left = '0px'; tip.style.top = '0px'; const tw = tip.offsetWidth, th = tip.offsetHeight;
    if (x + tw > b.width - 6) x = Math.max(6, x - tw - 28); if (y + th > b.height - 6) y = Math.max(6, b.height - th - 6);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  let tipAt = [0, 0];
  function updateTip(cx, cy) {
    const t = pinT >= 0 ? pinT : hoverT;
    if (cx != null) tipAt = [cx, cy];
    if (!rep || t < 0 || !rep.frames[fi]) { tip.classList.add('hidden'); tipKey = ''; return; }
    const key = fi + ':' + t + ':' + (pinT >= 0 ? 1 : 0) + ':' + F.trapView;
    if (key !== tipKey) { const d = I.describeTile(rep, fi, t, { trapView: F.trapView }); if (!d) { tip.classList.add('hidden'); return; } buildTip(d); tipKey = key; tip.classList.remove('hidden'); }
    if (pinT >= 0 && isGlobe()) { const p = globe.project(pinT); if (p) { const c = glToCv(p[0], p[1]); placeTip(c[0], c[1]); } else placeTip(tipAt[0], tipAt[1]); }
    else if (pinT >= 0) { const L = R.layout(rep.map, mapRect()), p = R.tileXY(rep.map, L, pinT), s = toScreen(p[0], p[1]); placeTip(s[0], s[1]); } else placeTip(tipAt[0], tipAt[1]);
    dirty = true;
  }

  // ---- pointer gestures: wheel / pinch zoom, drag pan, tap to pin ----
  const ptrs = new Map(); let drag = null, pinch = null;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId); const [cx, cy] = toCanvas(e); ptrs.set(e.pointerId, { cx, cy });
    if (ptrs.size === 1) drag = { x0: e.clientX, y0: e.clientY, moved: false, type: e.pointerType };
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d0: Math.hypot(a.cx - b.cx, a.cy - b.cy) || 1, z0: view.z, px0: view.px, py0: view.py, mx: (a.cx + b.cx) / 2, my: (a.cy + b.cy) / 2 }; if (drag) drag.moved = true; }
  });
  cv.addEventListener('pointermove', (e) => {
    const [cx, cy] = toCanvas(e); const p = ptrs.get(e.pointerId);
    if (p) {
      const dx = cx - p.cx, dy = cy - p.cy; p.cx = cx; p.cy = cy;
      if (ptrs.size >= 2 && pinch) {
        const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.cx - b.cx, a.cy - b.cy) || 1, mx = (a.cx + b.cx) / 2, my = (a.cy + b.cy) / 2;
        const nz = Math.max(1, Math.min(maxZoom(), pinch.z0 * d / pinch.d0)), k = nz / pinch.z0;
        view.z = nz; view.px = mx - (pinch.mx - pinch.px0) * k; view.py = my - (pinch.my - pinch.py0) * k; clampView(); touchView(); hoverT = -1; updateTip();
      } else if (drag) {
        if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 5) drag.moved = true;
        if (drag.moved) { view.px += dx; view.py += dy; clampView(); touchView(); hoverT = -1; if (pinT < 0) updateTip(); else updateTip(); }
      }
    } else if (e.pointerType === 'mouse') {
      const t = tileAt(cx, cy);
      if (t !== hoverT || pinT < 0) { hoverT = t; updateTip(cx, cy); }
    }
  });
  function endPtr(e) {
    const was = ptrs.has(e.pointerId); ptrs.delete(e.pointerId);
    if (!was) return;
    if (ptrs.size === 0 && drag && !drag.moved && e.type === 'pointerup') { // tap / click: pin (or unpin) the tooltip on that hex
      const [cx, cy] = toCanvas(e), t = tileAt(cx, cy);
      if (t < 0 || t === pinT) { pinT = -1; hlPin = null; } else { pinT = t; hlPin = null; }
      hoverT = e.pointerType === 'mouse' ? t : -1; updateTip(cx, cy);
    }
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) drag = null; else if (ptrs.size === 1) { drag = { x0: 0, y0: 0, moved: true }; }
  }
  cv.addEventListener('pointerup', endPtr); cv.addEventListener('pointercancel', endPtr);
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !ptrs.size) { hoverT = -1; updateTip(); } });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault(); const [cx, cy] = toCanvas(e); const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(cx, cy, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016))); hoverT = tileAt(cx, cy); updateTip(cx, cy);
  }, { passive: false });
  cv.addEventListener('dblclick', (e) => { const [cx, cy] = toCanvas(e); zoomAt(cx, cy, 2); });
  $('zin').onclick = () => { if (isGlobe()) { globe.zoom(1.5); dirty = true; } else zoomAt(cv.width / 2, cv.height / 2, 1.5); };
  $('zout').onclick = () => { if (isGlobe()) { globe.zoom(1 / 1.5); dirty = true; } else zoomAt(cv.width / 2, cv.height / 2, 1 / 1.5); };
  $('zreset').onclick = resetView;
  function focusTiles(tiles) { // centre the map on log-entry tiles (keeps the zoom level)
    if (!rep || !tiles.length) return; if (isGlobe()) { globe.face(tiles[0]); dirty = true; return; } const L = R.layout(rep.map, mapRect());
    let sx = 0, sy = 0; for (const t of tiles) { const p = R.tileXY(rep.map, L, t); sx += p[0]; sy += p[1]; } sx /= tiles.length; sy /= tiles.length;
    if (view.z > 1.05) { view.px = cv.width / 2 - sx * view.z; view.py = cv.height / 2 - sy * view.z; clampView(); touchView(); }
  }

  // ---- source switching ----
  function count() { return rep ? rep.frames.length : scene ? scene.steps.length : 0; }
  function fresh(mode, redDoc, blueDoc) {
    fi = 0; anim = 0; pinT = -1; hoverT = -1; hlHover = hlPin = null; updateTip(); $('mode').textContent = mode; $('redDoc').textContent = redDoc; $('blueDoc').textContent = blueDoc; log.rep = null; log.dirty = true; dirty = true;
  }
  function introFor(r) { // match-start intro: live matches are numbered from the all-time tally, replays by their place in the list
    const m = r.meta || {}, nm = m.names || {}, sel = $('matchSel'), tot = +($('seriesMatches') || {}).textContent;
    const label = r.live ? (tot >= 0 ? 'MATCH ' + (tot + 1) : 'LIVE MATCH') : sel && sel.selectedIndex >= 0 && sel.options.length > 1 ? 'GAME ' + (sel.selectedIndex + 1) + '/' + sel.options.length : 'SEED ' + m.seed;
    FX.intro({ label, red: nm.red || m.red, blue: nm.blue || m.blue });
  }
  function setRep(r, mode, keepView) { rep = r; scene = null; setupGlobe(); if (!keepView) introFor(r); fresh(mode, r.meta && r.meta.red ? '· ' + r.meta.red : '', r.meta && r.meta.blue ? '· ' + r.meta.blue : ''); if (!keepView) resetView(); updateHud(); }
  function setScene(s, mode) { scene = s; rep = null; setupGlobe(); fresh(mode, '', ''); resetView(); updateHud(); }

  // ---- action log (scrollable, filterable, hover/tap highlights) ----
  const LOGMAX = 1500, ul = $('log');
  const log = { rep: null, upTo: -1, dirty: true, stick: true, holdUntil: 0 };
  let F = { side: 'all', types: {}, trapView: 'hidden' }; // trapView: whose trap intel to show ('hidden' = spectator: only revealed traps)
  try { const j = JSON.parse(store.get('cw.logFilter', '{}')); if (j && typeof j === 'object') { if (['all', 'red', 'blue'].includes(j.side)) F.side = j.side; if (['hidden', 'red', 'blue'].includes(j.trapView)) F.trapView = j.trapView; if (j.types && typeof j.types === 'object') for (const t of I.TYPES) if (j.types[t.id] === false) F.types[t.id] = false; } } catch (e) { /* ignore bad saved filter */ }
  const sceneCache = new Map();
  function entriesFor(k) {
    if (rep) return I.actionsFor(rep, k);
    if (!scene) return [];
    if (!sceneCache.has(scene)) sceneCache.set(scene, new Map()); const c = sceneCache.get(scene);
    if (!c.has(k)) c.set(k, scene.steps[k].events.filter((e) => e.type !== 'node').map((e) => ({ k, turn: k + 1, side: e.by === 'red' ? 'red' : e.by === 'blue' ? 'blue' : '', type: 'other', text: RG.describe(e), tiles: [], ids: [], dcs: [], arrow: null })));
    return c.get(k);
  }
  function entryLi(e) { const li = el('li', (e.side === 'red' ? 'r' : e.side === 'blue' ? 'b' : '') + ' ty-' + e.type, e.text); li._e = e; return li; }
  function appendFrame(k) {
    const es = entriesFor(k).filter((e) => I.passes(e, F)); if (!es.length) return;
    const turn = es[0].turn; const h = el('li', 'turnhdr', 'Turn ' + turn); ul.appendChild(h);
    for (const e of es) ul.appendChild(entryLi(e));
  }
  function trimLog() {
    if (ul.children.length <= LOGMAX) return;
    const before = ul.scrollHeight; while (ul.children.length > LOGMAX) ul.removeChild(ul.firstChild);
    if (!log.stick) ul.scrollTop -= before - ul.scrollHeight;
  }
  function rebuildLog() {
    ul.textContent = ''; const ks = []; let total = 0;
    for (let k = fi; k >= 0 && total < LOGMAX * 0.6 && ks.length < 400; k--) { ks.push(k); total += entriesFor(k).length; }
    for (let i = ks.length - 1; i >= 0; i--) appendFrame(ks[i]);
    log.rep = rep || scene; log.upTo = fi; log.dirty = false; hlPin = null; log.stick = true; ul.scrollTop = ul.scrollHeight; $('jump').classList.add('hidden');
  }
  function syncLog() {
    if (!count()) return;
    if (log.dirty || log.rep !== (rep || scene) || fi < log.upTo || fi - log.upTo > 40) { rebuildLog(); return; }
    if (fi === log.upTo) return;
    for (let k = log.upTo + 1; k <= fi; k++) appendFrame(k); log.upTo = fi; trimLog();
    if (log.stick && performance.now() > log.holdUntil) ul.scrollTop = ul.scrollHeight;
  }
  const atBottom = () => ul.scrollHeight - ul.scrollTop - ul.clientHeight < 28;
  ul.addEventListener('scroll', () => { log.stick = atBottom(); $('jump').classList.toggle('hidden', log.stick); });
  for (const ev of ['wheel', 'touchstart', 'pointerdown']) ul.addEventListener(ev, () => { log.holdUntil = performance.now() + 4000; }, { passive: true });
  $('jump').onclick = () => { log.stick = true; log.holdUntil = 0; ul.scrollTop = ul.scrollHeight; $('jump').classList.add('hidden'); };
  const hlOf = (e) => { const tiles = (e.tiles || []).filter((t) => t != null && t >= 0); return tiles.length || e.arrow ? { tiles, arrow: e.arrow } : null; };
  ul.addEventListener('mouseover', (e) => { const li = e.target.closest && e.target.closest('li'); if (li && li._e) { hlHover = hlOf(li._e); dirty = true; } });
  ul.addEventListener('mouseleave', () => { hlHover = null; dirty = true; });
  ul.addEventListener('click', (e) => {
    const li = e.target.closest && e.target.closest('li'); if (!li || !li._e) return;
    const h = hlOf(li._e); const on = ul.querySelector('li.sel'); if (on) on.classList.remove('sel');
    if (hlPin && h && hlPin.src === li) { hlPin = null; } else if (h) { hlPin = Object.assign({ src: li }, h); li.classList.add('sel'); focusTiles(h.tiles); }
    dirty = true;
  });
  function buildFilters() {
    const side = $('fSide'), types = $('fTypes'); side.textContent = types.textContent = '';
    for (const s of ['all', 'red', 'blue']) { const b = el('button', 'chip ' + s, s === 'all' ? 'All' : s.toUpperCase()); b.setAttribute('aria-pressed', String(F.side === s)); b.onclick = () => { F.side = s; saveF(); }; side.appendChild(b); }
    const traps = $('fTraps'); if (traps) { traps.textContent = ''; for (const [v, lbl] of [['hidden', 'Traps: hidden'], ['red', 'RED intel'], ['blue', 'BLUE intel']]) { const b = el('button', 'chip ' + (v === 'hidden' ? '' : v), lbl); b.title = v === 'hidden' ? 'Spectator view: minefields appear once they are triggered' : 'Show the traps ' + v.toUpperCase() + ' has laid (only ' + v.toUpperCase() + ' knows where they are)'; b.setAttribute('aria-pressed', String(F.trapView === v)); b.onclick = () => { F.trapView = v; tipKey = ''; saveF(); updateTip(); dirty = true; }; traps.appendChild(b); } }
    for (const t of I.TYPES) { const b = el('button', 'chip', t.label); b.setAttribute('aria-pressed', String(F.types[t.id] !== false)); b.onclick = () => { F.types[t.id] = F.types[t.id] === false ? true : false; saveF(); }; types.appendChild(b); }
  }
  function saveF() { store.set('cw.logFilter', JSON.stringify(F)); buildFilters(); log.dirty = true; syncLog(); }
  buildFilters();

  // ---- HUD ----
  function pct(x) { return Math.round(x * 1000) / 10 + '%'; }
  function setBanner(title, sub, color, kind, p) { FX.banner(title ? { kind: kind || 'win', title, sub, color, p } : null); } // fx.js shows it as a card for a moment, then a pill along the bottom edge: the map stays clear
  function updateHud() {
    const n = count(); $('scrub').max = Math.max(0, n - 1); $('scrub').value = fi; $('pos').textContent = n ? (fi + 1) + '/' + n : '';
    if (rep && rep.frames[fi]) {
      const f = rep.frames[fi], s = f.stats; $('turn').textContent = 'T' + f.turn;
      FX.num($('redDc'), s.red.dcs); FX.num($('blueDc'), s.blue.dcs);
      const row = (x) => 'land ' + pct(x.terr) + ' · bots ' + x.bots + '\nunits ' + x.units + ' · ₵' + Math.round(x.credits * 10) / 10 + ' · 🚀' + x.missiles + (x.forts != null ? ' · 🧱' + x.forts : '') + (x.disrupted ? ' · ⚠ disrupted' : '');
      $('redRow').textContent = row(s.red); $('blueRow').textContent = row(s.blue);
      $('terrRed').style.width = pct(s.red.terr); $('terrBlue').style.width = pct(s.blue.terr);
      if (f.winner) setBanner(f.winner === 'draw' ? 'DRAW' : f.winner.toUpperCase() + ' WINS', f.reason + ' · turn ' + f.turn, f.winner === 'red' ? 'var(--red)' : f.winner === 'blue' ? 'var(--blue)' : 'var(--gold)');
      else if (f.wall) { if (!rep._bt) rep._bt = Math.max(30, ...rep.frames.slice(0, 8).map((x) => x.buildLeft || 0)); setBanner('BUILD PHASE', 'wall closed · ' + (f.buildLeft != null ? f.buildLeft + 's left' : 'building') + ' · each side builds its half', 'var(--gold)', 'build', f.buildLeft != null ? f.buildLeft / rep._bt : null); }
      else setBanner(null);
    } else if (scene) {
      const st = scene.steps[fi]; const ns = Object.values(st.nodes); const c = (t) => ns.filter((x) => x.team === t).length;
      $('turn').textContent = 't+' + (st.t - scene.steps[0].t) + 's'; $('redDc').textContent = c('red'); $('blueDc').textContent = c('blue');
      $('redRow').textContent = 'range nodes'; $('blueRow').textContent = 'range nodes'; setBanner(null);
      $('terrRed').style.width = pct(c('red') / Math.max(1, ns.length)); $('terrBlue').style.width = pct(c('blue') / Math.max(1, ns.length));
    }
    syncLog(); updateTip(); updateLive(); dirty = true;
  }
  function updateLive() {
    const b = $('live'); if (!rep || !rep.live) { b.classList.add('hidden'); return; }
    b.classList.remove('hidden'); const behind = rep.frames.length - 1 - fi + (pending.length ? pending.filter((m) => m.type === 'frame').length : 0);
    if (behind <= 0 && !pending.length) { b.textContent = '● LIVE'; b.className = 'live on'; b.title = 'Showing the latest turn'; }
    else { b.textContent = '⏪ ' + behind + ' turn' + (behind === 1 ? '' : 's') + ' behind · jump to live'; b.className = 'live behind'; b.title = 'The viewer is playing slower than the engine. Click to jump to the newest turn.'; }
  }
  $('live').onclick = () => jumpLive();

  // ---- playback ----
  function pauseUi() { playing = false; $('play').textContent = '▶'; }
  function playUi() { playing = true; $('play').textContent = '⏸'; }
  const go = (k) => { fi = Math.max(0, Math.min(count() - 1, k)); anim = 1; updateHud(); };
  function step(d) { pauseUi(); const n = fi + d; if (n < 0 || n > count() - 1) return; tweenFrom = d > 0 ? fi : -1; fi = n; anim = 0; updateHud(); }
  function jumpLive() { while (pending.length) drainOne(); go(count() - 1); if (rep && rep.live) playUi(); }
  $('play').onclick = () => { if (playing) pauseUi(); else playUi(); };
  $('play').textContent = '⏸';
  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  $('first').onclick = () => go(0);
  $('last').onclick = () => { if (rep && rep.live) jumpLive(); else go(count() - 1); };
  $('scrub').oninput = (e) => { pauseUi(); go(+e.target.value); };
  $('speed').onchange = (e) => { const v = +e.target.value; speed = SPEEDS.includes(v) ? v : 1; store.set('cw.speed', String(speed)); };
  window.addEventListener('keydown', (e) => {
    if (e.target && /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)) return; if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); $('play').click(); } else if (k === 'ArrowRight') { e.preventDefault(); step(1); } else if (k === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (k === '+' || k === '=') zoomAt(cv.width / 2, cv.height / 2, 1.4); else if (k === '-') zoomAt(cv.width / 2, cv.height / 2, 1 / 1.4); else if (k === '0') resetView();
    else if (k === 'Escape') { pinT = -1; hlPin = null; updateTip(); } else if (k === 'Home') go(0); else if (k === 'End') go(count() - 1);
  });

  // ---- main loop ----
  const TWO_PI = Math.PI * 2;
  function drawHex(L, t, color, w, alpha) {
    const p = R.tileXY(rep.map, L, t); R.hexPath(ctx, p[0], p[1], L.R * 1.04); ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); ctx.globalAlpha = 1;
  }
  function drawHighlights(L) {
    const hs = [hoverT >= 0 && pinT < 0 ? { tiles: [hoverT], c: '#E7EEF6' } : null, pinT >= 0 ? { tiles: [pinT], c: '#E2B15A' } : null, hlHover && { tiles: hlHover.tiles, arrow: hlHover.arrow, c: '#FFD36B', pulse: 1 }, hlPin && { tiles: hlPin.tiles, arrow: hlPin.arrow, c: '#FFD36B', pulse: 1 }].filter(Boolean);
    if (!hs.length) return; const d = dpr(), w = Math.max(1.5 * d, 2.2 * d / view.z);
    ctx.save(); ctx.translate(view.px, view.py); ctx.scale(view.z, view.z);
    for (const h of hs) {
      const a = h.pulse ? 0.65 + 0.35 * Math.sin(clock * 6) : 0.95;
      for (const t of h.tiles) drawHex(L, t, h.c, w, a);
      if (h.arrow && h.arrow[0] != null && h.arrow[1] != null && h.arrow[0] >= 0 && h.arrow[1] >= 0) {
        const p = R.tileXY(rep.map, L, h.arrow[0]), q = R.tileXY(rep.map, L, h.arrow[1]);
        ctx.save(); ctx.strokeStyle = h.c; ctx.fillStyle = h.c; ctx.lineWidth = w; ctx.setLineDash([L.R * 0.5, L.R * 0.35]); ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.setLineDash([]);
        const ang = Math.atan2(q[1] - p[1], q[0] - p[0]), hs2 = L.R * 0.9; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0] - hs2 * Math.cos(ang - 0.45), q[1] - hs2 * Math.sin(ang - 0.45)); ctx.lineTo(q[0] - hs2 * Math.cos(ang + 0.45), q[1] - hs2 * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fill(); ctx.restore();
      }
    }
    ctx.restore();
  }
  let caughtAt = 0, tweenFrom = -1, nextShown = false;
  const SHAKE_AT = { missile: 0.9, battle: 0.35, trap: 0.25, fortdown: 0.25, breach: 0.3, capture: 0.2, flip: 0.2 }, SHAKE_W = { missile: 1.6, battle: 0.15, trap: 1.6, fortdown: 2.2, breach: 1.2, capture: 0.8, flip: 0.8 };
  function shakeOf(f, a) { // screen shake: decays over ~30% of a turn after each impact; none with prefers-reduced-motion
    if (a >= 1 || !f.events || !f.events.length || FX.reduced()) return null;
    let amp = 0; for (const e of f.events) { const t0 = SHAKE_AT[e.k]; if (t0 == null || a < t0) continue; const k = 1 - (a - t0) / 0.3; if (k > 0) amp += SHAKE_W[e.k] * k; }
    amp = Math.min(amp, 3.2); if (amp < 0.35) return null; const s = amp * dpr() * (cv.width > 900 ? 1 : 0.75);
    return [Math.sin(clock * 91) * s, Math.cos(clock * 77) * s];
  }
  function frameLoop(now) {
    const dt = Math.min(250, now - last); last = now; clock += dt / 1000;
    const n = count();
    if (n) {
      if (anim < 1) { anim += (dt * speed) / TURN_MS; dirty = true; if (anim >= 1) anim = 1; }
      if (anim >= 1 && playing && fi < n - 1) { tweenFrom = fi; fi++; anim = 0; updateHud(); }
      // live: only move on to the next match once this one has been watched to its end
      if (pending.length && rep && rep.live && fi >= n - 1 && anim >= 1) { if (!caughtAt) caughtAt = now; if (!rep.ended || now - caughtAt > 6000) { drainOne(); caughtAt = 0; } } else caughtAt = 0;
      // live: tell the result pill how long until the next match (the 6 s hold above), so the wait is visible without covering the map
      if (rep && rep.live && rep.ended && fi >= n - 1 && anim >= 1) { nextShown = true; FX.next({ ms: pending.length ? Math.max(0, 6000 - (caughtAt ? now - caughtAt : 0)) : 1, total: 6000, waiting: !pending.length }); }
      else if (nextShown) { nextShown = false; FX.next(null); }
    }
    if (globe && rep && isGlobe()) { globe.watch(rep, fi, playing); if (globe.update(dt / 1000)) dirty = true; }
    const settled = now > gestureUntil; if (settled !== wasSettled) { wasSettled = settled; dirty = true; }
    const hl = hlHover || hlPin; if (hl) dirty = true; if (scene) dirty = true;
    if (dirty) {
      dirty = false; const d = dpr(), rect = { x: 8 * d, y: 8 * d, w: cv.width - 16 * d, h: cv.height - 16 * d };
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#071018'; ctx.fillRect(0, 0, cv.width, cv.height);
      if (rep && rep.frames[fi] && isGlobe()) { // globe: highlights are tinted cells and rings drawn by the globe itself
        const hl = [hoverT >= 0 && pinT < 0 ? hoverT : -1, pinT].filter((t) => t >= 0), lh = hlHover || hlPin;
        const a = Math.min(1, anim), rd = FX.reduced(), sk = settled && !rd ? shakeOf(rep.frames[fi], a) : null;
        globe.draw(rep, fi, a, { highlight: hl, rings: lh ? lh.tiles : [], trapView: F.trapView, reduced: rd, shake: sk, prev: tweenFrom === fi - 1 && fi > 0 && !rd ? rep.frames[fi - 1] : null });
      } else if (rep && rep.frames[fi]) {
        const a = Math.min(1, anim), sk = settled ? shakeOf(rep.frames[fi], a) : null; // big hits nudge the whole map for a moment
        if (sk) { ctx.save(); ctx.translate(sk[0], sk[1]); }
        const L = R.draw(ctx, rep, fi, rect, a, { labels: cv.width > 900 || view.z > 2, view, cw: cv.width, ch: cv.height, settled, trapView: F.trapView, prev: tweenFrom === fi - 1 && fi > 0 && !FX.reduced() ? rep.frames[fi - 1] : null }); drawHighlights(L);
        if (sk) ctx.restore();
      }
      else if (scene) { ctx.save(); ctx.translate(view.px, view.py); ctx.scale(view.z, view.z); RG.draw(ctx, scene, fi, { x: 0, y: 0, w: cv.width, h: cv.height }, Math.min(1, anim), clock); ctx.restore(); }
      else { ctx.fillStyle = '#8BA3B8'; ctx.font = (16 * d) + 'px system-ui'; ctx.textAlign = 'center'; ctx.fillText('Waiting for a match…', cv.width / 2, cv.height / 2); }
    }
    requestAnimationFrame(frameLoop);
  }
  resize(); requestAnimationFrame(frameLoop);

  // ---- loading ----
  async function loadUrl(url) { const res = await fetch(url); loadText(await res.text(), url); }
  function loadText(text, name) {
    if (/\.jsonl(\?|$)/.test(name) || (!text.trim().startsWith('{"format"') && text.trim().split('\n').length > 1 && text.includes('"type"'))) setScene(RG.build(RG.parse(text)), 'range feed · ' + name.split('/').pop());
    else { const r = JSON.parse(text); setRep(r, 'replay · seed ' + r.meta.seed + ' · ' + r.meta.red + ' vs ' + r.meta.blue); }
    playUi();
  }
  function opt(value, text) { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; }
  async function initIndex() {
    const sel = $('matchSel');
    try {
      const idx = await (await fetch(CFG.matchesIndex || 'matches/index.json')).json();
      sel.textContent = ''; if (CFG.live) sel.appendChild(opt('__live', '● Live match')); else if (RELAY) sel.appendChild(opt('__relay', '● Live (public feed)'));
      const groups = new Map(); // matches with a "group" go under a labelled heading (e.g. Globe battles); the rest stay in order below
      for (const m of idx.matches) { let host = sel; if (m.group) { host = groups.get(m.group); if (!host) { host = document.createElement('optgroup'); host.label = String(m.group).slice(0, 40); groups.set(m.group, host); sel.appendChild(host); } } host.appendChild(opt(m.file, m.title)); }
      for (const m of idx.feeds || []) sel.appendChild(opt(m.file, m.title));
      sel.onchange = () => { if (sel.value === '__live') connectLive(); else if (sel.value === '__relay') connectRelay(); else { closeLive(); loadUrl(sel.value); } };
      return idx;
    } catch (e) { sel.textContent = ''; sel.appendChild(opt(CFG.live ? '__live' : '', CFG.live ? '● Live match' : 'no index')); return null; }
  }
  // ---- live feed (ws) with a queue so a slow display never skips the end of a match ----
  let ws = null; const pending = [];
  let relayRetry = null, relayFails = 0;
  function closeLive() { clearTimeout(relayRetry); relayRetry = null; if (ws) { ws.onclose = null; ws.onmessage = null; ws.close(); ws = null; } pending.length = 0; }
  const sameMatch = (a, b) => a && b && a.seed === b.seed && a.red === b.red && a.blue === b.blue;
  function applyMsg(msg) {
    if (msg.type === 'hello') {
      const had = rep && rep.live, same = had && sameMatch(rep.meta, msg.meta), prev = fi, wasPlaying = playing;
      setRep({ map: msg.map, frames: msg.frames, meta: msg.meta, live: true, ended: false }, 'LIVE · seed ' + msg.meta.seed + ' · ' + msg.meta.red + ' vs ' + msg.meta.blue, same);
      if (same) { fi = Math.min(prev, msg.frames.length - 1); anim = 1; if (wasPlaying) playUi(); }
      else if (!had) { fi = Math.max(0, msg.frames.length - 1); anim = 1; } // first connect: join at the live edge
      else { fi = 0; anim = 0; }
      log.dirty = true; updateHud();
    } else if (msg.type === 'frame' && rep && rep.live) { rep.frames.push(msg.frame); updateHud(); }
    else if (msg.type === 'end' && rep && rep.live) { rep.meta = Object.assign({}, rep.meta, msg.meta); rep.ended = true; setTimeout(refreshScore, 1500); }
  }
  function drainOne() { // apply queued messages up to (not including) the next match's hello
    let n = 0;
    while (pending.length) { const m = pending[0]; if (m.type === 'hello' && n > 0) break; pending.shift(); applyMsg(m); n++; }
    updateLive();
  }
  // ---- per-machine compute readout (live show only; textContent only, numbers come from the engine) ----
  function renderCompute(c) {
    const box = $('compute'); if (!box || !c || typeof c !== 'object') return;
    const rows = ['red', 'blue'].map((s) => Object.assign({ side: s }, c[s])).filter((r) => r && r.name).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (!rows.length) return; box.classList.remove('hidden');
    while (box.children.length < rows.length) { const d = document.createElement('div'), n = document.createElement('b'), v = document.createElement('span'); d.className = 'crow'; d.appendChild(n); d.appendChild(v); box.appendChild(d); }
    const pct = (x) => (x == null ? '–' : x + '%');
    rows.forEach((r, i) => {
      const d = box.children[i]; d.className = 'crow ' + (r.side === 'red' ? 'red' : 'blue');
      d.children[0].textContent = String(r.name).slice(0, 12) + ' ' + (r.side === 'red' ? 'RED' : 'BLUE');
      const parts = ['CPU ' + pct(r.cpu), 'GPU ' + pct(r.gpu), 'RAM ' + pct(r.ram)];
      if (r.depth) parts.push('search depth ' + r.depth + ' × width ' + (r.width || '–') + (r.workers ? ' on ' + r.workers + ' threads' : '') + (r.replies > 1 ? ' × ' + r.replies + ' replies' : ''));
      if (r.ms != null) parts.push(r.ms + (r.budget ? '/' + r.budget : '') + ' ms');
      if (r.model) parts.push(String(r.model) + (r.llm ? ' ' + r.llm : ''));
      if (r.lateTurns) parts.push(r.lateTurns + ' late turn' + (r.lateTurns === 1 ? '' : 's'));
      d.children[1].textContent = parts.join(' · ');
    });
  }
  // ---- king-of-the-hill panel (round, champion vs challenger, series, bracket history). Every string goes in via textContent. ----
  function renderShow(sh) {
    const box = $('show'); if (!box || !sh || typeof sh !== 'object' || sh.format !== 'koth') return;
    const T = (x, n) => String(x == null ? '' : x).slice(0, n || 24), num = (x) => (Number.isFinite(+x) ? +x : 0);
    box.classList.remove('hidden'); while (box.firstChild) box.removeChild(box.firstChild);
    const line = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; box.appendChild(d); return d; };
    const pair = Array.isArray(sh.pair) ? sh.pair : null, ser = sh.series || {};
    line('shead', 'KING OF THE HILL · ROUND ' + num(sh.round) + (pair ? ' · GAME ' + num(sh.game) + ' · first to ' + num(sh.winsToTake) + ' wins' : ''));
    if (pair) {
      line('sfight', T(pair[0]) + '  ' + num(ser[pair[0]]) + ' – ' + num(ser[pair[1]]) + '  ' + T(pair[1]));
      line('sline', (sh.champion ? 'Defending champion: ' + T(sh.champion) : 'Opening round: winner becomes champion') + (sh.fighters ? ' · sitting out: ' + (sh.fighters.filter((f) => !pair.includes(f)).map((f) => T(f)).join(', ') || 'nobody') : ''));
    } else {
      line('sfight', 'Waiting for a challenger…');
      line('sline', 'Champion: ' + (sh.champion ? T(sh.champion) : 'none yet') + ' · online: ' + (sh.fighters || []).filter((f) => sh.online && sh.online[f]).map((f) => T(f)).join(', '));
    }
    (Array.isArray(sh.history) ? sh.history.slice(-5) : []).forEach((h) => line('shist', 'R' + num(h.round) + ' · ' + T(h.a) + ' ' + T(h.score, 28) + ' ' + T(h.b) + (h.winner ? ' → ' + T(h.winner) : '')));
  }
  function connectLive(relayUrl) {
    closeLive();
    const url = relayUrl || CFG.engineWs || ('ws://' + location.hostname + ':' + (CFG.enginePort || 8080) + '/ws');
    ws = new WebSocket(url);
    const sock = ws;
    ws.onmessage = (m) => {
      if (relayUrl && (typeof m.data !== 'string' || m.data.length > LIVE.MAX_MSG)) return; // public feed: text only, size-capped
      let msg; try { msg = JSON.parse(m.data); } catch (e) { return; }
      if (!msg || typeof msg.type !== 'string') return;
      if (relayUrl) { if (!LIVE.TYPES.includes(msg.type)) return; if (msg.type === 'hello') { if (!msg.map || !Array.isArray(msg.frames) || !msg.meta) return; sock.gotHello = true; relayFails = 0; } }
      if (msg.type === 'compute') { renderCompute(msg.compute); return; }
      if (msg.type === 'show') { renderShow(msg.show); return; }
      if (msg.type === 'hello' && msg.meta && msg.meta.show) renderShow(msg.meta.show);
      const behind = rep && rep.live && !(fi >= rep.frames.length - 1 && anim >= 1);
      const newMatch = msg.type === 'hello' && rep && rep.live && !sameMatch(rep.meta, msg.meta);
      if (pending.length || (newMatch && (behind || !rep.ended))) {
        if (newMatch && pending.filter((x) => x.type === 'hello').length >= 2) { const j = pending.findIndex((x, i) => i > 0 && x.type === 'hello'); pending.splice(0, j > 0 ? j : pending.length); }
        pending.push(msg); updateLive();
      } else applyMsg(msg);
    };
    if (relayUrl) { ws.onclose = (ev) => relayClosed(sock, ev); return; }
    ws.onclose = () => { $('mode').textContent = 'live · reconnecting…'; setTimeout(connectLive, 2000); };
  }
  // Public feed: subscribe read-only (nothing is ever sent). When the feed is off or unreachable, fall back to the replays and
  // retry quietly with backoff while "Live (public feed)" stays selected.
  let fallbackIdx = null;
  function connectRelay() { if (RELAY) connectLive(RELAY); }
  function relayClosed(sock, ev) {
    if (ws !== sock) return; ws = null;
    const off = ev && ev.code === 4001; relayFails++;
    const wait = Math.min(300000, (off ? 60000 : 5000) * Math.pow(2, Math.min(6, relayFails - 1))) * (0.8 + Math.random() * 0.4);
    if (!sock.gotHello || off) { // feed off / never started: show replays instead of a dead live view
      $('mode').textContent = 'live feed offline · showing replays';
      if (!(rep && !rep.live) && fallbackIdx && fallbackIdx.matches.length) loadUrl((fallbackIdx.matches.find((m) => m.group) || fallbackIdx.matches[0]).file);
    } else $('mode').textContent = 'live · reconnecting…';
    relayRetry = setTimeout(() => { if ($('matchSel').value === '__relay') connectRelay(); }, wait);
  }
  async function relayIsOn() { // tiny read-only status check before opening a socket; any failure = off
    const u = LIVE && LIVE.statusUrl(); if (!u) return false;
    const c = new AbortController(), t = setTimeout(() => c.abort(), 4000);
    try { const r = await fetch(u, { signal: c.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); if (!r.ok) return false; const s = await r.json(); return !!s && s.feed === 'on'; } catch (e) { return false; } finally { clearTimeout(t); }
  }
  // All-time RED vs BLUE scoreboard (server keeps the persisted tally at /api/score)
  const seriesSeen = {};
  function setSeries(id, v) {
    const e = $(id); if (!e || v == null) return; const t = String(v);
    if (e.textContent === t) return;
    const had = seriesSeen[id]; e.textContent = t; seriesSeen[id] = true;
    if (had) { e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); }
  }
  async function refreshScore() {
    try {
      const res = await fetch('/api/score', { cache: 'no-store' }); if (!res.ok) return;
      const s = await res.json();
      if (s.duel && s.duel.length >= 2 && s.byName) { // two-machine show: the scoreboard counts commanders by name, not by colour (colours swap every match)
        const cols = document.querySelectorAll('#series .series-col');
        cols[0].className = 'series-col duel1'; cols[2].className = 'series-col duel2';
        $('seriesRedName').textContent = s.duel[0].toUpperCase(); $('seriesBlueName').textContent = s.duel[1].toUpperCase();
        $('series').title = 'Wins by commander across every finished match (colours swap each game)';
        setSeries('seriesRed', s.byName[s.duel[0]] || 0); setSeries('seriesBlue', s.byName[s.duel[1]] || 0);
        s.duel.slice(2, 5).forEach((n, i) => { // a third (or more) fighter gets its own column
          const id = 'seriesX' + i; let b = $(id);
          if (!b) { const col = document.createElement('div'), nm = document.createElement('span'), v = document.createElement('b'), sub = document.createElement('span'); col.className = 'series-col duel3'; nm.className = 'series-name'; nm.id = id + 'Name'; v.id = id; sub.className = 'series-sub'; sub.textContent = 'wins'; col.appendChild(nm); col.appendChild(v); col.appendChild(sub); $('series').appendChild(col); b = v; }
          $(id + 'Name').textContent = String(n).slice(0, 14).toUpperCase(); setSeries(id, s.byName[n] || 0);
        });
      } else setSeries('seriesRed', s.redWins), setSeries('seriesBlue', s.blueWins);
      setSeries('seriesMatches', s.matches);
      if ($('seriesSub')) $('seriesSub').textContent = s.draws ? 'matches · ' + s.draws + ' draw' + (s.draws === 1 ? '' : 's') : 'matches';
    } catch (e) { /* viewer restarting: keep last numbers */ }
  }
  if (CFG.title && $('subtitle')) $('subtitle').textContent = CFG.title;
  if (CFG.live) { setInterval(refreshScore, 5000); refreshScore(); }
  (async function boot() {
    const q = new URLSearchParams(location.search);
    const idx = await initIndex(); fallbackIdx = idx;
    // ?replay= / ?range= only accept same-site relative paths (no outside data)
    const safe = (u) => typeof u === 'string' && /^[\w./-]+$/.test(u) && !u.includes('..') && !u.startsWith('/');
    const showInSel = (u) => { // keep the dropdown in step with the replay actually loaded (name shown as plain text)
      const sel = $('matchSel'); let o = Array.from(sel.options).find((x) => x.value === u);
      if (!o) { o = opt(u, 'replay · ' + u.split('/').pop()); sel.appendChild(o); }
      sel.value = u;
    };
    if (q.get('replay') && safe(q.get('replay'))) { showInSel(q.get('replay')); await loadUrl(q.get('replay')); const t = parseInt(q.get('t'), 10); if (t > 0 && rep) { fi = Math.min(t, count() - 1); anim = 1; playing = false; $('play').textContent = '▶'; log.dirty = true; dirty = true; updateHud(); } }
    else if (q.get('range') && safe(q.get('range'))) { showInSel(q.get('range')); loadUrl(q.get('range')); }
    else if (CFG.live) connectLive();
    else if (RELAY && await relayIsOn()) { $('matchSel').value = '__relay'; connectRelay(); }
    else if (idx && idx.matches.length) { const first = idx.matches.find((m) => m.group) || idx.matches[0]; $('matchSel').value = first.file; loadUrl(first.file); } // the newest globe battle (listed first) opens by default
  })();
})();
