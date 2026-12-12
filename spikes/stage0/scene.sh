#!/usr/bin/env bash
# Stage-0 rendering scene: the production packs + spikes/stage0/spike.js in a fresh flat world on BDS 1.26.70.3,
# for the retail game in the emulator (skill bedrock-addon-pipeline §15; hold /tmp/bedrock-locks/emulator-5570).
#   spikes/stage0/scene.sh start [Mac-LAN-IPv4]       the game joins its saved server entry <Mac LAN IP>:19155
#   spikes/stage0/scene.sh op '{"op":"players"}'      a spike op (spike.js) → prints its VCAMS_SPIKE reply
#   spikes/stage0/scene.sh console '<command>'  |  events [n]  |  stop
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
scene="$root/tools/client-emu/scene.sh"
container=vcams-x-render
case "${1:-}" in
  start)
    shift
    bp="$root/tests/e2e/.build/spike_scene_bp"
    rm -rf "$bp"
    mkdir -p "$(dirname "$bp")"
    cp -R "$root/src/behavior_pack" "$bp"
    cp "$here/spike.js" "$bp/scripts/spike.js"
    printf 'import "./main.js";\nimport "./spike.js";\n' > "$bp/scripts/spike_entry.js"
    python3 - "$bp/manifest.json" <<'PY'
import json, sys
path = sys.argv[1]
m = json.load(open(path))
for module in m["modules"]:
    if module["type"] == "script":
        module["entry"] = "scripts/spike_entry.js"
m["header"]["name"] += " (stage-0 spike)"
json.dump(m, open(path, "w"), indent=4)
PY
    SCENE_BP_DIR="$bp" CLIENT_BDS_VERSION="${CLIENT_BDS_VERSION:-1.26.70.3}" exec "$scene" start "$@" ;;
  op)
    shift
    id=$(( RANDOM * 1000 + RANDOM ))
    req=$(python3 -c 'import json,sys; o=json.loads(sys.argv[2]); o["id"]=int(sys.argv[1]); print(json.dumps(o))' "$id" "$1")
    "$scene" console "scriptevent vcams_spike:op $req"
    for ((i = 0; i < 40; i++)); do
      line=$(docker logs "$container" 2>&1 | grep -F "VCAMS_SPIKE {\"id\":$id" | tail -n 1 || true)
      [[ -n "$line" ]] && { echo "${line#*VCAMS_SPIKE }"; exit 0; }
      sleep 0.25
    done
    echo "no reply to $req" >&2; exit 1 ;;
  events)
    docker logs "$container" 2>&1 | grep -E "VCAMS_SPIKE_(BUTTON|PERM|EXIT|SPAWN)" | tail -n "${2:-20}" ;;
  *) exec "$scene" "$@" ;;
esac
