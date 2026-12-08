# Scenario file format (v1)

A scenario is one JSON file in `scenarios/`, loaded with `SCENARIO=<file>` (path or file name) or
`shared/scenario.js` `loadScenario()`. All "hacking" is simulated game mechanics.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | unique id |
| `name` | string | display name |
| `seed` | int | RNG seed (determinism) |
| `map.kind` | `us` \| `fractal` \| `grid` | generator preset, or an explicit terrain grid |
| `map.size`, `map.seed`, `map.dcCount`, `map.landRatio`, `map.roughness`, `map.zetaOffset` | | generator params (kind `us`/`fractal`) |
| `map.terrain` | string[] | kind `grid`: rows of equal length; chars `.` sea, `p` plains, `f` forest, `m` mountain, `d` desert, `u` urban |
| `map.datacenters` | `[{name,t,owner}]` | tile index `t = row*W + col`; owner `red`/`blue`/null |
| `forces.red`, `forces.blue` | `[{type,t,hp?}]` | units from the roster: `inf`, `armor`, `drone` |
| `objectives` | `[{type: hold\|destroy, side, tiles?, dc?, byTurn?}]` | informational goals |
| `victory` | `[{type: elimination\|hold_by_turn\|destroy_target, ...}]` | default `elimination` (enemy has no units and no datacenters) |
| `turnLimit` | int | optional anti-infinite-loop ceiling (default 5000); hitting it logs an anomaly. There are no turn-limit draws |
| `constraints` | string[] | rules/notes for this scenario |
| `notes`, `historicalOutcome` | string | free text; historical outcome for comparison |

Victory: elimination always applies. `hold_by_turn` wins if `side` owns all `tiles` at/after `turn`.
Example: `scenarios/tiny-corridor.json`.

## Order schema (same for AI, human, replay)

```json
{
  "moves":   [{ "id": 3, "to": 57, "strike": 60 }],
  "cyber":   [{ "op": "hack", "dc": 4, "bots": 5 }],
  "strikes": [{ "t": 60 }],
  "builds":  [{ "type": "armor", "dc": 1 }, { "upgrade": "ids", "dc": 1 }]
}
```
`cyber.op`: `hack` (enemy/neutral datacenter), `harden` (own datacenter), `disrupt`, `recon`.
`builds.type`: `inf` | `armor` | `drone`; `builds.upgrade`: `ids` | `firewall`.
Validation (`shared/orders.js`): only your own units, only your own datacenters for builds/harden,
no hacking your own datacenter, land tiles only, bounded counts. Invalid entries are dropped and reported.

## Order sources per side
`RED_SOURCE` / `BLUE_SOURCE` = `ai` (default) | `human` | `replay`.
`human`: engine waits up to `HUMAN_TIMEOUT_MS` (default 60000) for `POST /api/orders?side=red` with
`{matchId, turn, orders}`, then falls back to AI (`HUMAN_FALLBACK=ai`) or does nothing (`HUMAN_FALLBACK=hold`).
`replay`: `REPLAY_ORDERS_FILE` JSON `{ "ordersByTurn": { "3": { "red": {...} } } }`.

Victory details: `hold_by_turn` is checked after every turn; the side wins on the first turn `<= N` on which it
owns all listed tiles (a `dc` index may be given instead of `tiles`). `destroy_target` (`{side, dc}`) wins for `side`
once that datacenter changes hands from whoever held it at the start. Elimination is always checked first. There are
no turn-limit or stalemate draws: the same staged stalemate-breaker as normal matches applies (`BREAKER_TURNS`).
