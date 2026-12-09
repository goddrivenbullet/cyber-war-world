# OVERMIND (hidden observer + learning commander)

Runs on the Mac Mini as a background service. It **watches** the live arena one-way, **plays** its own headless
Warfront matches, **learns** from all of them, and fields the result as the Overmind commander.

## What it does
- **Observe (one-way):** HTTP GET only, on an allowlist, against the spectator viewer (/matches/index.json,
  /matches/<replay>.json, /api/score). It never POSTs, never opens the engine websocket, never registers as a
  commander, so the arena commanders cannot tell it exists. (observer/feed.js)
- **Strategy database:** every observed or played match becomes openings (what each side built in the build
  phase and where), result, and aggregates: win rate per opening class, class-vs-class table, learned
  counters, datacenter layout stats, live meta and the live build-phase length. (observer/strategydb.js)
- **Self-play evolution:** a population of genomes (war plan + doctrine weights + counter-adaptation) plays
  the arena's commanders on fresh seeds, both colours, in capped worker threads; elites survive,
  crossover/mutation fill the rest, plus one imitation of a recent live winner and the local model's proposals.
  (observer/evolve.js, observer/sim.js)
- **Checkpoints:** every few generations the champion is benchmarked on fixed held-out seeds against the
  arena's best commander (and the rest of the arena). ~/overmind/checkpoints/ckpt-NNNN.json; the best one is
  ~/overmind/champion.json.
- **Local analyst:** Ollama on the Mac (loopback only, Metal, free; default qwen3:8b) reads the database and
  writes ~/overmind/analysis/<date>.md plus one proposed genome that must prove itself in self-play.
- **Overmind commander:** shared/overmind.js. NORMAL mode uses the same rules, physics and validator as everyone.
  The engine can field it with RED_SOURCE=overmind or BLUE_SOURCE=overmind (genome from OVERMIND_GENOME).
- **UNBOUND boss mode:** shared/overmind-unbound.js + observer/boss.js. Beyond-physics inventions (Graviton Siege
  Walker, Tachyon Lance Battery, Phase-Shift Infantry Corps, Zero-Point Aegis Dome, Quantum Oracle Hack Cell).
  Only the boss runner can grant them; the engine order source refuses. Results go to ~/overmind/boss/ only,
  labelled UNBOUND, and never count in the fair win rates or balance stats.

## Run
    bash observer/install-mac.sh        # Mac: Node 22 (verified), repo clone, launchd agent
    cat ~/overmind/summary.md           # status for humans; ~/overmind/status.json for tools
    tail -f ~/overmind/logs/overmind.log
    launchctl kickstart -k gui/$(id -u)/com.botforge.overmind   # restart
    launchctl bootout gui/$(id -u)/com.botforge.overmind        # stop

Caps: Nice 15, low-priority IO, 5 worker threads (384 MB heap each), backs off when the Mac's load is high or
disk drops under 2 GB. Settings: OVERMIND_WORKERS, OVERMIND_POP, OVERMIND_GAMES, OVERMIND_CKPT_EVERY,
OVERMIND_BENCH_SEEDS, OVERMIND_MODEL, OVERMIND_LLM_EVERY_MIN, OVERMIND_FEED.
