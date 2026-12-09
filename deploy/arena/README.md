# Sealed arena (reference copy)

Reference copy of the desktop arena files. On the desktop they live at the repo root:
`docker-compose.arena.yml` (repo root, `build: .`) and `arena/llm-gw.js`. They are kept here under
`deploy/arena/` so a `git pull` never collides with the untracked copies already on the desktop.

New engine env in this round: `MAP_KIND=planet`, `BREAKER_TURNS` (25), `BREAKER_STEP` (6), `BREAKER_BAND` (0.03),
`TURN_CEILING` (5000, anti-loop only; replaces `MAX_TURNS`), `SCENARIO`, `RED_SOURCE`/`BLUE_SOURCE`,
`HUMAN_TIMEOUT_MS`, `HUMAN_FALLBACK`. New commander env: `LLM_DESIGN_EVERY` (20).
