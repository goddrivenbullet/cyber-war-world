'use strict';
// Plays one historical scenario as a PAIR of games (colours swapped) with the standard AI on both sides.
// usage: node tools/scenario-pair.js --id normandy [--seed 1] [--depth 2] [--A balanced] [--B balanced] [--record results/scenarios/replays]
// A is the red commander in both games; the pair score decides the round (1-1 falls back to the summed strength margin).
const fs = require('fs'), path = require('path');
const S = require('../shared/scenario');
const P = require('../shared/scenario-pair');
const { replayOf } = require('../shared/match');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? [...a, [x.slice(2), arr[i + 1]]] : a), []));
if (!args.id) { console.error('usage: node tools/scenario-pair.js --id <' + S.listScenarios().join('|') + '> [--seed N] [--depth N] [--A doctrine] [--B doctrine] [--record dir]'); process.exit(1); }
const sc = { ...S.loadScenario(args.id), seed: +(args.seed || S.loadScenario(args.id).seed || 1) };
const r = P.playPair(sc, { depth: +(args.depth ?? 2), A: { doctrine: args.A || 'balanced' }, B: { doctrine: args.B || 'balanced' }, record: !!args.record });
console.log(sc.name + ' (seed ' + sc.seed + ')');
r.games.forEach((g, i) => console.log('  game ' + (i + 1) + (g.swapped ? ' (colours swapped)' : '') + ': ' + g.winner.toUpperCase() + ' wins, ' + g.reason + ', turn ' + g.turns + ', margin ' + g.margin.toFixed(2) + (g.violations.length ? ', VIOLATIONS ' + g.violations.length : '')));
console.log('pair score  A ' + r.score.A + ' - ' + r.score.B + ' B  -> ' + r.pairWinner + ' (decided by ' + r.decidedBy + ')');
if (args.record) {
  fs.mkdirSync(args.record, { recursive: true });
  r.games.forEach((g, i) => { const file = path.join(args.record, sc.id + '-seed' + sc.seed + '-g' + (i + 1) + '.json'); fs.writeFileSync(file, JSON.stringify(replayOf(g, { scenario: sc.id, swapped: g.swapped, card: S.scenarioCard(i ? S.swapSides(sc) : sc) }))); console.log('  replay: ' + file); });
}
