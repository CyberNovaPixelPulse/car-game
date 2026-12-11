"""Browning M2HB .50 calibre machine gun on the Sherman's roof pintle, for the
loader's first-person machine-gun view.

Proportions follow the M2HB (TM 9-1225): 1.654 m overall, 45 in (1.143 m)
heavy barrel of about 45 mm over the breech tapering to 38 mm at the muzzle,
a receiver of about 117 x 175 mm with riveted side plates, a perforated
barrel support ahead of the trunnion block, spade grips of walnut with the
butterfly trigger between them, a leaf rear sight behind the hinged top
cover and a post front sight on the trunnion block. Left-hand feed: an M2
ammunition can rides in a tray hung from the pintle and a linked belt
(four AP with black tips to one tracer with a red tip) climbs into the
feedway; the retracting slide is fitted to the left side plate (the M2HB
takes it on either side), where the loader in the hatch can see and reach
it. Parkerized steel, olive drab cradle and can, oil and grime in the
seams, bright steel where hands and belts rub.

Coordinates: Blender metres, +Y toward the muzzle, +Z up, origin on the
bore axis at the rear face of the receiver (the back plate is behind it).
In the game (three.js axes from the glTF exporter): game (x, y, z) =
Blender (x, z, -y), so the muzzle is at game z = -MUZZLE_Y.

Nodes the game uses: `barrel` (the heavy barrel, which recoils about an
inch inside its support with every round), `muzzle` on it (flash, smoke and
tracers start here), `eject` (spent cases drop from the bottom of the
receiver here) and `charging_handle` (slides back along game +Z when the
loader racks it), with `charging_knob` on it (where his hand grips). The
belt is animated by the game: `belt_round_ap` and `belt_round_tracer` are
single linked rounds at the origin (base of the case at the origin, nose
along +Y, the link tab reaching one pitch along +X toward the next round down
the belt) and `belt_p0` / `belt_p1` / `belt_p2` are the control points of
the belt's curve from inside the can (p0) up into the feedway (p2), at the
height of the case bases.

python3 tools/blender/m2hb.py -- [--out public/art/weapons/m2hb.glb]
    [--preview out.png] [--tex 2048]
"""

import math
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402  (first: the bpy wheel only exposes bmesh after it)
import bmesh  # noqa: E402,F401
from mathutils import Vector  # noqa: E402

import common as C  # noqa: E402

PI = math.pi
AXIS = (-PI / 2, 0, 0)  # lathe axis Z -> +Y
REC_W = 0.117
REC_TOP = 0.066
REC_BOT = -0.109
REC_FRONT = 0.585
COVER = (0.245, 0.556)
SUPPORT = (REC_FRONT, 0.81)
MUZZLE_Y = 1.54
FEED_Y = 0.462  # centre of the cartridges in the feedway
SLIDE_REST = 0.34
PITCH = 0.0254  # M2 link pitch
CAN = dict(x=-0.205, y=0.452, top=-0.118, w=0.155, l=0.279, h=0.19)


# ---------------------------------------------------------------- materials


