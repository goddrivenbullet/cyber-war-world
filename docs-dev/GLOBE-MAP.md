# Progressive globe map (MAP_GROWTH)

Each Warfront match plays on a bigger field that curves more, ending on a whole planet. Off by default: without
`MAP_GROWTH` / `MAP_STAGE` / `MAP_CURV` the engine builds the same flat maps as before, and old replays play as before.

## Stages (shared/topo.js `STAGES`)

| Stage | Shape | curv | Field | Cells | Unit cap / side | Start credits |
|---|---|---|---|---|---|---|
| 1 | Curved band (arch, no wrap, horizon-limited sight) | 0.25 | 50x50 | 2,500 | 150 | 40 |
| 2 | Deep curve | 0.6 | 60x60 | 3,600 | 164 | 44 |
| 3 | Cylinder, wraps east-west (two fronts: centre wall + seam) | 1 | 72x72 | 5,184 | 180 | 48 |
| 4 | Globe: icosahedral Goldberg hex grid, 12 pentagons, f=24 | 2 | - | 5,762 | 185 | 49 |
| 5 | Full globe (cap), f=28 | 2 | - | 7,842 | 200 | 53 |

Economy scales with map size (`map.econ`, read via `R.wfOf(map)`): capK = (N/2500)^0.25, unitCap = min(200, 150 capK),
startCredits = 40 capK, territory income divisor scales with N/capK. The cap at stage 5 is what keeps the per-turn
search inside the show budget.

The match index is the KOTH game number (K.game) under king-of-the-hill, otherwise the engine's match counter;
past stage 5 it stays at stage 5.

## Topology

`shared/topo.js` (UMD; byte-identical copy at `viewer/public/topo.js`, checked by a test) builds a descriptor
`map.topo = {shape, curv, W, H, f, N, stage}` into neighbours, distance, an A* heuristic, `within`, 3D positions,
horizon and the Warfront front partition. `shared/hex.js` functions take the map (`dist(map,a,b)`, `within(map,t,r)`,
`neighbors(map,t)`) and dispatch to it; flat maps take the old code paths.

- Band: odd-r hex grid laid on an arch; ground sight capped by the horizon.
- Cylinder: columns wrap; distance takes the short way round.
- Globe: cells ordered so the antipode of t is N-1-t (the Warfront mirror). Distance = great-circle angle / mean
  cell spacing. A* heuristic = max(angle / longest edge, ALT landmarks at the 12 pentagons), admissible.
  Neighbour lists on the far half are the exact antipodes of the near half's lists, so every tie-break is mirrored
  (without this red won only 37% at stage 4; with it 50.5%).
- Fair placement: blue's HQ, datacenters, relays and staging tiles are the mirror of red's. The wall becomes an
  equator belt on the globe (Dawn/Dusk and Noon/Midnight relays on it); the cylinder has seam relays as well.

## Balance and speed (105 mirror games per stage, all 7 doctrines, `tools/globe-mirror.sh`)

| Stage | Red % | Avg turns | Avg war turns | Invariant violations | Crashes |
|---|---|---|---|---|---|
| 1 | 54.3 | 106 | 62 | 0 | 0 |
| 2 | 50.5 | 133 | 89 | 0 | 0 |
| 3 | 45.7 | 165 | 121 | 0 | 0 |
| 4 | 50.5 | 119 | 75 | 0 | 0 |
| 5 | 49.5 | 133 | 89 | 0 | 0 |

All are within the noise for 105 games (95% interval about +/-9.6 points). Raw numbers: `results/globe/`.

Show-style search time per side per turn (`node tools/globe-perf.js <stage> 1 4 2 8`, depth 2 x width 8, 24 samples,
measured on a shared 8-core box with load average ~9, so treat it as pessimistic):

| Map | Serial mean / p50 / max | SimPool (4 workers, 1440 ms deadline) mean / p50 / max | Reached 2x8 |
|---|---|---|---|
| Flat 50x50 | 335 / 177 / 1978 ms | 218 / 139 / 1085 ms | 24/24 |
| Stage 5 globe (7,842 cells) | 882 / 834 / 3020 ms | 587 / 528 / 1486 ms | 23/24 |

The parallel search always returns inside the 80% x 1800 ms budget (iterative deepening; one turn fell back to the
1x2 rung).

## Try it locally

```
node --test test/topo.test.js                     # topology + curved warfront tests
STAGE=4 node tools/mirror.js 20                   # mirror games on one stage
node tools/globe-perf.js 5                        # search timing on the biggest globe
node tools/globe-replay.js 4 7 combined-arms combined-arms /tmp/reps   # record a globe replay
SITE_OUT=/tmp/site node tools/build-site.js /tmp/reps/*.json && (cd /tmp/site && python3 -m http.server 18777)
#   open http://localhost:18777/?replay=matches/<file>.json&t=70   (t = start frame, paused)
MAP_KIND=warfront MAP_GROWTH=1 node engine/server.js    # growing maps, a local engine on a spare port only
MAP_KIND=warfront MAP_STAGE=4 node engine/server.js     # pin a stage; MAP_CURV=<n> pins a curvature
```

Viewer: band and cylinder draw in 2D (the cylinder pans round and round), the globe is a dependency-free WebGL
renderer (`viewer/public/globe.js`): drag to rotate, pinch/wheel to zoom, tap a cell for details, device pixel ratio
capped at 2 for phones. The badge top-left shows stage and size. Assets are at ?v=11 (merged release; see docs-dev/UPGRADE-ROLLOUT.md).

## Rolling it into the live show (needs the owner's OK; nothing here touches the show)

1. Merge feat/globe-map to main (it has main 6d6f27a merged in already).
2. Set `MAP_GROWTH=1` (Warfront) in the show engine's environment on the Mac, then restart the engine between matches.
3. Redeploy the viewer image / Pages assets at v=11 (`SITE_OUT=docs node tools/build-site.js --assets-only`).
4. Update every commander (Windows laptop, Mac Overmind, desktop) to the same shared/ code: they must use
   `shared/hex.js` / `map.topo`, not a square-grid assumption, or they will mis-path on curved maps.
5. Watch the first globe match's per-turn compute readout; if the slowest machine misses its budget, lower
   `SEARCH_MAX_WIDTH` on it or cap the series at stage 4.
