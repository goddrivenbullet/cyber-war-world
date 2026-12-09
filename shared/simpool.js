'use strict';
// Pool of worker threads that scores look-ahead macro plans in parallel (see decideAsync in shared/ai.js).
// beginTurn(state) hands every worker this turn's belief once; scoreAll(macros, depth, deadline) spreads one task per macro
// over the free workers and resolves with the scores, or null if the deadline passes first (late replies are ignored).
const { Worker } = require('worker_threads');
const path = require('path');
class SimPool {
  constructor(n) {
    this.size = Math.max(1, n | 0); this.epoch = 0; this.mapKey = null; this.job = null; this.seq = 0; this.closed = false;
    this.workers = []; this.busy = [];
    for (let i = 0; i < this.size; i++) {
      const w = new Worker(path.join(__dirname, 'simworker.js')); w.unref();
      w.on('message', (m) => this._reply(i, m)); w.on('error', () => { this.busy[i] = false; this._pump(); });
      this.workers.push(w); this.busy.push(false);
    }
  }
  setMap(map, key) { if (key === this.mapKey) return; this.mapKey = key; for (const w of this.workers) w.postMessage({ t: 'map', map }); }
  beginTurn(state) { this.epoch++; for (const w of this.workers) w.postMessage({ t: 'state', epoch: this.epoch, ...state }); }
  scoreAll(macros, depth, deadline, opp) { // opp (optional): the opponent reply plan every task is scored against
    return new Promise((resolve) => {
      const job = { epoch: this.epoch, depth, macros, opp: opp || null, next: 0, done: 0, out: new Array(macros.length), resolve, timer: null, finished: false };
      const left = deadline - Date.now(); if (left <= 0) return resolve(null);
      job.timer = setTimeout(() => { if (!job.finished) { job.finished = true; if (this.job === job) this.job = null; resolve(null); } }, left);
      this.job = job; this._pump();
    });
  }
  _pump() {
    const j = this.job; if (!j || j.finished) return;
    for (let i = 0; i < this.size && j.next < j.macros.length; i++) {
      if (this.busy[i]) continue; const idx = j.next++; this.busy[i] = true;
      this.workers[i].postMessage({ t: 'task', epoch: j.epoch, id: idx, macro: j.macros[idx], depth: j.depth, opp: j.opp });
    }
  }
  _reply(i, m) {
    this.busy[i] = false; const j = this.job;
    if (j && !j.finished && m.epoch === j.epoch) {
      if (m.err) { j.finished = true; clearTimeout(j.timer); this.job = null; return j.resolve(null); }
      j.out[m.id] = { v: m.v, hv: m.hv }; j.done++;
      if (j.done === j.macros.length) { j.finished = true; clearTimeout(j.timer); this.job = null; return j.resolve(j.out); }
    }
    this._pump();
  }
  close() { this.closed = true; for (const w of this.workers) w.terminate(); }
}
module.exports = { SimPool };
