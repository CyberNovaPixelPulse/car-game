#!/bin/sh
# Rebuild public/art/hill192/cover.glb (about 15 s). Uses Blender when BLENDER
# points at an install, otherwise a Python with the bpy wheel (PYTHON, default python3).
# Pass --render DIR to also render review stills.
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$ROOT/tools/blender/build_hill192_cover.py"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT
# Capture the log first: a pipe into grep would hide the build's exit status.
if [ -n "$BLENDER" ]; then
  "$BLENDER" --background --factory-startup --python-exit-code 1 --python "$SCRIPT" -- "$@" >"$LOG" 2>&1 || status=$?
else
  "${PYTHON:-python3}" "$SCRIPT" -- "$@" >"$LOG" 2>&1 || status=$?
fi
if [ -n "$status" ]; then
  cat "$LOG" >&2
  exit "$status"
fi
grep '^\[cover\]' "$LOG"
