'use strict';
// Headless "who would win" batch: N seeds x both side assignments (to cancel map/side bias).
// usage: node tools/batch.js --n 20 --a cyber --b ground [--kind us|fractal] [--size 40] [--depth 2] [--out results/x.json]
const { runMatch } = require('../shared/match');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? [...a, [x.slice(2), arr[i + 1]]] : a), []));
const N = +(args.n || 20), A = args.a || 'cyber', B = args.b || 'ground', kind = args.kind || 'us', size = +(args.size || 40), depth = +(args.depth ?? 2);
const t0 = Date.now(), games = [];
for (let i = 0; i < N; i++) {
  const seed = (+(args.seed0 || 1)) + Math.floor(i / 2);
  const swap = i % 2 === 1; const red = swap ? B : A, blue = swap ? A : B;
  const r = runMatch({ kind, size, seed, red, blue, depth, record: false });
  const f = r.state; const winDoc = r.winner === 'draw' ? 'draw' : r.winner === 'red' ? red : blue;
  games.push({ seed, red, blue, winner: r.winner, winnerDoctrine: winDoc, reason: r.reason, turns: r.turns });
  process.stdout.write(`#${i + 1} seed=${seed} red=${red} blue=${blue} -> ${r.winner.toUpperCase()} (${winDoc}) ${r.reason} T${r.turns}\n`);
}
const tally = (k) => games.filter((g) => g.winnerDoctrine === k).length;
const side = (k) => games.filter((g) => g.winner === k).length;
const summary = { kind, size, depth, n: N, doctrines: { [A]: tally(A), [B]: tally(B), draw: tally('draw') }, sides: { red: side('red'), blue: side('blue') },
  avgTurns: +(games.reduce((a, g) => a + g.turns, 0) / N).toFixed(1), seconds: +((Date.now() - t0) / 1000).toFixed(1) };
console.log('\nSUMMARY', JSON.stringify(summary));
console.log(`${A}: ${(100 * summary.doctrines[A] / N).toFixed(0)}%  ${B}: ${(100 * summary.doctrines[B] / N).toFixed(0)}%  draws: ${summary.doctrines.draw}`);
if (args.out) require('fs').writeFileSync(args.out, JSON.stringify({ summary, games }, null, 2));
