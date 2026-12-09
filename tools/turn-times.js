
const WF = require('../shared/warfront');
const stage = +process.argv[2], seed = +process.argv[3] || 1, plan = process.argv[4] || 'armored-blitz';
const m = WF.newWarfront({ seed, stage: stage || undefined, size: stage ? undefined : 50, buildTurns: 43 });
const P = { red: WF.presetPlan(plan, m, 'red'), blue: WF.presetPlan(plan, m, 'blue') };
const rows = [];
while (!m.st.winner && m.st.turn < 3000) {
  const a = performance.now(); const r = WF.aiOrders(m, 'red', { plan: P.red, depth: 1 }); const b = performance.now(); const bl = WF.aiOrders(m, 'blue', { plan: P.blue, depth: 1 }); const c = performance.now();
  WF.step(m, { red: r, blue: bl }); const d = performance.now();
  rows.push({ turn: m.st.turn, wall: m.st.wall, red: b - a, blue: c - b, res: d - c, units: m.st.units.length });
}
rows.sort((x, y) => (y.red + y.blue + y.res) - (x.red + x.blue + x.res));
console.log('winner', m.st.winner, 'turns', m.st.turn, 'N', m.map.W * m.map.H);
for (const r of rows.slice(0, 6)) console.log(JSON.stringify(r, (k, v) => typeof v === 'number' ? Math.round(v) : v));
