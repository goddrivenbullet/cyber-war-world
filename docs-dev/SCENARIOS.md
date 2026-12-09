# Historical scenarios

Cyber War World can replay famous battles. Each scenario is a real piece of the world rasterised onto the game's hex grid, with
the two armies translated into the game's modern unit roster, and a historical blurb for the viewer. They are plain data
(`scenarios/<id>.json`) loaded by the same scenario system as before (`shared/scenario.js`), played by the same rules and the same standard AI.

| Scenario | Date | Map | Turn length | Formations (red v blue) | AI-vs-AI win split (weaker / stronger side) | Historical winner | Avg turns |
|---|---|---|---|---|---|---|---|
| Agincourt | 25 October 1415 | 18x22 @ 5 km | 0.06 d (1.4 h) | 10 v 11 | England 60% / France 40% | England | 17 (max 27) |
| Austerlitz | 2 December 1805 | 20x14 @ 3 km | 0.03 d (0.7 h) | 21 v 21 | French 37% / Allies 63% | French | 60 (max 97) |
| Gettysburg | July 1-3, 1863 | 26x22 @ 2 km | 0.03 d (0.7 h) | 19 v 22 | Confederates 42% / Union 58% | Union | 57 (max 100) |
| Normandy landings (D-Day) | 6 June 1944 | 35x26 @ 4.5 km | 0.045 d (1.1 h) | 25 v 15 | Germans 27% / Allies 73% | Allies | 64 (max 217) |
| Stalingrad: Operation Uranus | Operation Uranus, 19-23 November 1942 | 23x30 @ 9 km | 0.09 d (2.2 h) | 24 v 19 | Axis 32% / Soviets 68% | Soviets | 35 (max 71) |
| Thermopylae | 480 BC | 24x30 @ 8 km | 0.08 d (1.9 h) | 18 v 10 | Greeks 60% / Persia 40% | Persia | 62 (max 90) |

*Split = 60 games per scenario (30 colour-swapped pairs, depth-2 standard AI on both sides, seeds 1-30, `results/scenarios/balance.json`). 0 crashes, 0 rule-invariant violations, 0 turn-limit hits in 360 games.*

**Colour convention: red is always the attacker, blue the defender.** Red is the Persians, the Allies at Austerlitz and
Normandy, the Confederates, the Red Army and the French at Agincourt. Each scenario file says which side is the historically `weakerSide` and who won (`historicalWinner`).

## How a scenario maps onto the rules