def gun_mat(name, base, rough, metal, wear=0.5, bare=(0.4, 0.4, 0.38, 1), dust=0.12, relief=0.2, wood=False, soot=0.0, mottle=1.3):
    """Bake graph at small-arms scale: mottled finish, chipped and rubbed edges,
    fine scratches, oily grime in seams, a little dust on top faces."""
    mat = bpy.data.materials.new(name)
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
    geo = N.new("ShaderNodeNewGeometry")
    nz = N.new("ShaderNodeSeparateXYZ")
    N.feed(nz, "Vector", N.out(geo, "Normal"))
    up = N.out(nz, "Z")
    pos = N.new("ShaderNodeSeparateXYZ")
    N.feed(pos, "Vector", coord)
    along = N.out(pos, "Y")
    lighter = tuple(min(1.0, c * mottle) for c in base[:3]) + (1,)
    if wood:
        # side grain runs up the grip, with darker late wood and pores
        grain = N.noise(N.mapping(coord, (90, 90, 7)), 3.0, 5.0, 0.6)
        bands = N.ramp(grain, 0.42, 0.6)
        col = N.mix(bands, base, lighter)
        pores = N.ramp(N.noise(N.mapping(coord, (900, 900, 60)), 1.0, 2.0, 0.5), 0.7, 0.78)
        col = N.mix(N.math("MULTIPLY", pores, 0.5), col, (0.02, 0.01, 0.005, 1))
    else:
        mott = N.noise(N.mapping(coord, (1, 1, 1)), 22.0, 4.0, 0.6)
        col = N.mix(N.ramp(mott, 0.32, 0.72), base, lighter)
    rough_v = N.math("ADD", rough, N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 60.0, 3.0, 0.5), 0.12))
    metal_v = metal
    # chipped, rubbed edges
    bevel = N.new("ShaderNodeBevel", samples=8)
    N.feed(bevel, "Radius", 0.0025)
    dot = N.new("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    N.feed(dot, dot.inputs[0].identifier, N.out(bevel, "Normal"))
    N.feed(dot, dot.inputs[1].identifier, N.out(geo, "Normal"))
    edge = N.ramp(N.math("SUBTRACT", 1.0, N.out(dot, "Value")), 0.002, 0.03)
    chip_noise = N.noise(N.mapping(coord, (1, 1, 1)), 140.0, 6.0, 0.7)
    lo = 0.66 - wear * 0.28
    chips = N.math("MULTIPLY", edge, N.ramp(chip_noise, lo, lo + 0.05))
    scratch = N.noise(N.mapping(coord, (1, 1, 1)), 300.0, 2.0, 0.5)
    scratches = N.math("MULTIPLY", N.ramp(scratch, 0.74, 0.76), 0.35 * wear)
    worn = N.math("MAXIMUM", chips, scratches)
    col = N.mix(worn, col, bare)
    rough_v = N.mixf(worn, rough_v, 0.3)
    metal_v = N.mixf(worn, metal_v, 0.9 if not wood else 0.0)
    # oil and grime gather in seams and around rivets
    ao = N.new("ShaderNodeAmbientOcclusion", samples=16, only_local=True)
    N.feed(ao, "Distance", 0.02)
    crevice = N.math("SUBTRACT", 1.0, N.ramp(N.out(ao, "AO"), 0.3, 0.95))
    col = N.mix(N.math("MULTIPLY", crevice, 0.85), col, (0.012, 0.011, 0.009, 1))
    rough_v = N.mixf(crevice, rough_v, 0.8)
    # dust settles on top faces
    if dust > 0:
        dust_n = N.noise(N.mapping(coord, (1, 1, 1)), 45.0, 6.0, 0.62)
        d = N.math("MULTIPLY", N.math("MULTIPLY", N.ramp(up, 0.55, 0.95), N.ramp(dust_n, 0.35, 0.8)), dust)
        col = N.mix(d, col, (0.27, 0.23, 0.17, 1))
        rough_v = N.mixf(d, rough_v, 0.92)
    # powder soot toward the muzzle
    if soot > 0:
        s = N.math("MULTIPLY", N.ramp(along, MUZZLE_Y - 0.32, MUZZLE_Y), soot)
        col = N.mix(s, col, (0.018, 0.016, 0.014, 1))
        rough_v = N.mixf(s, rough_v, 0.85)
    N.feed(bsdf, "Base Color", col)
    N.feed(bsdf, "Roughness", rough_v)
    N.feed(bsdf, "Metallic", metal_v)
    bump = N.new("ShaderNodeBump")
    N.feed(bump, "Strength", 0.25)
    N.feed(bump, "Distance", 0.0004)
    height = N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 260.0, 6.0, 0.6), relief)
    N.feed(bump, "Height", height)
    edge_n = N.new("ShaderNodeBevel", samples=8)
    N.feed(edge_n, "Radius", 0.0012)
    N.feed(bump, "Normal", N.out(edge_n, "Normal"))
    N.feed(bsdf, "Normal", N.out(bump, "Normal"))
    target = N.new("ShaderNodeTexImage")
    target.name = "bake_target"
    return mat


