"""Turret interior of the M4A4 for the loader's station, at true scale.

Layout follows the 75 mm turret, mirrored so the loader works on the right of
the gun as the game always had him: the breech ring of the 75 mm M3 (vertical
sliding block) sits on the turret axis, the M34A1 cradle and recoil cylinders
reach forward to the trunnions 0.78 m ahead, the coaxial Browning and its
ammunition box are on the loader's side, the gunner's handwheel, traverse
control and periscope on the far side behind the recoil guard. A ready rack of
75 mm rounds stands against the loader's wall; the walls and roof are the
cast turret's inside, white enamel as on US-built tanks, chipped and grimy.

Coordinates: Blender metres, +Y toward the muzzle, +Z up, floor of the turret
basket at z = 0, gun axis at z = 1.47 on x = 0, turret axis at y = 0.20 (the
breech face when in battery). The game's interior scene uses three.js axes,
which the glTF exporter gives it: game (x, y, z) = Blender (x, z, -y).

Nodes the game animates: `recoil` (slides back along game +Z when firing) with
its child `breech_block` (drops along game -Y to open), empties `rack_slot_N`
(extras: shell) where it stands the shared 75 mm rounds, `rack_take` (the round
the loader lifts), `floor_case_N` (spent brass on the floor) and `lamp`.

python3 tools/blender/interior.py -- [--out public/art/interior/sherman_turret.glb]
    [--preview out.png] [--tex 2048]
"""

import math
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402  (first: the bpy wheel only exposes bmesh after it)
import bmesh  # noqa: E402
from mathutils import Vector  # noqa: E402

import common as C  # noqa: E402
import sherman as SH  # noqa: E402

PI = math.pi
S = (-1, 1)
GUN_Z = 1.47
AXIS_Y = 0.20  # turret axis; breech face in battery
DROP = GUN_Z - SH.TRUNNION[1]  # ground height -> interior height
TRUNNION_Y = AXIS_Y + SH.TRUNNION[0]
RING_Z = SH.RING_Z + DROP  # turret ring plane, about 1.09
ROOF_IN = SH.ROOF_T + DROP - 0.025

# Worn white enamel: grimy from the floor up, streaked under every fitting.
LOOK = dict(base=(0.52, 0.5, 0.42, 1), camo=[], camo_edge=0.01, wear=0.72, dust=0.42, mud=0.48, zimmerit=False, streak=0.46)
OLIVE = dict(LOOK, base=(0.058, 0.062, 0.034, 1), wear=0.8)


def materials():
    mk = C.make_surface_material
    return {
        "enamel": mk("int_enamel", LOOK, "paint"),
        "cast": mk("int_cast", LOOK, "paint", cast=1.0),
        "olive": mk("int_olive", OLIVE, "paint"),
        "steel": mk("int_steel", LOOK, "steel"),
        "dark": mk("int_dark", LOOK, "dark"),
        "rubber": mk("int_rubber", LOOK, "rubber"),
        "canvas": mk("int_canvas", LOOK, "canvas"),
        "red": mk("int_red", dict(LOOK, base=(0.32, 0.02, 0.015, 1), wear=0.7), "paint"),
        "mark_white": mk("int_mark_white", dict(LOOK, base=(0.6, 0.6, 0.55, 1)), "paint"),
        "mark_black": mk("int_mark_black", dict(LOOK, base=(0.015, 0.015, 0.012, 1)), "paint"),
        "mark_red": mk("int_mark_red", dict(LOOK, base=(0.35, 0.02, 0.015, 1)), "paint"),
        "mark_yellow": mk("int_mark_yellow", dict(LOOK, base=(0.5, 0.36, 0.05, 1)), "paint"),
        "tread": tread_material(),
    }


def tread_material():
    """Basket floor: steel diamond tread plate, the raised bars in herringbone,
    rubbed bright on top by boots and black with oil and grit between."""
    mat = bpy.data.materials.new("int_tread")
    try:
        mat.use_nodes = True
    except AttributeError:
        pass
    N = C.Nodes(mat)
    out = N.new("ShaderNodeOutputMaterial")
    bsdf = N.new("ShaderNodeBsdfPrincipled")
    N.nt.links.new(N.out(bsdf, "BSDF"), N.sock(out, "Surface"))
    mat["bsdf"] = bsdf.name
    coord = N.out(N.new("ShaderNodeTexCoord"), "Object")
    xyz = N.new("ShaderNodeSeparateXYZ")
    N.feed(xyz, "Vector", coord)
    pitch = 0.032
    u = N.math("DIVIDE", N.out(xyz, "X"), pitch)
    v = N.math("DIVIDE", N.out(xyz, "Y"), pitch)
    # Alternate cells turn their bar the other way.
    parity = N.math("MODULO", N.math("ADD", N.math("FLOOR", u), N.math("FLOOR", v)), 2.0)
    fu = N.math("SUBTRACT", N.math("FRACT", u), 0.5)
    fv = N.math("SUBTRACT", N.math("FRACT", v), 0.5)
    k = 0.7071
    along_a = N.math("MULTIPLY", N.math("ADD", fu, fv), k)
    across_a = N.math("MULTIPLY", N.math("SUBTRACT", fu, fv), k)
    along = N.mixf(parity, along_a, across_a)
    across = N.mixf(parity, across_a, along_a)
    e = N.math("ADD", N.math("POWER", N.math("DIVIDE", along, 0.4), 2.0), N.math("POWER", N.math("DIVIDE", across, 0.11), 2.0))
    bar = N.math("SUBTRACT", 1.0, N.ramp(e, 0.75, 1.0))
    grime = N.noise(N.mapping(coord, (1, 1, 1)), 9.0, 4.0, 0.6)
    oil = N.ramp(grime, 0.45, 0.75)
    col = N.mix(bar, (0.035, 0.034, 0.03, 1), (0.2, 0.2, 0.19, 1))
    col = N.mix(N.math("MULTIPLY", oil, 0.7), col, (0.018, 0.016, 0.013, 1))
    N.feed(bsdf, "Base Color", col)
    N.feed(bsdf, "Metallic", N.mixf(bar, 0.4, 0.85))
    N.feed(bsdf, "Roughness", N.mixf(bar, 0.78, 0.42))
    bump = N.new("ShaderNodeBump")
    N.feed(bump, "Strength", 0.9)
    N.feed(bump, "Distance", 0.0025)
    N.feed(bump, "Height", N.math("ADD", bar, N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 260.0, 3.0, 0.5), 0.08)))
    N.feed(bsdf, "Normal", N.out(bump, "Normal"))
    target = N.new("ShaderNodeTexImage")
    target.name = "bake_target"
    return mat


