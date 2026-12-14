#!/bin/sh
# Rebuild the Normandy map art (about 12 minutes of baking). Override BLENDER to point at another install.
set -e
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
sh "$ROOT/tools/blender/fetch_sources.sh"
python3 "$ROOT/tools/blender/fetch_map_sources.py"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT
# Capture the log first: a pipe into grep would hide the bake's exit status.
"$BLENDER" --background --factory-startup --python-exit-code 1 --python "$ROOT/tools/blender/build_map.py" -- \
  --stage final --out "$ROOT/public/art/map" >"$LOG" 2>&1 || status=$?
if [ -n "$status" ]; then
  cat "$LOG" >&2
  exit "$status"
fi
grep '^\[map\]' "$LOG"