def materials():
    return {
        "park": gun_mat("m2_parkerized", (0.052, 0.056, 0.052, 1), 0.62, 0.45, wear=0.55),
        "barrel": gun_mat("m2_barrel", (0.04, 0.04, 0.042, 1), 0.48, 0.6, wear=0.25, soot=0.85, dust=0.04, mottle=1.6),
        "olive": gun_mat("m2_olive", (0.075, 0.078, 0.04, 1), 0.7, 0.0, wear=0.7, bare=(0.3, 0.29, 0.27, 1), dust=0.3),
        "wood": gun_mat("m2_walnut", (0.11, 0.052, 0.024, 1), 0.5, 0.0, wear=0.35, bare=(0.2, 0.11, 0.06, 1), dust=0.0, relief=0.08, wood=True, mottle=1.7),
        "brass": gun_mat("m2_brass", (0.6, 0.42, 0.18, 1), 0.32, 1.0, wear=0.0, dust=0.05, relief=0.03, mottle=1.12),
        "copper": gun_mat("m2_jacket", (0.55, 0.3, 0.16, 1), 0.34, 1.0, wear=0.0, dust=0.03, relief=0.03, mottle=1.1),
        "tip_black": gun_mat("m2_tip_black", (0.02, 0.02, 0.02, 1), 0.5, 0.0, wear=0.2, dust=0.0, relief=0.03),
        "tip_red": gun_mat("m2_tip_red", (0.4, 0.03, 0.02, 1), 0.55, 0.0, wear=0.2, dust=0.0, relief=0.03),
        "link": gun_mat("m2_link", (0.03, 0.03, 0.03, 1), 0.5, 0.7, wear=0.4, dust=0.0, relief=0.05),
        "dark": gun_mat("m2_dark", (0.008, 0.008, 0.008, 1), 0.7, 0.1, wear=0.0, dust=0.0, relief=0.0),
        "stencil": gun_mat("m2_stencil", (0.55, 0.45, 0.08, 1), 0.7, 0.0, wear=0.8, bare=(0.075, 0.078, 0.04, 1), dust=0.2),
    }


# ---------------------------------------------------------------- parts


def side_x(s, offset=0.0):
    return s * (REC_W / 2 + offset)


