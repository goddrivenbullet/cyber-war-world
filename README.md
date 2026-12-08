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
