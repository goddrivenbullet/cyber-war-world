# Fairness diagnosis: why macOS wins the live KOTH show (Dec 9 2026)

Diagnosis only; nothing on the live machines was changed. Harness: `tools/fairness-ab.js` (headless, same rules/validator as the engine, no clock).

## Live numbers (Mac engine data: koth.json, 226 replay files, engine.log; desktop commander.log; public viewer websocket sampled 200 s)
- 226 replays, macOS won 218 (96.5%, 95% CI 93.2-98.2). Opponents: Windows 109/111, Desktop 109/115. Rounds: macOS won 105 of 105 decided rounds.
- Every game was played out: 221 by elimination, 5 by objectives (Stalingrad). 0 draws, 0 timeouts, 0 forfeits in the ledger. The 8 no-show rounds (Desktop 5, Windows 3) wrote no replay and no score, so no-shows are NOT counted as macOS wins.
- /api/score counts finished replay files only (engine/server.js scoreSummary), so score counting is correct.
- Lateness: 0 of 112 sampled compute frames late, engine lateTurns = 0, only 3 "over budget" lines in engine.log (it logs every 10th turn, about 2,100 samples): about 0.14% late. Desktop compute p50 932 ms, p90 1040, max 1097 of a 1440 ms war-turn budget (width 8-16, depth 2). macOS p50 124 ms, max 582 ms. Tailnet ping desktop->Mac: avg 14 ms, max 108 ms.
- Mac Overmind runs the evolved champion genome (checkpoint 8, gen 24, gauntlet win rate 98.8% over 80 games vs the arena doctrines, recorded in champion.json). The remote commanders run the arena doctrine ('cyber') + an LLM war plan + LLM hints.

## Headless reproduction (win % of the first-named side; 7 war plans, colours alternate)
| Test | Games | Result |
|---|---|---|
| evolved champion vs arena commander (no latency) | 56 | 96.4% (54-2) |
| same, FORTIFY=1 (as live) | 42 | 95.2% (40-2) |
| UNtrained base genome vs arena commander | 56 | 62.5% |
| arena 'balanced' vs arena 'cyber' doctrine, same plan | 42 | 52.4% |
| arena with LLM-style 'light/ring' hint vs no hint, FORTIFY=1 | 42 | hinted side 57.1% (not worse) |
| mirror, no latency (colour/map bias) | 42 | red won 43%, no red bias |
| mirror, one side late 2% of turns | 42 | 50.0% |
| mirror, late 5% | 42 | 28.6% |
| mirror, late 20% | 42 | 9.5% |
| mirror, late 50% | 42 | 0% |

## Ranked causes
1. Brain strength: the in-engine Overmind is an evolved genome trained against exactly this kind of arena commander. Headless it wins 95-96% with zero latency, matching the live 96.5%. About 100% of the gap.
   - Evolution/training is about 34 of the 46 points above 50% (base genome 62.5% -> champion 96.4%); the Overmind design/plan itself about 12 points.
2. Latency / late orders: not a factor today (about 0.14% late). The model says it would only matter above about 2-5% late turns. Explains about 0-1 points.
3. Doctrine 'cyber' vs 'balanced': 52.4%, noise. 0 points.
4. Fortification bug (LLM 'light' hint adds a bonus to fort 'none'; 87 of 87 hints were 'light'): real, but with hints the arena commander did not lose more in the test. 0 points measured.
5. Engine host: macOS searches in 124 ms median; neither side is near the budget, so the head start does not matter. 0 points.
6. Colour: live macOS 99.1% as red vs 93.6% as blue (Fisher p=0.03), but headless shows no red bias (mirror red 43%) and the champion did slightly better as blue. Treated as noise.
7. Scoring/no-shows: 0 points.

## Prototype on this branch
- `ai/agent.js`: `BRAIN=overmind` (env, default unset = unchanged) makes a remote commander play with the same Overmind champion genome (`OVERMIND_GENOME`), no LLM, same deadline rule as the engine's in-process Overmind. Then the fighters differ only in compute. Smoke-tested once against a local engine (loopback only).
- `tools/fairness-ab.js`: the harness above.

## Rollout (the owner chose "give all three fighters the same trained AI")
Remote commanders: `install-task.ps1 ... -Brain overmind -Genome <path to the Mac's champion.json>` (run-commander.ps1 sets BRAIN/OVERMIND_GENOME for ai/agent.js and skips the LLM preload). The genome file must be byte-identical to the one the Mac engine's OVERMIND_GENOME points to (compare sha256). Desktop keeps its own compute (workers/width); the Mac engine is not restarted.