def at_axis(r, deg, z):
    """Point at radius r from the turret axis; 0 deg = toward the loader's (+X) side, 90 = forward."""
    a = math.radians(deg)
    return (r * math.cos(a), AXIS_Y + r * math.sin(a), z)


def flip(bm):
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    return bm


# ---------------------------------------------------------------- the cast turret around the crew


def shell(k, g):
    """Inside of the casting: the exterior profile less the wall (thicker at the front)."""
    rings = []
    top = SH.ROOF_T - 0.025
    for z, hx, fr, rr in [r for r in SH.TURRET_RINGS if r[0] < top - 0.004] + [(top, *SH.ring_at(top))]:
        rings.append(C.superellipse(z + DROP, hx - 0.055, fr - 0.085, rr - 0.055, SH.TURRET_N, 96, cy=AXIS_Y + SH.TURRET_CY))
    bm = C.bm_loft(rings, cap_bottom=False, cap_top=True)
    k.add("walls", flip(bm), "cast", 0.0, smooth=60)
    # turret ring: race, bearing seal and the internal ring gear for the traverse pinion
    k.lathe(g, [(0.84, RING_Z - 0.07), (0.92, RING_Z - 0.07), (0.92, RING_Z + 0.01), (0.86, RING_Z + 0.03), (0.84, RING_Z + 0.03)], 96,
            loc=(0, AXIS_Y, 0), mat="steel", closed=True, smooth=40)
    k.lathe(g, [(0.80, RING_Z - 0.13), (0.845, RING_Z - 0.13), (0.845, RING_Z - 0.07), (0.80, RING_Z - 0.07)], 96,
            loc=(0, AXIS_Y, 0), mat="dark", closed=True, smooth=40)
    for i in range(72):
        a = 2 * PI * i / 72
        x, y, _ = at_axis(0.795, math.degrees(a), 0)
        k.box(g, (0.016, 0.022, 0.05), (x, y, RING_Z - 0.1), rot=(0, 0, a), mat="steel", bevel=0)
    # basket: floor plate, lower guard ring and posts up to the ring; the hull beyond is dark
    k.cyl("walls", 0.86, 0.02, (0, AXIS_Y, -0.01), mat="tread", segs=72, bevel=0.004)
    k.add("walls", flip(C.bm_lathe([(0.86, 0.0), (0.86, 0.42)], 72, (0, AXIS_Y, 0))), "enamel", 0.0)
    for i in range(14):
        a = 360 * i / 14 + 6
        x, y, _ = at_axis(0.865, a, 0)
        k.box(g, (0.05, 0.012, RING_Z - 0.55), (x, y, (RING_Z + 0.42) / 2 + 0.03), rot=(0, 0, math.radians(a + 90)), mat="steel", bevel=0.003)
    # hull sides and sponson racks dimly seen through the basket
    k.add("walls", flip(C.bm_lathe([(1.25, -0.2), (1.25, RING_Z - 0.12)], 48, (0, AXIS_Y, 0))), "enamel", 0.0)
    k.add("walls", flip(C.bm_lathe([(1.26, RING_Z - 0.12), (0.93, RING_Z - 0.12)], 48, (0, AXIS_Y, 0))), "enamel", 0.0)  # hull roof round the ring
    for deg in range(-60, 61, 12):
        for side in (0, 180):
            x, y, _ = at_axis(1.16, deg + side, 0)
            k.cyl(g, 0.045, 0.6, (x, y, 0.55), mat="olive", segs=12, bevel=0.003)


