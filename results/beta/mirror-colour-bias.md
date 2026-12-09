# Warfront colour bias: mirror matches (same plan both sides)

Harness: `node tools/mirror.js <games> 50` (beta driver, AI depth 1, 50x50 warfront, 43 build turns; plans rotate through the 7 presets, both sides on the same plan, seeds 5000+ unless noted). 95% noise band for 224 games is about ±6.5 points.

| rules | games | red wins | red win % |
|---|---|---|---|
| bee196b (before) | 336 (224 + 112) | 201 | 59.8 |
| bee196b + symmetric build-phase AI staging only | 224 | 139 | 62.1 |
| current tree with FRIEND_JAM=0 (all other fixes, no friendly-tile path cost) | 224 | 140 | 62.5 |
| bee196b + friendly-tile path cost only | 224 | 111 | 49.6 |
| after (this commit), seeds 5000+ | 224 | 117 | 52.2 |
| after (this commit), seeds 9000+ | 224 | 108 | 48.2 |
| **after, total** | **448** | **225** | **50.2** |

Cause: on Warfront maps up to 150 units per side crowd a ~24-column half, and the path search ignored friendly units, so units planned straight through their own lines and then stopped behind them ("friendly ground unit blocks"). Which crowds untangle was then decided by the pathfinder's fixed hex-direction tie-breaks, which are not mirror-symmetric on the point-mirrored map, and that consistently favoured red. With a friendly-occupied tile costing 3 extra on real moves (Warfront maps only; AI look-ahead sims unchanged), units route around their own lines and the lean disappears. Turn order, map mirroring (t <-> N-1-t, wall cols 24-25, 24 playable columns each side), start credits, build order and the breaker were checked and are symmetric (movement, hacks and strikes already alternate initiative each turn).
