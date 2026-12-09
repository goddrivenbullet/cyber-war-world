# Desktop steps for Atlas: king-of-the-hill show (Windows laptop vs macOS Mac Mini, winner plays "Desktop")

What changes on the desktop: (A) the public viewer (port 8090, behind Funnel https://<desktop-host>.<tailnet>.ts.net) shows the Mac Mini's engine feed,
(B) the desktop runs the "Desktop" commander natively (not in Docker), full power: RTX 3060 Ti LLM, High priority, search threads = cores minus 2.
Funnel, firewall rules and the sealed arena containers stay exactly as they are. Nothing is deleted (arena containers are only STOPPED; rollback restarts them).
The Mac engine (<mac-tailscale-ip>:8080, tailnet only) allows this desktop's IP <desktop-tailscale-ip> as a full commander; the viewer container only forwards read-only paths.
Round format (decided by the engine on the Mac): Windows vs macOS opens; the winner defends against the fighter who sat out; best of 3 (first to 2 game wins, colours swap every game,
draws replayed, 5-game cap, champion keeps the throne); if the third fighter is offline the round is the previous pair again. The Desktop commander just idles until the engine seats it.

Run the docker steps from the repo folder that holds docker-compose.yml (the folder you already use for the arena). PowerShell for the commander steps.

## 0. Check the desktop can reach the Mac engine (changes nothing)
    curl.exe -s http://<mac-tailscale-ip>:8080/api/health
    docker run --rm --network cyber-war-world_spectate cyber-war-world:v0 node -e "fetch('http://<mac-tailscale-ip>:8080/api/health').then(r=>r.text()).then(t=>console.log(t.slice(0,160))).catch(e=>console.log('FAIL',e.message))"
Both should print a JSON line starting {"ok":true,... The first one is needed by the Desktop commander, the second by the viewer container (if it prints FAIL use Fallback B).

## 1. Get the new code and keep a rollback image
    git pull --ff-only
    docker tag cyber-war-world:v0 cyber-war-world:pre-show
    docker compose build viewer

## 2. Pause the arena (stop only, nothing is removed). ai-red/ai-blue/engine stay stopped for the whole show.
    docker compose stop ai-red ai-blue engine
    docker compose --profile beta stop beta        # optional: frees CPU; skip if the beta testers should keep running
(llm-gw, the native Ollama, Funnel and the firewall are left alone.)

## 3. Repoint the viewer at the Mac engine
    docker compose -f docker-compose.yml -f deploy/show/docker-compose.show.yml up -d --no-deps --force-recreate viewer

## 4. Install the Desktop commander (native, High priority, restarts on failure)
Needs: node on the host (where.exe node, version 22 or newer; if there is none, unzip a portable Node 20+ to <install-dir>\tools\node), and the native Ollama with qwen2.5:7b-instruct (ollama list; ollama pull qwen2.5:7b-instruct if missing).
    $cores = [Environment]::ProcessorCount
    New-Item -ItemType Directory -Force <install-dir>\show\cw | Out-Null
    git archive -o $env:TEMP\cw-show.tar HEAD engine ai shared data tools package.json      # code snapshot of the commit you just pulled
    tar -xf $env:TEMP\cw-show.tar -C <install-dir>\show\cw
    Copy-Item deploy\show\laptop\run-commander.ps1, deploy\show\laptop\install-task.ps1, deploy\show\laptop\show-off.ps1 <install-dir>\show\ -Force
    $node = (Get-Command node).Source          # or the portable node.exe path
    powershell -NoProfile -ExecutionPolicy Bypass -File <install-dir>\show\install-task.ps1 -Fighter Desktop -Base <install-dir>\show -Node $node -Workers ($cores - 2) -OllamaTask ''
(Node 22 or newer is required; the project has no npm dependencies. -OllamaTask '' makes the wrapper start the native "ollama serve" itself if it is down. The task is "CyberShow Commander (Desktop)".)

## 5. Verify
    curl -s http://localhost:8090/api/score                       # contains "duel":["Windows","macOS","Desktop"]
    curl -s http://localhost:8090/config.js
    Get-Content <install-dir>\show\logs\wrapper.log -Tail 5         # "commander (Desktop) started ... High priority"
    Get-Content <install-dir>\show\logs\commander.log -Tail 5
    curl.exe -s http://<mac-tailscale-ip>:8080/api/health             # "show":{..."online":{..."Desktop":true}} should appear within ~10 s
Open https://<desktop-host>.<tailnet>.ts.net : header shows Windows / macOS / DESKTOP columns, badge LIVE, a King-of-the-hill panel (round, champion, series, bracket) and a compute panel (CPU/GPU/search width per machine).

## Rollback (back to the desktop arena, exactly as before)
    powershell -NoProfile -ExecutionPolicy Bypass -File <install-dir>\show\show-off.ps1 -Fighter Desktop     # stops + disables the Desktop commander task, restores the power plan
    docker compose -f docker-compose.yml up -d --no-deps --force-recreate viewer
    docker compose start engine ai-red ai-blue          # start, not up: no recreate, same containers as before
    docker compose --profile beta start beta            # only if you stopped it in step 2
(show-off.ps1 also looks for a CyberBot Ollama .bak-pre-show backup, which does not exist on the desktop, so Ollama is left untouched.)
If the viewer image itself misbehaves: docker tag cyber-war-world:pre-show cyber-war-world:v0, then recreate the viewer again as above.

## Fallback B (only if the viewer container cannot reach <mac-tailscale-ip> in step 0)
Run the viewer as a plain Node process on the Windows host (which can reach the tailnet) and leave the arena stopped:
    docker compose stop viewer
    $env:PORT='8090'; $env:ENGINE_URL='http://<mac-tailscale-ip>:8080'; $env:SCORE_FROM_ENGINE='1'; $env:SHOW_TITLE='KING OF THE HILL - Windows vs macOS vs Desktop - live'; $env:DATA_DIR='.\data'; node viewer\server.js
Funnel keeps pointing at localhost:8090. To undo: stop that node process, then docker compose up -d --no-deps viewer (and start engine ai-red ai-blue as above).