def roof_fittings(k, g):
    roof = ROOF_IN
    # loader's periscope (his side, toward the front) with its brow pad
    px, py = 0.42, AXIS_Y + 0.28
    k.box(g, (0.13, 0.22, 0.2), (px, py, roof - 0.1), bevel=0.012, mat="enamel")
    k.box(g, (0.1, 0.012, 0.06), (px, py - 0.112, roof - 0.13), mat="dark", bevel=0)
    k.box(g, (0.15, 0.06, 0.05), (px, py - 0.14, roof - 0.18), mat="rubber", bevel=0.02)
    k.strut(g, (px + 0.07, py + 0.05, roof - 0.18), (px + 0.07, py + 0.25, roof - 0.32), 0.012, mat="steel")
    # gunner's periscope over the far side, linked down to his telescope
    gx, gy = -0.46, AXIS_Y + 0.5
    k.box(g, (0.13, 0.2, 0.2), (gx, gy, roof - 0.1), bevel=0.012, mat="enamel")
    k.box(g, (0.15, 0.06, 0.05), (gx, gy - 0.13, roof - 0.18), mat="rubber", bevel=0.02)
    k.strut(g, (gx, gy, roof - 0.2), (gx + 0.12, gy + 0.18, GUN_Z + 0.05), 0.014, mat="steel")
    # commander's hatch over the far rear: ring, the two closed leaves, handles and locks
    hx, hy = -0.32, AXIS_Y - 0.3
    k.add(g, flip(C.bm_lathe([(0.29, roof - 0.07), (0.29, roof + 0.02)], 48, (hx, hy, 0))), "cast", 0.0)
    k.lathe(g, [(0.29, roof - 0.075), (0.33, roof - 0.075), (0.33, roof - 0.05), (0.29, roof - 0.05)], 48, loc=(hx, hy, 0), mat="steel", closed=True)
    for sy in S:
        k.box(g, (0.5, 0.25, 0.03), (hx, hy + sy * 0.13, roof + 0.0), mat="enamel", bevel=0.006)
        k.bar(g, (hx - 0.09, hy + sy * 0.12, roof - 0.045), (hx + 0.09, hy + sy * 0.12, roof - 0.045), 0.016, 0.016, mat="steel")
        for x in (hx - 0.09, hx + 0.09):
            k.box(g, (0.016, 0.016, 0.04), (x, hy + sy * 0.12, roof - 0.025), mat="steel", bevel=0.003)
    k.box(g, (0.08, 0.04, 0.03), (hx + 0.22, hy, roof - 0.05), mat="steel", bevel=0.004)
    # ventilator: fan housing with its guard, over the gun's breech fumes
    vx, vy = -0.05, AXIS_Y - 0.42
    k.cyl(g, 0.13, 0.1, (vx, vy, roof - 0.05), mat="enamel", segs=32, bevel=0.01)
    k.cyl(g, 0.115, 0.012, (vx, vy, roof - 0.105), mat="dark", segs=32, bevel=0)
    for i in range(6):
        k.bar(g, (vx - 0.115, vy - 0.08 + i * 0.032, roof - 0.112), (vx + 0.115, vy - 0.08 + i * 0.032, roof - 0.112), 0.006, 0.006, mat="steel")
    # dome lamp over the loader's side
    lx, ly = 0.4, AXIS_Y - 0.48
    k.cyl(g, 0.07, 0.03, (lx, ly, roof - 0.015), mat="steel", segs=24, bevel=0.006)
    k.empty_at = (lx, ly, roof - 0.06)
    for a in range(4):
        k.strut(g, (lx, ly, roof - 0.03), (lx + 0.06 * math.cos(a * PI / 2), ly + 0.06 * math.sin(a * PI / 2), roof - 0.075), 0.004, mat="steel")
    # conduit runs along the roof edge and down the walls to junction boxes
    for pts in (
        [at_axis(0.82, 10, roof - 0.12), at_axis(0.8, 60, roof - 0.15), at_axis(0.72, 100, roof - 0.2)],
        [at_axis(0.83, -20, roof - 0.12), at_axis(0.86, -20, RING_Z + 0.2)],
        [at_axis(0.82, 200, roof - 0.12), at_axis(0.84, 150, roof - 0.14)],
    ):
        for a, b in zip(pts, pts[1:]):
            k.strut(g, a, b, 0.012, mat="dark", segs=8)
    for deg, z in ((-20, RING_Z + 0.25), (150, roof - 0.22)):
        x, y, _ = at_axis(0.8, deg, 0)
        k.box(g, (0.12, 0.08, 0.16), (x, y, z), rot=(0, 0, math.radians(deg + 90)), mat="enamel", bevel=0.01)


def wall_fittings(k, g):
    # pistol port in the loader's wall: plug with its handle and the retaining bar
    p = Vector(at_axis(0.88, 30, 1.53))
    n = (p - Vector((0, AXIS_Y, 1.53))).normalized()
    k.disc(g, 0.1, tuple(p - n * 0.005), tuple(-n), "cast", depth=0.06)
    k.disc(g, 0.05, tuple(p - n * 0.04), tuple(-n), "steel", depth=0.04)
    k.strut(g, tuple(p - n * 0.06 + Vector((0, 0, 0.06))), tuple(p - n * 0.06 - Vector((0, 0, 0.06))), 0.012, mat="steel")
    # CO2 fire extinguisher in its bracket, behind the loader's rack
    e = Vector(at_axis(0.72, -48, 0.0))
    k.cyl(g, 0.065, 0.48, (e.x, e.y, RING_Z - 0.32), mat="red", segs=24, bevel=0.01)
    k.lathe(g, [(0.0, 0.0), (0.065, 0.0), (0.06, 0.03), (0.03, 0.06), (0.02, 0.1), (0.0, 0.1)], 20, loc=(e.x, e.y, RING_Z - 0.08), mat="red")
    k.box(g, (0.05, 0.03, 0.06), (e.x, e.y, RING_Z + 0.04), mat="steel", bevel=0.006)
    k.strut(g, (e.x, e.y, RING_Z + 0.05), (e.x - 0.08, e.y + 0.05, RING_Z - 0.2), 0.012, mat="rubber")
    for z in (RING_Z - 0.45, RING_Z - 0.2):
        k.ring(g, 0.07, 0.008, (e.x, e.y, z), mat="steel", segs=24, sides=4)
    # first-aid box and the interphone control box on the loader's wall
    f = Vector(at_axis(0.84, -8, 0.0))
    rot = (0, 0, math.radians(-8 + 90))
    k.box(g, (0.32, 0.1, 0.22), (f.x, f.y, RING_Z + 0.33), rot=rot, mat="olive", bevel=0.01)
    k.decal(g, "+", 0.13, (f.x - 0.052, f.y + 0.008, RING_Z + 0.33), (-1, 0.14, 0), "mark_red")
    i = Vector(at_axis(0.8, -32, 0.0))
    k.box(g, (0.12, 0.07, 0.16), (i.x, i.y, RING_Z + 0.5), rot=(0, 0, math.radians(-32 + 90)), mat="olive", bevel=0.008)
    k.cyl(g, 0.02, 0.03, (i.x - 0.04, i.y - 0.03, RING_Z + 0.53), rot=(0, PI / 2, 0), mat="dark", segs=12)
    k.strut(g, (i.x - 0.02, i.y, RING_Z + 0.42), (i.x - 0.15, i.y - 0.1, RING_Z - 0.05), 0.008, mat="rubber")
    # spare .30 cal boxes in a wall rack ahead of the loader
    for j in range(3):
        b = Vector(at_axis(0.79, 52 + j * 9, 0.0))
        k.box(g, (0.1, 0.3, 0.17), (b.x, b.y, RING_Z + 0.12), rot=(0, 0, math.radians(52 + j * 9)), mat="olive", bevel=0.008)
        k.bar(g, (b.x, b.y - 0.06, RING_Z + 0.215), (b.x, b.y + 0.06, RING_Z + 0.215), 0.018, 0.012, mat="steel")


