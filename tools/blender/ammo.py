"""Ammunition for the loader's rack and hands and for shells in flight.

US 75 mm rounds for the gun M3 (TM 9-1904, colour code of 1942-44):
  case M18 (75 x 350R): 350 mm long, 84.6 mm over the body at the base,
  91 mm over the rim, a little taper to the mouth; brass.
  M61 APC-T: black projectile with copper driving band, AP cap and a thin
  ballistic windshield; the complete round is about 670 mm long.
  M48 HE with the M48A2 point-detonating fuze: olive drab, yellow markings,
  steel fuze; about 740 mm complete.
  M64 WP smoke: the M48's shape, grey with a yellow band.
German 7.5 cm and 8.8 cm Pzgr.39 (APCBC-HE-T) are only seen flying at the crew.

Coordinates: metres, the round's axis along +Y (the nose), so the glTF has the
nose at -Z like the game's rounds. Complete rounds and the spent case put the
case base at y = -0.30 (the loader's right fist rams the base); flying
projectiles have their base at y = 0.

python3 tools/blender/ammo.py -- [--out public/art/ammo/shells.glb] [--preview out.png]
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402  (first: the bpy wheel only exposes bmesh after it)
import bmesh  # noqa: E402,F401

import common as C  # noqa: E402

PI = math.pi
AXIS = (-PI / 2, 0, 0)  # lathe axis Z -> +Y
BASE = -0.30  # case base of a complete round
MOUTH = BASE + 0.35
R_RIM, R_BODY, R_MOUTH = 0.0455, 0.0423, 0.0392
R_SHELL, R_BAND = 0.0375, 0.0389


def material(name, colour, metal=0.0, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*colour, 1.0)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    return m


def materials():
    return {
        "brass": material("brass", (0.62, 0.42, 0.17), 1.0, 0.3),
        "brass_fired": material("brass_fired", (0.5, 0.33, 0.13), 1.0, 0.42),
        "soot": material("soot", (0.06, 0.05, 0.04), 0.3, 0.8),
        "primer": material("primer", (0.55, 0.36, 0.2), 1.0, 0.35),
        "copper": material("copper", (0.6, 0.26, 0.12), 1.0, 0.33),
        "black": material("black_paint", (0.028, 0.029, 0.028), 0.0, 0.42),
        "olive": material("olive_drab", (0.13, 0.135, 0.06), 0.0, 0.55),
        "grey": material("smoke_grey", (0.26, 0.27, 0.26), 0.0, 0.5),
        "fuze": material("fuze_steel", (0.42, 0.42, 0.39), 0.9, 0.35),
        "white": material("stencil_white", (0.8, 0.8, 0.76), 0.0, 0.6),
        "yellow": material("stencil_yellow", (0.75, 0.52, 0.05), 0.0, 0.55),
        "red": material("band_red", (0.45, 0.04, 0.03), 0.0, 0.5),
        "tracer": material("tracer_cavity", (0.05, 0.02, 0.015), 0.0, 0.9),
    }


def lathe(k, g, prof, mat, dy=0.0, segs=40, smooth=40):
    k.lathe(g, [(r, y + dy) for r, y in prof], segs, rot=AXIS, mat=mat, smooth=smooth)


def stencil(k, g, text, r, y, mat, size=0.011, angle=0.0):
    """Lettering running along the body, as stencilled on the projectiles."""
    nx, nz = math.sin(angle), math.cos(angle)  # +Z here faces the camera in the rack and the hands
    k.decal(g, text, size, (nx * (r + 0.0006), y, nz * (r + 0.0006)), (nx, 0, nz), mat, up=(-math.cos(angle), 0, math.sin(angle)))


# ---------------------------------------------------------------- the case


def case(k, g, fired=False):
    brass = "brass_fired" if fired else "brass"
    outer = [(0.0, BASE), (R_RIM - 0.0015, BASE), (R_RIM, BASE + 0.0015), (R_RIM, BASE + 0.0045), (R_RIM - 0.0015, BASE + 0.006),
             (0.0395, BASE + 0.0075), (0.0395, BASE + 0.0125), (R_BODY, BASE + 0.016), (R_BODY - 0.0006, BASE + 0.12),
             (R_MOUTH + 0.0004, MOUTH - 0.012), (R_MOUTH, MOUTH - 0.002), (R_MOUTH - 0.0012, MOUTH)]
    if not fired:
        lathe(k, g, outer, brass, segs=48)
    else:
        # open mouth: wall thickness down to the sooty inside of the case
        inner = [(R_MOUTH - 0.0022, MOUTH), (R_MOUTH - 0.0026, MOUTH - 0.02), (R_BODY - 0.004, BASE + 0.03), (0.0, BASE + 0.022)]
        lathe(k, g, outer + inner, brass, segs=48)
        lathe(k, g, [(R_MOUTH - 0.0027, MOUTH - 0.021), (R_BODY - 0.0045, BASE + 0.031), (0.0, BASE + 0.023)], "soot", segs=40)
        # powder smut on the last few centimetres of the outside
        lathe(k, g, [(R_MOUTH + 0.0003, MOUTH - 0.03), (R_MOUTH + 0.0002, MOUTH - 0.0015)], "soot", segs=48)
    # percussion primer, struck if fired
    k.cyl(g, 0.0095, 0.002, (0, BASE - 0.0006, 0), rot=(PI / 2, 0, 0), mat="primer", segs=24, bevel=0)
    if fired:
        k.cyl(g, 0.0025, 0.0012, (0, BASE - 0.0014, 0), rot=(PI / 2, 0, 0), mat="soot", segs=10, bevel=0)


# ---------------------------------------------------------------- projectiles (base at y = 0)


def band(k, g, r=R_BAND, y0=0.072, w=0.02):
    lathe(k, g, [(R_SHELL - 0.0004, y0 - 0.001), (r, y0 + 0.002), (r, y0 + w - 0.002), (R_SHELL - 0.0004, y0 + w + 0.001)], "copper", segs=48)


def m61(k, g, dy=0.0, marks=True):
    """75 mm APC-T M61: steel shot, hardened AP cap, sheet-steel windshield, tracer."""
    lathe(k, g, [(0.0, 0.0), (R_SHELL - 0.0015, 0.0), (R_SHELL, 0.003), (R_SHELL, 0.07)], "black", dy)
    band(k, g, y0=0.072 + dy)
    lathe(k, g, [(R_SHELL, 0.095), (R_SHELL, 0.19), (R_SHELL - 0.0006, 0.196), (0.0345, 0.224), (0.0298, 0.243),
                 (0.0284, 0.247), (0.0262, 0.276), (0.0222, 0.304), (0.0168, 0.333), (0.0106, 0.358), (0.0052, 0.376),
                 (0.0018, 0.386), (0.0, 0.388)], "black", dy)
    lathe(k, g, [(0.0289, 0.2455), (0.0293, 0.2485)], "fuze", dy, smooth=20)  # crimp of the windshield
    for i, txt in enumerate(("75 MM", "APC M61") if marks else ()):
        stencil(k, g, txt, R_SHELL, 0.13 + dy, "white", 0.0085, angle=(-0.32 + i * 0.64))
    k.cyl(g, 0.0125, 0.003, (0, dy - 0.0005, 0), rot=(PI / 2, 0, 0), mat="tracer", segs=16, bevel=0)


def m48(k, g, dy=0.0, paint="olive", ink="yellow", text=("75 MM", "HE M48"), smoke=False, marks=True):
    """75 mm HE M48 with the M48A2 superquick/delay fuze screwed into the ogive."""
    lathe(k, g, [(0.0, 0.0), (R_SHELL - 0.0015, 0.0), (R_SHELL, 0.003), (R_SHELL, 0.07)], paint, dy)
    band(k, g, y0=0.072 + dy)
    lathe(k, g, [(R_SHELL, 0.095), (R_SHELL, 0.16), (0.0372, 0.19), (0.0356, 0.222), (0.0326, 0.252), (0.0284, 0.28),
                 (0.0236, 0.303), (0.0226, 0.307)], paint, dy)
    lathe(k, g, [(0.0226, 0.307), (0.0232, 0.309), (0.0232, 0.321), (0.0212, 0.324), (0.0186, 0.355), (0.0152, 0.385),
                 (0.0116, 0.412), (0.0082, 0.432), (0.0058, 0.444), (0.0058, 0.449), (0.0, 0.45)], "fuze", dy, smooth=30)
    for y in (0.3115, 0.3165):  # knurled setting sleeve
        lathe(k, g, [(0.0234, y - 0.0012), (0.0237, y), (0.0234, y + 0.0012)], "fuze", dy, segs=40, smooth=20)
    if smoke:
        lathe(k, g, [(R_SHELL + 0.0003, 0.12), (R_SHELL + 0.0003, 0.135)], "yellow", dy, segs=48)
    for i, txt in enumerate(text if marks else ()):
        stencil(k, g, txt, R_SHELL, 0.135 + dy, ink, 0.0085, angle=(-0.32 + i * 0.64))
    k.cyl(g, 0.006, 0.003, (0, dy - 0.0005, 0), rot=(PI / 2, 0, 0), mat="tracer", segs=12, bevel=0)


def pzgr39(k, g, cal):
    """German Pzgr.39 APCBC-HE-T: black, copper bands, AP cap under a long ballistic cap."""
    s = cal / 0.075
    r = cal / 2
    lathe(k, g, [(0.0, 0.0), (r - 0.0015 * s, 0.0), (r, 0.003 * s), (r, 0.05 * s)], "black")
    for y0 in (0.052, 0.074):
        band(k, g, r=r + 0.0013 * s, y0=y0 * s, w=0.014 * s)
    lathe(k, g, [(r, 0.09 * s), (r, 0.2 * s), (r * 0.97, 0.215 * s), (r * 0.86, 0.24 * s), (r * 0.8, 0.25 * s), (r * 0.72, 0.29 * s),
                 (r * 0.56, 0.33 * s), (r * 0.36, 0.365 * s), (r * 0.16, 0.388 * s), (0.0, 0.396 * s)], "black")
    lathe(k, g, [(r * 1.002, 0.205 * s), (r * 1.002, 0.214 * s)], "red", segs=40, smooth=20)
    k.cyl(g, 0.012 * s, 0.003, (0, -0.0005, 0), rot=(PI / 2, 0, 0), mat="tracer", segs=16, bevel=0)


# ---------------------------------------------------------------- build


def build(k):
    root = C.empty("ammo")
    parts = []

    def finish(group, name, props=None):
        ob = k.realise(group, name, props)
        C.parent_keep(ob, root)
        parts.append(ob)
        return ob

    seat = MOUTH - 0.073  # projectile base sits in the case, its band just clear of the mouth
    case(k, "round_ap")
    m61(k, "round_ap", dy=seat)
    finish("round_ap", "round_ap", {"length": round(seat + 0.388 - BASE, 3)})
    case(k, "round_he")
    m48(k, "round_he", dy=seat)
    finish("round_he", "round_he", {"length": round(seat + 0.45 - BASE, 3)})
    case(k, "round_smoke")
    m48(k, "round_smoke", dy=seat, paint="grey", ink="yellow", text=("75 MM", "WP M64"), smoke=True)
    finish("round_smoke", "round_smoke", {"length": round(seat + 0.45 - BASE, 3)})
    case(k, "case_spent", fired=True)
    finish("case_spent", "case_spent", {"length": 0.35})
    m61(k, "shell_ap", marks=False)
    finish("shell_ap", "shell_ap", {"length": 0.388})
    m48(k, "shell_he", marks=False)
    finish("shell_he", "shell_he", {"length": 0.45})
    m48(k, "shell_smoke", paint="grey", smoke=True, marks=False)
    finish("shell_smoke", "shell_smoke", {"length": 0.45})
    pzgr39(k, "shell_pzgr75", 0.075)
    finish("shell_pzgr75", "shell_pzgr75", {"length": 0.396})
    pzgr39(k, "shell_pzgr88", 0.088)
    finish("shell_pzgr88", "shell_pzgr88", {"length": round(0.396 * 0.088 / 0.075, 3)})
    return root, parts


def preview(parts, out):
    """Lay the pieces side by side on a grey card and render them."""
    scene = bpy.context.scene
    names = ["round_ap", "round_he", "round_smoke", "case_spent", "shell_ap", "shell_he", "shell_pzgr75", "shell_pzgr88"]
    for i, name in enumerate(names):
        ob = bpy.data.objects[name]
        ob.parent = None
        ob.location = (-0.42 + i * 0.12, 0.0 if name.startswith(("round", "case")) else 0.25, 0.05)
        ob.rotation_euler = (0, 0, 0)
    bpy.ops.mesh.primitive_plane_add(size=4, location=(0, 0, 0.0))
    card = bpy.context.active_object
    card.data.materials.append(material("card", (0.18, 0.18, 0.17), 0.0, 0.7))
    # stand them up: axis +Y -> +Z, lying rounds read badly from above
    for name in names:
        ob = bpy.data.objects[name]
        ob.rotation_euler = (PI / 2, 0, 0)
        ob.location.z = 0.3 if name.startswith(("round", "case")) else 0.0
        ob.location.y = 0.0
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    cam.location = (0.0, -1.55, 0.42)
    cam.rotation_euler = (math.radians(84), 0, 0)
    cam.data.lens = 50
    scene.camera = cam
    for loc, energy, size in (((-1.2, -1.5, 1.6), 260, 1.2), ((1.4, -0.6, 0.8), 90, 1.5), ((0.0, 1.5, 1.2), 140, 0.8)):
        light = bpy.data.objects.new("l", bpy.data.lights.new("l", "AREA"))
        light.data.energy = energy
        light.data.size = size
        light.location = loc
        light.rotation_euler = (0, 0, 0)
        direction = -light.location.normalized()
        light.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(light)
    scene.world = bpy.data.worlds.new("w")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.32, 0.34, 0.36, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = dict(zip(argv[::2], argv[1::2]))
    out = os.path.abspath(args.get("--out", os.path.join(C.ROOT, "public", "art", "ammo", "shells.glb")))
    C.reset_scene()
    k = C.Kit(materials())
    root, parts = build(k)
    tris = {p.name: sum(len(f.vertices) - 2 for f in p.data.polygons) for p in parts}
    if "--preview" in args:
        preview(parts, os.path.abspath(args["--preview"]))
        return
    os.makedirs(os.path.dirname(out), exist_ok=True)
    C.export_glb(root, out)
    print("[tank-art] " + str(dict(out=out, bytes=os.path.getsize(out), tris=tris)))


if __name__ == "__main__":
    main()
