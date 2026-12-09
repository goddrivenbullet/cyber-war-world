# Show integration: historical scenarios

For the worker who owns `engine/server.js`, the commander, the viewer and `deploy/show`. Nothing in this branch touches those files.

**Status: wired.** engine/server.js picks each match through shared/showplan.js, which calls scenarioForMatch(env, matchIndex). Precedence, KOTH/DUEL handling (one scenario per round, played as written because the seats already swap colour every game) and SCENARIO_EVERY are in docs-dev/UPGRADE-ROLLOUT.md. The rest of this file is the original integration brief.

## What exists
- `SCENARIO=<id>` already works through the engine (`loadScenario` accepts an id or a path). It plays one scenario, every match, unswapped. Ids: `thermopylae agincourt austerlitz gettysburg stalingrad normandy`.
- `SCENARIO_ROTATION=all` (or `a,b,c`, a comma list; `all` is alphabetical) is read by `scenarioForMatch(env, matchIndex)` in `shared/scenario.js`. The engine calls it through shared/showplan.js.

## Steps
1. **Pick the scenario for each game.** Keep a global game counter `matchIndex` (0, 1, 2, ...) and at the start of each game:
   ```js
   const { scenarioForMatch, newScenarioGame, scenarioCard } = require('../shared/scenario');
   const pick = scenarioForMatch(process.env, matchIndex);   // null when neither variable is set
   if (pick) {
     ({ map, state: st } = newScenarioGame(pick.scenario));  // pick.scenario is already colour-swapped on odd games
     card = scenarioCard(pick.scenario);                     // blurb, sides, commanders, strengths for the overlay
   }
   ```
   Games `2k` and `2k+1` are one round: the same scenario and seed, the second with colours swapped. After a full cycle through the list the seed changes (+7919) so repeats are not identical.
2. **Keep the commanders on their colours.** Commander A stays red and commander B stays blue in both games. The swap already moved the historical sides between colours, so A plays both sides. Do not swap the commanders yourself.
3. **Score the round as a pair.** After each game call `require('../shared/scenario-pair').gameMargin(finalState, map)` (positive = red slot ahead, from the strength balance). Count red-slot wins over the two games: 2-0 wins the round, 1-1 goes to the summed margins (`scorePair` implements this). `playPair` does the same headlessly for tests and previews.
4. **Victory.** `checkScenarioVictory` (already used by the engine's scenario branch) ends the game on the objectives or by elimination. The reason reads like `hold until turn 90` or `objectives captured`; show it on the end card.
5. **Labels.** In a swapped game the red colour holds the other historical side. Always label sides with `card.red.short` / `card.blue.short` (they follow the swap), never as hard-coded "red = attackers".
6. **Pacing.** Games average 17-64 turns (max 217 in 360 test games). Scenario maps are smaller than the world map (18x22 to 35x26 tiles). The per-hex scale (2-9 km) and `map.turnDays` are in the card if you want captions.
7. **Preview a round without the engine:** `node tools/scenario-pair.js --id normandy --seed 1 --record /tmp/replays` plays both games with the standard AI and writes the two replay JSONs.

## What the show should expect
- The standard-AI mirror gives the weaker side 27-60% of the games (table in `docs-dev/SCENARIOS.md`). A commander with a better doctrine should beat the mirror.
- Pair splits of 1-1 are common (the same historical side tends to win in both colour assignments), which is why the margin tie-break exists.
- Nothing changes when neither environment variable is set: the world-map matches run as before.
