#!/usr/bin/env bash
# Stage-0 spike on the headless BDS with real-client bots (docs/DESIGN.md "Stage 0"): cheats OFF, players are Members.
#   BDS_VERSION=1.26.66.1 spikes/stage0/run.sh        (bots: BDS 1.26.13.x or 1.26.66.x; SPIKE_RADIUS=<chunks>, default 6)
#   SPIKE_BOTS=spike_bots2.mjs spikes/stage0/run.sh   (round 2: rejoin, entities at a far camera, ticking-area limits)
# Needs the E2E world of that version (tests/e2e/run.sh creates it) and the E2E lock /tmp/bedrock-locks/vcams-e2e.
# Builds the E2E test pack + spikes/stage0/spike.js, restarts the E2E server with cheats off, runs spike_bots.mjs.
# Findings: tests/e2e/.build/spike-<version>-<script>.jsonl (SPIKE lines) and -server.log (the VCAMS_SPIKE_* events).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/../../tests/e2e" && pwd)"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
case "$BDS_VERSION" in
  1.26.6*) export BOT_PROTOCOL=1.26.60;;
  1.26.1*) export BOT_PROTOCOL=1.26.10;;
  *) echo "no bot protocol known for BDS $BDS_VERSION (bedrock-protocol 3.61.0: 1.26.13.x, 1.26.66.x)" >&2; exit 2;;
esac
cd "$e2e"
DATA=".data-$BDS_VERSION"
[[ -f "$DATA/worlds/vcams-e2e/level.dat" ]] || { echo "no E2E world for $BDS_VERSION: run BDS_VERSION=$BDS_VERSION tests/e2e/run.sh first" >&2; exit 2; }
python3 build_test_pack.py >/dev/null
cp "$here/spike.js" .build/vcams_bp/scripts/spike.js
printf 'import "./main.js";\nimport "./e2e_tests.js";\nimport "./spike.js";\n' > .build/vcams_bp/scripts/e2e_entry.js
if grep -q '^transport=' "$DATA/server.properties"; then sed -i '' 's/^transport=.*/transport=raknet/' "$DATA/server.properties"; fi
export ALLOW_CHEATS=false DEFAULT_PLAYER_PERMISSION_LEVEL=member
docker compose up -d >/dev/null
start=$(( $(docker logs vcams-bds 2>&1 | wc -l) + 1 ))
docker compose restart >/dev/null
for ((i = 0; i < 300; i += 2)); do
  docker logs vcams-bds 2>&1 | tail -n +"$start" | grep -q "VCAMS_SPIKE_LOADED" && break
  sleep 2
done
docker logs vcams-bds 2>&1 | tail -n +"$start" | grep -q "VCAMS_SPIKE_LOADED" || { echo "the spike module did not load" >&2; docker logs vcams-bds 2>&1 | tail -n 30 >&2; exit 1; }
docker logs vcams-bds 2>&1 | tail -n +"$start" | grep -E "\[(ERROR)\]|\]\[error\]|-error" | grep -v VCAMS_ || true
mkdir -p .build
node "$here/${SPIKE_BOTS:-spike_bots.mjs}" | tee ".build/spike-$BDS_VERSION-${SPIKE_BOTS:-spike_bots.mjs}.jsonl"
docker logs vcams-bds 2>&1 | tail -n +"$start" | grep -E "VCAMS_SPIKE_(BUTTON|PERM|EXIT|SPAWN)" > ".build/spike-$BDS_VERSION-${SPIKE_BOTS:-spike_bots.mjs}-server.log" || true
docker compose stop >/dev/null
echo "findings: tests/e2e/.build/spike-$BDS_VERSION-${SPIKE_BOTS:-spike_bots.mjs}.jsonl (+ -server.log)"
