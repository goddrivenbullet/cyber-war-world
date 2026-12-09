'use strict';
// Which battlefield the next live match is played on (engine/server.js). A pure function so the precedence is testable
// without the engine. Precedence, highest first:
//   1. SCENARIO=<id>            one historical scenario every match, as written (the engine preloads it; unchanged behaviour)
//   2. SCENARIO_ROTATION=all|a,b,c   historical scenarios in rotation (shared/scenario.js scenarioForMatch). With
//      SCENARIO_EVERY=N (default 1) only every Nth "unit" is historical and the others fall through to 3/4/5.
//      A unit is one KOTH round (seats already swap every game, so the scenario is played as written in every game of the
//      round and each fighter holds both historical sides), one DUEL pair of matches (seats swap every match, same reason),
//      or otherwise one pair of matches (game 2 of the pair is colour-swapped by scenarioForMatch).
//   3. MAP_GROWTH=1             curved Warfront stages (shared/topo.js STAGES). MAP_STAGE pins a stage. The stage index is the
//      game number inside the KOTH round (MAP_GROWTH_BY=game, the default) or the number of Warfront games played in the
//      whole show (MAP_GROWTH_BY=show: the field grows match after match up to the full globe, then stays there).
//   4. MAP_CURV=<x>             one fixed curvature
//   5. the flat Warfront / world map
// FORTIFY is orthogonal: it applies to whichever map is picked (scenario maps have no centre wall, so structures go on any
// land the side holds; see docs-dev/UPGRADE-ROLLOUT.md).
const TP = require('./topo');
const S = require('./scenario');

function rotationIds(rot) { return !rot ? [] : rot === 'all' ? S.listScenarios() : rot.split(',').map((x) => x.trim()).filter(Boolean); }

// o: { env, koth: { round (1-based), game (0-based in round), fieldGames } | null, duel: bool, matchNo, warfront: bool }
// returns { source: 'scenario-fixed' | 'scenario' | 'growth' | 'curv' | 'flat', pick?, stage?, curv? }
function planMatch(o) {
  const env = o.env || {}, koth = o.koth || null, duel = !!o.duel, matchNo = Math.max(0, o.matchNo | 0);
  if (env.SCENARIO && !env.SCENARIO_ROTATION) return { source: 'scenario-fixed' };
  const rot = String(env.SCENARIO_ROTATION || '').trim();
  if (rot && rotationIds(rot).length) {
    const every = Math.max(1, Math.floor(+env.SCENARIO_EVERY || 1));
    const seatSwap = !!(koth || duel);
    const unit = koth ? Math.max(0, (koth.round | 0) - 1) : Math.floor(matchNo / 2);
    if ((unit + 1) % every === 0) {
      const k = Math.floor(unit / every); // the k-th historical unit of the show
      const idx = seatSwap ? 2 * k : 2 * k + (matchNo % 2);
      const pick = S.scenarioForMatch({ SCENARIO_ROTATION: rot }, idx);
      if (pick) return { source: 'scenario', pick: seatSwap ? { ...pick, game: 0, swapped: false, scenario: pick.base } : pick };
    }
  }
  if (o.warfront !== false && env.MAP_GROWTH === '1') {
    const by = env.MAP_GROWTH_BY === 'show' ? 'show' : 'game';
    const index = koth ? (by === 'show' ? koth.fieldGames | 0 : koth.game | 0) : matchNo;
    return { source: 'growth', by, index, stage: TP.stageFor(index, env.MAP_STAGE || '') };
  }
  if (o.warfront !== false && env.MAP_CURV != null && +env.MAP_CURV > 0) return { source: 'curv', curv: +env.MAP_CURV };
  return { source: 'flat' };
}
module.exports = { planMatch, rotationIds };
