#!/usr/bin/env bash
# Build every bust in tools/models/heads/, its variants and extras, check the shipped ones, draw the contact sheet.
#
#   tools/models/busts_all.sh [--out DIR] [--only id,id] [--no-variants] [--install]
#
#   --out DIR      where everything is written (default: a new folder under ${TMPDIR:-/tmp}; never the tracked path)
#   --only a,b     just these heads
#   --no-variants  skip the variants in the head files (they only go on the contact sheet)
#   --install      afterwards copy each head's <id>.glb, <id>_far.glb, <id>_bobble.glb, <id>_face.png and the tracked
#                  sidecar <id>.json into public/models/world, and register any private file not yet listed with
#                  `node scripts/assets.mjs add ... --pack meshy-busts` (writes private-assets.json, the generated
#                  .gitignore block and ASSETS.md, and copies the files into the private store). Variants are never installed.
#
# Exit status: non-zero if a build fails or a rebuilt shipped bust (chuck, hakeem) no longer matches private-assets.json
# (sha256, or failing that the same triangle and point counts and a box within 1 mm).
# After --install: raise bust.v in shared/piles.js (and the ?v= in the client) for every head whose glb.rev changed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
OUT=""; ONLY=""; VARIANTS="--variants"; INSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --only) ONLY="$2"; shift 2 ;;
    --no-variants) VARIANTS=""; shift ;;
    --install) INSTALL=1; shift ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ -n "$OUT" ] || OUT="$(mktemp -d "${TMPDIR:-/tmp}/busts.XXXXXX")"
case "$(cd "$(dirname "$OUT")" 2>/dev/null && pwd)/$(basename "$OUT")" in
  "$ROOT/public"*) echo "--out must not be inside public/ (use --install to copy there)" >&2; exit 2 ;;
esac
mkdir -p "$OUT"
SEL=(--all); [ -n "$ONLY" ] && SEL=(--only "$ONLY")
echo "busts -> $OUT ($("$BLENDER" --version 2>/dev/null | head -1))"
"$BLENDER" -b --factory-startup --python-exit-code 1 -P "$ROOT/tools/models/busts.py" -- "${SEL[@]}" $VARIANTS --out "$OUT" > "$OUT/build.log" 2>&1 || {
  status=$?; grep -E '^\[busts|Error|Traceback|line [0-9]+' "$OUT/build.log" | tail -25; echo "build failed ($status); full log $OUT/build.log" >&2; exit $status; }
grep -E '^\[busts.*(check:|far:|bobble:|neck, turn|done:)' "$OUT/build.log"
"$BLENDER" -b --factory-startup --python-exit-code 1 -P "$ROOT/tools/models/contact.py" -- --in "$OUT" > "$OUT/contact.log" 2>&1 || {
  tail -20 "$OUT/contact.log"; echo "contact sheet failed; log $OUT/contact.log" >&2; exit 1; }
grep -E '^\[contact\].*(rows|approval pages)' "$OUT/contact.log"
if [ "$INSTALL" = 1 ]; then
  cd "$ROOT"
  NEW=()
  for side in "$OUT"/*.json; do
    id="$(basename "$side" .json)"; case "$id" in *~*) continue ;; esac
    [ -f "$OUT/$id.glb" ] || continue
    for f in "$id.glb" "${id}_far.glb" "${id}_bobble.glb" "${id}_face.png" "$id.json"; do
      cp "$OUT/$f" "public/models/world/$f"
      case "$f" in *.json) ;; *) grep -q "\"public/models/world/$f\"" private-assets.json || NEW+=("public/models/world/$f") ;; esac
    done
    echo "installed $id (rev $(node -e "process.stdout.write(require('$OUT/$id.json').glb.rev)"))"
  done
  if [ ${#NEW[@]} -gt 0 ]; then
    node scripts/assets.mjs add "${NEW[@]}" --pack meshy-busts
  fi
  # files already listed whose bytes changed
  node scripts/assets.mjs check || echo "assets check reports changed private files: run node scripts/assets.mjs update <paths> for rebuilt heads" >&2
  echo "now raise bust.v in shared/piles.js for every head whose glb.rev changed"
fi
echo "contact sheets: $OUT/contact-1.png, contact-2.png (photo beside the bust, for approval) and $OUT/contact.png (every view, variants, far, bobble, face)"
