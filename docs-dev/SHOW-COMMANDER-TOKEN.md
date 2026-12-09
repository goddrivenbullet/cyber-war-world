# Show: commander token and read-only viewer (apply after the show, or between rounds)

## Why
The desktop viewer container and the "Desktop" commander both reach the Mac engine from <desktop-tailscale-ip>, which is on the engine's full-access ALLOW_IPS.
Before this change only the viewer's own code kept it read-only. Now the engine decides per CONNECTION:

| Request | Engine decision |
|---|---|
| Peer IP not in ALLOW_IPS / SPECTATOR_IPS (when lists are set) | dropped (unchanged) |
| Peer IP in SPECTATOR_IPS | read-only (unchanged) |
| Header `X-CW-Spectator: 1` (the viewer proxy adds it when ENGINE_SPECTATOR=1, and strips any commander credential) | read-only |
| `COMMANDER_TOKEN` set on the engine and the request has no / a wrong `X-CW-Commander-Token` (or `Authorization: Bearer`) | read-only |
| otherwise | full (commander) |

Read-only means: GET health, map, frames, score, index, range-events, replays and the /ws stream only. Orders, register, state, seats and memory get 403.
Backward compatible: with no COMMANDER_TOKEN and no spectator header everything behaves as before. The token lives only in local files/env on each machine, never in git, and is never logged.

## Steps (do them between rounds; restarting the engine ends the current game)

### 1. Mac Mini: create the token once (kept in ~/overmind/show/commander.token, chmod 600)
    umask 077; [ -s ~/overmind/show/commander.token ] || openssl rand -hex 24 > ~/overmind/show/commander.token
Copy that file to the laptop and the desktop over the tailnet with your normal file copy (do not paste it into chat or commit it):
  laptop:  <install-dir>\show\commander.token
  desktop: <install-dir>\show\commander.token

### 2. Mac Mini: update the engine code and restart it with the token
    cd ~/overmind && bash show-off.sh            # stops the show engine, restores Overmind training (only if you also want that; otherwise skip and just bootout cwshow)
    # put the new show-cw.tgz (built from the commit with this change) at ~/overmind/show-cw.tgz and the new deploy/show/mac/show-on.sh at ~/overmind/show-on.sh
    bash show-on.sh                               # regenerates the launchd plist; adds COMMANDER_TOKEN from ~/overmind/show/commander.token
Check (no token printed): grep -c COMMANDER_TOKEN ~/Library/LaunchAgents/com.botforge.cwshow.plist   -> 1

### 3. Laptop (Windows commander)
    # refresh <install-dir>\show\cw from the new show-cw.tgz, put the new run-commander.ps1 in <install-dir>\show, and make sure <install-dir>\show\commander.token exists
    Stop-ScheduledTask -TaskName 'CyberShow Commander (Windows)'; Start-ScheduledTask -TaskName 'CyberShow Commander (Windows)'
The wrapper reads commander.token and passes COMMANDER_TOKEN to ai/agent.js.

### 4. Desktop (Atlas): viewer marks itself read-only, Desktop commander gets the token
    git pull --ff-only
    docker compose -f docker-compose.yml -f deploy/show/docker-compose.show.yml build viewer      # only if the image is built from the repo
    docker compose -f docker-compose.yml -f deploy/show/docker-compose.show.yml up -d --no-deps --force-recreate viewer
    # commander: refresh <install-dir>\show\cw and run-commander.ps1 from the new commit, put commander.token in <install-dir>\show
    Stop-ScheduledTask -TaskName 'CyberShow Commander (Desktop)'; Start-ScheduledTask -TaskName 'CyberShow Commander (Desktop)'
(docker-compose.show.yml now sets ENGINE_SPECTATOR: "1".)

## Verify (from the desktop, its IP is the shared one)
    curl.exe -s -o NUL -w "%{http_code}" "http://<mac-tailscale-ip>:8080/api/state?side=red"                                   -> 403 (no token = read-only)
    curl.exe -s -o NUL -w "%{http_code}" -H "X-CW-Commander-Token: $((Get-Content <install-dir>\show\commander.token -Raw).Trim())" "http://<mac-tailscale-ip>:8080/api/state?side=red"   -> 200 or 503 (commander)
    curl.exe -s -o NUL -w "%{http_code}" http://<mac-tailscale-ip>:8080/api/health                                              -> 200
    curl.exe -s http://localhost:8090/api/score                                                                             -> scoreboard JSON through the viewer
Both commanders' logs should keep showing normal turns (no repeated 403).

## Rollback
Delete ~/overmind/show/commander.token on the Mac and rerun show-on.sh (engine stops requiring the token); remove ENGINE_SPECTATOR from the viewer override and recreate the viewer.