def stowage(k, g):
    """What a crew hangs on the walls, and the cable runs that feed it."""
    inward = lambda deg: (-math.cos(math.radians(deg)), -math.sin(math.radians(deg)), 0)
    # A spare headset hung on its hook on the far wall, its cord trailing.
    hd = 160
    hook = Vector(at_axis(0.81, hd, RING_Z + 0.58))
    k.strut(g, tuple(hook + Vector((0, 0, -0.01))), tuple(hook + Vector(inward(hd)) * 0.05), 0.005, mat="steel")
    c = hook + Vector(inward(hd)) * 0.05
    band = [c + Vector((0.07 * math.cos(a) * math.sin(math.radians(hd)), -0.07 * math.cos(a) * math.cos(math.radians(hd)), -0.07 * math.sin(a)))
            for a in [PI * i / 6 for i in range(7)]]
    for a, b in zip(band, band[1:]):
        k.strut(g, tuple(a), tuple(b), 0.007, mat="rubber", segs=8)
    for end in (band[0], band[-1]):
        cup = end + Vector((0, 0, -0.04))
        k.strut(g, tuple(end), tuple(cup), 0.005, mat="steel", segs=6)
        k.cyl(g, 0.036, 0.03, tuple(cup + Vector((0, 0, -0.03))), rot=(PI / 2, 0, math.radians(hd)), mat="rubber", segs=20, bevel=0.008)
    cord = [band[-1] + Vector((0, 0, -0.08)), Vector(at_axis(0.8, hd - 6, RING_Z + 0.2)), Vector(at_axis(0.82, hd - 10, RING_Z + 0.08))]
    for a, b in zip(cord, cord[1:]):
        k.strut(g, tuple(a), tuple(b), 0.004, mat="dark", segs=6)
    # A water canteen in its canvas cover, strapped below the periscope.
    w = Vector(at_axis(0.8, 70, RING_Z + 0.36))
    k.cyl(g, 0.08, 0.2, tuple(w), rot=(0, 0, math.radians(70)), mat="canvas", segs=24, bevel=0.02, scale=(1, 0.45, 1))
    k.cyl(g, 0.017, 0.03, tuple(w + Vector((0, 0, 0.115))), mat="steel", segs=12, bevel=0.003)
    k.bar(g, tuple(w + Vector((0.07, -0.03, 0.02))), tuple(w + Vector((-0.07, 0.03, 0.02))), 0.006, 0.025, mat="canvas")
    # Map case on the far wall.
    m = Vector(at_axis(0.82, 128, RING_Z + 0.42))
    k.box(g, (0.34, 0.03, 0.26), tuple(m), rot=(0, 0, math.radians(128 + 90)), mat="olive", bevel=0.006)
    k.bar(g, tuple(m + Vector((0, 0, 0.1))), tuple(m + Vector((0, 0, 0.13))), 0.2, 0.012, mat="canvas")
    # Cable runs round the ring, clipped every few hand-spans, and down to the
    # extinguisher and the interphone.
    run = [Vector(at_axis(0.835, deg, RING_Z + 0.07)) for deg in range(-60, 141, 20)]
    for a, b in zip(run, run[1:]):
        k.strut(g, tuple(a), tuple(b), 0.009, mat="dark", segs=8)
        k.strut(g, tuple(a + Vector((0, 0, 0.022))), tuple(b + Vector((0, 0, 0.022))), 0.006, mat="olive", segs=6)
    for deg in range(-60, 141, 20):
        x, y, _ = at_axis(0.84, deg, 0)
        k.box(g, (0.03, 0.012, 0.05), (x, y, RING_Z + 0.08), rot=(0, 0, math.radians(deg + 90)), mat="steel", bevel=0.002)
    for deg, z0, z1 in ((-32, RING_Z + 0.07, RING_Z + 0.42), (-48, RING_Z + 0.07, RING_Z - 0.05)):
        k.strut(g, at_axis(0.835, deg, z0), at_axis(0.82, deg, z1), 0.007, mat="dark", segs=8)
    # Stencilled labels, as the depots painted them.
    k.decal(g, "75 MM", 0.045, at_axis(RACK_R + 0.085, 12, RACK_BASE - 0.018), inward(12), "mark_yellow")
    k.decal(g, "INTERPHONE", 0.016, at_axis(0.762, -32, RING_Z + 0.55), inward(-32), "mark_white")
    k.decal(g, "FIRST AID", 0.022, at_axis(0.788, -8, RING_Z + 0.4), inward(-8), "mark_white")


