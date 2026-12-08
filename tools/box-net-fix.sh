#!/bin/sh
# Only needed on hosts that ALSO carry legacy iptables with "FORWARD DROP" (seen on this box):
# lets the stack's own bridges talk container-to-container. Scoped to cww-* bridges only.
for br in cww-warnet cww-spectate; do
  sudo iptables-legacy -C FORWARD -i $br -o $br -j ACCEPT 2>/dev/null || sudo iptables-legacy -I FORWARD -i $br -o $br -j ACCEPT
done
echo "legacy FORWARD accept rules present for cww-* bridges"
