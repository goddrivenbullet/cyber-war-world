#!/bin/bash
# Stop the show on the Mac and put Overmind background training back exactly as it was.
set -u
OM=$HOME/overmind; UIDN=$(id -u); LABEL=com.botforge.cwshow
launchctl bootout gui/$UIDN/$LABEL 2>/dev/null || true
launchctl disable gui/$UIDN/$LABEL
launchctl enable gui/$UIDN/com.botforge.overmind
launchctl list | grep -q com.botforge.overmind || launchctl bootstrap gui/$UIDN $HOME/Library/LaunchAgents/com.botforge.overmind.plist
sleep 3; launchctl list | grep botforge; echo "listeners on :8080: $(lsof -nP -iTCP:8080 -sTCP:LISTEN | wc -l | tr -d ' ')"
