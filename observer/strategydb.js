'use strict';
// Overmind strategy database: every match it sees (live arena replays) or plays (self-play / benchmarks) is
// reduced to openings (what each side built during the build phase, and where), the result, and aggregates:
// win rate per opening class, class-vs-class table, learned counters (the mix that beats each class),
// layout stats (datacenter count / depth), and the live arena meta (doctrines, classes, build-phase length).
const fs = require('fs'), path = require('path');
const OM = require('../shared/overmind');

class StrategyDB {
  constructor(dir) {
    this.dir = dir; fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'matches.jsonl'); this.aggFile = path.join(dir, 'aggregate.json');
    this.a = this.blank();
    try { this.a = { ...this.blank(), ...JSON.parse(fs.readFileSync(this.aggFile, 'utf8')) }; } catch (e) { /* fresh */ }
  }
  blank() { return { n: 0, bySrc: {}, byClass: {}, vs: {}, winMix: {}, layouts: {}, live: { n: 0, doctrines: {}, classes: {}, buildTurns: [], redWins: 0, blueWins: 0, seen: [] }, updated: null }; }
  // rec: { src, seed, size, winner, turns, reason, sides: { red: { who, opening }, blue: { who, opening } } }
  add(rec) {
    const a = this.a; rec.t = rec.t || new Date().toISOString();
    for (const s of ['red', 'blue']) { const sd = rec.sides[s]; if (sd && sd.opening) sd.cls = OM.classify(sd.opening.mix || {}); }
    a.n++; a.bySrc[rec.src] = (a.bySrc[rec.src] || 0) + 1;
    if (rec.winner === 'red' || rec.winner === 'blue') {
      for (const s of ['red', 'blue']) {
        const me = rec.sides[s], foe = rec.sides[s === 'red' ? 'blue' : 'red']; if (!me || !me.cls) continue;
        const won = rec.winner === s ? 1 : 0;
        const c = (a.byClass[me.cls] = a.byClass[me.cls] || { n: 0, w: 0 }); c.n++; c.w += won;
        const v = ((a.vs[me.cls] = a.vs[me.cls] || {})[foe.cls] = a.vs[me.cls][foe.cls] || { n: 0, w: 0 }); v.n++; v.w += won;
        if (won && foe.cls) { // counters: running mean of the (normalised) mix that beat this class
          const wm = (a.winMix[foe.cls] = a.winMix[foe.cls] || { n: 0, mix: {} }); const m = OM.norm(me.opening.mix || {}); wm.n++;
          for (const k of new Set([...Object.keys(wm.mix), ...Object.keys(m)])) wm.mix[k] = +(((wm.mix[k] || 0) * (wm.n - 1) + (m[k] || 0)) / wm.n).toFixed(4);
        }
        const lk = 'dcs' + me.opening.dcs + '-' + (me.opening.dcDepth < 8 ? 'fwd' : me.opening.dcDepth < 14 ? 'mid' : 'rear') + '-f' + me.opening.factories;
        const l = (a.layouts[lk] = a.layouts[lk] || { n: 0, w: 0 }); l.n++; l.w += won;
      }
    }
    if (rec.src === 'live') {
      const L = a.live; L.n++; if (rec.winner === 'red') L.redWins++; if (rec.winner === 'blue') L.blueWins++;
      for (const s of ['red', 'blue']) { const sd = rec.sides[s]; if (!sd) continue; L.doctrines[sd.who] = (L.doctrines[sd.who] || 0) + 1; if (sd.cls) L.classes[sd.cls] = (L.classes[sd.cls] || 0) + 1; }
      if (rec.buildTurns) { L.buildTurns.push(rec.buildTurns); if (L.buildTurns.length > 200) L.buildTurns.shift(); }
    }
    a.updated = rec.t;
    try { if (fs.existsSync(this.file) && fs.statSync(this.file).size > 64e6) fs.renameSync(this.file, this.file + '.1'); } catch (e) { /* ignore */ }
    fs.appendFileSync(this.file, JSON.stringify(rec) + '\n');
  }
  save() { const tmp = this.aggFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.a)); fs.renameSync(tmp, this.aggFile); }
  // Learned counters, only where the evidence is solid (>= minN wins against that class).
  counters(minN = 8) { const o = {}; for (const [cls, wm] of Object.entries(this.a.winMix)) if (wm.n >= minN) { const m = {}; for (const [k, v] of Object.entries(wm.mix)) if (v > 0.02) m[k] = +(v * 5).toFixed(3); o[cls] = m; } return o; }
  liveBuildTurns(def = 30) { const b = this.a.live.buildTurns.slice().sort((x, y) => x - y); return b.length >= 3 ? b[b.length >> 1] : def; }
  top(obj, minN = 10, k = 8) { return Object.entries(obj).filter(([, v]) => v.n >= minN).map(([n, v]) => ({ n: v.n, name: n, wr: +(v.w / v.n).toFixed(3) })).sort((x, y) => y.wr - x.wr).slice(0, k); }
  brief() {
    const a = this.a;
    return { matches: a.n, bySrc: a.bySrc, classes: this.top(a.byClass, 10, 10), layouts: this.top(a.layouts, 10, 8), counters: this.counters(),
      live: { n: a.live.n, redWins: a.live.redWins, blueWins: a.live.blueWins, doctrines: a.live.doctrines, classes: a.live.classes, buildTurns: this.liveBuildTurns(null) } };
  }
}
module.exports = { StrategyDB };
