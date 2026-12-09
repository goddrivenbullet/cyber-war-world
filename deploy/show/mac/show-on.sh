#!/bin/bash
# Mac Mini side of the live "Windows vs macOS vs Desktop" king-of-the-hill show. Run:  bash show-on.sh [path/to/show-cw.tgz]
# - hosts the engine as a launchd agent (com.botforge.cwshow), bound to the Mac's Tailscale address only
# - ALLOW_IPS = laptop + desktop (both are commanders) + this Mac. The desktop's viewer container shares the desktop's IP, but the viewer only forwards read-only paths.
# - KOTH: Windows (laptop) vs macOS (this Mac, Overmind in-engine), the winner plays Desktop, best of 3 per round, loops forever
# - pauses Overmind background training (com.botforge.overmind: disabled + stopped; show-off.sh restores it)
set -eu
OM=$HOME/overmind; S=$OM/show; NODE=$OM/runtime/node/bin/node; UIDN=$(id -u)
LABEL=com.botforge.cwshow; PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
# Tailscale addresses come from the environment only (see deploy/show/ENV-VARS.md); no machine addresses are kept in the repo.
if [ -z "${TS_IP:-}" ] || [ -z "${LAP_IP:-}" ] || [ -z "${DESK_IP:-}" ]; then
  echo "show-on.sh: set TS_IP (this Mac, <mac-tailscale-ip>), LAP_IP (laptop, <laptop-tailscale-ip>) and DESK_IP (desktop, <desktop-tailscale-ip>) and rerun; nothing was changed." >&2
  exit 1
fi
WORKERS=${WORKERS:-9}; OM_LLM=${OVERMIND_LLM:-0}; TURN_MS=${TURN_DELAY_MS:-1800}
TGZ=${1:-$OM/show-cw.tgz}
# Show upgrades (docs-dev/UPGRADE-ROLLOUT.md): growing curved field, fortifications, historical scenarios. Override per run, e.g.
#   MAP_GROWTH=0 bash show-on.sh   (flat 50x50 field again)      FORTIFY=0 bash show-on.sh   (no structures)
#   SCENARIO_ROTATION=all SCENARIO_EVERY=3 bash show-on.sh   (every third KOTH round is a historical battle)
GROWTH=${MAP_GROWTH:-1}; GROWTH_BY=${MAP_GROWTH_BY:-show}; STAGE=${MAP_STAGE:-}; FORT=${FORTIFY:-1}; SC_ROT=${SCENARIO_ROTATION:-}; SC_EVERY=${SCENARIO_EVERY:-1}
# Commander token (optional): if $S/commander.token exists, the engine requires it for commander rights (see docs-dev/SHOW-COMMANDER-TOKEN.md). Never printed.
TOKXML=""; if [ -s $S/commander.token ]; then TOKXML="<key>COMMANDER_TOKEN</key><string>$(tr -d '\r\n' < $S/commander.token)</string>"; fi
mkdir -p $S/data $S/logs; rm -rf $S/cw; mkdir -p $S/cw; tar xzf "$TGZ" -C $S/cw
[ -f $S/champion.json ] && [ "${FRESH_CHAMPION:-0}" != 1 ] || cp $OM/champion.json $S/champion.json
cat > $PLIST <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-i</string><string>$NODE</string><string>engine/server.js</string></array>
  <key>WorkingDirectory</key><string>$S/cw</string>
  <key>EnvironmentVariables</key><dict>
    <key>HOST</key><string>$TS_IP</string><key>PORT</key><string>8080</string>
    <key>ALLOW_IPS</key><string>$LAP_IP,$DESK_IP,$TS_IP</string><key>SPECTATOR_IPS</key><string>${SPEC_IPS:-}</string>$TOKXML
    <key>MAP_KIND</key><string>warfront</string><key>MAP_SIZE</key><string>50</string><key>SEED</key><string>5000</string>
    <key>MAP_GROWTH</key><string>$GROWTH</string><key>MAP_GROWTH_BY</key><string>$GROWTH_BY</string><key>MAP_STAGE</key><string>$STAGE</string><key>FORTIFY</key><string>$FORT</string>
    <key>SCENARIO_ROTATION</key><string>$SC_ROT</string><key>SCENARIO_EVERY</key><string>$SC_EVERY</string>
    <key>BUILD_MS</key><string>30000</string><key>BUILD_DELAY_MS</key><string>700</string><key>TURN_DELAY_MS</key><string>$TURN_MS</string>
    <key>BUDGET_PCT</key><string>0.8</string><key>SEARCH_WORKERS</key><string>$WORKERS</string><key>SEARCH_MAX_WIDTH</key><string>${MAX_WIDTH:-8}</string><key>SEARCH_REPLIES</key><string>${REPLIES:-1}</string>
    <key>LOOP</key><string>1</string><key>LOOP_PAUSE_MS</key><string>20000</string><key>UNIT_CAP</key><string>150</string><key>TURN_CEILING</key><string>400</string>
    <key>USE_MEMORY</key><string>0</string><key>DATA_DIR</key><string>$S/data</string><key>MEMORY_DIR</key><string>$S/data/memory</string>
    <key>KOTH</key><string>Windows,macOS,Desktop</string><key>KOTH_LOCAL</key><string>macOS</string><key>KOTH_WINS</key><string>2</string><key>KOTH_MAX_GAMES</key><string>5</string><key>JOIN_TIMEOUT_MS</key><string>90000</string><key>OVERMIND_GENOME</key><string>$S/champion.json</string>
    <key>OVERMIND_LLM</key><string>$OM_LLM</string><key>OVERMIND_MODEL</key><string>qwen3:8b</string><key>OVERMIND_OLLAMA_URL</key><string>http://127.0.0.1:11434</string><key>LLM_THINK</key><string>0</string>
  </dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$S/logs/engine.log</string><key>StandardErrorPath</key><string>$S/logs/engine.err</string>
</dict></plist>
EOF
echo "pausing Overmind training (disable + stop; plist untouched)"
launchctl disable gui/$UIDN/com.botforge.overmind
launchctl bootout gui/$UIDN/com.botforge.overmind 2>/dev/null || true
launchctl bootout gui/$UIDN/$LABEL 2>/dev/null || true
launchctl enable gui/$UIDN/$LABEL
launchctl bootstrap gui/$UIDN $PLIST
sleep 4; launchctl list | grep -E 'botforge' || true
echo "upgrades: MAP_GROWTH=$GROWTH (by $GROWTH_BY${STAGE:+, stage $STAGE}) FORTIFY=$FORT SCENARIO_ROTATION=${SC_ROT:-off} SCENARIO_EVERY=$SC_EVERY"
curl -s -m 4 http://$TS_IP:8080/api/health | head -c 200; echo