# ---------------------------------------------------------------- gun, mount and the gunner's controls


def mount(k, g):
    """Non-recoiling parts: cradle and trunnions, recoil cylinders, rotor inside, guard."""
    ty = TRUNNION_Y
    k.box(g, (0.36, 0.5, 0.34), (0, ty - 0.13, GUN_Z), mat="olive", bevel=0.03)
    k.box(g, (0.5, 0.12, 0.5), (0, ty + 0.02, GUN_Z), mat="cast", bevel=0.04)  # inside face of the rotor
    for sx in S:
        k.cyl_x(g, 0.075, 0.1, (sx * 0.23, ty, GUN_Z), mat="steel", segs=24)  # trunnion caps
        k.cyl_x(g, 0.11, 0.04, (sx * 0.3, ty, GUN_Z), mat="cast", segs=24)  # trunnion bearings in the rotor cheeks
        k.box(g, (0.06, 0.24, 0.42), (sx * 0.31, ty + 0.02, GUN_Z), mat="cast", bevel=0.02)
    for sx in S:  # recoil and recuperator cylinders over the gun
        k.cyl_y(g, 0.047, 0.58, (sx * 0.11, ty - 0.28, GUN_Z + 0.2), mat="olive", segs=24, bevel=0.008)
        k.cyl_y(g, 0.052, 0.03, (sx * 0.11, ty - 0.57, GUN_Z + 0.2), mat="steel", segs=24, bevel=0.004)
    k.box(g, (0.32, 0.12, 0.06), (0, ty - 0.5, GUN_Z + 0.2), mat="olive", bevel=0.015)
    # elevating arc and gearbox under the cradle
    k.lathe(g, [(0.24, -0.02), (0.3, -0.02), (0.3, 0.02), (0.24, 0.02)], 24, loc=(-0.2, ty, GUN_Z), rot=(0, PI / 2, 0), mat="steel", closed=True)
    k.box(g, (0.12, 0.16, 0.14), (-0.22, ty - 0.08, GUN_Z - 0.3), mat="olive", bevel=0.015)
    # recoil guard on the gunner's side: tube frame and plate, clear of the breech's travel
    gx = -0.27
    frame = [(gx, ty - 0.35, GUN_Z - 0.3), (gx, AXIS_Y - 0.42, GUN_Z - 0.3), (gx, AXIS_Y - 0.42, GUN_Z + 0.22), (gx, ty - 0.35, GUN_Z + 0.22)]
    for a, b in zip(frame, frame[1:]):
        k.strut(g, a, b, 0.016, mat="olive", segs=10)
    k.box(g, (0.004, (ty - 0.35) - (AXIS_Y - 0.42) - 0.04, 0.2), (gx + 0.006, (ty - 0.35 + AXIS_Y - 0.42) / 2, GUN_Z - 0.18), mat="olive", bevel=0)
    k.strut(g, (gx, ty - 0.35, GUN_Z - 0.06), (gx, AXIS_Y - 0.42, GUN_Z - 0.06), 0.012, mat="olive", segs=8)
    k.strut(g, (gx, AXIS_Y - 0.42, GUN_Z - 0.3), (gx, AXIS_Y - 0.42, 0.0), 0.02, mat="olive")
    # gunner's controls: elevation handwheel, traverse control, seat
    hw = (-0.42, AXIS_Y + 0.38, GUN_Z - 0.18)
    k.ring(g, 0.15, 0.014, hw, rot=(0, PI / 2, 0), mat="dark", segs=32, sides=8)
    for i in range(3):
        a = i * 2 * PI / 3
        k.strut(g, hw, (hw[0], hw[1] + 0.15 * math.cos(a), hw[2] + 0.15 * math.sin(a)), 0.008, mat="steel")
    k.cyl_x(g, 0.03, 0.1, (hw[0] + 0.05, hw[1], hw[2]), mat="steel", segs=12)
    k.cyl_x(g, 0.018, 0.08, (hw[0] - 0.04, hw[1] + 0.12, hw[2] + 0.06), mat="rubber", segs=10)
    k.box(g, (0.14, 0.16, 0.16), (-0.5, AXIS_Y + 0.62, 1.1), mat="olive", bevel=0.015)
    k.strut(g, (-0.5, AXIS_Y + 0.6, 1.18), (-0.46, AXIS_Y + 0.52, 1.34), 0.016, mat="steel")
    k.box(g, (0.04, 0.05, 0.12), (-0.46, AXIS_Y + 0.52, 1.39), mat="rubber", bevel=0.015)
    k.cyl(g, 0.17, 0.07, (-0.48, AXIS_Y + 0.08, 0.82), mat="canvas", segs=24, bevel=0.025)
    k.cyl(g, 0.025, 0.8, (-0.48, AXIS_Y + 0.08, 0.4), mat="steel", segs=12)
    k.box(g, (0.34, 0.06, 0.28), (-0.48, AXIS_Y - 0.1, 1.0), mat="canvas", bevel=0.03)
    # coaxial Browning M1919A4 on the loader's side, its back plate and grip toward him
    cx, cz = 0.22, GUN_Z - 0.015
    k.box(g, (0.075, 0.42, 0.11), (cx, AXIS_Y + 0.42, cz), mat="dark", bevel=0.006)
    k.box(g, (0.085, 0.03, 0.12), (cx, AXIS_Y + 0.2, cz), mat="dark", bevel=0.006)
    k.box(g, (0.03, 0.05, 0.1), (cx, AXIS_Y + 0.17, cz - 0.07), mat="rubber", bevel=0.01)
    k.box(g, (0.08, 0.16, 0.035), (cx, AXIS_Y + 0.38, cz + 0.07), mat="dark", bevel=0.005)
    k.strut(g, (cx, AXIS_Y + 0.62, cz), (cx, ty + 0.1, cz), 0.026, mat="dark", segs=12)
    k.box(g, (0.1, 0.27, 0.17), (cx + 0.1, AXIS_Y + 0.42, cz - 0.06), mat="olive", bevel=0.008)
    k.strut(g, (cx + 0.05, AXIS_Y + 0.42, cz + 0.02), (cx + 0.01, AXIS_Y + 0.42, cz + 0.04), 0.012, mat="dark")


