#!/usr/bin/env node
'use strict';
// Records one AI-vs-AI Warfront match on a MAP_GROWTH stage as a replay file (for the viewer / GitHub Pages site).
// usage: node tools/globe-replay.js <stage 1..5> [seed=1] [red plan] [blue plan] [out dir=data/replays]
const fs = require('fs'), path = require('path');
const WF = require('../shared/warfront');
const { replayOf } = require('../shared/match');
const [stage = 4, seed = 1, red = 'combined-arms', blue = 'combined-arms', out = path.join(__dirname, '..', 'data', 'replays')] = process.argv.slice(2);
const m = WF.newWarfront({ seed: +seed, stage: +stage });
const P = { red: WF.presetPlan(red, m, 'red'), blue: WF.presetPlan(blue, m, 'blue') };
const frames = [WF.R.frame(m.st, m.map)];
while (!m.st.winner && m.st.turn < 3000) {
  const wasWall = m.st.wall;
  WF.step(m, { red: WF.aiOrders(m, 'red', { plan: P.red }), blue: WF.aiOrders(m, 'blue', { plan: P.blue }) });
  const f = WF.R.frame(m.st, m.map); if (wasWall && !m.st.wall) { f.log.unshift('THE WALL IS DOWN: war begins'); f.events.push({ k: 'wallopen' }); }
  frames.push(f);
}
const rep = replayOf({ map: m.map, frames, cfg: { red: { doctrine: P.red.name }, blue: { doctrine: P.blue.name } }, winner: m.st.winner, reason: m.st.reason, turns: m.st.turn }, { source: 'globe-replay', stage: +stage });
fs.mkdirSync(out, { recursive: true });
const file = path.join(out, 'match-warfront-' + m.map.topo.shape + '-stage' + stage + '-seed' + seed + '-' + P.red.name + '-vs-' + P.blue.name + '.json');
fs.writeFileSync(file, JSON.stringify(rep));
console.log(file, m.st.winner, m.st.turn, Math.round(fs.statSync(file).size / 1024) + ' KB');
