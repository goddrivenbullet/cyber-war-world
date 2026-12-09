# Warfront AI beta report

Generated 2026-12-09T05:06:16.153Z by `npm run beta` (batch 1, 653 s). Rules: shared/rules.js WF block (unit cap 150, DC 8 cr, max 8 DCs 3 hexes apart, factory 6 cr, max 6, start 40 cr), 43 build turns, AI depth 1. Same driver the phone app ships. Totals cover this run (last 5000 games).

**Games:** 98 (finished 98) · **crashes:** 0 · **invariant violations:** 0 kinds · **ceiling/draws:** 0 · **stuck units:** 1126 in 88 games (1000 while the wall was up, 126 in battle) · **timeouts:** 0

**Outcomes:** elimination 98 · red wins 51% · battle turns after the wall median 55, p95 197, max 318 · breaker needed in 30.6% · unit cap hit in 29.6% · per side 3.71 datacenters built

## Exploits / degenerate strategies

- **dominant war plan:** armored-blitz wins 95.8% of 24 games
- **dominant war plan:** artillery-fortress wins 79.2% of 24 games
- **dominant war plan:** missile-barrage wins 66.7% of 24 games
- **dead war plan:** air-dominance wins only 0%
- **dead war plan:** drone-swarm wins only 16.7%
- **stall-prone:** 30.6% of games needed the stalemate-breaker

## War plan win rates

| war plan | win % | games |
|---|---|---|
| armored-blitz | 95.8 | 24 |
| artillery-fortress | 79.2 | 24 |
| missile-barrage | 66.7 | 24 |
| combined-arms | 54.2 | 24 |
| cyber-blitz | 37.5 | 24 |
| drone-swarm | 16.7 | 24 |
| air-dominance | 0 | 24 |

Row vs column (row win %, games):

| | air-dominance | armored-blitz | artillery-fortress | combined-arms | cyber-blitz | drone-swarm | missile-barrage |
|---|---|---|---|---|---|---|---|
| air-dominance | – | 0 (4) | 0 (4) | 0 (4) | 0 (4) | 0 (4) | 0 (4) |
| armored-blitz | 100 (4) | – | 75 (4) | 100 (4) | 100 (4) | 100 (4) | 100 (4) |
| artillery-fortress | 100 (4) | 25 (4) | – | 100 (4) | 100 (4) | 100 (4) | 50 (4) |
| combined-arms | 100 (4) | 0 (4) | 0 (4) | – | 75 (4) | 100 (4) | 50 (4) |
| cyber-blitz | 100 (4) | 0 (4) | 0 (4) | 25 (4) | – | 100 (4) | 0 (4) |
| drone-swarm | 100 (4) | 0 (4) | 0 (4) | 0 (4) | 0 (4) | – | 0 (4) |
| missile-barrage | 100 (4) | 0 (4) | 50 (4) | 50 (4) | 100 (4) | 100 (4) | – |

## Most-built designs

| design | produced | share % |
|---|---|---|
| ifv | 14756 | 17.8 |
| sam | 10761 | 13 |
| drone | 8198 | 9.9 |
| mlrs | 7458 | 9 |
| jet | 6602 | 8 |
| ew | 6036 | 7.3 |
| spg | 5795 | 7 |
| armor | 5739 | 6.9 |
| heli | 3868 | 4.7 |
| laser | 3597 | 4.3 |
| ssm | 3035 | 3.7 |
| loiter | 2656 | 3.2 |
| inf | 2055 | 2.5 |
| sat | 1433 | 1.7 |
| cyber | 1055 | 1.3 |

## Per-turn timing by map size (one turn incl. both AIs, this machine)

| size | games | avg ms | p95 ms | max ms | avg turns | avg game s |
|---|---|---|---|---|---|---|
| 24x24 | 17 | 14.24 | 80.61 | 231.9 | 62 | 0.9 |
| 50x50 | 49 | 30.56 | 117.63 | 492.5 | 97 | 3 |
| 80x80 | 16 | 52.95 | 166.35 | 688.4 | 153 | 8.2 |
| 120x120 | 16 | 103.73 | 289.14 | 2071.8 | 198 | 22.4 |

## Crashes

None.

## Invariant violations

None.

## Ceiling hits, draws and stuck units

No game hit the turn ceiling or ended in a draw.
- stuck: [{"id":74,"d":"armor","side":"red","t":1821,"to":1922,"turn":34,"wall":true},{"id":119,"d":"ew","side":"blue","t":1878,"to":2029,"turn":34,"wall":true},{"id":149,"d":"armor","side":"blue","t":2031,"to":2028,"turn":35,"wall":true}] · `node tools/beta.js --replay 2 50x50 armored-blitz cyber-blitz`
- stuck: [{"id":70,"d":"ifv","side":"blue","t":1182,"to":1131,"turn":31,"wall":true},{"id":57,"d":"sam","side":"red","t":2266,"to":2318,"turn":32,"wall":true},{"id":74,"d":"inf","side":"red","t":417,"to":318,"turn":33,"wall":true}] · `node tools/beta.js --replay 3 50x50 artillery-fortress missile-barrage`
- stuck: [{"id":53,"d":"spg","side":"blue","t":5963,"to":6202,"turn":36,"wall":true},{"id":75,"d":"armor","side":"blue","t":5961,"to":6201,"turn":37,"wall":true},{"id":141,"d":"armor","side":"blue","t":6042,"to":3002,"turn":37,"wall":true}] · `node tools/beta.js --replay 5 80x80 air-dominance combined-arms`
- stuck: [{"id":141,"d":"armor","side":"red","t":468,"to":471,"turn":35,"wall":true},{"id":145,"d":"ifv","side":"red","t":820,"to":721,"turn":36,"wall":true},{"id":173,"d":"armor","side":"blue","t":579,"to":927,"turn":36,"wall":true}] · `node tools/beta.js --replay 8 50x50 cyber-blitz armored-blitz`
- stuck: [{"id":96,"d":"ew","side":"blue","t":209,"to":160,"turn":37,"wall":true},{"id":90,"d":"inf","side":"red","t":124,"to":54,"turn":40,"wall":true},{"id":111,"d":"laser","side":"red","t":388,"to":317,"turn":40,"wall":true}] · `node tools/beta.js --replay 13 24x24 artillery-fortress drone-swarm`