def recoiling(k, g):
    """Breech ring of the 75 mm M3 with the slot its block slides in, the chamber,
    the operating handle on the loader's side and the piston rods."""
    rear, front = AXIS_Y, AXIS_Y + 0.26
    mid = (rear + front) / 2
    w, h = 0.42, 0.4
    slot_w, slot_h = 0.24, 0.3
    side = (w - slot_w) / 2
    for sx in S:
        k.box(g, (side, front - rear, h), (sx * (slot_w / 2 + side / 2), mid, GUN_Z), mat="dark", bevel=0.012)
    for sz in S:
        k.box(g, (slot_w + 0.002, front - rear, (h - slot_h) / 2), (0, mid, GUN_Z + sz * (slot_h / 2 + (h - slot_h) / 4)), mat="dark", bevel=0.01)
    k.box(g, (slot_w, 0.06, slot_h), (0, front - 0.03, GUN_Z), mat="steel", bevel=0.004)  # face of the barrel behind the block
    k.cyl_y(g, 0.047, 0.004, (0, front - 0.062, GUN_Z), mat="dark", segs=32, bevel=0)  # chamber mouth
    k.ring(g, 0.05, 0.004, (0, front - 0.064, GUN_Z), rot=(PI / 2, 0, 0), mat="steel", segs=32, sides=6)
    k.lathe(g, [(0.0, 0.0), (0.15, 0.0), (0.15, 0.06), (0.11, 0.09), (0.105, 0.5), (0.0, 0.5)], 40,
            loc=(0, front, GUN_Z), rot=(-PI / 2, 0, 0), mat="dark", smooth=40)
    # extractor lugs either side of the chamber
    for sx in S:
        k.box(g, (0.02, 0.03, 0.05), (sx * 0.06, front - 0.075, GUN_Z + 0.02), mat="dark", bevel=0.003)
    # operating handle and its crank on the loader's side
    piv = (w / 2 + 0.02, mid + 0.03, GUN_Z + 0.06)
    k.cyl_x(g, 0.04, 0.05, piv, mat="steel", segs=20)
    hand = (w / 2 + 0.06, rear - 0.18, GUN_Z - 0.12)
    k.bar(g, piv, hand, 0.03, 0.022, mat="steel")
    k.cyl_x(g, 0.022, 0.12, (hand[0] + 0.05, hand[1], hand[2]), mat="rubber", segs=12)
    # firing mechanism housing and the percussion lever on top of the ring
    k.box(g, (0.1, 0.12, 0.06), (-0.08, mid, GUN_Z + h / 2 + 0.03), mat="dark", bevel=0.01)
    k.bar(g, (-0.08, rear + 0.02, GUN_Z + h / 2 + 0.06), (-0.08, rear - 0.07, GUN_Z + h / 2 + 0.1), 0.015, 0.015, mat="steel")
    for sx in S:  # piston rods to the recoil cylinders
        k.strut(g, (sx * 0.11, front - 0.04, GUN_Z + 0.2), (sx * 0.11, TRUNNION_Y - 0.56, GUN_Z + 0.2), 0.02, mat="steel", segs=12)
        k.box(g, (0.06, 0.06, 0.08), (sx * 0.11, front - 0.04, GUN_Z + 0.17), mat="steel", bevel=0.008)


def block(k, g):
    """Vertical sliding breech block, up and closed in the model; the game drops it."""
    rear = AXIS_Y
    k.box(g, (0.238, 0.2, 0.296), (0, rear + 0.105, GUN_Z), mat="dark", bevel=0.008)
    k.box(g, (0.12, 0.02, 0.06), (0, rear + 0.002, GUN_Z + 0.08), mat="dark", bevel=0.004)  # firing pin housing
    k.cyl_y(g, 0.012, 0.01, (0, rear - 0.002, GUN_Z), mat="dark", segs=12, bevel=0)


# ---------------------------------------------------------------- ready rack


RACK_R = 0.66
RACK_DEG = [-14 + i * 10.4 for i in range(6)]
RACK_BASE = 0.45
RACK_SHELLS = ["he", "ap", "he", "ap", "he", "ap"]


