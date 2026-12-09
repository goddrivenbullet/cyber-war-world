'use strict';
// Plays one historical scenario with the standard AI on both sides, as a PAIR of games with colours swapped.
//   game 1: the scenario as written            (commander A = red, commander B = blue)
//   game 2: swapSides(scenario), initiative flipped (A = red again, but red now holds the OTHER historical side)
// So each commander plays both historical sides once; the pair score decides the round.
const R = require('./rules');
const AI = require('./ai');
const BK = require('./breaker');
const S = require('./scenario');

const DEFAULT_CEILING = 800; // scenario games are small; hitting this is a bug, never a draw

// Rule invariants checked every turn (same spirit as the Warfront beta testers): returns a list of problems.
function checkInvariants(st, map) {
  const v = [], N = map.W * map.H, ground = new Map(), ids = new Set();
  if (st.owner.length !== N || map.terrain.length !== N) v.push('size mismatch');
  for (const s of R.SIDES) { const c = st.sides[s].credits; if (!Number.isFinite(c) || c < -1e-6) v.push('credits ' + s + ' ' + c); }
  for (const u of st.units) {
    if (ids.has(u.side + u.id)) v.push('duplicate unit id ' + u.id); ids.add(u.side + u.id);
    if (!(u.t >= 0 && u.t < N)) { v.push('unit off map ' + u.id); continue; }
    const S = R.spec(st, u);
    if (!Number.isFinite(u.hp) || u.hp > S.hp + 1e-6) v.push('hp ' + u.d + ' ' + u.hp);
    if (u.hp <= 0) v.push('dead unit kept ' + u.d);
    if (S.ground && map.terrain[u.t] === '.') v.push('ground unit on water ' + u.d);
    if (S.ground) { if (ground.has(u.t)) v.push('two ground units on one tile ' + u.d + '/' + ground.get(u.t)); ground.set(u.t, u.d); }
  }
  if (map.dcs.length !== st.dcs.length) v.push('dc list mismatch');
  for (let i = 0; i < st.dcs.length; i++) { const d = st.dcs[i]; if (![0, 1, 2].includes(d.owner)) v.push('bad dc owner ' + i); if (!Number.isFinite(d.fw)) v.push('dc fw ' + i); }
  if (st.winner && st.winner !== 'draw' && !R.alive(st, st.winner) && !/^(held|hold|target|objectives)/.test(st.reason || '')) v.push('winner has nothing left');
  if (st.winner && st.winner !== 'draw' && /^elimination$/.test(st.reason || '') && R.alive(st, R.OTHER[st.winner])) v.push('loser still alive');
  return v;
}

// Strength margin at the end of a game, red-positive in -1..1 (the stalemate-breaker's asset measure: 10 per datacenter + unit hp/4 + territory share).
// The pair tie-break sums it over the two games. The live show can call this on its own final states.
function gameMargin(st, map) { return BK.margin(BK.assets(st, map, { red: R.territory(st, 'red'), blue: R.territory(st, 'blue') })); }

// Plays one game to the end. opts: { depth, red, blue (doctrine names or objects), record, maxTurns, memory }
function playGame(sc, opts = {}) {
  const { map, state: st } = S.newScenarioGame({ ...sc, turnLimit: opts.maxTurns || sc.turnLimit || DEFAULT_CEILING });
  st._quietCeiling = true;
  const cfg = { red: { doctrine: opts.red || 'balanced', depth: opts.depth ?? 2 }, blue: { doctrine: opts.blue || 'balanced', depth: opts.depth ?? 2 } };
  const frames = opts.record ? [R.frame(st, map)] : null;
  const violations = [];
  while (!st.winner) {
    const orders = {};
    for (const s of R.SIDES) orders[s] = AI.decide(R.sideView(st, map, s), map, cfg[s]).orders;
    R.resolveTurn(st, map, orders);
    if (!st.winner) { const v = S.checkScenarioVictory(st, map); if (v) { st.winner = v.winner; st.reason = v.reason; } }
    if (opts.check !== false) for (const e of (opts.check || checkInvariants)(st, map)) violations.push('T' + st.turn + ' ' + e);
    if (frames) frames.push(R.frame(st, map));
  }
  const margin = gameMargin(st, map);
  return { id: sc.id, swapped: !!sc.swapped, winner: st.winner, reason: st.reason, turns: st.turn, margin, anomaly: !!st.anomaly, violations, map, state: st, frames, cfg,
    left: { red: st.units.filter((u) => u.side === 'red').length, blue: st.units.filter((u) => u.side === 'blue').length, redDcs: R.dcCount(st, 'red'), blueDcs: R.dcCount(st, 'blue') },
    breakerLevel: st.brk ? st.brk.maxLevel : 0 };
}

// Historical side held by each colour in a game: weaker / historical winner. Used to report how the underdog fares.
function historicalRoles(sc) { return { weaker: sc.weakerSide || null, historicalWinner: sc.historicalWinner || null }; }

// Plays the pair for commanders A and B. A is red in both games.
// Returns { games:[g1,g2], score:{A,B}, pairWinner:'A'|'B'|'tie', tiebreak:{A,B}, byHistoricalSide }
function playPair(sc, opts = {}) {
  const A = opts.A || {}, B = opts.B || {};
  const g1 = playGame(sc, { ...opts, red: A.doctrine, blue: B.doctrine });
  const g2 = playGame(S.swapSides(sc), { ...opts, red: A.doctrine, blue: B.doctrine });
  return scorePair(sc, g1, g2);
}
function scorePair(sc, g1, g2) {
  const games = [g1, g2];
  const score = { A: 0, B: 0 };
  for (const g of games) if (g.winner === 'red') score.A++; else if (g.winner === 'blue') score.B++;
  const tb = { A: g1.margin + g2.margin, B: -(g1.margin + g2.margin) }; // red-perspective margin summed over both games
  let pairWinner = score.A > score.B ? 'A' : score.B > score.A ? 'B' : 'tie', tiebreak = null;
  if (pairWinner === 'tie') { tiebreak = { A: +tb.A.toFixed(4), B: +tb.B.toFixed(4) }; if (Math.abs(tb.A) > 1e-9) pairWinner = tb.A > 0 ? 'A' : 'B'; }
  // Who held which historical side: game 1 red = canonical red; game 2 red = canonical blue.
  const hist = { canonicalRed: { gameWinners: [g1.winner === 'red', g2.winner === 'blue'] }, canonicalBlue: { gameWinners: [g1.winner === 'blue', g2.winner === 'red'] } };
  return { id: sc.id, games, score, pairWinner, tiebreak, hist, decidedBy: score.A === score.B ? (pairWinner === 'tie' ? 'tie' : 'tiebreak margin') : 'wins' };
}
module.exports = { gameMargin, checkInvariants, playGame, playPair, scorePair, historicalRoles, DEFAULT_CEILING };
