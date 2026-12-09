# Warfront on the phone, and the AI beta testers

## One rules core, three hosts
The Warfront mode (Atlas, bee196b) runs in three places with the same code:

| Host | Driver | Build phase |
|---|---|---|
| Arena (engine/server.js, Docker) | real time | wall drops BUILD_MS (30 s) after both sides register; wall-up turns every BUILD_DELAY_MS (700 ms), war turns every TURN_DELAY_MS |
| Phone (island-conquest, Cyber War mode) | shared/warfront.js | each human plans for a hidden 30 s, then ceil(30000/700) = 43 wall-up turns resolve |
| AI beta testers (tools/beta.js) | shared/warfront.js | the same 43 wall-up turns, AI vs AI |

shared/warfront.js is the portable driver: newWarfront({seed, size | W, H}), aiOrders / humanOrders,
canQueueSite / pruneSites (human datacenter and factory sites), step (opens the wall exactly like
server.js, then rules.resolveTurn), checkInvariants, stateHash, and the order protocol for future online
PvP (build-commit / build-reveal, orders by turn with ORDER_DELAY, a state hash every HASH_EVERY turns).
Types: shared/warfront.d.ts (hand-written; keep in step).

### Portability rules (enforced by test/warfront.test.js)
- Nothing reachable from shared/warfront.js may use fs, path, process, __dirname or Buffer, or require a
  Node module. Environment and file reads go through shared/host.js.
- shared/host.js is the Node adapter (process.env + fs). React Native's Metro picks
  shared/host.native.js (iOS/Android) or shared/host.web.js instead: empty env, no file reads.
- Data the rules need is loaded with static require('../data/...json') so bundlers include it.
- Deterministic: same seed, size and orders give the same stateHash.

### Map size
genWarfront takes any even size from 20 to 200 (was 50..120) and an optional separate height
(gen.generate({kind:'warfront', W, H})). The arena still defaults to MAP_SIZE=50.

### Vendoring into the app
island-conquest copies the closure of shared/warfront.js (plus host.native.js, host.web.js,
warfront.d.ts and the data files) into src/cyberwar/engine with `npm run sync:cyberwar`
(scripts/sync-cyberwar.js; CWW_DIR points at this repo). src/cyberwar/engine/SOURCE.md records the commit.
Change rules here, then re-sync; never edit the vendored copy.

## AI beta testers: npm run beta
Plays the phone's rules nonstop, AI vs AI, across the 7 preset war plans and a spread of map sizes, and
writes results/beta/: summary.md, latest.json, batch-<stamp>.json (newest 50 kept) and crashes.jsonl.

Reports: crashes (with seed and replay command), invariant violations, ceiling hits / draws, stuck units
(split build phase / battle), win reasons, red win rate, battle length, breaker-decided games, unit-cap
hits, plan win rates and the plan-vs-plan matrix, most-built designs, sites per side, per-turn timing by
map size (median / p95 / max ms), and exploit flags (dominant plan, hard counter, dead plan, design spam,
instant collapse, stall-prone, colour bias, unit-cap saturation, ceiling draws).

Env: BETA_GAMES (98 per batch), BETA_LOOP=1 (forever), BETA_SIZES ("24,50,50,50,80,120"; WxH allowed),
BETA_PLANS, BETA_SEED, BETA_DEPTH (1 = phone), BETA_STUCK_TURNS (25), BETA_GAME_MS, BETA_TURN_CEILING,
BETA_PAUSE_MS, BETA_OUT (results/beta), plus the usual BUILD_MS, BUILD_DELAY_MS, UNIT_CAP.

Replay one game: `node tools/beta.js --replay <seed> <W>x<H> <redPlan> <bluePlan>`.

### In Docker (desktop arena)
docker-compose.yml and deploy/arena/docker-compose.arena.yml have a `beta` service behind the compose
profile `beta`, so it is off unless switched on with COMPOSE_PROFILES=beta. It needs no network, is
capped at one CPU and writes to ./data/beta.

## Beta-tester fixes in Atlas's rules
- Recon satellites crossed the closed wall: their orbital ground track drifted over the other half. While
  st.wall is set the track now folds back onto the unit's own half (shared/rules.js).
- Build-phase staging sent many units to one tile, so friendly units blocked each other in heaps.
  planBuildPhase now gives each unit its own free staging slot near the wanted tile (stagingSlot) and
  moves the outer layer first (shared/ai.js). Congestion is reduced, not gone: 150 units in a ~7-column
  staging band still jam, worst on small maps (see results/beta/summary.md, "stuck during build").