def rack(k, g):
    a0, a1 = math.radians(RACK_DEG[0] - 7), math.radians(RACK_DEG[-1] + 7)
    for i in range(12):  # shelf segments with a hole for each case base
        a = a0 + (a1 - a0) * i / 12
        b = a0 + (a1 - a0) * (i + 1) / 12
        pts = []
        for ang in (a, b):
            for r in (RACK_R - 0.07, RACK_R + 0.09):
                for z in (RACK_BASE - 0.035, RACK_BASE):
                    pts.append((r * math.cos(ang), AXIS_Y + r * math.sin(ang), z))
        k.hull(g, pts, mat="olive", bevel=0.004)
    for deg in (RACK_DEG[0] - 7, RACK_DEG[-1] + 7):  # end frames down to the floor
        x, y, _ = at_axis(RACK_R + 0.01, deg, 0)
        k.box(g, (0.03, 0.03, RACK_BASE), (x, y, RACK_BASE / 2), rot=(0, 0, math.radians(deg)), mat="olive", bevel=0.004)
    for z in (0.62, 0.98):  # webbing straps across the rounds, buckles at the ends
        for i in range(12):
            a = a0 + (a1 - a0) * i / 12
            b = a0 + (a1 - a0) * (i + 1) / 12
            p = (RACK_R - 0.052) / math.cos((b - a) / 2)
            k.bar(g, (p * math.cos(a), AXIS_Y + p * math.sin(a), z), (p * math.cos(b), AXIS_Y + p * math.sin(b), z), 0.006, 0.035, mat="canvas")
        for deg in (RACK_DEG[0] - 6, RACK_DEG[-1] + 6):
            x, y, _ = at_axis(RACK_R - 0.05, deg, 0)
            k.box(g, (0.03, 0.012, 0.045), (x, y, z), rot=(0, 0, math.radians(deg)), mat="steel", bevel=0.003)
    for i, deg in enumerate(RACK_DEG):  # base cups
        x, y, _ = at_axis(RACK_R, deg, 0)
        k.cyl(g, 0.052, 0.03, (x, y, RACK_BASE + 0.012), mat="olive", segs=24, bevel=0.004)


def build(k):
    root = C.empty("interior")
    shell(k, "static")
    roof_fittings(k, "static")
    wall_fittings(k, "static")
    stowage(k, "static")
    mount(k, "static")
    rack(k, "static")
    # "dirt" spreads mud over every face; inside the turret only the floor gets it (by height)
    st = k.realise("static", "turret_interior", {"dirt": 0.04})
    C.parent_keep(st, root)
    wl = k.realise("walls", "turret_walls", {"dirt": 0.04})
    C.parent_keep(wl, root)
    recoiling(k, "recoil")
    rc = k.realise("recoil", "recoil_mesh", {"dirt": 0.02})
    block(k, "block")
    bl = k.realise("block", "breech_block_mesh", {"dirt": 0.02})
    recoil = C.empty("recoil", parent=root)
    C.parent_keep(rc, recoil)
    breech = C.empty("breech_block", parent=recoil)
    C.parent_keep(bl, breech)
    for i, deg in enumerate(RACK_DEG):
        x, y, _ = at_axis(RACK_R, deg, 0)
        e = C.empty(f"rack_slot_{i}", (x, y, RACK_BASE + 0.3), root)
        e["shell"] = RACK_SHELLS[i]
    take = C.empty("rack_take", at_axis(RACK_R, RACK_DEG[0], RACK_BASE + 0.3), root)
    take["slot"] = 0
    for i, (x, y, yaw) in enumerate(((0.25, AXIS_Y - 0.12, 0.6), (0.05, AXIS_Y + 0.12, 2.1), (0.45, AXIS_Y - 0.32, 2.9))):
        e = C.empty(f"floor_case_{i}", (x, y, 0.046), root)
        e.rotation_euler = (0, PI / 2, yaw)
    C.empty("lamp", k.empty_at, root)
    return root, [wl, st, rc, bl]


# ---------------------------------------------------------------- preview from the game's camera


# keep in step with STANCE in web/tank-interior-scene.ts
CAMERA = {"standing": ((0.46, 1.62, 0.72), (-0.05, 1.3, -0.55)), "crouching": ((0.44, 1.1, 0.66), (-0.05, 1.22, -0.55))}
FOV = 70.0


def game_to_blender(p):
    x, y, z = p
    return Vector((x, -z, y))


def preview(root, out, pose="standing", ghosts=False):
    scene = bpy.context.scene
    eye, look = (game_to_blender(p) for p in CAMERA[pose])
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    cam.location = eye
    cam.rotation_euler = (look - eye).to_track_quat("-Z", "Y").to_euler()
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(FOV)
    cam.data.clip_start = 0.03
    scene.camera = cam
    # stand-in rounds in the rack, like the game will
    for i, deg in enumerate(RACK_DEG):
        x, y, _ = at_axis(RACK_R, deg, 0)
        body = bpy.data.objects.new(f"r{i}", bpy.data.meshes.new(f"r{i}"))
        bm = C.bm_lathe([(0.0, 0.0), (0.0455, 0.0), (0.0423, 0.02), (0.0392, 0.35), (0.0375, 0.36), (0.0375, 0.5), (0.03, 0.6), (0.0, 0.69)], 24,
                        (x, y, RACK_BASE))
        bm.to_mesh(body.data)
        body.data.materials.append(bpy.data.materials.get("brass_prev") or _brass())
        scene.collection.objects.link(body)
    if ghosts:  # the round along the loader's path (web/tank-loader-hands.ts), every few steps
        from mathutils import Euler

        take = bpy.data.objects["rack_take"].matrix_world.translation
        rack_g = Vector((take.x, take.z, -take.y))
        for i, p in enumerate((0.0, 0.12, 0.22, 0.3, 0.38, 0.45, 0.62, 0.9, 1.0)):
            pos, rot = hand_path(p, rack_g)
            m = Euler(rot, "XYZ").to_matrix()
            nose = m @ Vector((0, 0, -1))
            base = pos + m @ Vector((0, 0, 0.30))
            body = bpy.data.objects.new(f"g{i}", bpy.data.meshes.new(f"g{i}"))
            bm = C.bm_lathe([(0.0, 0.0), (0.0455, 0.0), (0.0423, 0.02), (0.0392, 0.35), (0.0375, 0.36), (0.0375, 0.5), (0.03, 0.6), (0.0, 0.69)], 24)
            bm.to_mesh(body.data)
            body.data.materials.append(bpy.data.materials.get("brass_prev") or _brass())
            body.location = game_to_blender(base)
            body.rotation_euler = game_to_blender(nose).to_track_quat("Z", "Y").to_euler()
            scene.collection.objects.link(body)
    lamp = bpy.data.objects.new("lamp_light", bpy.data.lights.new("lamp_light", "POINT"))
    lamp.data.energy = 60
    lamp.data.color = (1.0, 0.86, 0.62)
    lamp.data.shadow_soft_size = 0.05
    lamp.location = bpy.data.objects["lamp"].matrix_world.translation
    scene.collection.objects.link(lamp)
    fill = bpy.data.objects.new("fill", bpy.data.lights.new("fill", "POINT"))
    fill.data.energy = 18
    fill.data.color = (0.78, 0.84, 0.82)
    fill.location = game_to_blender((-0.35, 1.5, 0.3))
    scene.collection.objects.link(fill)
    scene.world = bpy.data.worlds.new("w")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.05, 0.06, 0.055, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1120, 630
    scene.view_settings.view_transform = "Standard"
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


