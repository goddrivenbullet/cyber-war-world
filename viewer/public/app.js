(function () {
  'use strict';
  const CFG = window.CW_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const cv = $('cv'), ctx = cv.getContext('2d');
  const R = window.CWRender, RG = window.CWRange;
  let rep = null, scene = null, fi = 0, anim = 1, playing = true, speed = 1, follow = true, last = performance.now(), clock = 0;
  const TURN_MS = 900;

  function resize() { const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1; cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); }
  window.addEventListener('resize', resize); resize();

  function count() { return rep ? rep.frames.length : scene ? scene.steps.length : 0; }
  function setRep(r, mode) { rep = r; scene = null; fi = 0; anim = 0; $('mode').textContent = mode; $('redDoc').textContent = r.meta?.red ? '· ' + r.meta.red : ''; $('blueDoc').textContent = r.meta?.blue ? '· ' + r.meta.blue : ''; $('log').innerHTML = ''; logUpTo = -1; updateHud(); }
  function setScene(s, mode) { scene = s; rep = null; fi = 0; anim = 0; $('mode').textContent = mode; $('redDoc').textContent = ''; $('blueDoc').textContent = ''; $('log').innerHTML = ''; logUpTo = -1; updateHud(); }

  let logUpTo = -1;
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function addLog(html, cls) { const li = document.createElement('li'); li.innerHTML = html; if (cls) li.className = cls; $('log').prepend(li); while ($('log').children.length > 120) $('log').lastChild.remove(); }
  function rebuildLog() { $('log').innerHTML = ''; logUpTo = -1; pushLog(); }
  function pushLog() {
    if (logUpTo > fi) { rebuildLog(); return; }
    for (let k = logUpTo + 1; k <= fi; k++) {
      if (rep) { const f = rep.frames[k]; for (const l of f.log || []) addLog(`<b>T${esc(f.turn)}</b> ${esc(l)}`, l.startsWith('RED') ? 'r' : l.startsWith('BLUE') ? 'b' : ''); }
      else if (scene) for (const e of scene.steps[k].events) if (e.type !== 'node') addLog(esc(RG.describe(e)), e.by === 'red' ? 'r' : e.by === 'blue' ? 'b' : '');
    }
    logUpTo = fi;
  }
  function pct(x) { return Math.round(x * 1000) / 10 + '%'; }
  function updateHud() {
    const n = count(); $('scrub').max = Math.max(0, n - 1); $('scrub').value = fi; $('pos').textContent = n ? `${fi + 1}/${n}` : '';
    if (rep && rep.frames[fi]) {
      const f = rep.frames[fi], s = f.stats; $('turn').textContent = 'T' + f.turn;
      $('redDc').textContent = s.red.dcs; $('blueDc').textContent = s.blue.dcs;
      const row = (x) => `land ${pct(x.terr)} · bots ${x.bots}\nunits ${x.units} · ₵${x.credits} · 🚀${x.missiles}${x.disrupted ? ' · ⚠ disrupted' : ''}`;
      $('redRow').textContent = row(s.red); $('blueRow').textContent = row(s.blue);
      $('terrRed').style.width = pct(s.red.terr); $('terrBlue').style.width = pct(s.blue.terr);
      const b = $('banner');
      if (f.winner) { b.classList.remove('hidden'); b.innerHTML = (f.winner === 'draw' ? 'DRAW' : f.winner.toUpperCase() + ' WINS') + `<small>${esc(f.reason)} · turn ${esc(f.turn)}</small>`; b.style.color = f.winner === 'red' ? 'var(--red)' : f.winner === 'blue' ? 'var(--blue)' : 'var(--gold)'; }
      else if (f.wall) { b.classList.remove('hidden'); b.innerHTML = 'BUILD PHASE' + `<small>wall closed · ${esc(f.buildLeft != null ? f.buildLeft + 's left' : 'building')} · each side builds its half</small>`; b.style.color = 'var(--gold)'; }
      else b.classList.add('hidden');
    } else if (scene) {
      const st = scene.steps[fi]; const ns = Object.values(st.nodes); const c = (t) => ns.filter((x) => x.team === t).length;
      $('turn').textContent = 't+' + (st.t - scene.steps[0].t) + 's'; $('redDc').textContent = c('red'); $('blueDc').textContent = c('blue');
      $('redRow').textContent = 'range nodes'; $('blueRow').textContent = 'range nodes'; $('banner').classList.add('hidden');
      $('terrRed').style.width = pct(c('red') / Math.max(1, ns.length)); $('terrBlue').style.width = pct(c('blue') / Math.max(1, ns.length));
    }
    pushLog();
  }
  function frameLoop(now) {
    const dt = now - last; last = now; clock += dt / 1000;
    const n = count();
    if (n && playing) {
      anim += (dt * speed) / TURN_MS;
      if (anim >= 1) { if (fi < n - 1) { fi++; anim = 0; updateHud(); } else anim = 1; }
    }
    const d = window.devicePixelRatio || 1, rect = { x: 0, y: 0, w: cv.width, h: cv.height };
    ctx.fillStyle = '#071018'; ctx.fillRect(0, 0, cv.width, cv.height);
    if (rep) R.draw(ctx, rep, fi, { x: 8 * d, y: 8 * d, w: cv.width - 16 * d, h: cv.height - 16 * d }, Math.min(1, anim), { labels: cv.width > 900 });
    else if (scene) RG.draw(ctx, scene, fi, rect, Math.min(1, anim), clock);
    else { ctx.fillStyle = '#8BA3B8'; ctx.font = `${16 * d}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('Waiting for a match…', cv.width / 2, cv.height / 2); }
    requestAnimationFrame(frameLoop);
  }
  requestAnimationFrame(frameLoop);

  const go = (k) => { fi = Math.max(0, Math.min(count() - 1, k)); anim = 1; follow = fi === count() - 1; updateHud(); };
  $('play').onclick = () => { playing = !playing; $('play').textContent = playing ? '⏸' : '▶'; };
  $('play').textContent = '⏸';
  $('prev').onclick = () => { playing = false; $('play').textContent = '▶'; go(fi - 1); };
  $('next').onclick = () => { playing = false; $('play').textContent = '▶'; fi = Math.min(count() - 1, fi + 1); anim = 0; playing = true; setTimeout(() => { playing = false; }, TURN_MS / speed); updateHud(); };
  $('first').onclick = () => go(0);
  $('last').onclick = () => go(count() - 1);
  $('scrub').oninput = (e) => { playing = false; $('play').textContent = '▶'; go(+e.target.value); };
  $('speed').onchange = (e) => { speed = +e.target.value; };

  async function loadUrl(url) {
    const res = await fetch(url); const text = await res.text();
    loadText(text, url);
  }
  function loadText(text, name) {
    if (/\.jsonl(\?|$)/.test(name) || (!text.trim().startsWith('{"format"') && text.trim().split('\n').length > 1 && text.includes('"type"'))) setScene(RG.build(RG.parse(text)), 'range feed · ' + name.split('/').pop());
    else { const r = JSON.parse(text); setRep(r, 'replay · seed ' + r.meta.seed + ' · ' + r.meta.red + ' vs ' + r.meta.blue); }
    playing = true; $('play').textContent = '⏸';
  }

  async function initIndex() {
    try {
      const idx = await (await fetch(CFG.matchesIndex || 'matches/index.json')).json();
      const sel = $('matchSel'); sel.innerHTML = (CFG.live ? '<option value="__live">● Live match</option>' : '') +
        idx.matches.map((m) => `<option value="${esc(m.file)}">${esc(m.title)}</option>`).join('') + (idx.feeds || []).map((m) => `<option value="${esc(m.file)}">${esc(m.title)}</option>`).join('');
      sel.onchange = () => { if (sel.value === '__live') connectLive(); else { closeLive(); loadUrl(sel.value); } };
      return idx;
    } catch (e) { $('matchSel').innerHTML = CFG.live ? '<option value="__live">● Live match</option>' : '<option>no index</option>'; return null; }
  }
  let ws = null;
  function closeLive() { if (ws) { ws.onclose = null; ws.close(); ws = null; } }
  function connectLive() {
    closeLive();
    const url = CFG.engineWs || `ws://${location.hostname}:${CFG.enginePort || 8080}/ws`;
    ws = new WebSocket(url);
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === 'hello') { setRep({ map: msg.map, frames: msg.frames, meta: msg.meta }, 'LIVE · seed ' + msg.meta.seed + ' · ' + msg.meta.red + ' vs ' + msg.meta.blue); fi = Math.max(0, msg.frames.length - 1); anim = 1; updateHud(); }
      else if (msg.type === 'frame' && rep) { rep.frames.push(msg.frame); if (follow || fi >= rep.frames.length - 3) { /* keep following */ } updateHud(); }
      else if (msg.type === 'end' && rep) { rep.meta = { ...rep.meta, ...msg.meta }; setTimeout(refreshScore, 1500); }
    };
    ws.onclose = () => { $('mode').textContent = 'live · reconnecting…'; setTimeout(connectLive, 2000); };
  }
  // All-time RED vs BLUE scoreboard (server keeps the persisted tally at /api/score)
  const seriesSeen = {};
  function setSeries(id, v) {
    const el = $(id); if (!el || v == null) return; const t = String(v);
    if (el.textContent === t) return;
    const had = seriesSeen[id]; el.textContent = t; seriesSeen[id] = true;
    if (had) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  }
  async function refreshScore() {
    try {
      const res = await fetch('/api/score', { cache: 'no-store' }); if (!res.ok) return;
      const s = await res.json();
      setSeries('seriesRed', s.redWins); setSeries('seriesBlue', s.blueWins); setSeries('seriesMatches', s.matches);
      if ($('seriesSub')) $('seriesSub').textContent = s.draws ? `matches · ${s.draws} draw${s.draws === 1 ? '' : 's'}` : 'matches';
    } catch (e) { /* viewer restarting: keep last numbers */ }
  }
  setInterval(refreshScore, 5000); refreshScore();
  (async function boot() {
    const q = new URLSearchParams(location.search);
    const idx = await initIndex();
    if (q.get('replay')) loadUrl(q.get('replay'));
    else if (q.get('range')) loadUrl(q.get('range'));
    else if (CFG.live) connectLive();
    else if (idx && idx.matches.length) { $('matchSel').value = idx.matches[0].file; loadUrl(idx.matches[0].file); }
  })();
})();
