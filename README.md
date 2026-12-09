# Bearded Skulls Conquest: Cyber War World

Two AI commanders fight a modern 1v1 war over a US-scale map in the Bearded Skulls Conquest style. Armies seize land and cities, and hacker teams black out and take over datacenters. Owning datacenters gives you more bot slots and stronger firewalls and intrusion detection. Maps can also be zeta-zero-seeded fractal worlds of any size.

**Watch replays:** https://goddrivenbullet.github.io/cyber-war-world/

All hacking here is simulated game rules. Nothing touches real networks.

## Run locally (Docker)
`docker compose up` starts the engine, the red and blue AI commanders, and the live viewer.

## Layout
- `engine/`: the authoritative match server.
- `ai/`: the AI commander containers.
- `shared/`: rules, map generation, zeta seeding, hex grid, and the range feed adapter.
- `viewer/`: the live spectator viewer.
- `docs/`: the static replay site (GitHub Pages).
- `data/`: zeta zeros and wheel layout (from the Riemann research team), the BB84 supply-lane feed, the event schema, and replays.
- `results/`: batch win rates. `tickets/`: build tickets for local AI workers.

## Batch results (20 matches each, US map)
- Balanced beat ground-first 70% of the time.
- Balanced beat cyber-first 65% of the time.
- Ground-first beat cyber-first 65% of the time.

## Rules update: elimination, fairness, learning, AI-built maps

- **Win only by total elimination**: a side must have no units and no datacenters left (this world has no separate cities). There are **no turn-limit or stalemate draws**. After `BREAKER_TURNS` (default 25) turns with no *net* progress a staged **stalemate-breaker** ramps up: attrition, rising upkeep (unpaid upkeep becomes damage), credit decay, a safe zone that shrinks toward the midpoint between the two homelands (units outside take damage, datacenters outside lose firewall and collapse), and forced engagement (idle units advance on the nearest enemy; commanders switch to all-out offence). It is symmetric and doctrine-neutral and lifts as soon as progress resumes. Net progress means the balance of assets (datacenters, unit strength, territory) reaches a new extreme for either side, or a side holds more datacenters than ever before; kills that are traded and rebuilt, or a datacenter that keeps changing hands, are churn and do not reset the clock. Both ratchets are bounded, so every match ends by elimination. If both sides die in the same turn, the side that was stronger at the start of that turn wins (sudden death). `TURN_CEILING` (default 5000) exists only to stop an infinite loop and logs an anomaly. Code: `shared/breaker.js`.
- **Fairness**: bot capacity grows with the square root of owned datacenters and is capped at 14; firewall upgrades cap at 40 HP; the side with fewer datacenters gets a small comeback income; both sides start with identical land, units and credits; initiative alternates each turn (the seed picks who goes first). Doctrines are tuned so every pairing lands about 40-60% with colours swapped (`npm run balance`, heuristics only). Latest: `results/balance-final-us.txt`, `results/balance-final-fractal60.txt`.
- **The LLM advisor cannot change a commander's doctrine.** It only re-weights inside the doctrine (its `doctrine` field is ignored, weight is capped, cyber/disrupt biases are honoured only if the doctrine allows them). If the model is off, slow or wrong, play is pure heuristics.
- **Persistent learning**: `data/memory/red.json` and `blue.json` (override with `MEMORY_DIR`) record outcome, what killed each side (datacenters lost to hacks vs to armies) and bounded strategy-weight nudges. They are loaded at match start, applied to the heuristics and summarised in a one-line LLM prompt. `USE_MEMORY=0` turns it off. In the Docker stack the engine owns the files (`/api/memory?side=`), the agents just read them.
- **AI-built maps**: the previous winner (alternating on a draw) picks fractal map parameters (zeta zero offset, seed, size, land ratio, datacenter count, roughness) within safe bounds; an optional LLM suggestion is clamped and blended halfway. Engine: `AUTO_MAP=1`. Headless: `npm run loop`.

```bash
MAX_MATCHES=5 npm run loop          # unlimited if MAX_MATCHES is unset; Ctrl-C stops after the current match
npm run balance -- --n 20 --depth 2 # fairness table
npm test
```
`npm run loop` env: `RED_DOCTRINE`, `BLUE_DOCTRINE`, `SEED`, `FIRST_MAP=fractal|us`, `LOOKAHEAD`, `MEMORY_DIR`, `OUT_DIR` (default `data/replays`), and optionally `OLLAMA_URL` + `AI_MODEL` (or `LLM_BASE_URL`). It needs no network otherwise.

