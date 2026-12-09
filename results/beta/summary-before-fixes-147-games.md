# Warfront AI beta report

Generated 2026-12-09T04:01:36.930Z by `npm run beta` (batch 1, 851 s). Rules: shared/rules.js WF block (unit cap 150, DC 8 cr, max 8 DCs 3 hexes apart, factory 6 cr, max 6, start 40 cr), 43 build turns, AI depth 1. Same driver the phone app ships. Totals cover this run (last 5000 games).

**Games:** 147 (finished 147) · **crashes:** 0 · **invariant violations:** 1 kinds · **ceiling/draws:** 0 · **stuck units:** 14085 in 147 games (12914 while the wall was up, 1171 in battle) · **timeouts:** 0

**Outcomes:** elimination 147 · red wins 53.1% · battle turns after the wall median 67, p95 151, max 214 · breaker needed in 35.4% · unit cap hit in 33.3% · per side 3.71 datacenters built

## Exploits / degenerate strategies

- **dominant war plan:** armored-blitz wins 94.4% of 36 games
- **hard counter:** armored-blitz beats cyber-blitz 100% (n=6)
- **hard counter:** armored-blitz beats combined-arms 100% (n=6)
- **hard counter:** armored-blitz beats air-dominance 100% (n=6)
- **hard counter:** armored-blitz beats drone-swarm 100% (n=6)
- **hard counter:** cyber-blitz beats air-dominance 100% (n=6)
- **hard counter:** cyber-blitz beats drone-swarm 100% (n=6)
- **hard counter:** artillery-fortress beats air-dominance 100% (n=6)
- **hard counter:** artillery-fortress beats drone-swarm 100% (n=6)
- **hard counter:** missile-barrage beats drone-swarm 100% (n=6)
- **hard counter:** missile-barrage beats air-dominance 100% (n=6)
- **hard counter:** combined-arms beats air-dominance 100% (n=6)
- **hard counter:** combined-arms beats drone-swarm 100% (n=6)
- **hard counter:** drone-swarm beats air-dominance 100% (n=6)
- **dead war plan:** air-dominance wins only 0%
- **dead war plan:** drone-swarm wins only 16.7%
- **stall-prone:** 35.4% of games needed the stalemate-breaker

## War plan win rates

| war plan | win % | games |
|---|---|---|
| armored-blitz | 94.4 | 36 |
| missile-barrage | 63.9 | 36 |
| cyber-blitz | 61.1 | 36 |
| combined-arms | 61.1 | 36 |
| artillery-fortress | 52.8 | 36 |
| drone-swarm | 16.7 | 36 |
| air-dominance | 0 | 36 |

Row vs column (row win %, games):

| | air-dominance | armored-blitz | artillery-fortress | combined-arms | cyber-blitz | drone-swarm | missile-barrage |
|---|---|---|---|---|---|---|---|
| air-dominance | – | 0 (6) | 0 (6) | 0 (6) | 0 (6) | 0 (6) | 0 (6) |
| armored-blitz | 100 (6) | – | 83.3 (6) | 100 (6) | 100 (6) | 100 (6) | 83.3 (6) |
| artillery-fortress | 100 (6) | 16.7 (6) | – | 33.3 (6) | 33.3 (6) | 100 (6) | 33.3 (6) |
| combined-arms | 100 (6) | 0 (6) | 66.7 (6) | – | 33.3 (6) | 100 (6) | 66.7 (6) |
| cyber-blitz | 100 (6) | 0 (6) | 66.7 (6) | 66.7 (6) | – | 100 (6) | 33.3 (6) |
| drone-swarm | 100 (6) | 0 (6) | 0 (6) | 0 (6) | 0 (6) | – | 0 (6) |
| missile-barrage | 100 (6) | 16.7 (6) | 66.7 (6) | 33.3 (6) | 66.7 (6) | 100 (6) | – |

## Most-built designs

| design | produced | share % |
|---|---|---|
| ifv | 22704 | 18.2 |
| sam | 16442 | 13.1 |
| drone | 11456 | 9.2 |
| mlrs | 11070 | 8.9 |
| jet | 9853 | 7.9 |
| armor | 9438 | 7.5 |
| spg | 9144 | 7.3 |
| ew | 9034 | 7.2 |
| heli | 6324 | 5.1 |
| laser | 4955 | 4 |
| ssm | 4033 | 3.2 |
| loiter | 3438 | 2.7 |
| inf | 3366 | 2.7 |
| sat | 2325 | 1.9 |
| cyber | 1454 | 1.2 |

## Per-turn timing by map size (one turn incl. both AIs, this machine)

| size | games | avg ms | p95 ms | max ms | avg turns | avg game s |
|---|---|---|---|---|---|---|
| 24x24 | 25 | 18.22 | 109.64 | 250.5 | 71 | 1.3 |
| 50x50 | 74 | 30.73 | 117.91 | 573.7 | 107 | 3.4 |
| 80x80 | 24 | 48.39 | 155.19 | 753.4 | 163 | 8.1 |
| 120x120 | 24 | 86.13 | 243.73 | 584.6 | 175 | 15.4 |

## Crashes

None.

## Invariant violations

- `unit cap blue N`: 1 times in 1 games · first at turn 155 · `node tools/beta.js --replay 84 120x120 missile-barrage missile-barrage`

## Ceiling hits, draws and stuck units

No game hit the turn ceiling or ended in a draw.
- stuck: [{"id":13,"d":"ifv","side":"red","t":342,"to":391,"turn":27,"wall":true},{"id":22,"d":"armor","side":"red","t":269,"to":177,"turn":28,"wall":true},{"id":25,"d":"ifv","side":"red","t":268,"to":247,"turn":29,"wall":true}] · `node tools/beta.js --replay 1 24x24 armored-blitz armored-blitz`
- stuck: [{"id":38,"d":"armor","side":"red","t":1868,"to":2272,"turn":30,"wall":true},{"id":59,"d":"armor","side":"red","t":1921,"to":1522,"turn":30,"wall":true},{"id":26,"d":"ifv","side":"red","t":1919,"to":2070,"turn":30,"wall":true}] · `node tools/beta.js --replay 2 50x50 armored-blitz cyber-blitz`
- stuck: [{"id":29,"d":"mlrs","side":"red","t":1222,"to":2315,"turn":28,"wall":true},{"id":16,"d":"laser","side":"red","t":1671,"to":1519,"turn":28,"wall":true},{"id":37,"d":"ifv","side":"blue","t":496,"to":1181,"turn":28,"wall":true}] · `node tools/beta.js --replay 3 50x50 artillery-fortress missile-barrage`
- stuck: [{"id":34,"d":"spg","side":"blue","t":884,"to":2182,"turn":28,"wall":true},{"id":35,"d":"spg","side":"blue","t":934,"to":532,"turn":28,"wall":true},{"id":22,"d":"armor","side":"blue","t":1179,"to":2331,"turn":28,"wall":true}] · `node tools/beta.js --replay 4 50x50 air-dominance artillery-fortress`
- stuck: [{"id":20,"d":"ifv","side":"blue","t":289,"to":204,"turn":29,"wall":true},{"id":57,"d":"ifv","side":"blue","t":2455,"to":3085,"turn":29,"wall":true},{"id":10,"d":"armor","side":"blue","t":288,"to":283,"turn":29,"wall":true}] · `node tools/beta.js --replay 5 80x80 air-dominance combined-arms`