def receiver(k, g):
    mid_z = (REC_TOP + REC_BOT) / 2
    tall = REC_TOP - REC_BOT
    # side plates and bottom: one riveted box from the back plate to the trunnion block
    k.box(g, (REC_W, 0.5, tall), (0, 0.25, mid_z), mat="park", bevel=0.004)
    # trunnion block: a little proud of the plates, carries the barrel support
    k.box(g, (REC_W + 0.008, REC_FRONT - 0.49, tall + 0.008), (0, (0.49 + REC_FRONT) / 2, mid_z), mat="park", bevel=0.005)
    # top plate behind the cover
    k.box(g, (REC_W - 0.006, COVER[0] + 0.004, 0.008), (0, COVER[0] / 2, REC_TOP + 0.002), mat="park", bevel=0.002)
    # rivet rows along both side plates
    for s in (-1, 1):
        for z in (REC_TOP - 0.012, REC_BOT + 0.013, -0.02):
            pts = [(side_x(s, 0.0012), 0.03 + i * 0.066, z) for i in range(7) if not (z == -0.02 and 0.36 < 0.03 + i * 0.066 < 0.53)]
            k.bolts(g, pts, "x", r=0.0042, h=0.004, mat="park")
        # side-plate stiffening strap low on each side
        k.box(g, (0.003, 0.44, 0.012), (side_x(s, 0.0015), 0.25, REC_BOT + 0.026), mat="park", bevel=0.001)
    # feedway on the left: the belt enters over a lipped feed tray
    k.box(g, (0.004, 0.15, 0.052), (side_x(-1, 0.0), FEED_Y, 0.032), mat="dark", bevel=0.0)
    k.box(g, (0.032, 0.158, 0.006), (side_x(-1, 0.014), FEED_Y, 0.004), mat="park", bevel=0.0015)
    k.box(g, (0.032, 0.006, 0.026), (side_x(-1, 0.014), FEED_Y - 0.082, 0.016), mat="park", bevel=0.0015)
    k.box(g, (0.032, 0.006, 0.026), (side_x(-1, 0.014), FEED_Y + 0.082, 0.016), mat="park", bevel=0.0015)
    # link ejection port on the right
    k.box(g, (0.004, 0.13, 0.04), (side_x(1, 0.0), FEED_Y, 0.03), mat="dark", bevel=0.0)
    # spent cases drop out of the bottom
    k.box(g, (0.05, 0.07, 0.004), (0, 0.515, REC_BOT - 0.0005), mat="dark", bevel=0.0)
    # top cover: hinged at the front, latched at the rear, raised feed-cam rib
    span = COVER[1] - COVER[0]
    k.box(g, (REC_W - 0.002, span, 0.02), (0, (COVER[0] + COVER[1]) / 2, REC_TOP + 0.01), mat="park", bevel=0.005)
    k.box(g, (0.05, span - 0.06, 0.012), (0, (COVER[0] + COVER[1]) / 2 + 0.01, REC_TOP + 0.024), mat="park", bevel=0.004)
    k.cyl(g, 0.016, 0.012, (0, 0.43, REC_TOP + 0.031), mat="park", segs=20, bevel=0.002)
    k.cyl(g, 0.006, 0.01, (0, 0.43, REC_TOP + 0.04), mat="park", segs=12, bevel=0.001)
    k.cyl_x(g, 0.0065, REC_W + 0.014, (0, COVER[1] + 0.004, REC_TOP + 0.012), mat="park", segs=12, bevel=0.001)
    k.box(g, (0.034, 0.016, 0.014), (0, COVER[0] - 0.006, REC_TOP + 0.012), mat="park", bevel=0.003)
    # leaf rear sight, raised
    k.box(g, (0.05, 0.06, 0.006), (0, 0.11, REC_TOP + 0.009), mat="park", bevel=0.002)
    for s in (-1, 1):
        k.box(g, (0.003, 0.005, 0.064), (s * 0.0105, 0.118, REC_TOP + 0.044), mat="park", bevel=0.0008)
    k.box(g, (0.024, 0.005, 0.004), (0, 0.118, REC_TOP + 0.076), mat="park", bevel=0.0008)
    k.box(g, (0.018, 0.0045, 0.011), (0, 0.118, REC_TOP + 0.052), mat="park", bevel=0.0008)
    k.disc(g, 0.0022, (0, 0.1152, REC_TOP + 0.052), (0, -1, 0), "dark", depth=0.002)
    k.cyl_x(g, 0.006, 0.014, (0.028, 0.11, REC_TOP + 0.016), mat="park", segs=12, bevel=0.001)
    # front sight post with guard ears on the trunnion block
    k.box(g, (0.03, 0.026, 0.01), (0, REC_FRONT - 0.02, REC_TOP + 0.009), mat="park", bevel=0.002)
    k.box(g, (0.004, 0.006, 0.04), (0, REC_FRONT - 0.02, REC_TOP + 0.034), mat="park", bevel=0.0008)
    for s in (-1, 1):
        k.box(g, (0.004, 0.016, 0.034), (s * 0.011, REC_FRONT - 0.02, REC_TOP + 0.03), mat="park", bevel=0.001)


