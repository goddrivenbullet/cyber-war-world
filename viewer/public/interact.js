// Pure viewer logic (no DOM): derives a readable action log and hover/tap tooltips from replay frames.
// Replay frames only carry unit positions and events, so moves, builds and losses are inferred by diffing
// consecutive frames. Works in the browser (window.CWInteract) and in node tests (module.exports).
(function (G) {
  'use strict';
  const TYPES = [
    { id: 'move', label: 'Moves' }, { id: 'attack', label: 'Attacks' }, { id: 'cyber', label: 'Cyber' }, { id: 'capture', label: 'Captures' },
    { id: 'build', label: 'Builds' }, { id: 'fort', label: 'Fortify' }, { id: 'rd', label: 'R&D' }, { id: 'other', label: 'Other' },
  ];
  const TERRAIN = { p: 'Plains', f: 'Forest', m: 'Mountains', d: 'Desert', u: 'Urban', '.': 'Open sea / void' };
  const SIDE = [null, 'red', 'blue'];
  const up = (s) => String(s || '').toUpperCase();
  const num = (x, d = 1) => (typeof x === 'number' && isFinite(x) ? String(Math.round(x * Math.pow(10, d)) / Math.pow(10, d)) : '?');
  const xy = (map, t) => {
    if (t == null || t < 0) return '?';
    const TP = G.CWTopo || (typeof require === 'function' ? require('./topo.js') : null);
    if (map.topo && map.topo.shape === 'sphere' && TP) { const ll = TP.lonLat(TP.build(map.topo), t); return Math.abs(Math.round(ll[1])) + '°' + (ll[1] >= 0 ? 'N' : 'S') + ' ' + Math.abs(Math.round(ll[0])) + '°' + (ll[0] >= 0 ? 'E' : 'W'); }
    return (t % map.W) + ',' + ((t / map.W) | 0);
  };
  const hexKm = (map) => map.hexKm || (map.kind === 'planet' ? 40075 / map.W : 4500 / map.W);
  const UNITS = () => (G.CW_UNITS || {});
  const FORTS = () => (G.CW_FORTS || {}); // structure stat table (viewer/public/forts.js, generated from shared/fortify.js)
  const fortName = (k) => (FORTS()[k] && FORTS()[k].name) || k;
  const other = (s) => (s === 'red' ? 'BLUE' : 'RED');

  // ---- designs: base roster (CW_UNITS) + designs the AIs invent during the match ('design' events) ----
  const regs = new WeakMap();
  function registry(rep) {
    let r = regs.get(rep); if (!r) { r = { upTo: -1, custom: {} }; regs.set(rep, r); }
    for (let k = r.upTo + 1; k < rep.frames.length; k++) {
      for (const e of rep.frames[k].events || []) if (e.k === 'design') r.custom[e.side + ':' + e.id] = { name: e.name, role: e.role, hp: e.hp, atk: e.atk, speedKmh: e.kmh, cost: e.cost, massKg: e.t, custom: true };
    }
    r.upTo = rep.frames.length - 1; return r;
  }
  function specOf(rep, u) {
    const r = registry(rep), side = SIDE[u.side] || u.side;
    return r.custom[side + ':' + u.d] || UNITS()[u.d] || UNITS()[u.type] || { name: u.type, role: u.type };
  }
  const mkUnit = (a) => ({ id: a[0], side: a[1], type: a[2], t: a[3], hp: a[4], d: a[5] == null ? a[2] : a[5] });
  const idx = new WeakMap(); // frame -> { byTile, byId }
  function index(frame) {
    let x = idx.get(frame); if (x) return x;
    x = { byTile: new Map(), byId: new Map() };
    for (const a of frame.units) { const u = mkUnit(a); x.byId.set(u.id, u); const l = x.byTile.get(u.t); if (l) l.push(u); else x.byTile.set(u.t, [u]); }
    idx.set(frame, x); return x;
  }
  const label = (rep, u) => specOf(rep, u).name + ' #' + u.id;
  function list(rep, us, max) {
    if (!us.length) return 'forces';
    const s = us.slice(0, max || 2).map((u) => label(rep, u)).join(', ');
    return us.length > (max || 2) ? s + ' +' + (us.length - (max || 2)) + ' more' : s;
  }

  // ---- action log ----
  const caches = new WeakMap();
  const KNOWN_LOG = /seizes |takes over |black out|disrupts |engineers field|builds |collapses outside|WALL IS DOWN/;
  function actionsFor(rep, k) {
    let c = caches.get(rep); if (!c) { c = new Map(); caches.set(rep, c); }
    if (c.has(k)) return c.get(k);
    const map = rep.map, cur = rep.frames[k], prev = k > 0 ? rep.frames[k - 1] : null, out = [];
    if (!cur) return out;
    const ci = index(cur), pi = prev ? index(prev) : null;
    const add = (side, type, text, extra) => out.push(Object.assign({ k, turn: cur.turn, side: side || '', type, text, tiles: [], ids: [], dcs: [], actors: [], targets: [], arrow: null }, extra));
    const dcName = (i) => (map.dcs[i] ? map.dcs[i].name : 'DC ' + i);
    const dcTile = (i) => (map.dcs[i] ? map.dcs[i].t : -1);
    const find = (frameIdx, tile, side) => (frameIdx.byTile.get(tile) || []).filter((u) => !side || SIDE[u.side] === side);
    const unitsNear = (tile, side) => { const a = find(ci, tile, side); return a.length ? a : pi ? find(pi, tile, side) : []; };
    for (const l of cur.log || []) if (!KNOWN_LOG.test(l)) add(/^RED/.test(l) ? 'red' : /^BLUE/.test(l) ? 'blue' : '', 'other', l);
    if (pi) {
      for (const [id, u] of ci.byId) {
        const p = pi.byId.get(id);
        if (!p) { add(SIDE[u.side], 'build', label(rep, u) + ' deployed at ' + xy(map, u.t), { tiles: [u.t], ids: [id], actors: [id] }); continue; }
        if (p.t !== u.t) add(SIDE[u.side], 'move', label(rep, u) + ' moved ' + xy(map, p.t) + ' → ' + xy(map, u.t), { tiles: [p.t, u.t], ids: [id], actors: [id], arrow: [p.t, u.t] });
      }
    }
    for (const e of cur.events || []) {
      const S = e.side, SD = up(S);
      if (e.k === 'battle') {
        const att = unitsNear(e.from, S);
        const defs = (ci.byTile.get(e.t) || []).concat(pi ? pi.byTile.get(e.t) || [] : []).filter((u, i, a) => SIDE[u.side] !== S && a.findIndex((v) => v.id === u.id) === i);
        let dmg = '';
        if (pi && defs.length === 1) { const a = pi.byId.get(defs[0].id), b = ci.byId.get(defs[0].id); if (a && b && a.hp > b.hp) dmg = ' (-' + num(a.hp - b.hp) + ' HP)'; else if (a && !b) dmg = ' (destroyed)'; }
        add(S, 'attack', (att.length ? list(rep, att, 2) : SD + ' forces') + (att.length === 1 ? ' attacks ' : ' attack ') + (defs.length ? list(rep, defs, 2) : 'the enemy') + ' at ' + xy(map, e.t) + dmg,
          { tiles: [e.from, e.t], ids: att.concat(defs).map((u) => u.id), actors: att.map((u) => u.id), targets: defs.map((u) => u.id), arrow: [e.from, e.t] });
      } else if (e.k === 'missile' || e.k === 'drone') {
        const defs = unitsNear(e.t, S === 'red' ? 'blue' : 'red');
        add(S, 'attack', SD + ' ' + e.k + ' strike ' + xy(map, e.from) + ' → ' + xy(map, e.t) + (defs.length ? ' on ' + list(rep, defs, 2) : ''), { tiles: [e.from, e.t], ids: defs.map((u) => u.id), targets: defs.map((u) => u.id), arrow: [e.from, e.t] });
      } else if (e.k === 'hack') {
        const from = e.from != null && map.dcs[e.from] ? ' from ' + dcName(e.from) : '';
        add(S, 'cyber', SD + ' cyber team hacks ' + dcName(e.dc) + from + ': ' + (e.ok ? 'SUCCESS' : 'repelled') + (e.bots != null ? ' (' + e.bots + ' bots)' : ''),
          { tiles: [dcTile(e.dc)].concat(e.from != null && map.dcs[e.from] ? [dcTile(e.from)] : []), dcs: [e.dc].concat(e.from != null ? [e.from] : []), arrow: e.from != null && map.dcs[e.from] ? [dcTile(e.from), dcTile(e.dc)] : null });
      } else if (e.k === 'disrupt') {
        add(S, 'cyber', SD + ' disrupts ' + (S === 'red' ? 'BLUE' : 'RED') + ' supply & comms' + (e.from != null ? ' from ' + dcName(e.from) : '') + ': ' + (e.ok ? 'SUCCESS' : 'failed'),
          { tiles: [e.from != null ? dcTile(e.from) : -1, e.to != null ? dcTile(e.to) : -1].filter((t) => t >= 0), dcs: [e.from, e.to].filter((x) => x != null), arrow: e.from != null && e.to != null ? [dcTile(e.from), dcTile(e.to)] : null });
      } else if (e.k === 'capture') add(S, 'capture', SD + ' army seizes ' + dcName(e.dc), { tiles: [dcTile(e.dc)], dcs: [e.dc] });
      else if (e.k === 'flip') add(S, 'capture', SD + ' cyber team takes over ' + dcName(e.dc), { tiles: [dcTile(e.dc)], dcs: [e.dc] });
      else if (e.k === 'dcbuilt') add(S, 'build', SD + ' builds datacenter ' + dcName(e.dc), { tiles: [dcTile(e.dc)], dcs: [e.dc] });
      else if (e.k === 'factory') add(S, 'build', SD + ' builds a war factory at ' + xy(map, e.t), { tiles: [e.t] });
      else if (e.k === 'design') add(S, 'rd', SD + ' R&D: fields ' + e.name + ' (' + e.role + ', ' + num(e.t / 1000) + ' t, ' + num(e.kmh) + ' km/h, atk ' + num(e.atk) + ', HP ' + num(e.hp) + ', cost ' + num(e.cost) + ')');
      else if (e.k === 'collapse') add('', 'other', dcName(e.dc) + ' collapses outside the safe zone', { tiles: [dcTile(e.dc)], dcs: [e.dc] });
      else if (e.k === 'wallopen') add('', 'other', 'THE WALL IS DOWN: war begins');
      // fortifications. secret = only that side may see the entry (an unrevealed trap) unless the viewer shows that side's intel
      else if (e.k === 'fort') add(S, 'fort', SD + ' starts a ' + fortName(e.kind) + ' at ' + xy(map, e.t), { tiles: [e.t], secret: e.hidden ? S : null, fort: e.kind });
      else if (e.k === 'fortready') add(S, 'fort', SD + ' ' + fortName(e.kind) + ' at ' + xy(map, e.t) + ' is ready', { tiles: [e.t], secret: e.hidden ? S : null, fort: e.kind });
      else if (e.k === 'fortdown') add(S, 'fort', SD + ' destroys ' + up(e.owner) + ' ' + fortName(e.kind) + ' at ' + xy(map, e.t), { tiles: [e.t], fort: e.kind });
      else if (e.k === 'breach') add(S, 'fort', SD + ' forces breach ' + other(S) + ' ' + fortName(e.kind) + ' at ' + xy(map, e.t), { tiles: [e.from, e.t], arrow: [e.from, e.t], fort: e.kind });
      else if (e.k === 'trap') { const v = pi ? pi.byId.get(e.victim) : null; add(S, 'fort', SD + ' ' + fortName(e.kind) + ' at ' + xy(map, e.t) + (e.kind === 'mines' ? ' hits ' : ' stops ') + (v ? label(rep, v) : other(S) + ' troops') + (e.first ? ' (trap revealed)' : ''), { tiles: [e.t], ids: v ? [v.id] : [], targets: v ? [v.id] : [], fort: e.kind }); }
      else if (e.k === 'intercept') add(S, 'fort', SD + ' SAM site at ' + xy(map, e.from) + (e.ok ? ' intercepts ' : ' fires at, misses ') + (e.what === 'missile' ? 'a ' + other(S) + ' missile' : other(S) + ' aircraft') + ' over ' + xy(map, e.t), { tiles: [e.from, e.t], arrow: [e.from, e.t], fort: 'sam' });
      else if (e.k === 'fortfire') { const d = unitsNear(e.t, S === 'red' ? 'blue' : 'red'); add(S, 'fort', SD + ' ' + fortName(e.kind) + ' at ' + xy(map, e.from) + ' fires on ' + (d.length ? list(rep, d, 1) : 'the enemy') + ' at ' + xy(map, e.t), { tiles: [e.from, e.t], arrow: [e.from, e.t], ids: d.map((u) => u.id), targets: d.map((u) => u.id), fort: e.kind }); }
    }
    const covered = new Set(); for (const e of out) if (e.type === 'attack') for (const id of e.targets) covered.add(id);
    if (pi) for (const [id, p] of pi.byId) if (!ci.byId.has(id) && !covered.has(id)) add(SIDE[p.side], 'attack', label(rep, p) + ' lost at ' + xy(map, p.t), { tiles: [p.t], ids: [id], targets: [id] });
    c.set(k, out); return out;
  }
  const passes = (entry, f) => (f.side === 'all' || entry.side === f.side || (entry.side === '' && f.side === 'all')) && f.types[entry.type] !== false && (!entry.secret || f.trapView === entry.secret);

  // ---- tooltips ----
  function involving(rep, fi, pred) { return actionsFor(rep, fi).filter(pred); }
  function describeTile(rep, fi, t, opts) {
    const map = rep.map, f = rep.frames[fi]; if (!f || t < 0) return null;
    const hk = hexKm(map), o = +f.owner[t] || 0, ter = map.terrain[t], q = t % map.W;
    const hex = { coord: xy(map, t), terrain: TERRAIN[ter] || ter, region: map.region[t] >= 0 && map.regionNames ? map.regionNames[map.region[t]] : null,
      owner: o ? SIDE[o] : 'neutral', wall: !!(f.wall && map.wall && q >= map.wall.q0 && q <= map.wall.q1), hexKm: hk };
    const items = [];
    map.dcs.forEach((d, i) => {
      if (d.t !== t || !f.dcs[i]) return; const [ow, fw, fwMax, ids, black] = f.dcs[i];
      const did = involving(rep, fi, (e) => e.dcs.includes(i)).map((e) => e.text);
      items.push({ kind: 'dc', side: ow ? SIDE[ow] : 'neutral', title: d.name, sub: 'Datacenter', rows: [['Firewall', num(fw) + ' / ' + num(fwMax)], ['IDS', String(ids)], ['Status', black ? 'blacked out' : 'online']].concat(d.home ? [['Home side', d.home]] : []), did, tiles: [t], dcs: [i] });
    });
    const trapView = (opts && opts.trapView) || 'hidden', FS = FORTS();
    for (const row of f.forts || []) { // [id, sideId, kind, tile, hp, buildLeft, revealed]
      if (row[3] !== t) continue; const [fid, sid, kind, , hp, left, rev] = row, K = FS[kind] || { name: kind }, side = SIDE[sid];
      if (K.hidden && !rev && trapView !== side) continue; // an unrevealed trap: only its owner's view shows it
      const rows = [['Structure', K.name + (K.hidden ? (rev ? ' · revealed trap' : ' · hidden trap') : '')], ['HP', num(hp) + (K.hp ? ' / ' + num(K.hp) : '')],
        ['Status', left > 0 ? 'under construction (' + left + ' turn' + (left > 1 ? 's' : '') + ' left)' : 'ready'], ['Cost', K.cost != null ? num(K.cost) + ' credits · build ' + K.build + ' turn' + (K.build > 1 ? 's' : '') : '?']];
      if (K.atk) rows.push(['Attack', num(K.atk, 2) + ' · range ' + K.range + ' hex · pen ' + K.pen + ' mm']);
      if (K.samRange) rows.push(['Air defence', K.shots + ' shots/turn · ' + Math.round(K.pk * 100) + '% intercept · ' + K.samRange + ' hex umbrella']);
      if (K.sight) rows.push(['Sensor', K.sight + ' hex sight · cues SAMs +' + Math.round((K.samBonus || 0) * 100) + '%']);
      if (K.dmg && K.trap) rows.push(['Trap', num(K.dmg) + ' damage · ' + K.charges + ' charges']);
      if (K.cover) rows.push(['Cover', 'own unit here takes ' + Math.round(100 / K.cover) + '% damage']);
      if (K.prot != null) rows.push(['Armour', K.prot + ' mm RHA']);
      if (K.about) rows.push(['Effect', K.about]);
      const did = involving(rep, fi, (e) => e.type === 'fort' && e.tiles.includes(t) && (!e.secret || e.secret === trapView)).map((e) => e.text);
      items.push({ kind: 'fort', side, title: K.name + ' #' + fid, sub: 'Structure', rows, did, tiles: [t], ids: [], hp: K.hp ? hp / K.hp : null });
    }
    const here = index(f).byTile.get(t) || [];
    const supply = (u) => (u.side === o ? 'in own territory (supplied)' : o === 0 ? 'neutral ground (supply uncertain)' : 'enemy territory (likely cut off)') + (f.stats && f.stats[SIDE[u.side]] && f.stats[SIDE[u.side]].disrupted ? ', comms DISRUPTED' : '');
    for (const u of here) {
      const sp = specOf(rep, u), side = SIDE[u.side];
      const did = involving(rep, fi, (e) => e.ids.includes(u.id)).map((e) => e.text);
      const mine = involving(rep, fi, (e) => e.ids.includes(u.id));
      let order = 'Holding position';
      const mv = mine.find((e) => e.type === 'move' && e.actors.includes(u.id)), at = mine.find((e) => e.type === 'attack' && e.actors.includes(u.id)), ua = mine.find((e) => e.type === 'attack' && e.targets.includes(u.id));
      if (at && at.tiles[1] != null) order = 'Attacking ' + xy(map, at.tiles[1]); else if (mv) order = 'Moving to ' + xy(map, mv.tiles[1]); else if (ua) order = 'Under attack';
      const max = sp.hp;
      const rows = [['Type', (sp.role || u.type) + (sp.tag ? ' · ' + sp.tag : '') + (sp.domain ? ' · ' + sp.domain : '')], ['Design', sp.name + (sp.custom ? ' (AI-invented)' : '')],
        ['HP', num(u.hp) + (max ? ' / ' + num(max) : '')], ['Attack', sp.atk != null ? num(sp.atk, 2) : '?'],
        ['Range', sp.weaponKm != null ? sp.weaponKm + ' km' + (hk ? (sp.weaponKm < hk * 0.5 ? ' (same hex)' : ' (~' + num(sp.weaponKm / hk, 1) + ' hex)') : '') : 'n/a'],
        ['Speed', sp.speedKmh != null ? num(sp.speedKmh) + ' km/h' + (sp.kmPerDay ? ' · ' + num(sp.kmPerDay, 0) + ' km/day' : '') : '?'],
        ['Supply (est.)', supply(u)], ['Order (inferred)', order]];
      items.push({ kind: u.type === 'factory' ? 'factory' : 'unit', side, title: sp.name + ' #' + u.id, sub: u.type === 'factory' ? 'War factory' : 'Unit', rows, did: did, tiles: [t], ids: [u.id], hp: sp.hp ? u.hp / sp.hp : null });
    }
    return { t, hex, items, tiles: [t] };
  }
  const API = { TYPES, TERRAIN, xy, hexKm, actionsFor, describeTile, passes, specOf, registry, index };
  G.CWInteract = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
