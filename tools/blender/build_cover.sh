#!/bin/sh
# Rebuild public/art/hill192/cover.glb (about 15 s). Uses Blender when BLENDER
# points at an install, otherwise a Python with the bpy wheel (PYTHON, default python3).
# Pass --render DIR to also render review stills.
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$ROOT/tools/blender/build_hill192_cover.py"
if [ -n "$BLENDER" ]; then
  "$BLENDER" --background --factory-startup --python "$SCRIPT" -- "$@" | grep '^\[cover\]'
else
  "${PYTHON:-python3}" "$SCRIPT" -- "$@" | grep '^\[cover\]'
fi