def back_plate(k, g):
    mid_z = (REC_TOP + REC_BOT) / 2
    k.box(g, (REC_W + 0.008, 0.04, REC_TOP - REC_BOT + 0.004), (0, -0.02, mid_z), mat="park", bevel=0.007)
    k.cyl_y(g, 0.027, 0.02, (0, -0.048, -0.022), mat="park", segs=24, bevel=0.003)
    k.box(g, (0.03, 0.022, 0.012), (0, -0.012, REC_TOP + 0.006), mat="park", bevel=0.002)  # back plate latch
    for s in (-1, 1):
        # spade grip frames and walnut grips, raked back
        top = (s * 0.068, -0.1, 0.036)
        bot = (s * 0.068, -0.088, -0.074)
        k.bar(g, (s * 0.045, -0.035, 0.03), top, 0.014, 0.012, mat="park", bevel=0.002)
        k.bar(g, (s * 0.045, -0.035, -0.075), bot, 0.014, 0.012, mat="park", bevel=0.002)
        k.strut(g, (bot[0], bot[1], bot[2] + 0.004), (top[0], top[1], top[2] - 0.004), 0.0165, mat="wood", segs=18)
        for p in (top, bot):
            k.cyl(g, 0.019, 0.009, p, mat="park", segs=18, bevel=0.0015)
    # butterfly trigger between the grips, bolt latch release above it
    k.box(g, (0.07, 0.006, 0.028), (0, -0.068, -0.012), rot=(0.28, 0, 0), mat="park", bevel=0.002)
    k.box(g, (0.02, 0.012, 0.012), (0, -0.045, -0.012), mat="park", bevel=0.002)
    k.box(g, (0.016, 0.01, 0.012), (0, -0.05, 0.016), mat="park", bevel=0.002)


def barrel_support(k, g):
    y0, y1 = SUPPORT
    length = y1 - y0
    jacket = [(0, 0), (0.037, 0), (0.037, 0.014), (0.0335, 0.017), (0.0335, length - 0.022), (0.0295, length - 0.018), (0.0295, length), (0.0, length)]
    k.lathe(g, jacket, 32, (0, y0, 0), AXIS, mat="park", smooth=40)
    # cooling holes: three rows round the support
    for row in range(3):
        h = 0.05 + row * 0.05
        for i in range(6):
            a = (i + 0.5 * (row % 2)) * PI / 3 + PI / 6
            n = Vector((math.cos(a), 0, math.sin(a)))
            loc = Vector((0, y0 + h, 0)) + n * 0.0335
            k.disc(g, 0.0075, tuple(loc), tuple(n), "dark", depth=0.0016)


def barrel(k, g):
    b0 = SUPPORT[1] - 0.02
    blen = MUZZLE_Y - b0
    prof = [(0, 0), (0.0228, 0), (0.0226, 0.05), (0.0212, 0.3), (0.0198, blen - 0.012), (0.0201, blen - 0.008), (0.0201, blen - 0.002), (0.019, blen), (0.0075, blen), (0.0066, blen - 0.004), (0.0066, blen - 0.06), (0.0, blen - 0.06)]
    k.lathe(g, prof, 40, (0, b0, 0), AXIS, mat="barrel", smooth=50)
    k.disc(g, 0.0064, (0, MUZZLE_Y - 0.055, 0), (0, 1, 0), "dark", depth=0.002)


def slide_rail(k, g):
    x = side_x(-1, 0.004)
    k.box(g, (0.008, 0.31, 0.02), (x, 0.215, 0.03), mat="park", bevel=0.002)
    k.bolts(g, [(x - 0.004, 0.075, 0.03), (x - 0.004, 0.355, 0.03)], "x", r=0.005, h=0.004, mat="park")


KNOB = (side_x(-1, 0.012) - 0.058, SLIDE_REST - 0.022, 0.034)


def charging_handle(k, g):
    x = side_x(-1, 0.012)
    y = SLIDE_REST
    k.box(g, (0.012, 0.05, 0.024), (x, y, 0.03), mat="park", bevel=0.003)
    k.bar(g, (x - 0.004, y - 0.008, 0.03), (KNOB[0] + 0.006, KNOB[1] + 0.002, 0.036), 0.012, 0.009, mat="park", bevel=0.002)
    k.cyl(g, 0.0105, 0.052, KNOB, mat="park", segs=18, bevel=0.003)
    k.cyl(g, 0.012, 0.006, (KNOB[0], KNOB[1], KNOB[2] + 0.029), mat="park", segs=18, bevel=0.002)


