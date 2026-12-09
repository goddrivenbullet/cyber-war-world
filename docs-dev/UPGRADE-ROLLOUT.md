# Show upgrade rollout: growing globe field + fortifications + historical scenarios (+ GC-7 commander token)

Everything below is merged on `main`. Viewer assets are at **?v=11** (index.html and `tools/build-site.js` default; docs/ refreshed).
Restarting the Mac engine ends the game in progress, so do it between KOTH games (ideally between rounds).
Every machine that plays must run the **same commit** of `shared/`: the Mac engine, the laptop (Windows) commander and the desktop
(Desktop) commander. An old commander on a curved map mis-paths (it assumes a square grid) and never builds structures.

## What the show runs with (defaults written by deploy/show/mac/show-on.sh)

| Flag (Mac engine env) | Show value | Meaning |
|---|---|---|
| `MAP_KIND` | `warfront` | unchanged; growth and fortifications are Warfront features |
| `MAP_GROWTH` | `1` | every match is played on a bigger, more curved field (shared/topo.js stages 1-5) |
| `MAP_GROWTH_BY` | `show` | stage = number of Warfront games played in the whole show (kept in koth.json as `fieldGames`): band 50 -> deep curve 60 -> cylinder 72 -> globe 76 -> full globe 88, then it stays on the full globe. `game` (the code default) restarts at stage 1 every KOTH round, so a best-of-3 never reaches the globe |
| `MAP_STAGE` | empty | `1`..`5` pins one stage (e.g. `MAP_STAGE=4` to show the globe straight away) |
| `FORTIFY` | `1` | walls, tank traps, minefields, gunner nests, SAM sites, bunkers, radar (shared/fortify.js). `0` = old rules |
| `SCENARIO_ROTATION` | empty (available) | `all` or `agincourt,normandy,...`: historical battles in rotation |
| `SCENARIO_EVERY` | `1` | with a rotation set: only every Nth KOTH round is historical, the others use the growing field |

`SCENARIO` (one fixed scenario every match) still works but should stay unset for the show.

### Precedence (shared/showplan.js, tested in test/upgrades.test.js)
1. `SCENARIO=<id>`: that scenario every match.
2. `SCENARIO_ROTATION`: on the KOTH rounds it selects (`SCENARIO_EVERY`), the match is played on the scenario's own fixed map.
   - **KOTH**: one scenario per round. It is played **as written** in every game of the round, because KOTH already swaps the fighters'
     colours every game, so each fighter holds both historical sides. Scenario order is alphabetical for `all`, and a full cycle rolls new dice.
   - **DUEL**: same, per pair of matches.
   - **Plain engine**: `scenarioForMatch`'s colour-swapped pair.
   - The engine logs the strength margin (`gameMargin`, the pair tie-break) after each scenario game. `meta.scenario` (in /api/health and the /ws hello) carries the scenario card.
3. `MAP_GROWTH=1`: the curved stage.
4. `MAP_CURV`: a fixed curvature.
5. The flat 50x50 Warfront.

A scenario match never uses the growth stage, and it does not advance `fieldGames`.

**FORTIFY applies on every map:**
- **Warfront** (flat, band, cylinder or globe): structures go on your own half. Ranges, adjacency, walls and pathing use the map's topology through `shared/hex.js` / `topo.js`. The planner's "depth behind the wall" comes from the topology's wall-distance field, so it works on the cylinder's seam front and around the globe's equator. Structures count half a slot against the scaled curved-map unit cap (`map.econ`).
- **Historical scenario maps** (no wall): structures go on any land the side holds. The planner measures depth from the side's current front line.

## Rollout order (after the owner's go; restarting the engine ends the current game)

### 0. Build the code snapshot once (any machine with the repo at the merge commit)
    git fetch && git checkout <merge sha> (or main at it)
    git archive --format=tar.gz -o show-cw.tgz HEAD engine ai shared data tools scenarios package.json
