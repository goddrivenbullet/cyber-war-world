'use strict';
// Worker thread for shared/simpool.js: scores one macro plan (a few simulated turns of both sides) per task.
const { parentPort } = require('worker_threads');
const AI = require('./ai');
const { prepareMap } = require('./gen');
let map = null, st = null;
parentPort.on('message', (m) => {
  if (m.t === 'map') { map = m.map; prepareMap(map); }
  else if (m.t === 'state') st = m;
  else if (m.t === 'task') {
    let out;
    try { const r = AI.scoreMacro(st.belief, map, st.side, st.doc, st.oppDoc, m.macro, m.depth, st.hint, m.opp || null); out = { id: m.id, epoch: m.epoch, v: r.v, hv: r.hv }; }
    catch (e) { out = { id: m.id, epoch: m.epoch, err: String(e && e.message || e) }; }
    parentPort.postMessage(out);
  }
});
