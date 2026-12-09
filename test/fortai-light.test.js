'use strict';
// Regression: the LLM defence hint 'light posture / ring layout' must not switch structure building off
// (live show round 104: the Desktop commander's hints were all 'light', and it built 0 structures).
// Covers every posture x layout x map (flat Warfront, MAP_GROWTH stages 1-5, the six historical scenarios),
// in the build phase and in battle.
const test = require('node:test'), assert = require('node:assert');
const WF = require('../shared/warfront');
const R = WF.R;
const AI = require('../shared/ai');
const FA = require('../shared/fortai');
const S = require('../shared/scenario');

const POSTURES = ['none', 'light', 'auto', 'dig'], LAYOUTS = ['line', 'ring', 'checker'];
const MAPS = [
  { name: 'flat', mk: () => WF.newWarfront({ seed: 5, size: 50, buildTurns: 3 }) },
  ...[1, 2, 3, 4, 5].map((s) => ({ name: 'stage' + s, mk: () => WF.newWarfront({ seed: 5, stage: s, buildTurns: 3 }) })),
  ...['thermopylae', 'agincourt', 'austerlitz', 'gettysburg', 'stalingrad', 'normandy'].map((id) => ({ name: id, scenario: true,
    mk: () => { const g = S.newScenarioGame(S.loadScenario(id)); g.state.fortify = true; return { map: g.map, st: g.state }; } })),
];
const forts = (orders) => orders.builds.filter((b) => b.fort).length;
// Structures the planner itself proposes this turn.
function planned(m, side, posture, layout, credits = 60) {
  const o = { builds: [] };
  FA.planForts(m.st, m.map, side, credits, o, { defense: { posture, layout }, strat: m.map.wall ? WF.presetPlan('combined-arms', m, side) : undefined });
  return forts(o);
}

for (const M of MAPS) {
  test('fort planner: every posture x layout builds a sensible amount (' + M.name + ')', () => {
    for (const phase of M.scenario ? ['battle'] : ['build', 'battle']) {
      for (const posture of POSTURES) for (const layout of LAYOUTS) {
        for (const side of ['red', 'blue']) {
          const m = M.mk(); if (phase === 'battle' && m.map.wall) WF.openWall(m);
          const n = planned(m, side, posture, layout);
          const tag = M.name + ' ' + phase + ' ' + side + ' ' + posture + '/' + layout + ': ' + n;
          if (posture === 'none') assert.strictEqual(n, 0, 'none = no structures: ' + tag);
          else assert.ok(n >= 1, 'should plan at least one structure: ' + tag);
        }
      }
    }
  });
}

test('fort planner: light with a small budget (after build-phase sites / low-credit scenarios) still lays one structure', () => {
  for (const M of MAPS) for (const layout of LAYOUTS) for (const side of ['red', 'blue']) {
    const light = planned(M.mk(), side, 'light', layout, 12), auto = planned(M.mk(), side, 'auto', layout, 12);
    assert.ok(light >= 1, M.name + ' ' + side + ' light/' + layout + ' at 12 credits: ' + light);
    assert.ok(light <= Math.max(1, auto), M.name + ' ' + side + ' light should not out-build auto: ' + light + ' vs ' + auto);
  }
});

test('ring layout is honoured in the build phase too, and checker differs from ring', () => {
  const strat = { name: 'x', fort: { share: 0.4, wall: 5, tanktrap: 5, mines: 0, gunnest: 0, sam: 0, bunker: 0, radar: 0 } };
  for (const stage of [0, 1, 3, 5]) {
    const tiles = {};
    for (const layout of LAYOUTS) {
      const m = stage ? WF.newWarfront({ seed: 5, stage, buildTurns: 3 }) : WF.newWarfront({ seed: 5, size: 50, buildTurns: 3 });
      const o = { builds: [] }; FA.planForts(m.st, m.map, 'red', 300, o, { strat, defense: { posture: 'dig', layout }, mode: 'dig' });
      tiles[layout] = o.builds.filter((b) => b.fort === 'wall' || b.fort === 'tanktrap').map((b) => b.t).join(',');
    }
    assert.ok(tiles.ring && tiles.ring !== tiles.line, 'stage ' + stage + ' build phase: ring ' + tiles.ring + ' vs line ' + tiles.line);
    assert.ok(tiles.checker !== tiles.ring, 'stage ' + stage + ': checker ' + tiles.checker + ' vs ring ' + tiles.ring);
  }
});

test('search: a light defence hint no longer rewards the no-structures macro; an explicit none still does', () => {
  const m = WF.newWarfront({ seed: 5, stage: 1, buildTurns: 0 }); WF.openWall(m);
  const belief = R.stateFromView(R.sideView(m.st, m.map, 'red'));
  const { macros } = AI.macroList(belief, m.map, 'red', 'balanced', 3, null);
  const none = macros.find((x) => x.fort === 'none'), base = macros.find((x) => !x.fort);
  assert.ok(none && base, 'dig/none macros exist');
  const hv = (mm, posture) => AI.scoreMacro(belief, m.map, 'red', 'balanced', 'balanced', mm, 0, { defense: { posture, layout: 'ring' } }).hv;
  assert.strictEqual(hv(none, 'light'), 0, 'light must not favour no-structures');
  assert.strictEqual(hv(none, 'none'), 3, 'explicit none still favours no-structures');
  assert.strictEqual(hv(base, 'light'), 0);
});

test('full games: one commander with a light/ring hint builds structures on every map (fewer than without a hint)', () => {
  const hint = { defense: { posture: 'light', layout: 'ring' } };
  const play = (M, hints) => {
    const m = M.mk(); const st = m.st, map = m.map; st.maxTurns = 400;
    const built = { red: 0, blue: 0 };
    for (let k = 0; k < 50 && !st.winner; k++) {
      const o = {};
      for (const s of ['red', 'blue']) o[s] = AI.decide(R.sideView(st, map, s), map, { depth: 1, width: 4, ...(hints[s] ? { hint: hints[s] } : {}), ...(map.wall ? { strategy: WF.presetPlan('combined-arms', m, s) } : {}) }).orders;
      R.resolveTurn(st, map, o);
      for (const e of st.events) if (e.k === 'fort') built[e.side]++;
    }
    return built;
  };
  for (const M of MAPS) {
    const a = play(M, { red: hint }), b = play(M, {});
    assert.ok(a.red >= 1, M.name + ': red with light/ring built ' + a.red);
    assert.ok(a.red <= b.red + 1, M.name + ': light ' + a.red + ' should be about <= no-hint ' + b.red);
  }
});
