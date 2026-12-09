# 1v1: laptop AI vs Mac Mini Overmind (Dec 8 2026)

Engine host: Mac Mini (M4, 16 GB), bound to its Tailscale address only, with an app-level peer allowlist (`HOST` + `ALLOW_IPS`, new in engine/server.js; both default to off so the sealed docker arena is unchanged).
Remote commander: laptop (Ryzen 7 5800HS, Radeon iGPU, 11 GB) running the standard `ai/agent.js` (doctrine cyber, lookahead 2) against `ENGINE_URL`, with qwen2.5:7b-instruct on its local Ollama (Vulkan, 100% GPU, ~5.3 tok/s).
Overmind side: the champion genome in fair/normal mode only (`RED_SOURCE`/`BLUE_SOURCE=overmind`, never unbound or boss).
Rules: warfront 50x50, BUILD_MS 30000, BUILD_DELAY_MS 700, TURN_DELAY_MS 600, UNIT_CAP 150, colours swapped each game.

| Game | Seed | Laptop | Winner | Turns |
|---|---|---|---|---|
| 1 | 4101 | red | Overmind (blue) | 48 |
| 2 | 4102 | blue | Overmind (red) | 71 |
| 3 | 4103 | red | Overmind (blue) | 56 |

Overmind won 3-0 (best-of-5 stopped at 3). Replays are in docs/matches/1v1-laptop-vs-mac-seed*.json.
Both sides reached the 150-unit cap before the wall opened (T32-34). Overmind's armour + IFV push then traded better (kills 197-119, 248-116, 202-153), took the laptop side's datacenters and re-filled to the cap from the captured income while the laptop side ran out of units.