## Movement model (physical)
Each turn is `TURN_DAYS` = 1 day, split into 4 time steps. Each unit's speed in km/day comes from its design's physics (power-to-weight, rolling resistance, drag, fuel range; starting designs: infantry ~300, armor ~370, drone ~805 km/day; see `docs-dev/PHYSICS.md`), with terrain multipliers for its running gear. Terrain speed multipliers: plains 1.0, forest 0.7, desert 0.8, mountain 0.4, urban 0.8. One hex = 4500 km / map width (112.5 km at width 40); on `MAP_KIND=planet` one hex = 40,075 km / width (250 km at 160). Leftover movement below one hex is kept as `unit.progress` (0..1 of a hex) and added to the next turn, so slow units on big maps still advance. Code: `shared/movement.js`; tests: `test/movement.test.js`, `test/rules-movement.test.js`.

## Open-ended R&D (physics-bounded)
Units are parametric designs (domain land/sea/air/space/cyber/structure, mass, power and energy, armour, weapon, sensors, crew/autonomy, payload, formation size). `shared/physics.js` rejects anything real physics forbids (FTL, free energy, mass below its parts, speeds beyond power-to-weight and drag, ranges beyond ballistics/Breguet/rocket equation, directed energy beyond thermal limits, cyber beyond compute/bandwidth/power) with a reason, and derives cost, R&D time, speed (km/day), hp, attack, range and upkeep. The old roster (inf, armor, drone) are the starting designs. Both commanders research mutations of their own designs (plus designs remembered from earlier matches, plus an optional LLM proposal every `LLM_DESIGN_EVERY` turns), always validated and clamped, under identical rules and prices. Formulas and constants: `docs-dev/PHYSICS.md`.

## Maps
`MAP_KIND=us` (stylised continental US), `fractal` (zeta-seeded continent, any size) or `planet` (a whole-world strip: land anywhere except the poles/date line, 31 strategic datacenters, hexes of 40,075 km / width). `npm run balance -- --kind planet --size 160`. On generated worlds the two homelands sit at the ends of the fairest axis (neutral datacenters split evenly between them) and a seeded coin decides which colour gets which end. Balance batches play every seed as a full colour swap (homelands and initiative swapped, `initFlip`), so `red-side%` measures colour lean, `homeA%` geography lean and `red(as generated)%` what the arena actually plays.

## Warfront on the phone and the AI beta testers
- `shared/warfront.js` runs Atlas's Warfront rules without a server, in Node or React Native (no fs/process in the core; `shared/host.js` has native/web stubs). The Bearded Skulls Conquest app vendors it with `npm run sync:cyberwar`.
- `npm run beta` plays the same rules AI vs AI across war plans and map sizes and writes `results/beta/summary.md`. In Docker: `COMPOSE_PROFILES=beta docker compose up -d beta`.
- Details: `docs-dev/WARFRONT-PHONE-AND-BETA.md`.

## Scenarios and order sources (hooks)
- **Scenarios**: `SCENARIO=tiny-corridor` (file in `scenarios/`, with or without `.json`) loads a data-driven scenario: map (preset `us`/`fractal` generator params or an explicit terrain grid), force placements per side, objectives, victory conditions (elimination default, plus `hold_by_turn` and `destroy_target`), turn limit, constraints and notes/historical outcome text. Format: `scenarios/SCHEMA.md`; example: `scenarios/tiny-corridor.json`; code: `shared/scenario.js`.
- **Order sources**: `RED_SOURCE` / `BLUE_SOURCE` = `ai` (default) | `human` | `replay`. A human side submits orders with `POST /api/orders?side=red` (`{matchId, turn, orders}`) using the same order schema as the AI and the same validator (`shared/orders.js`), so it gets no extra powers. The engine waits up to `HUMAN_TIMEOUT_MS` (default 60000) and then falls back to the AI (`HUMAN_FALLBACK=ai`) or does nothing (`HUMAN_FALLBACK=hold`). Replay orders: `REPLAY_ORDERS_FILE`. Code: `shared/ordersrc.js`; test helper: `tools/scripted-human.js`.