`scenarios/` must be in the archive (the engine loads the historical maps from it).

### 1. Commander token files first (GC-7, docs-dev/SHOW-COMMANDER-TOKEN.md). Nothing restarts yet
- **Mac**: `umask 077; [ -s ~/overmind/show/commander.token ] || openssl rand -hex 24 > ~/overmind/show/commander.token`
- Copy that file over the tailnet to the laptop and the desktop at `<install-dir>\show\commander.token`.
- Never paste it into chat, never commit it, never print it.

### 2. Laptop and desktop: stage the new commander code (they keep running the old code until reinstalled)
    # unpack show-cw.tgz into <install-dir>\show\cw (replace the folder contents)
    Copy-Item deploy\show\laptop\run-commander.ps1, deploy\show\laptop\install-task.ps1, deploy\show\laptop\show-off.ps1 <install-dir>\show\ -Force

### 3. Mac: restart the engine with the upgrades (between games)
    # new show-cw.tgz at ~/overmind/show-cw.tgz, new deploy/show/mac/show-on.sh at ~/overmind/show-on.sh
    cd ~/overmind && WORKERS=5 MAX_WIDTH=8 bash show-on.sh
- show-on.sh writes the launchd plist with:
  - `MAP_GROWTH=1 MAP_GROWTH_BY=show MAP_STAGE= FORTIFY=1 SCENARIO_ROTATION= SCENARIO_EVERY=1`
  - `COMMANDER_TOKEN` from the token file.
- It prints one line `upgrades: MAP_GROWTH=1 (by show) FORTIFY=1 SCENARIO_ROTATION=off SCENARIO_EVERY=1`.
- Variants:
  - Historical night: `SCENARIO_ROTATION=all bash show-on.sh`.
  - Mixed show: `SCENARIO_ROTATION=all SCENARIO_EVERY=3 bash show-on.sh` (every third round is a battle).
  - Globe now: `MAP_STAGE=4 bash show-on.sh`.
- Check without printing the token: `grep -c COMMANDER_TOKEN ~/Library/LaunchAgents/com.botforge.cwshow.plist` should give 1. `grep -A0 -c MAP_GROWTH` on the same file should also give 1.

### 4. Reinstall both commanders right after the engine restart (each one only stops its own fighter's processes)
    # laptop
    powershell -NoProfile -ExecutionPolicy Bypass -File <install-dir>\show\install-task.ps1 -Fighter Windows -Workers 12 -MaxWidth 8
    # desktop
    powershell -NoProfile -ExecutionPolicy Bypass -File <install-dir>\show\install-task.ps1 -Fighter Desktop -Base <install-dir>\show -Node (Get-Command node).Source -Workers 8 -MaxWidth 16 -Replies 1 -OllamaTask ''
The wrapper reads commander.token and sends it. Each commander also sends its `X-CW-Client` id: the 6d6f27a duplicate guard, so a leftover older process gets 409 and exits with code 3.

### 5. Desktop: rebuild the viewer at v=11 (Atlas)
    git pull --ff-only
    docker compose -f docker-compose.yml -f deploy/show/docker-compose.show.yml build viewer
    docker compose -f docker-compose.yml -f deploy/show/docker-compose.show.yml up -d --no-deps --force-recreate viewer
The viewer proxy sets `ENGINE_SPECTATOR=1` and adds `X-CW-Spectator: 1`, so the public viewer is read-only. Only the viewer container is touched: the arena containers, Funnel and the firewall stay as they are.

### 6. Verify
- `curl -s http://<mac-tailscale-ip>:8080/api/health` should show:
  - `match.topo.stage` = 1 (shape `band`) and `match.fortify` = true
  - `show.online` with Windows and Desktop true
