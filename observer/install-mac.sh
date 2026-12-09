#!/bin/bash
# OVERMIND installer for the Mac Mini (user space only: no sudo, no Homebrew, no inbound ports).
#  - Node 22 (official nodejs.org build, SHA-256 verified) into ~/overmind/runtime
#  - this public repo (read-only clone) into ~/overmind/repo
#  - a launchd LaunchAgent (com.botforge.overmind): starts at login/boot, restarts if it dies, low priority
# Re-run any time to update (git pull + restart).
set -euo pipefail
OM="$HOME/overmind"; RT="$OM/runtime"; REPO="$OM/repo"; LABEL=com.botforge.overmind
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
WORKERS="${OVERMIND_WORKERS:-5}"
MODEL="${OVERMIND_MODEL:-qwen3:8b}"
mkdir -p "$OM/logs" "$RT" "$HOME/Library/LaunchAgents"
if [ ! -x "$RT/node/bin/node" ]; then
  cd "$RT"
  curl -fsSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
  TGZ=$(grep -o 'node-v22[.0-9]*-darwin-arm64.tar.gz' SHASUMS256.txt | head -1)
  curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$TGZ"
  grep " $TGZ\$" SHASUMS256.txt | shasum -a 256 -c -
  tar xzf "$TGZ" && rm -rf node && mv "${TGZ%.tar.gz}" node && rm -f "$TGZ"
fi
NODE="$RT/node/bin/node"; echo "node $($NODE -v)"
if [ -d "$REPO/.git" ]; then git -C "$REPO" pull --ff-only -q; else git clone -q --depth 50 https://github.com/goddrivenbullet/cyber-war-world.git "$REPO"; fi
echo "repo at $(git -C "$REPO" rev-parse --short HEAD)"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>--max-old-space-size=768</string><string>$REPO/observer/daemon.js</string></array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key><dict>
    <key>OVERMIND_HOME</key><string>$OM</string>
    <key>OVERMIND_WORKERS</key><string>$WORKERS</string>
    <key>OVERMIND_MODEL</key><string>$MODEL</string>
    <key>OLLAMA_URL</key><string>http://127.0.0.1:11434</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>Nice</key><integer>15</integer>
  <key>LowPriorityIO</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>$OM/logs/overmind.log</string>
  <key>StandardErrorPath</key><string>$OM/logs/overmind.err</string>
</dict></plist>
EOF
plutil -lint "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
sleep 1
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL"
sleep 3; launchctl print "gui/$(id -u)/$LABEL" | grep -E 'state|pid' | head -3
echo "OVERMIND installed. Status: cat ~/overmind/summary.md"
