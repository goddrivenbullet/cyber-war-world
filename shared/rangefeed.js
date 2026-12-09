'use strict';
// Emits the engine's own events in New Bot 14's one-way range schema
// (data/EVENT-SCHEMA.md): node / link / scan / attack / capture, line-delimited JSON.
// Datacenters become nodes, same-team supply lanes become BB84 links, hacks become
// "breach" attacks, supply/comms disruption becomes "tap" attacks that abort lanes.
const { dist, center, topoOf } = require('./hex');
const TEAM = ['neutral', 'red', 'blue'];
const ABORT_ERR = 0.11;

function nodeId(i) { return 'dc-' + String(i + 1).padStart(2, '0'); }
function angleOf(map, i) {
  const d = map.dcs[i]; if (d.spoke != null) return d.spoke;
  if (map.topo) { const ll = require('./topo').lonLat(topoOf(map), d.t); return Math.round((ll[0] + 360) % 360); }
  const [x, y] = center(map.W, d.t), cx = (map.W + 0.5) / 2, cy = ((map.H - 1) * 0.866 + 1) / 2;
  return Math.round(((Math.atan2(-(y - cy), x - cx) * 180) / Math.PI + 360) % 360);
}
function shield(owner, fw, fwMax) { // Bloch angles: blue |0>, red |1>, neutral on the equator; damage tilts phi.
  const theta = owner === 2 ? 0 : owner === 1 ? Math.PI : Math.PI / 2;
  return [+theta.toFixed(2), +((1 - Math.max(0, fw) / fwMax) * Math.PI / 2).toFixed(2)];
}
function lanes(map, dcs) { // each owned DC links to its nearest same-team DC
  const out = new Map();
  dcs.forEach((d, i) => {
    if (!d[0]) return; let best = -1, bd = 1e9;
    dcs.forEach((e, j) => { if (j !== i && e[0] === d[0]) { const k = dist(map, map.dcs[i].t, map.dcs[j].t); if (k < bd) { bd = k; best = j; } } });
    if (best >= 0) { const [a, b] = i < best ? [i, best] : [best, i]; out.set(`lane-${a + 1}-${b + 1}`, { from: nodeId(a), to: nodeId(b), team: d[0] }); }
  });
  return out;
}

// frames: replay frames (rules.frame). Returns an array of schema events.
function framesToRange(map, frames, epoch = 1733631000, secPerTurn = 2) {
  const ev = [];
  let prev = null, prevLanes = new Map();
  const scanned = new Set();
  for (const f of frames) {
    const t = epoch + f.turn * secPerTurn;
    f.dcs.forEach((d, i) => {
      const hp = Math.round((20 * Math.max(0, d[1])) / d[2]);
      const p = prev && prev.dcs[i]; const php = p ? Math.round((20 * Math.max(0, p[1])) / p[2]) : null;
      if (!p || p[0] !== d[0] || php !== hp)
        ev.push({ t, type: 'node', id: nodeId(i), team: TEAM[d[0]], shieldState: shield(d[0], d[1], d[2]), fw_hp: hp, spoke: map.dcs[i].capital || map.dcs[i].home ? 'prime' : 'live', angle: angleOf(map, i) });
    });
    for (const e of f.events || []) {
      if (e.k === 'hack' && e.from != null) {
        const key = e.side + e.dc;
        if (!scanned.has(key)) { scanned.add(key); ev.push({ t, type: 'scan', id: `scn-${f.turn}-${e.dc}`, src: nodeId(e.from), dst: nodeId(e.dc), result: 'fog_lifted' }); }
        ev.push({ t, type: 'attack', id: `atk-${f.turn}-${e.side}-${e.dc}`, src: nodeId(e.from), dst: nodeId(e.dc), kind: 'breach', fw_hp: Math.round((20 * Math.max(0, f.dcs[e.dc][1])) / f.dcs[e.dc][2]) });
      } else if (e.k === 'disrupt' && e.from != null && e.to != null) {
        ev.push({ t, type: 'attack', id: `atk-${f.turn}-${e.side}-tap`, src: nodeId(e.from), dst: nodeId(e.to), kind: 'tap', err: e.ok ? 0.12 : 0.06 });
      } else if (e.k === 'capture' || e.k === 'flip') ev.push({ t, type: 'capture', id: nodeId(e.dc), by: e.side });
    }
    const cur = lanes(map, f.dcs);
    const disrupted = { 1: f.stats.red.disrupted > 0, 2: f.stats.blue.disrupted > 0 };
    for (const [id, l] of cur) {
      const err = disrupted[l.team] ? 0.12 : 0;
      const old = prevLanes.get(id);
      if (!old || old.err !== err) ev.push({ t, type: 'link', id, from: l.from, to: l.to, enc: 'bb84', err, state: err >= ABORT_ERR ? 'aborted' : 'open' });
      l.err = err;
    }
    for (const [id, l] of prevLanes) if (!cur.has(id) && l.err < ABORT_ERR) ev.push({ t, type: 'link', id, from: l.from, to: l.to, enc: 'bb84', err: 0.5, state: 'aborted' });
    prevLanes = cur; prev = f;
  }
  return ev;
}
function toJsonl(events) { return events.map((e) => JSON.stringify(e)).join('\n') + '\n'; }
module.exports = { framesToRange, toJsonl, ABORT_ERR, nodeId };
