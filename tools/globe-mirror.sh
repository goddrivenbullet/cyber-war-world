#!/usr/bin/env bash
# Mirror-match batches for every MAP_GROWTH stage (tools/mirror.js with STAGE=n), sharded over CPU cores.
# usage: tools/globe-mirror.sh [games=105] [shards=6] [stages="1 2 3 4 5"]
cd "$(dirname "$0")/.."
GAMES=$1; SHARDS=$2; STAGES=$3
GAMES=$(( GAMES > 0 ? GAMES : 105 )) 2>/dev/null || GAMES=105
SHARDS=$(( SHARDS > 0 ? SHARDS : 6 )) 2>/dev/null || SHARDS=6
STAGES=$(echo "$STAGES" | tr -cd '0-9 '); [ -n "$STAGES" ] || STAGES="1 2 3 4 5"
OUT=results/globe; mkdir -p $OUT
for s in $STAGES; do
  for k in $(seq 0 $((SHARDS-1))); do
    STAGE=$s nice -n 10 node tools/mirror.js $GAMES 50 1 $k/$SHARDS > $OUT/stage$s-shard$k.json 2> $OUT/stage$s-shard$k.err &
  done
  wait
  echo "stage $s done $(date)"
done
