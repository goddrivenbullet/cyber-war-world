// Adapter: replays a one-way cyber-range .jsonl feed (data/EVENT-SCHEMA.md, by New Bot 14)
// on the Phase Lab 360 wheel. Links glow steady at err 0, flicker as err rises and SNAP at
// err >= 0.11 / state "aborted". Captures flip node color. Read-only: nothing is sent back.
(function (G) {
  'use strict';
  const ABORT = 0.11;
  const TEAMC = { red: '#FF6B4A', blue: '#3DDCFF', neutral: '#8BA3B8' };
  function parse(text) {
    const out = [];
    for (const line of text.split(/\r?\n/)) { const s = line.trim(); if (!s) continue; try { const e = JSON.parse(s); if (e && e.type) out.push(e); } catch (err) { /* skip bad line */ } }
    return out;
  }
  // Group events into playback steps (one per distinct timestamp) and precompute snapshots.
  function build(events) {
    const times = [...new Set(events.map((e) => e.t))].sort((a, b) => a - b);
    const nodes = {}, links = {}, steps = [];
    for (const t of times) {
      const evs = events.filter((e) => e.t === t);
      const fx = [];
      for (const e of evs) {
        if (e.type === 'node') nodes[e.id] = { ...(nodes[e.id] || { fog: e.team === 'neutral' }), ...e };
        else if (e.type === 'link') { const old = links[e.id] || {}; const l = { ...old, ...e }; if (l.err == null) l.err = 0; if (l.err >= ABORT) l.state = 'aborted'; if (old.state !== 'aborted' && l.state === 'aborted') fx.push({ k: 'snap', id: e.id }); links[e.id] = l; }
        else if (e.type === 'scan') { if (nodes[e.dst]) nodes[e.dst].fog = false; fx.push({ k: 'scan', src: e.src, dst: e.dst }); }
        else if (e.type === 'attack') { fx.push({ k: 'attack', src: e.src, dst: e.dst, kind: e.kind, err: e.err, fw_hp: e.fw_hp }); if (e.kind === 'breach' && nodes[e.dst] && e.fw_hp != null) nodes[e.dst].fw_hp = e.fw_hp; }
        else if (e.type === 'capture') { if (nodes[e.id]) { nodes[e.id].team = e.by; nodes[e.id].fog = false; } fx.push({ k: 'capture', id: e.id, by: e.by }); }
      }
      steps.push({ t, events: evs, fx, nodes: JSON.parse(JSON.stringify(nodes)), links: JSON.parse(JSON.stringify(links)) });
    }
    return { kind: 'range', steps };
  }
  function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; }
  function pos(n, rect) {
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2, R = Math.min(rect.w, rect.h) / 2 * 0.9;
    const r = (n.spoke === 'prime' ? 0.42 : 0.78) * R + (hash(n.id) - 0.5) * R * 0.12;
    const a = ((n.angle || 0) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  }
  function draw(ctx, scene, si, rect, anim = 1, time = 0) {
    const C = G.CWRender.C, step = scene.steps[si];
    ctx.fillStyle = C.bg; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2, R = Math.min(rect.w, rect.h) / 2 * 0.9;
    ctx.strokeStyle = 'rgba(35,64,88,0.9)'; ctx.lineWidth = 1;
    for (const f of [0.42, 0.78, 1]) { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke(); } // 360 / 2520 / 27720 shells
    ctx.strokeStyle = 'rgba(226,177,90,0.10)';
    for (let a = 1; a < 360; a++) { if (gcd(a, 360) !== 1) continue; const r = (a * Math.PI) / 180; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + R * Math.cos(r), cy - R * Math.sin(r)); ctx.stroke(); }
    const P = {}; for (const id in step.nodes) P[id] = pos(step.nodes[id], rect);
    // links
    for (const id in step.links) {
      const l = step.links[id]; const a = P[l.from], b = P[l.to]; if (!a || !b) continue;
      const snapped = step.fx.some((x) => x.k === 'snap' && x.id === id);
      const team = step.nodes[l.from] ? step.nodes[l.from].team : 'neutral'; const col = TEAMC[team] || C.dim;
      ctx.save();
      if (l.state === 'aborted' || l.err >= ABORT) {
        if (!snapped) { ctx.restore(); continue; }
        const g = 0.5 - 0.35 * anim; // snap: two halves recoil apart
        ctx.strokeStyle = C.danger; ctx.lineWidth = 3; ctx.shadowColor = C.danger; ctx.shadowBlur = 16; ctx.globalAlpha = 1 - anim * 0.8;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0] + (b[0] - a[0]) * g, a[1] + (b[1] - a[1]) * g);
        ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0] + (a[0] - b[0]) * g, b[1] + (a[1] - b[1]) * g); ctx.stroke();
      } else {
        const flick = l.err > 0 ? 0.55 + 0.45 * Math.abs(Math.sin(time * 40 * l.err)) : 1; // steady at err 0
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.shadowColor = col; ctx.shadowBlur = 14 * flick; ctx.globalAlpha = 0.85 * flick;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      ctx.restore();
    }
    // effects
    for (const x of step.fx) {
      if (x.k === 'attack' || x.k === 'scan') {
        const a = P[x.src], b = P[x.dst]; if (!a || !b) continue;
        const team = step.nodes[x.src] ? step.nodes[x.src].team : 'neutral';
        const col = x.k === 'scan' ? C.gold : TEAMC[team];
        G.CWRender.arc(ctx, a[0], a[1], b[0], b[1], Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.3, col, x.kind === 'breach' ? 4 : 1.5, anim * 1.2, x.kind === 'breach' ? 22 : 8);
      }
    }
    for (const id in step.nodes) {
      const n = step.nodes[id], [x, y] = P[id], s = Math.max(16, R * 0.07);
      const col = TEAMC[n.team] || C.dim;
      ctx.save(); ctx.globalAlpha = n.fog ? 0.35 : 1; ctx.shadowColor = col; ctx.shadowBlur = 16;
      ctx.beginPath(); ctx.arc(x, y, s * 0.75, 0, Math.PI * 2); ctx.fillStyle = 'rgba(7,16,24,0.9)'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = col; ctx.stroke(); ctx.restore();
      G.CWRender.glyph(ctx, 'dc', x, y, s, n.fog ? '#5A6B7A' : C.gold, 2);
      const hp = Math.max(0, n.fw_hp ?? 20) / 20; ctx.fillStyle = 'rgba(7,16,24,.9)'; ctx.fillRect(x - s * 0.7, y + s * 0.85, s * 1.4, 4);
      ctx.fillStyle = hp > 0.5 ? C.good : hp > 0.25 ? C.gold : C.danger; ctx.fillRect(x - s * 0.7, y + s * 0.85, s * 1.4 * hp, 4);
      if (n.shieldState) { const [th, ph] = n.shieldState; ctx.strokeStyle = C.text; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + Math.sin(th) * Math.cos(ph) * s * 0.6, y - s - Math.cos(th) * s * 0.6); ctx.stroke(); }
      ctx.fillStyle = C.dim; ctx.font = `600 ${Math.round(s * 0.55)}px system-ui,sans-serif`; ctx.textAlign = 'center'; ctx.fillText(id, x, y + s * 1.55);
      if (step.fx.some((f) => f.k === 'capture' && f.id === id)) G.CWRender.ring(ctx, x, y, s * (1 + 2 * anim), C.gold);
    }
  }
  function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
  function describe(e) {
    if (e.type === 'node') return `node ${e.id} ${e.team} fw ${e.fw_hp}`;
    if (e.type === 'link') return `lane ${e.id} err ${e.err ?? 0} ${e.state || ''}`;
    if (e.type === 'scan') return `scan ${e.src} → ${e.dst}: fog lifted`;
    if (e.type === 'attack') return `${e.kind} ${e.src} → ${e.dst}` + (e.err != null ? ` err ${e.err}` : '') + (e.fw_hp != null ? ` fw ${e.fw_hp}` : '');
    if (e.type === 'capture') return `CAPTURE ${e.id} by ${e.by}`;
    return e.type;
  }
  G.CWRange = { parse, build, draw, describe, ABORT };
})(typeof window !== 'undefined' ? window : globalThis);
