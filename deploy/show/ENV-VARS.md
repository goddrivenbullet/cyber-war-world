# Show: local settings (environment variables)

Machine-specific addresses and folders are no longer stored in this repo. Each machine supplies them from its own
environment (or on the command line). Nothing here is a real value; fill in your own locally and never commit it.

| Variable | Used by | Example (placeholder) | If missing |
|---|---|---|---|
| `SHOW_ENGINE_URL` | `deploy/show/docker-compose.show.yml` (desktop viewer -> Mac engine), `-Engine` default of `deploy/show/laptop/install-task.ps1` and `run-commander.ps1` | `http://<mac-tailscale-ip>:8080` | compose refuses to start the viewer with a message; the PowerShell scripts stop with "Mac engine URL not set" |
| `SHOW_BASE` | `-Base` default of `install-task.ps1`, `run-commander.ps1`, `show-off.ps1` (show folder holding `cw\`, `logs\`, `commander.token`) | `<install-dir>\show` | install/run stop with "Show folder not set"; show-off warns and cannot restore the power plan |
| `SHOW_NODE` | `-Node` default of `install-task.ps1`, `run-commander.ps1` | `<install-dir>\tools\node\node.exe` | falls back to `node.exe` on PATH; stops only if that is not found either |
| `OLLAMA_START_SCRIPT` | `deploy/show/laptop/ollama-show.ps1`, `show-off.ps1` (laptop Ollama start script) | `<ollama-dir>\start-ollama.ps1` | ollama-show.ps1 stops with a message; show-off skips the Ollama restore |
| `TS_IP` | `deploy/show/mac/show-on.sh` (the Mac engine binds to this address) | `<mac-tailscale-ip>` | show-on.sh exits before changing anything |
| `LAP_IP` | `deploy/show/mac/show-on.sh` (laptop, added to the engine's `ALLOW_IPS`) | `<laptop-tailscale-ip>` | same |
| `DESK_IP` | `deploy/show/mac/show-on.sh` (desktop, added to the engine's `ALLOW_IPS`) | `<desktop-tailscale-ip>` | same |
| `OVERMIND_FEED` | `observer/daemon.js` (Overmind's read-only view of the live arena) | `http://<desktop-host>.<tailnet>.ts.net:8090` | live observation is off; self-play and benchmarks continue (logged once at start) |

## Desktop (Windows, viewer + Desktop commander)

Set these for the user account before recreating the viewer or reinstalling the commander, for example for the current user:

    [Environment]::SetEnvironmentVariable('SHOW_ENGINE_URL', 'http://<mac-tailscale-ip>:8080', 'User')
    [Environment]::SetEnvironmentVariable('SHOW_BASE', '<install-dir>\show', 'User')

Docker Compose also reads a `.env` file in the folder you run `docker compose` from (that file is git-ignored). Either works:

    docker compose -f docker-compose.yml -f deploy/show/docker-compose.show.yml up -d --no-deps --force-recreate viewer

Scheduled tasks keep the arguments they were registered with, so an already-installed commander keeps its old
`-Base`, `-Node` and `-Engine` values until you rerun `install-task.ps1`. Running containers keep their old
environment until they are recreated.

## Mac Mini

    TS_IP=<mac-tailscale-ip> LAP_IP=<laptop-tailscale-ip> DESK_IP=<desktop-tailscale-ip> bash show-on.sh

Overmind background training: add `OVERMIND_FEED` to the `EnvironmentVariables` of its launchd plist only if you want
it to watch the live arena.

## Notes
- Docker Compose reads `SHOW_ENGINE_URL` from the shell that runs it (or a `.env` file next to the compose file). Set it in that shell before `docker compose ... up`.
- On the Mac, keep `TS_IP`, `LAP_IP` and `DESK_IP` in a private env file outside the repo and source it first, for example: `source ~/overmind/show/show-local.env && ./show-on.sh`.