- From the desktop, `curl.exe -s -o NUL -w "%{http_code}" "http://<mac-tailscale-ip>:8080/api/state?side=red"` should give **403** (no token = read-only). With the token header it should give 200 or 503, as in SHOW-COMMANDER-TOKEN.md.
- https://<desktop-host>.<tailnet>.ts.net should load `app.js?v=11`. As the stages advance:
  - the band and cylinder draw in 2D;
  - the globe draws in WebGL;
  - structures show as icons in 2D and as small squares on the globe;
  - the trap-intel chips switch between the spectator view and each side's own trap view.
- Commander logs (`<install-dir>\show\logs\commander.log`) should show normal turns, with no repeated 403 or 409.
- On the first globe match, watch the compute readout. If a machine keeps missing its budget, lower `SEARCH_MAX_WIDTH` on it, or run the Mac with `MAP_STAGE=4` as a cap.
- `TURN_CEILING` stays 400: curved games in the smoke batch ended in 83-227 turns.


## Verification at merge time (Node 22.24, box)
- **Tests**: `node --test test/*.test.js`: 162 pass, 0 fail. New tests:
  - test/upgrades.test.js (9): showplan precedence, KOTH/DUEL scenario handling, SCENARIO_EVERY, growth by show, fortify on cylinder and globe, fortify on scenario maps.
  - test/upgrades-engine.test.js (1): the real engine plus a remote commander with SCENARIO_ROTATION, MAP_GROWTH and FORTIFY set.
- **Smoke** (`node tools/upgrade-smoke.js 5 k/8 1`, results in results/upgrades/): 25 fortified Warfront games, 5 per growth stage, depth 1, presets.
  - Every game finished by elimination, with 0 crashes, 0 invariant violations and 0 timeouts.
  - Red won 12 of 25 (48%).
  - By stage, red won 1, 2, 3, 2 and 4 of 5, in 83-227 turns.
  - Plus each historical scenario once with FORTIFY on: all 6 finished, with 0 violations and 10-26 structures built per game.
- **Scenario balance with fortifications** (`tools/scenario-balance.js --pairs 10 --depth 2`, results/scenarios/balance-fortify-on.json / -off.json): 0 crashes.
  - The red slot won 49% with FORTIFY on and 50% with it off, so it stays colour-fair.
  - Structures shift the historical odds: the weaker side wins 30/10/60/50/55/40% (on) against 40/45/30/25/25/55% (off) in Agincourt, Austerlitz, Gettysburg, Normandy, Stalingrad and Thermopylae.
  - These are 20 games per scenario, so they are noisy. Under KOTH each fighter plays both sides of a scenario, so this does not favour either fighter.
- **Viewer**: every viewer script parses, and the band, cylinder (2D) and globe (WebGL) draw paths ran over fortified replays against a stubbed canvas/GL in node with no exceptions. That run also covered the structure tooltips and all three trap views. A real-browser look on the desktop after the rebuild is still needed.

## Rollback (any step can be undone on its own)
- **Upgrades off, same code**: on the Mac run `MAP_GROWTH=0 FORTIFY=0 bash show-on.sh`. This gives the flat 50x50 Warfront with the old rules. Commanders on the new code play it unchanged.
- **Only the globe off**: `MAP_GROWTH=0 bash show-on.sh`. **Only fortifications off**: `FORTIFY=0 bash show-on.sh`. **Scenarios off**: leave `SCENARIO_ROTATION` empty (the default).
- **Token off**: delete `~/overmind/show/commander.token` on the Mac and rerun show-on.sh. Remove `ENGINE_SPECTATOR` from the viewer override and recreate the viewer.
- **Full code rollback**:
  1. Put back the previous show-cw.tgz and show-on.sh (build them with `git archive` from 6d6f27a) and run show-on.sh.
  2. Unpack the same archive into `<install-dir>\show\cw` on the laptop and desktop and rerun install-task.ps1.
  3. Rebuild the viewer from 6d6f27a. That viewer is v=9; browsers refetch because the number changes.
- koth.json keeps `fieldGames`. To restart growth at stage 1, stop the engine and delete that key, or delete koth.json, which resets the bracket.