def hand_path(p, rack):
    """Same curve as LoaderHands.pose: position and Euler XYZ of the round, game axes."""
    def ease(t):
        return t * t * (3 - 2 * t)

    def clamp(v):
        return max(0.0, min(1.0, v))

    lift, align = ease(clamp(p / 0.3)), ease(clamp((p - 0.3) / 0.15))
    push, ram = ease(clamp((p - 0.45) / 0.45)), ease(clamp((p - 0.9) / 0.1))
    top, cradle = Vector((0.42, 1.18, 0.12)), Vector((0.15, 1.36, 0.2))
    u = lift
    pos = rack * (1 - u) ** 2 + top * (2 * u * (1 - u)) + cradle * u * u
    rot = ((PI / 2) * (1 - lift), 0.5 * (1 - align) * lift, 0.3 * math.sin(lift * PI))
    if p > 0.3:
        pos = pos.lerp(Vector((0, 1.47, 0.25)), align)
        pos.z = pos.z + (-0.25 - pos.z) * push - 0.25 * ram
    return pos, rot


def _brass():
    m = bpy.data.materials.new("brass_prev")
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (0.62, 0.42, 0.17, 1)
    p.inputs["Metallic"].default_value = 1.0
    p.inputs["Roughness"].default_value = 0.3
    return m


def unwrap_weighted(objs, weights, margin=0.003):
    """Smart-project everything, scale chosen objects' islands up, then pack together."""
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=margin, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    for ob in objs:
        w = weights.get(ob.name, 1.0)
        if w != 1.0:
            for loop in ob.data.uv_layers.active.data:
                loop.uv = loop.uv * w
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=margin, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_ao(objs, size, base_path):
    """Multiply ambient occlusion into the baked base colour: a closed turret is all corners."""
    import numpy as np

    scene = bpy.context.scene
    scene.cycles.samples = 28
    # Occlusion only from things within a hand's breadth: the whole turret is
    # closed, so the default 10 m reach would black out every surface.
    if scene.world is None:
        scene.world = bpy.data.worlds.new("bake_world")
    scene.world.light_settings.distance = 0.3
    img = bpy.data.images.new("bake_ao", size, size, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    C._bake(objs, "AO", img)
    ao = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(ao)
    ao = ao.reshape(size, size, 4)[..., 0]
    base = bpy.data.images.load(base_path)
    px = np.empty(size * size * 4, dtype=np.float32)
    base.pixels.foreach_get(px)
    px = px.reshape(size, size, 4)
    print("[tank-art] ao mean %.3f, base mean %.3f" % (float(ao.mean()), float(px[..., :3].mean())))
    shade = 0.42 + 0.58 * np.clip(ao, 0, 1)
    px[..., :3] *= shade[..., None]
    base.pixels.foreach_set(px.ravel())
    base.filepath_raw = base_path
    base.file_format = "PNG"
    base.save()


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = dict(zip(argv[::2], argv[1::2]))
    out = os.path.abspath(args.get("--out", os.path.join(C.ROOT, "public", "art", "interior", "sherman_turret.glb")))
    tex = int(args.get("--tex", 2048))
    C.check_version()
    C.reset_scene()
    k = C.Kit(materials())
    root, meshes = build(k)
    tris = {m.name: sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes}
    print("[tank-art] " + str(tris))
    if "--preview" in args:
        preview(root, os.path.abspath(args["--preview"]), args.get("--pose", "standing"), "--ghosts" in args)
        return
    # The walls fill most of the view and the breech is what the loader stares at:
    # give them a bigger share of the atlas than the many small fittings.
    unwrap_weighted(meshes, {"turret_walls": 2.3, "recoil_mesh": 1.5, "breech_block_mesh": 1.5})
    work = tempfile.mkdtemp(prefix="tank-interior-")
    files = C.bake_atlas(meshes, tex, work, samples=12)  # colour, roughness and normals settle fast
    bake_ao(meshes, tex, files["base"])
    final = C.export_material("interior_finish", files)
    for ob in meshes:
        ob.data.materials.clear()
        ob.data.materials.append(final)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    C.export_glb(root, out, quality=88)
    print("[tank-art] " + str(dict(out=out, bytes=os.path.getsize(out), work=work)))


if __name__ == "__main__":
    main()
