"""Render review stills straight from the parametric build, without the bake:
the bake's own Cycles materials are evaluated live, so geometry can be
iterated in a minute instead of a full atlas bake.

python3 tools/blender/preview_model.py -- --kind sherman --out /tmp/review \\
    [--samples 16] [--res 960x540] [--views front34,side] [--elevate 20] [--traverse 30]
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402

import build_tank as B  # noqa: E402
import common as C  # noqa: E402
import render_preview as R  # noqa: E402


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    args = dict(zip(argv[::2], argv[1::2]))
    kind = args.get("--kind", "sherman")
    out = os.path.abspath(args.get("--out", f"/tmp/review-{kind}"))
    os.makedirs(out, exist_ok=True)
    C.reset_scene()
    k = C.Kit(B.materials(kind))
    spec = B.BUILDERS[kind](k)
    root, _ = B.assemble(kind, spec, k)
    print("[tank-art] " + str(dict(kind=kind, track_links=root["track_links"], track_length=root["track_length"])))
    tris = 0
    for ob in root.children_recursive:
        if ob.type == "MESH":
            n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
            tris += n if not ob.name.startswith("wheel_") else 0
            print(f"[tank-art]   {ob.name}: {n} tris")
    print(f"[tank-art] static tris {tris}")
    bpy.data.objects["turret"].rotation_euler[2] = math.radians(-float(args.get("--traverse", 0)))
    bpy.data.objects["elevation"].rotation_euler[0] = math.radians(float(args.get("--elevate", 0)))
    bpy.context.view_layer.update()
    R.lay_tracks(root, spec["link"])
    cam = R.stage(int(args.get("--samples", 16)), args.get("--res", "960x540"))
    if args.get("--views", "") != "none":
        R.shoot(cam, out, args.get("--views"))
    if "--gunner" in args:
        # the game's gunner camera (web/tank-battle-view.ts GUNNER_CAMERA): rides on the gun
        # about the trunnions; vertical FOV 65 deg
        fwd, up = (float(v) for v in args["--gunner"].split(","))
        ty, tz = spec["trunnion"]
        pitch = math.radians(float(args.get("--elevate", 0)))
        y = ty + fwd * math.cos(pitch) - up * math.sin(pitch)
        z = tz + fwd * math.sin(pitch) + up * math.cos(pitch)
        cam.location = (0, y, z)
        cam.rotation_euler = (math.pi / 2 + pitch, 0, 0)
        cam.data.sensor_fit = "VERTICAL"
        cam.data.angle = math.radians(65)
        scene = bpy.context.scene
        scene.render.filepath = os.path.join(out, f"gunner_{args.get('--elevate', '0')}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[tank-art] rendered {scene.render.filepath}")


if __name__ == "__main__":
    main()