def cradle(k, g):
    y0, y1 = 0.33, REC_FRONT
    for s in (-1, 1):
        k.box(g, (0.01, y1 - y0, 0.13), (side_x(s, 0.01), (y0 + y1) / 2, -0.104), mat="olive", bevel=0.003)
    k.box(g, (REC_W + 0.03, y1 - y0, 0.012), (0, (y0 + y1) / 2, -0.172), mat="olive", bevel=0.003)
    for y, z in ((0.55, -0.06), (0.37, -0.085)):
        k.cyl_x(g, 0.0105, REC_W + 0.05, (0, y, z), mat="park", segs=16, bevel=0.0015)
        for s in (-1, 1):
            k.cyl_x(g, 0.015, 0.006, (side_x(s, 0.03), y, z), mat="park", segs=6, bevel=0.0)
    # pintle with its collar and traverse lock
    k.cyl(g, 0.028, 0.4, (0, 0.46, -0.378), mat="olive", segs=24, bevel=0.003)
    k.cyl(g, 0.042, 0.03, (0, 0.46, -0.192), mat="olive", segs=24, bevel=0.004)
    k.cyl_x(g, 0.006, 0.06, (0.05, 0.46, -0.205), mat="park", segs=10)
    k.cyl(g, 0.011, 0.03, (0.082, 0.46, -0.205), mat="park", segs=12, bevel=0.002)
    # ammunition tray arm and tray under the can
    k.bar(g, (-0.03, 0.46, -0.21), (CAN["x"] + 0.03, CAN["y"], CAN["top"] - CAN["h"] - 0.008), 0.03, 0.012, mat="olive", bevel=0.003)
    k.box(g, (CAN["w"] + 0.02, CAN["l"] + 0.02, 0.008), (CAN["x"], CAN["y"], CAN["top"] - CAN["h"] - 0.004), mat="olive", bevel=0.002)
    for s in (-1, 1):
        k.box(g, (CAN["w"] + 0.016, 0.008, 0.06), (CAN["x"], CAN["y"] + s * (CAN["l"] / 2 + 0.006), CAN["top"] - CAN["h"] + 0.025), mat="olive", bevel=0.002)


def ammo_can(k, g):
    x, y, top, w, l, h = CAN["x"], CAN["y"], CAN["top"], CAN["w"], CAN["l"], CAN["h"]
    k.box(g, (w, l, h - 0.006), (x, y, top - h / 2 - 0.003), mat="olive", bevel=0.006)
    # rolled rim and the dark mouth the belt rises from
    k.box(g, (w + 0.006, l + 0.006, 0.01), (x, y, top - 0.004), mat="olive", bevel=0.003)
    k.box(g, (w - 0.014, l - 0.014, 0.004), (x, y, top + 0.0005), mat="dark", bevel=0.0)
    # lid swung open over the outboard side, with its carrying handle
    lid = (x - w / 2 - 0.03, y, top - 0.03)
    k.box(g, (0.008, l + 0.004, 0.07), lid, rot=(0, 0.55, 0), mat="olive", bevel=0.003)
    k.bar(g, (lid[0] - 0.01, y - 0.05, lid[2] - 0.006), (lid[0] - 0.01, y + 0.05, lid[2] - 0.006), 0.008, 0.008, mat="olive", bevel=0.002)
    # stiffening ribs and the latch
    for s in (-1, 1):
        k.box(g, (0.004, l - 0.04, 0.008), (x + s * (w / 2 + 0.001), y, top - h * 0.55), mat="olive", bevel=0.001)
    k.box(g, (0.004, 0.03, 0.03), (x - w / 2 - 0.002, y + l / 2 - 0.03, top - 0.03), mat="olive", bevel=0.001)
    # stencils on both ends; the lid hangs over the outboard side
    for s in (-1, 1):
        face = y + s * (l / 2 + 0.0035)
        n = (0, s, 0)
        k.decal(g, "CAL. .50", 0.022, (x, face, top - 0.06), n, mat="stencil")
        k.decal(g, "AP M2  T M17", 0.012, (x, face, top - 0.088), n, mat="stencil")
        k.decal(g, "105 CTGS", 0.012, (x, face, top - 0.11), n, mat="stencil")


