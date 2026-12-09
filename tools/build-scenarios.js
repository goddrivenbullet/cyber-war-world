'use strict';
// Regenerates scenarios/<id>.json for the historical scenarios from tools/scenarios-src/*.js (real lon/lat -> hex grid).
// usage: node tools/build-scenarios.js [id ...] [--ascii]
const fs = require('fs'), path = require('path');
const S = require('../shared/scenario');
const SRC = path.join(__dirname, 'scenarios-src');
const args = process.argv.slice(2), ascii = args.includes('--ascii'), ids = args.filter((a) => !a.startsWith('--'));
const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, '')).filter((id) => !id.startsWith('_') && (!ids.length || ids.includes(id)));
const HIST = require(path.join(SRC, '_hist.js'));
for (const id of files) {
  const built = require(path.join(SRC, id + '.js'))();
  const { _geo, ...sc0 } = built;
  const sc = { ...sc0, name: sc0.name, hist: HIST[id], notes: sc0.notes || undefined };
  if (!sc.hist) { console.error(id + ': no history entry in _hist.js'); process.exitCode = 1; continue; }
  sc.historicalOutcome = sc.hist.outcome;
  const errs = S.validateScenario(sc);
  if (errs.length) { console.error(id + ': INVALID ' + errs.join('; ')); process.exitCode = 1; continue; }
  fs.writeFileSync(path.join(S.DIR, id + '.json'), JSON.stringify(sc, null, 1) + '\n');
  console.log('wrote scenarios/' + id + '.json  (' + sc.map.terrain[0].length + 'x' + sc.map.terrain.length + ', ' + sc.map.hexKm + ' km/hex, ' + sc.map.datacenters.length + ' sites, ' + sc.forces.red.length + ' vs ' + sc.forces.blue.length + ' formations)');
  if (ascii && _geo) console.log(_geo.ascii());
}
