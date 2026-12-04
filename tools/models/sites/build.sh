#!/bin/sh
# Build all K4 art headless: vote props into <out>/events, landmarks and site kit into <out>/sites, then check them.
#   tools/models/sites/build.sh [out-root] [previews-dir|none]
# Defaults: out-root = public/models (the tracked files), previews = previews/ (git-ignored).
# Test builds should pass a scratch out-root, e.g. tools/models/sites/build.sh /tmp/k4 none
set -e
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
OUT=${1:-$ROOT/public/models}
PRE=${2:-$ROOT/previews}
BLENDER=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}
mkdir -p "$OUT/events" "$OUT/sites"
run() { "$BLENDER" -b --factory-startup -P "$1" -- --out "$2" --previews "$PRE" 2>&1 | grep -E '^BUILT|Error|Traceback' || true; }
run "$ROOT/tools/models/vote_props.py" "$OUT/events"
run "$ROOT/tools/models/sites/landmarks.py" "$OUT/sites"
run "$ROOT/tools/models/sites/kit.py" "$OUT/sites"
python3 "$ROOT/tools/models/sites/check.py" --dir "$OUT"