# The belt's curve in the (x, z) plane, from inside the can up into the feedway.
BELT_PATH = (
    (CAN["x"] + 0.01, CAN["top"] - 0.05),
    (CAN["x"] + 0.005, 0.085),
    (side_x(-1, -0.004), 0.031),
)
BELT_BASE_Y = FEED_Y - 0.069  # the case bases


CASE = [(0, 0), (0.0102, 0), (0.0102, 0.0028), (0.0089, 0.0036), (0.0089, 0.0052), (0.0101, 0.0064), (0.0098, 0.076), (0.0073, 0.083), (0.0073, 0.099), (0.0, 0.099)]
JACKET = [(0, 0.0985), (0.0065, 0.0985), (0.0065, 0.108), (0.0058, 0.117), (0.0046, 0.125), (0.0, 0.125)]
TIP = [(0, 0.1245), (0.0047, 0.1245), (0.0032, 0.131), (0.0014, 0.1365), (0.0, 0.138)]


def belt_round(k, g, tip):
    """One linked round at the origin: case base at the origin, nose along +Y;
    its link hugs the case at two bands, and the tabs reach one pitch along +X
    to the next round down the belt."""
    k.lathe(g, CASE, 14, (0, 0, 0), AXIS, mat="brass", smooth=50)
    k.lathe(g, JACKET, 14, (0, 0, 0), AXIS, mat="copper", smooth=50)
    k.lathe(g, TIP, 14, (0, 0, 0), AXIS, mat=tip, smooth=50)
    k.disc(g, 0.0033, (0, -0.0004, 0), (0, -1, 0), "brass", depth=0.0012)  # primer
    for h in (0.028, 0.066):
        k.ring(g, 0.0109, 0.0014, (0, h, 0), AXIS, mat="link", segs=12, sides=4)
        k.bar(g, (0.0, h, 0.004), (PITCH, h, 0.004), 0.006, 0.0018, mat="link", bevel=0.0)


def build(k):
    root = C.empty("m2hb")
    receiver(k, "gun")
    back_plate(k, "gun")
    barrel_support(k, "gun")
    slide_rail(k, "gun")
    cradle(k, "gun")
    ammo_can(k, "gun")
    body = k.realise("gun", "m2hb_body", {"dirt": 0.0})
    C.parent_keep(body, root)
    charging_handle(k, "handle")
    hm = k.realise("handle", "charging_handle_mesh", {"dirt": 0.0})
    handle = C.empty("charging_handle", (side_x(-1, 0.012), SLIDE_REST, 0.03), root)
    C.parent_keep(hm, handle)
    C.empty("charging_knob", KNOB, handle)
    rounds = []
    for name, tip in (("belt_round_ap", "tip_black"), ("belt_round_tracer", "tip_red")):
        belt_round(k, name, tip)
        ob = k.realise(name, name, {"dirt": 0.0})
        C.parent_keep(ob, root)
        rounds.append(ob)
    for i, (x, z) in enumerate(BELT_PATH):
        C.empty(f"belt_p{i}", (x, BELT_BASE_Y, z), root)
    barrel(k, "barrel")
    bm = k.realise("barrel", "barrel_mesh", {"dirt": 0.0})
    tube = C.empty("barrel", (0, SUPPORT[1] - 0.02, 0), root)
    C.parent_keep(bm, tube)
    C.empty("muzzle", (0, MUZZLE_Y, 0), tube)
    C.empty("eject", (0, 0.515, REC_BOT - 0.005), root)
    return root, [body, hm, bm, *rounds]