| Historical thing | In the game |
|---|---|
| City, pass, ridge, bridge, beach: an objective | a **datacenter** (the game's only capturable site). Its firewall / intrusion detection (`fw`, `ids`) is the fortification. Units are built at owned datacenters, so a captured city feeds the captor. |
| Terrain | `p` plains, `f` forest (woods, bocage, hedgerows), `m` mountains and ridges, `d` dry or boggy ground (steppe, ploughed mud, marsh), `u` urban or fortified, `.` water (impassable: coasts, lakes, the Volga). |
| Regions (viewer labels, and the "take >60% of a region" rule) | named areas, nearest-seed Voronoi of real places |
| Starting territory | painted per side (`map.ownership`): it sets supply, income and who starts where |
| Reinforcements, sea-lift, off-map supply | `reinforce: {side: {perTurn, until}}` extra credits per turn; `credits` is the starting treasury |
| Asymmetric strength | different numbers and designs per side, understrength units (`hp`), fortified sites, reinforcement streams |

### Scale: kilometres and time
A hex is `map.hexKm` real km across (2 km at Gettysburg up to 9 km at Stalingrad). The roster is modern, so units move at modern
speeds (infantry 300 km/day, armour about 370, aircraft about 800). To keep a 50-km battlefield playable, a scenario sets
`map.turnDays` (a turn is 0.03 to 0.09 of a day, roughly 45 minutes to 2 hours). Infantry then covers 2-5 hexes a turn. Turn length is a pacing knob, not historical clock time (the 90-turn Thermopylae deadline is about 7 game-days against 3 real ones). `turnDays` is read by
`rules.turnDaysOf(map)` (movement) and the AI's reach estimate; a map without it keeps the 1-day turn, so every existing mode is unchanged.

### Unit translation (modern equivalents)
Every era uses the same roster, so the translation is by role. Anything not listed is not used.

| Historical formation | Game design | Why |
|---|---|---|
| Hoplite phalanx, Spartiates, men-at-arms in plate, Old Guard, Iron Brigade, Pickett's division, tank brigades | `armor` | heavy protection and penetration: they shrug off light weapons and break light troops |
| Line, light and levy infantry, militia, rifle divisions, assault and airborne infantry, crossbowmen | `inf` | the standard motorised infantry battalion |
| Cavalry, hussars, mounted wings, Panzergrenadiers | `ifv` | fast shock with high rate of fire |
| Longbow archers (80% of Henry V's army) | `ifv` | huge volume of short-range aimed fire, fragile |
| Massed archery at distance (Persian archers), Katyusha regiments | `mlrs` | area fires |
| Field and siege artillery, grande batterie, naval gunfire, coastal batteries | `spg` | self-propelled artillery with 35 km reach |
| Fleets projecting power over a coast, carrier or land-based air, Luftwaffe, tactical air forces | `drone` | the only air arm in the starting library; it strikes after moving |
| Conscript or understrength armies (Romanian 3rd and 4th Armies) | `inf` at 60% hit points | |

Each scenario's own list is in its JSON (`hist.translation`). All unit statistics come from the same physics-derived designs both sides always use.
No scenario gives either side a design the other lacks.

### The economy is part of the history
Income in this game grows with territory and datacenters, so a side that owns a whole country out-builds a beachhead.
Each scenario therefore paints the real front line, leaves the interior neutral where needed, and tunes `credits` / `reinforce`
(e.g. Normandy: a 9.5-credit-a-turn sea-lift for 40 turns) until the weaker side wins a believable share of games.

### Victory
Elimination always applies, plus the objective rules of the real battle:
- `hold_until {side, turn, dcs}`: the defender wins at the deadline if it still holds the objectives (Thermopylae: the Hot Gates until turn 90; Gettysburg: the hills until turn 90; Stalingrad: Kalach and the city until turn 60; Normandy: Carentan and Caen until turn 60; Austerlitz: the Pratzen Heights and Austerlitz until turn 70; Agincourt: the English camp until turn 25).
- `hold_by_turn {side, dcs}`: the attacker wins the moment it owns all listed objectives.
- No scenario can end in a turn-limit draw. The 700-turn `turnLimit` is the usual anti-loop ceiling, and the stalemate breaker still applies.

## Fairness: pairs of colour-swapped games
A scenario is never asymmetric by accident, but it is always unfair to whoever gets the harder side. So the show plays it twice:

1. **Game 1:** the scenario as written. Commander A is red, commander B is blue.
2. **Game 2:** `swapSides(scenario)`: forces, territory, datacenters, victory and objective sides, reinforcement and credits all swap colours, and the first-move initiative swaps too. Commander A is still red, but now red holds the *other* historical side.

Each commander thus plays both sides once. **The pair score decides the round** (2-0, or 1-1 broken by the sum of the two final strength margins, see `P.scorePair`).
`shared/scenario-pair.js` has `playGame`, `playPair`, `scorePair`, `gameMargin`, `checkInvariants`; `node tools/scenario-pair.js --id normandy --seed 1 --record dir` plays one pair (and writes both replays).

### Re-checking the balance
```
node tools/scenario-balance.js --pairs 30 --out results/scenarios/balance.json   # all scenarios, 8 worker threads, about 5 minutes
node tools/scenario-balance.js --ids normandy --pairs 10
```
The report lists, per scenario: crashes, rule-invariant violations (per turn: credits, hp, duplicate ids, ground units on water or sharing a tile, datacenter list, winner alive), turn-limit hits, the weaker/stronger/historical-winner shares and the pair splits.
Aim: the historically weaker side wins at least 15% of games, and nobody wins more than about 85%. Tune `credits`, `reinforce`, forces and deadlines in `tools/scenarios-src/<id>.js` and rebuild.

## Authoring
`tools/scenarios-src/<id>.js` is the source: real lon/lat polygons, bands and discs rasterised by `tools/scenario-geo.js`, named places, forces. `tools/scenarios-src/_hist.js` holds the facts.
`node tools/build-scenarios.js [id] [--ascii]` regenerates `scenarios/*.json` (the JSON is committed; the generator is the editable source).
Facts and coordinates: `docs-dev/SCENARIO-SOURCES.md`. Show integration: `docs-dev/SCENARIO-SHOW-INTEGRATION.md`.

## Limits and not yet done
- **Midway** is not included. Ships cannot cross water in this ruleset (sea tiles are walls for every unit, and the starting library has no naval design), so a carrier battle needs a rules change first. The island-conquest repo has no Midway research to reuse.
- Rivers are not terrain (a hex is 2-9 km); the Volga and the Channel coast are map edges, ponds and lakes are water tiles.
- The AI does not read victory conditions; it plays its normal doctrine and the scenario rules end the game when they fire.
