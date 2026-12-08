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

- **Win only by total elimination**: a side must have no units and no datacenters left (this world has no separate cities). Safeguards: hard turn cap of 400 (`MAX_TURNS`) and a stalemate rule (40 turns with no kill or capture). Both end in a **draw**, reported as `turn cap` / `stalemate`.
- **Fairness**: bot capacity grows with the square root of owned datacenters and is capped at 14; firewall upgrades cap at 40 HP; the side with fewer datacenters gets a small comeback income; both sides start with identical land, units and credits; initiative alternates each turn (the seed picks who goes first). Doctrines are tuned so every pairing lands about 40-60% with colours swapped (`npm run balance`, heuristics only).
- **The LLM advisor cannot change a commander's doctrine.** It only re-weights inside the doctrine (its `doctrine` field is ignored, weight is capped, cyber/disrupt biases are honoured only if the doctrine allows them). If the model is off, slow or wrong, play is pure heuristics.
- **Persistent learning**: `data/memory/red.json` and `blue.json` (override with `MEMORY_DIR`) record outcome, what killed each side (datacenters lost to hacks vs to armies) and bounded strategy-weight nudges. They are loaded at match start, applied to the heuristics and summarised in a one-line LLM prompt. `USE_MEMORY=0` turns it off. In the Docker stack the engine owns the files (`/api/memory?side=`), the agents just read them.
- **AI-built maps**: the previous winner (alternating on a draw) picks fractal map parameters (zeta zero offset, seed, size, land ratio, datacenter count, roughness) within safe bounds; an optional LLM suggestion is clamped and blended halfway. Engine: `AUTO_MAP=1`. Headless: `npm run loop`.

```bash
MAX_MATCHES=5 npm run loop          # unlimited if MAX_MATCHES is unset; Ctrl-C stops after the current match
npm run balance -- --n 20 --depth 2 # fairness table
npm test
```
`npm run loop` env: `RED_DOCTRINE`, `BLUE_DOCTRINE`, `SEED`, `FIRST_MAP=fractal|us`, `LOOKAHEAD`, `MEMORY_DIR`, `OUT_DIR` (default `data/replays`), and optionally `OLLAMA_URL` + `AI_MODEL` (or `LLM_BASE_URL`). It needs no network otherwise.