def bake(meshes, tex, work, samples):
    """common.bake_atlas, but the colour pass sees every surface as a
    dielectric: Cycles' diffuse colour of a metal is black, which would bake
    the brass and the bare steel black. Metalness has its own pass."""
    original = C._bake

    def colour_as_dielectric(objs, kind, img, **kw):
        if kind != "DIFFUSE":
            return original(objs, kind, img, **kw)
        saved = []
        for mat in {s.material for ob in objs for s in ob.material_slots}:
            sock = C.Nodes.sock(mat.node_tree.nodes[mat["bsdf"]], "Metallic")
            src = sock.links[0].from_socket if sock.is_linked else None
            saved.append((mat, sock, src, sock.default_value))
            if src:
                mat.node_tree.links.remove(sock.links[0])
            sock.default_value = 0.0
        try:
            return original(objs, kind, img, **kw)
        finally:
            for mat, sock, src, value in saved:
                sock.default_value = value
                if src:
                    mat.node_tree.links.new(src, sock)

    C._bake = colour_as_dielectric
    try:
        return C.bake_atlas(meshes, tex, work, samples=samples)
    finally:
        C._bake = original


# ---------------------------------------------------------------- preview from the loader's eye

# keep in step with web/tank-scene.ts: the mount sits at (0.25, -0.28, -0.35)
# from the camera and the model's origin MOUNT_BACK metres further forward.
MOUNT_BACK = 0.1
EYE = Vector((-0.25, -(0.35 + MOUNT_BACK), 0.28))
FOV = 65.0


def preview(out, angle="eye"):
    scene = bpy.context.scene
    C.use_gpu(scene, 48)
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("sky")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.42, 0.5, 0.62, 1)
    bg.inputs[1].default_value = 0.9
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = 4.0
    sun.angle = math.radians(2)
    sun_ob = bpy.data.objects.new("sun", sun)
    sun_ob.rotation_euler = (math.radians(50), 0, math.radians(150))
    scene.collection.objects.link(sun_ob)
    ground = bpy.data.meshes.new("ground")
    import bmesh as B

    bm = B.new()
    B.ops.create_grid(bm, x_segments=1, y_segments=1, size=60)
    bm.to_mesh(ground)
    gob = bpy.data.objects.new("ground", ground)
    gob.location = (0, 0, -2.9)
    gm = bpy.data.materials.new("ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.09, 0.085, 0.045, 1)
    ground.materials.append(gm)
    scene.collection.objects.link(gob)
    cam = bpy.data.cameras.new("cam")
    cam.sensor_fit = "VERTICAL"
    cam.angle = math.radians(FOV)
    cam.clip_start = 0.05
    cam_ob = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(cam_ob)
    if angle == "eye":
        cam_ob.location = EYE
        direction = Vector((0, 1, 0))
    elif angle == "side":
        cam_ob.location = Vector((-1.25, 0.55, 0.32))
        direction = Vector((1.0, 0.12, -0.28))
    else:  # from the right front, for the retracting slide and barrel
        cam_ob.location = Vector((0.75, 1.15, 0.3))
        direction = Vector((-0.75, -0.8, -0.3))
    cam_ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_ob
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = dict(zip(argv[::2], argv[1::2]))
    out = os.path.abspath(args.get("--out", os.path.join(C.ROOT, "public", "art", "weapons", "m2hb.glb")))
    tex = int(args.get("--tex", 2048))
    C.check_version()
    C.reset_scene()
    k = C.Kit(materials())
    root, meshes = build(k)
    tris = {m.name: sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes}
    print("[tank-art] " + str(tris))
    if "--preview" in args:
        preview(os.path.abspath(args["--preview"]), args.get("--angle", "eye"))
        return
    C.unwrap(meshes, margin=0.003)
    work = tempfile.mkdtemp(prefix="tank-m2hb-")
    files = bake(meshes, tex, work, samples=16)
    final = C.export_material("m2hb_finish", files)
    for ob in meshes:
        ob.data.materials.clear()
        ob.data.materials.append(final)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    C.export_glb(root, out, quality=88)
    print("[tank-art] " + str(dict(out=out, bytes=os.path.getsize(out), work=work)))


if __name__ == "__main__":
    main()
