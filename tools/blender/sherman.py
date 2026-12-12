"""Medium Tank M4A4 (British Sherman V) as fielded in Normandy, 1944.

Numbers from Hunnicutt's tables (via afvdatabase.com) unless noted:
  hull 6.06 m long without gun, 2.62 m wide, 2.74 m over the hatch,
  track centres 2.11 m, ground clearance 0.43 m, fire height 2.24 m,
  bogie centres 1.62 m apart (the lengthened M4A4 hull), 83 T48 shoes of
  6 in (152 mm) pitch and 16.56 in (421 mm) width per track, 13-tooth
  sprocket, turret ring 69 in (1.75 m), glacis 2 in at 56 deg from vertical,
  75 mm gun M3 3.007 m from muzzle to the rear face of the breech, which puts
  the muzzle at the front of the hull (zero gun overhang).
Fit: welded M4A4 hull with direct-vision hoods, one-piece cast differential
housing, heavy-duty VVSS bogies with trailing return rollers and pressed-spoke
wheels, D50878 low-bustle turret with pistol port and split commander's
hatch, M34A1 combination mount (telescope right of the gun, coaxial MG left),
appliqué plates on the sponsons and turret cheek, the M4A4's rectangular
radiator bulge on the rear deck, and British crew stowage.

Coordinates: Blender metres, +X to the tank's right, +Y forward, +Z up, origin
on the ground under the turret ring centre.
"""

import math

import bpy  # noqa: F401  (first: the bpy wheel only exposes bmesh after it)
import bmesh
from mathutils import Matrix, Vector

import common as C

S = (-1, 1)
PI = math.pi

XT = 1.055  # track centre line
TRACK_W = 0.421
PITCH = 0.152
LINK_HALF = 0.0375  # link centre to its wheel-contact face
WHEEL_R = 0.254  # 20 in road wheels
WHEEL_Z = 0.075 + WHEEL_R
WHEEL_DY = 0.42  # half the 33 in wheel spacing within a bogie (2 x 1.616 + 0.84 = 160 in on the ground)
BOGIES = (1.62, 0.0, -1.62)
PIVOT_Z = 0.7  # wheel arm pivots, high enough that the arms show over the tyres
RETURN_DY = -0.44  # trailing return roller over the rear wheel of each bogie
RETURN_Z = 0.93
RETURN_R = 0.115
# Side-view layout measured off the M4 cutaway drawing (Wikimedia Commons, M4A4_cutaway.svg)
# and stretched to the M4A4's bogie spacing: the sprocket sits 0.49 m ahead of the front
# wheel with its centre 0.77 m up, the idler is nearly as high (0.70 m), so the upper run
# goes straight back over the return rollers and the track outline is a trapezoid.
SPROCKET = (2.53, 0.77)
SPROCKET_R = PITCH / (2 * math.sin(PI / 13))  # 13 teeth on a 6 in pitch
IDLER = (-2.80, 0.70)
IDLER_R = 0.265

LOWER_HALF = 0.80  # lower hull side plates between the tracks
UPPER_HALF = 1.29  # sponson sides over the tracks
SPONSON = 1.22  # sponson floor
ROOF = 1.86  # hull roof and engine deck: the turret stands 0.82 m over it, the gun at mid height
RING_Z = ROOF
GLACIS = (2.32, SPONSON, 1.37, ROOF)  # (y, z) at its foot and at the roof line: 56 deg from vertical
DECK_BREAK = -2.2  # the deck drops gently from here to the top of the upper rear plate
REAR_TOP = (-2.86, 1.76)
REAR_FOOT = (-3.0, SPONSON)  # upper rear plate leans forward at the top
BELLY_REAR = (-2.40, 0.43)  # angled lower rear plate up to the rear plate's foot
TRUNNION = (0.78, 2.24)  # gun trunnion axis: forward, height (fire height 88 in)
MUZZLE_Y = 3.0
HOOD_FOOT = 1.80  # where the hood's front face leaves the glacis
HOOD_TOP = ((1.62, 1.88), (0.96, 1.975))  # front and rear of the hood roof (y, z), clear of the gun shield


def gl(y):
    """Height of the glacis plate at forward position y."""
    y0, z0, y1, z1 = GLACIS
    return z0 + (y0 - y) * (z1 - z0) / (y0 - y1)


TILT = math.atan((GLACIS[3] - GLACIS[1]) / (GLACIS[0] - GLACIS[2]))  # from horizontal
GLACIS_N = (0.0, math.sin(TILT), math.cos(TILT))  # outward normal


def on_glacis(y, lift=0.0, x=0.0):
    return (x, y + GLACIS_N[1] * lift, gl(y) + GLACIS_N[2] * lift)


DECK_TILT = math.atan((ROOF - REAR_TOP[1]) / (DECK_BREAK - REAR_TOP[0]))


def deck(y):
    """Height of the engine deck at forward position y."""
    if y >= DECK_BREAK:
        return ROOF
    return ROOF - (DECK_BREAK - y) * math.tan(DECK_TILT)


def on_deck(y, lift):
    """(y, z) of a point lifted off the engine deck along its normal."""
    if y >= DECK_BREAK:
        return (y, ROOF + lift)
    return (y - math.sin(DECK_TILT) * lift, deck(y) + math.cos(DECK_TILT) * lift)


def rear(z):
    """Forward position of the upper rear plate at height z."""
    return REAR_FOOT[0] + (z - REAR_FOOT[1]) * (REAR_TOP[0] - REAR_FOOT[0]) / (REAR_TOP[1] - REAR_FOOT[1])


REAR_TILT = math.atan((REAR_TOP[0] - REAR_FOOT[0]) / (REAR_TOP[1] - REAR_FOOT[1]))  # from vertical


def frame(o, X, Y, Z):
    """Matrix whose columns are the given axes, placed at o."""
    return Matrix(((X[0], Y[0], Z[0], o[0]), (X[1], Y[1], Z[1], o[1]), (X[2], Y[2], Z[2], o[2]), (0, 0, 0, 1)))


def _merge(bm, src):
    me = bpy.data.meshes.new("tmp")
    src.to_mesh(me)
    src.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


# ------------------------------------------------------------ track


def t48_link_bm():
    """One T48 shoe and the connectors at its leading joint, in its own frame:
    X across the track, Y along the run, -Z toward the ground. Rubber chevron
    block bonded to a steel shoe, two rubber-bushed pins, steel end connectors
    with wedge bolts, and the centre guide that runs between the dual wheels."""
    bm = bmesh.new()
    p = PITCH
    shoe = p * 0.74
    # steel shoe body and the rubber block bonded to its ground face
    _merge(bm, C.bm_box((0.36, shoe, 0.026), (0, 0, 0.02)))
    _merge(bm, C.bm_box((0.34, shoe * 0.96, 0.03), (0, 0, -0.008)))
    # chevron: two raised rubber bars meeting at the centre line
    for sx in S:
        _merge(bm, C.bm_box((0.17, 0.038, 0.02), (sx * 0.083, -0.006, -0.032), (0, 0, sx * 0.38)))
    # rubber-bushed pins, front and rear of the shoe
    for y in (-p * 0.37, p * 0.37):
        _merge(bm, C.bm_cyl(0.017, 0.4, 8, (0, y, 0.016), (0, PI / 2, 0)))
    # end connectors clamping this shoe's front pin to the next shoe's rear pin
    for sx in S:
        _merge(bm, C.bm_box((0.034, 0.075, 0.05), (sx * 0.2, p * 0.5, 0.012)))
        _merge(bm, C.bm_cyl(0.013, 0.03, 6, (sx * 0.225, p * 0.5, 0.012), (0, PI / 2, 0)))  # wedge nut
    # centre guide: clamp plus the horn that rides between the wheels
    _merge(bm, C.bm_box((0.05, 0.07, 0.04), (0, p * 0.5, 0.03)))
    _merge(bm, C.bm_hull([(sx * 0.016, y, z) for sx in S for y, z in
                          ((p * 0.5 - 0.035, 0.045), (p * 0.5 + 0.035, 0.045), (p * 0.5 - 0.018, 0.105), (p * 0.5 + 0.018, 0.105))]))
    return bm


# ------------------------------------------------------------ wheels (local: axle along X, +X outward)


def pressed_spoke_wheel(k, g, r=WHEEL_R, gap=0.03, width=0.09, spokes=5, tyre=0.042):
    """Dual 20 in pressed-spoke road wheel. Each half rides on one bearing of the
    arm's spindle; the centre gap takes the wheel arm and the track guides."""
    rim = r - tyre
    for s in S:
        a, b = s * gap, s * (gap + width)
        lo, hi = min(a, b), max(a, b)
        # rubber tyre with rounded shoulders
        prof = [(rim, lo), (r - 0.01, lo), (r, lo + 0.012), (r, hi - 0.012), (r - 0.01, hi), (rim, hi)]
        k.lathe(g, prof, 40, rot=(0, PI / 2, 0), mat="rubber", closed=True, smooth=50)
        # steel rim channel under the tyre
        k.lathe(g, [(rim - 0.022, lo + 0.004), (rim + 0.002, lo + 0.004), (rim + 0.002, hi - 0.004), (rim - 0.022, hi - 0.004)],
                40, rot=(0, PI / 2, 0), mat="paint", closed=True, smooth=50)
        face = hi if s > 0 else lo  # outer face of this half
        web = face - s * 0.028
        # pressed hub boss and spokes, dished inward toward the rim
        k.lathe(g, [(0.0, web - s * 0.02), (0.085, web - s * 0.02), (0.095, web), (0.095, web + s * 0.022), (0.0, web + s * 0.022)],
                32, rot=(0, PI / 2, 0), mat="paint", closed=True, smooth=40)
        for i in range(spokes):
            ang = 2 * PI * (i + 0.5 * (s > 0)) / spokes
            c, sn = math.cos(ang), math.sin(ang)
            t = (-sn, c)  # tangent in the wheel plane
            pts = []
            for rr, half, dx in ((0.088, 0.03, 0.0), (rim - 0.018, 0.048, -s * 0.014)):
                for w in (-half, half):
                    for e in (-0.007, 0.007):
                        pts.append((web + dx + e, c * rr + t[0] * w, sn * rr + t[1] * w))
            k.hull(g, pts, mat="paint", bevel=0.004)
        # hub cap and wheel nuts on the outer half only
        if s > 0:
            k.lathe(g, [(0.0, face + 0.03), (0.035, face + 0.028), (0.055, face + 0.012), (0.06, face - 0.01), (0.0, face - 0.01)],
                    24, rot=(0, PI / 2, 0), mat="steel", smooth=40)
            for i in range(6):
                ang = 2 * PI * i / 6
                k.cyl(g, 0.01, 0.02, (face + 0.004, math.cos(ang) * 0.075, math.sin(ang) * 0.075), rot=(0, PI / 2, 0),
                      mat="steel", segs=6, bevel=0)
    k.cyl_x(g, 0.03, 2 * gap + 0.01, (0, 0, 0), mat="steel", segs=12, bevel=0)  # spindle in the gap


def vvss_sprocket(k, g):
    """13-tooth plain sprocket: two toothed rings on a cast hub; the teeth mesh
    with the track's end connectors at both edges of the track."""
    root = SPROCKET_R - 0.04
    for x in (-0.2, 0.2):
        k.cyl_x(g, root, 0.032, (x, 0, 0), mat="steel", segs=52, bevel=0.003)
        for i in range(13):
            ang = 2 * PI * (i + 0.5) / 13
            c, sn = math.cos(ang), math.sin(ang)
            t = (-sn, c)
            pts = []
            for rr, half in ((root - 0.01, 0.034), (SPROCKET_R + 0.01, 0.024), (SPROCKET_R + 0.032, 0.012)):
                for w in (-half, half):
                    for e in (-0.016, 0.016):
                        pts.append((x + e, c * rr + t[0] * w, sn * rr + t[1] * w))
            k.hull(g, pts, mat="steel", bevel=0.003)
        k.bolts(g, [(x + (0.018 if x > 0 else -0.018), math.cos(2 * PI * i / 13) * (root - 0.03), math.sin(2 * PI * i / 13) * (root - 0.03))
                    for i in range(13)], "x", r=0.011, h=0.014, mat="steel")
    # cast hub drum between the rings, dished outer face, centre cap and bolts
    prof = [(0.0, -0.26), (0.16, -0.26), (0.19, -0.2), (0.2, -0.17), (0.2, 0.17), (0.19, 0.2), (0.15, 0.23), (0.1, 0.26),
            (0.07, 0.3), (0.0, 0.3)]
    k.lathe(g, prof, 40, rot=(0, PI / 2, 0), mat="cast", smooth=45)
    for i in range(10):
        ang = 2 * PI * i / 10
        k.cyl(g, 0.014, 0.03, (0.262, math.cos(ang) * 0.12, math.sin(ang) * 0.12), rot=(0, PI / 2, 0), mat="steel", segs=6, bevel=0)
    for i in range(6):  # ribs from the hub out to the rings, seen through the gaps
        ang = 2 * PI * i / 6
        k.box(g, (0.36, 0.03, 0.05), (0, math.cos(ang) * 0.22, math.sin(ang) * 0.22), rot=(ang - PI / 2, 0, 0), mat="cast", bevel=0.008)


def spoked_idler(k, g, r=IDLER_R):
    """Dual steel-rimmed idler with six pressed spokes per half."""
    for s in S:
        lo, hi = sorted((s * 0.03, s * 0.115))
        k.lathe(g, [(r - 0.03, lo), (r - 0.004, lo), (r, lo + 0.006), (r, hi - 0.006), (r - 0.004, hi), (r - 0.03, hi)], 40,
                rot=(0, PI / 2, 0), mat="steel", closed=True, smooth=50)
        web = (hi if s > 0 else lo) - s * 0.03
        k.lathe(g, [(0.0, web - s * 0.02), (0.08, web - s * 0.02), (0.09, web), (0.09, web + s * 0.02), (0.0, web + s * 0.02)],
                32, rot=(0, PI / 2, 0), mat="paint", closed=True)
        for i in range(6):
            ang = 2 * PI * (i + 0.5 * (s > 0)) / 6
            c, sn = math.cos(ang), math.sin(ang)
            t = (-sn, c)
            pts = []
            for rr, half in ((0.085, 0.026), (r - 0.028, 0.04)):
                for w in (-half, half):
                    for e in (-0.008, 0.008):
                        pts.append((web + e, c * rr + t[0] * w, sn * rr + t[1] * w))
            k.hull(g, pts, mat="paint", bevel=0.004)
    k.lathe(g, [(0.0, 0.17), (0.045, 0.165), (0.06, 0.13), (0.06, -0.13), (0.0, -0.13)], 24, rot=(0, PI / 2, 0), mat="steel")
    k.bolts(g, [(0.14, math.cos(2 * PI * i / 6) * 0.07, math.sin(2 * PI * i / 6) * 0.07) for i in range(6)], "x", r=0.01, h=0.02, mat="steel")


# ------------------------------------------------------------ running gear (static parts)


def vvss_bogie(k, g, sx, yb):
    """Heavy-duty VVSS bogie: cast bracket bolted to the hull side with a track
    skid on top, two volute springs between its legs, two wheel arms on
    pivots whose inner ends bear up on the springs, and the return roller on
    a trailing arm behind the bracket."""
    xc = sx * XT
    xi = sx * (LOWER_HALF + 0.01)
    xo = sx * (XT + 0.115)
    # mounting flange on the hull side
    k.box(g, (0.03, 0.66, 0.46), (sx * (LOWER_HALF + 0.015), yb, 0.84), mat="cast", bevel=0.012)
    k.bolts(g, [(sx * (LOWER_HALF + 0.032), yb + dy, z) for dy in (-0.28, -0.1, 0.1, 0.28) for z in (0.66, 1.02)], "x", r=0.018, h=0.02, mat="steel")
    # bracket top: a cast box spanning out over the track centre
    top = []
    for x in (xi, xo):
        for y, z in ((yb - 0.27, 1.0), (yb + 0.27, 1.0), (yb - 0.25, 0.86), (yb + 0.25, 0.86), (yb - 0.21, 0.78), (yb + 0.21, 0.78)):
            top.append((x, y, z))
    k.hull(g, top, mat="cast", bevel=0.03, segs=3)
    # legs carrying the arm pivots; gusset ribs on the outer face
    for dy in (-1, 1):
        leg = []
        for x in (xc - sx * 0.07, xo):
            for y, z in ((yb + dy * 0.08, 0.82), (yb + dy * 0.24, 0.82), (yb + dy * 0.09, 0.7), (yb + dy * 0.2, 0.68)):
                leg.append((x, y, z))
        k.hull(g, leg, mat="cast", bevel=0.02)
        k.cyl_x(g, 0.06, abs(xo - xc) + 0.09, (xc + sx * 0.02, yb + dy * 0.15, PIVOT_Z), mat="cast", segs=18, bevel=0.008)
        k.cyl_x(g, 0.028, 0.02, (xo + sx * 0.01, yb + dy * 0.15, PIVOT_Z), mat="steel", segs=10, bevel=0)
        k.box(g, (0.025, 0.05, 0.2), (xo + sx * 0.01, yb + dy * 0.12, 0.9), mat="cast", bevel=0.006)
    # track skid riding the upper run, and the skid's bolts
    k.box(g, (0.11, 0.6, 0.03), (xc, yb + 0.02, 1.018), mat="steel", bevel=0.008)
    k.bolts(g, [(xc, yb + dy, 1.036) for dy in (-0.2, 0.0, 0.2)], "z", r=0.012, h=0.01, mat="steel")
    # two volute springs side by side between the legs: telescoping scrolls
    for dx in (-0.058, 0.058):
        for i in range(6):
            rr = 0.056 - i * 0.004
            k.cyl(g, rr, 0.045, (xc + dx, yb, 0.57 + i * 0.04), mat="paint", segs=14, bevel=0.003)
        k.cyl(g, 0.062, 0.022, (xc + dx, yb, 0.81), mat="cast", segs=14, bevel=0.003)
    k.box(g, (0.24, 0.1, 0.04), (xc, yb, 0.55), mat="cast", bevel=0.01)  # spring seat on the gudgeons
    # wheel arms: pivot to spindle, inner gudgeon under the spring seat
    for dy in (-1, 1):
        piv = (xc, yb + dy * 0.15, PIVOT_Z)
        hub = (xc, yb + dy * WHEEL_DY, WHEEL_Z)
        k.bar(g, piv, hub, 0.05, 0.1, mat="cast", bevel=0.012)
        k.cyl_x(g, 0.06, 0.05, hub, mat="cast", segs=16, bevel=0.006)
        k.bar(g, piv, (xc, yb + dy * 0.04, 0.55), 0.06, 0.07, mat="cast", bevel=0.01)
    # trailing return roller on its arm
    ry = yb + RETURN_DY
    k.bar(g, (xc, yb - 0.22, 0.97), (xc, ry, RETURN_Z), 0.05, 0.07, mat="cast", bevel=0.01)
    k.cyl_x(g, 0.04, 0.26, (xc, ry, RETURN_Z), mat="steel", segs=14)
    for s in S:
        lo, hi = sorted((s * 0.025, s * 0.115))
        k.lathe(g, [(0.055, lo), (RETURN_R - 0.004, lo), (RETURN_R, lo + 0.006), (RETURN_R, hi - 0.006), (RETURN_R - 0.004, hi), (0.055, hi)],
                28, loc=(xc, ry, RETURN_Z), rot=(0, PI / 2, 0), mat="steel", closed=True)
    k.cyl_x(g, 0.045, 0.02, (xc + sx * 0.125, ry, RETURN_Z), mat="steel", segs=12, bevel=0)
    return (ry, RETURN_Z, RETURN_R + LINK_HALF)


# ------------------------------------------------------------ hull


def lower_hull(k, H):
    # side plates and belly between the tracks, with the angled lower rear plate
    y0 = GLACIS[0]
    prof = [(y0, 0.47), (y0, SPONSON), REAR_FOOT, BELLY_REAR, (2.1, 0.43)]
    k.hull(H, [(sx * LOWER_HALF, y, z) for sx in S for y, z in prof], bevel=0.02)
    # M4A4 belly blister for the cooling fan, bolted on
    k.box(H, (1.02, 0.66, 0.07), (0, -1.95, 0.41), bevel=0.02)
    k.bolts(H, [(sx * 0.47, -1.95 + dy, 0.37) for sx in S for dy in (-0.25, 0.0, 0.25)], "z", r=0.014, h=0.01)
    # one-piece cast differential and final drive housing ("sharp nose"), carrying on
    # down from the foot of the glacis round to the belly
    prof = [(y0 - 0.02, 1.255), (2.58, 1.2), (2.76, 1.08), (2.87, 0.92), (2.92, 0.76), (2.9, 0.61), (2.82, 0.5), (2.62, 0.43), (y0 - 0.02, 0.43)]
    cy, cz = 2.62, 0.83
    pts = [(sx * 0.8, y, z) for sx in S for y, z in prof]
    pts += [(sx * 0.835, cy + (y - cy) * 0.9, cz + (z - cz) * 0.86) for sx in S for y, z in prof]
    pts += [(0.0, cy + (y - cy) * 1.025, z) for y, z in prof if y > 2.55]
    k.hull(H, pts, mat="cast", bevel=0.035, segs=3, smooth=55)
    # bolted flange where the housing meets the hull
    k.box(H, (1.88, 0.07, 0.04), (0, y0 - 0.01, 1.258), mat="cast", bevel=0.01)
    k.bolts(H, [(x / 10, y0 - 0.01, 1.282) for x in range(-9, 10)], "z", r=0.02, h=0.022, mat="steel")
    for sx in S:
        # final drive housings behind the sprockets
        k.lathe(H, [(0.0, 0.0), (0.24, 0.0), (0.245, 0.012), (0.23, 0.03), (0.0, 0.035)], 32,
                loc=(sx * 0.8, *SPROCKET), rot=(0, sx * PI / 2, 0), mat="cast", smooth=45)
        k.bolts(H, [(sx * 0.835, SPROCKET[0] + math.cos(2 * PI * i / 12) * 0.215, SPROCKET[1] + math.sin(2 * PI * i / 12) * 0.215)
                    for i in range(12)], "x", r=0.013, h=0.014, mat="steel")
        # tow clevises with their pins
        k.box(H, (0.12, 0.14, 0.17), (sx * 0.6, 2.86, 0.62), mat="cast", bevel=0.02)
        k.cyl_x(H, 0.032, 0.2, (sx * 0.6, 2.91, 0.6), mat="steel", segs=12)
        # rear idler brackets bolted to the hull side, the idler axle and the track adjuster
        k.box(H, (0.07, 0.36, 0.26), (sx * 0.835, -2.3, IDLER[1] + 0.04), mat="cast", bevel=0.015)
        k.bar(H, (sx * 0.85, -2.36, IDLER[1] + 0.04), (sx * 0.92, IDLER[0], IDLER[1]), 0.08, 0.12, mat="cast")
        k.strut(H, (sx * 0.86, -2.14, IDLER[1] + 0.16), (sx * 0.92, IDLER[0] + 0.08, IDLER[1] + 0.06), 0.022, mat="steel")
        k.cyl_x(H, 0.06, 0.12, (sx * 0.95, IDLER[0], IDLER[1]), mat="steel", segs=16)


def upper_hull(k, H):
    y0, z0, y1, z1 = GLACIS
    prof = [(y0, z0), (y1, z1), (DECK_BREAK, ROOF), REAR_TOP, REAR_FOOT]
    k.hull(H, [(sx * UPPER_HALF, y, z) for sx in S for y, z in prof], bevel=0.018)
    for sx in S:
        x = sx * UPPER_HALF
        k.weld(H, (x, y0, z0), (x, y1, z1))
        k.weld(H, (x, y0, z0), (x, REAR_FOOT[0], z0))
        k.weld(H, (x, -0.45, z0), (x, -0.45, ROOF))
        k.weld(H, (x, DECK_BREAK, ROOF), (x, *REAR_TOP))
        k.weld(H, (x, *REAR_TOP), (x, *REAR_FOOT))
        k.bolts(H, [(sx * (UPPER_HALF + 0.03), y / 10, SPONSON - 0.01) for y in range(-28, 21, 4)], "x", r=0.014, h=0.012)
    k.weld(H, (-UPPER_HALF, y1, z1), (UPPER_HALF, y1, z1))
    k.weld(H, (-UPPER_HALF, y0, z0), (UPPER_HALF, y0, z0))
    k.weld(H, (-UPPER_HALF, *REAR_TOP), (UPPER_HALF, *REAR_TOP))
    # turret ring splash guard on the roof, low enough to pass under the bustle
    k.lathe(H, [(0.975, ROOF - 0.005), (1.0, ROOF - 0.005), (1.0, ROOF + 0.022), (0.99, ROOF + 0.03), (0.975, ROOF + 0.03)], 80, mat="paint", closed=True)


def hoods(k, H):
    """Driver (left) and co-driver (right) hoods standing out of the 56 deg glacis
    (profile off the cutaway): a raked front face carrying the direct-vision slot
    with its visor propped open, a roof that rises gently toward the turret with a
    periscope and the small hatch on it; the co-driver works the bow machine gun."""
    yf = HOOD_FOOT
    (ya, za), (yb, zb) = HOOD_TOP
    face = math.atan2(za - gl(yf), yf - ya)  # front face from horizontal, about 60 deg
    d = (-math.cos(face), math.sin(face))  # up the face (y, z)
    n = (math.sin(face), math.cos(face))  # out of the face, forward and up
    top = math.atan2(zb - za, ya - yb)  # hood roof rising toward the turret

    def roof_at(y):
        return za + (ya - y) * math.tan(top)

    for c in (-0.6, 0.6):
        out = 1 if c > 0 else -1  # toward the hull side
        pts = []
        for sx in S:
            pts += [(c + sx * 0.27, yf, gl(yf) - 0.03), (c + sx * 0.25, ya, za), (c + sx * 0.25, yb, zb), (c + sx * 0.27, yb - 0.03, ROOF - 0.01)]
        k.hull(H, pts, mat="cast", bevel=0.045, segs=4)
        for sx in S:
            k.weld(H, (c + sx * 0.27, yf, gl(yf)), (c + sx * 0.27, GLACIS[2], ROOF))
        k.weld(H, (c - 0.27, yf + 0.004, gl(yf + 0.004)), (c + 0.27, yf + 0.004, gl(yf + 0.004)))
        # direct-vision slot up the face, the visor hinged above it and propped open
        s = (yf + (ya - yf) * 0.58, gl(yf) + (za - gl(yf)) * 0.58)
        k.box(H, (0.22, 0.03, 0.036), (c, s[0] + n[0] * 0.004, s[1] + n[1] * 0.004), rot=(PI / 2 - face, 0, 0), mat="dark", bevel=0)
        hinge = (s[0] + d[0] * 0.04 + n[0] * 0.02, s[1] + d[1] * 0.04 + n[1] * 0.02)
        k.cyl_x(H, 0.017, 0.3, (c, *hinge), mat="steel", segs=10)
        lift = PI / 2 - face + 0.42  # visor swung out past the face normal
        v = (math.cos(lift), math.sin(lift))
        k.box(H, (0.26, 0.022, 0.1), (c, hinge[0] + v[0] * 0.05, hinge[1] + v[1] * 0.05), rot=(lift - PI / 2, 0, 0), mat="cast", bevel=0.008)
        k.strut(H, (c + 0.15, s[0] + n[0] * 0.01, s[1] + n[1] * 0.01), (c + 0.15, hinge[0] + v[0] * 0.095, hinge[1] + v[1] * 0.095), 0.008, mat="steel", segs=6)
        # periscope on the outboard front corner of the hood roof, with its guard
        qx, qy = c + out * 0.12, ya - 0.17
        qz = roof_at(qy)
        k.box(H, (0.1, 0.15, 0.075), (qx, qy, qz + 0.03), rot=(-top, 0, 0), bevel=0.008)
        k.box(H, (0.085, 0.012, 0.045), (qx, qy + 0.076, qz + 0.035), mat="dark", bevel=0)
        for dx in (-0.065, 0.065):
            k.strut(H, (qx + dx, qy - 0.06, roof_at(qy - 0.06)), (qx + dx, qy + 0.12, qz + 0.1), 0.008, mat="paint", segs=6)
        k.strut(H, (qx - 0.065, qy + 0.12, qz + 0.1), (qx + 0.065, qy + 0.12, qz + 0.1), 0.008, mat="paint", segs=6)
        # small hatch on the hood roof: side hinge, handle
        hy = (ya + yb) / 2 - 0.07
        k.box(H, (0.38, 0.4, 0.024), (c - out * 0.03, hy, roof_at(hy) + 0.012), rot=(-top, 0, 0), bevel=0.008)
        k.strut(H, (c + out * 0.18, hy - 0.18, roof_at(hy - 0.18) + 0.02), (c + out * 0.18, hy + 0.18, roof_at(hy + 0.18) + 0.02), 0.022, mat="steel", segs=10)
        k.bar(H, (c - out * 0.14, hy - 0.08, roof_at(hy - 0.08) + 0.045), (c - out * 0.14, hy + 0.08, roof_at(hy + 0.08) + 0.045), 0.018, 0.018, mat="steel")


def front_fittings(k, H):
    # bow machine gun ball mount centred under the co-driver's hood
    bx, by = 0.6, HOOD_FOOT + 0.2
    base = on_glacis(by, 0.0, bx)
    k.cyl(H, 0.15, 0.05, base, rot=(-TILT, 0, 0), mat="cast", segs=32, bevel=0.01)
    ball = on_glacis(by, 0.05, bx)
    k.add(H, C.bm_sphere(0.1, ball, segs=22, rings=12), "cast", 0.0)
    tip = (bx, ball[1] + 0.36, ball[2] - 0.02)
    k.strut(H, ball, tip, 0.021, mat="steel", segs=12)  # perforated barrel jacket
    for i in range(5):
        t = 0.3 + i * 0.13
        p = [ball[j] + (tip[j] - ball[j]) * t for j in range(3)]
        k.strut(H, (p[0], p[1] - 0.012, p[2]), (p[0], p[1] + 0.012, p[2]), 0.0225, mat="dark", segs=12)
    k.strut(H, tip, (bx, tip[1] + 0.06, tip[2] - 0.003), 0.011, mat="dark", segs=10)
    # headlights in brush guards, siren
    for sx in S:
        x, y = sx * 1.02, 2.12
        g = gl(y)
        k.lathe(H, [(0.0, 0.0), (0.07, 0.0), (0.078, 0.06), (0.075, 0.12), (0.0, 0.12)], 20, loc=(x, y - 0.04, g + 0.13),
                rot=(-PI / 2, 0, 0), mat="steel")
        k.cyl_y(H, 0.062, 0.008, (x, y + 0.085, g + 0.13), mat="dark", segs=20, bevel=0)
        k.strut(H, (x, y, g), (x, y, g + 0.07), 0.016)
        for dx in (-0.12, 0.12):
            k.strut(H, (x + dx, y - 0.1, gl(y - 0.1)), (x + dx, y + 0.15, g + 0.27), 0.012)
        k.strut(H, (x - 0.12, y + 0.15, g + 0.27), (x + 0.12, y + 0.15, g + 0.27), 0.012)
        k.strut(H, (x - 0.12, y + 0.07, g + 0.2), (x + 0.12, y + 0.07, g + 0.2), 0.009)
    sx_, sy_ = -0.8, 2.16
    k.lathe(H, [(0.0, 0.0), (0.07, 0.0), (0.075, 0.08), (0.06, 0.17), (0.0, 0.18)], 20, loc=(sx_, sy_ - 0.06, gl(sy_) + 0.1),
            rot=(-PI / 2, 0, 0), mat="steel")
    k.cyl_y(H, 0.05, 0.01, (sx_, sy_ + 0.12, gl(sy_) + 0.1), mat="dark", segs=18, bevel=0)
    k.box(H, (0.05, 0.08, 0.08), (sx_, sy_, gl(sy_) + 0.04), mat="steel", bevel=0.006)
    # lifting eyes at the glacis corners
    for sx in S:
        k.eye(H, (sx * 1.15, GLACIS[2] - 0.08, ROOF + 0.01), "z")
    # spare T48 shoes hung on the glacis as extra protection, on welded bars
    up = (0.0, -math.cos(TILT), math.sin(TILT))
    down = tuple(-v for v in GLACIS_N)
    y = 2.02
    for i in range(4):
        x = -0.58 + i * PITCH
        bm = t48_link_bm()
        bm.transform(frame(on_glacis(y, 0.036, x), up, (-1, 0, 0), down))
        k.add(H, bm, "rubber", 0.0)
    for dy in (-0.15, 0.15):
        a = on_glacis(y + dy * math.cos(TILT), 0.07, -0.68)
        b = on_glacis(y + dy * math.cos(TILT), 0.07, 0.0)
        k.bar(H, a, b, 0.025, 0.02, mat="paint")
    # sand-shield rails and the front and rear track guards
    for sx in S:
        k.bar(H, (sx * 1.3, GLACIS[0] - 0.02, 1.21), (sx * 1.3, REAR_FOOT[0] + 0.02, 1.21), 0.04, 0.03, mat="paint")
        k.box(H, (0.45, 0.56, 0.012), (sx * 1.07, 2.56, 1.18), rot=(-0.2, 0, 0), bevel=0.003)
        k.box(H, (0.45, 0.3, 0.012), (sx * 1.07, -3.12, 1.19), rot=(0.12, 0, 0), bevel=0.003)
        k.bar(H, (sx * 1.29, 2.82, 1.12), (sx * 1.29, GLACIS[0] - 0.02, 1.23), 0.02, 0.04, mat="paint")


def side_fittings(k, H):
    # appliqué plates over the sponson ammunition racks: two right, one left
    for sx, y0, y1 in ((1, 0.25, 0.95), (1, -0.85, -0.25), (-1, 0.35, 1.0)):
        x = sx * (UPPER_HALF + 0.0125)
        k.box(H, (0.025, y1 - y0, 0.48), (x, (y0 + y1) / 2, 1.55), bevel=0.006)
        for z in (1.31, 1.79):
            k.weld(H, (x, y0, z), (x, y1, z), r=0.009)
        for y in (y0, y1):
            k.weld(H, (x, y, 1.31), (x, y, 1.79), r=0.009)
    # lifting eyes at the rear corners, grab handles
    for sx in S:
        k.eye(H, (sx * 1.16, -2.62, deck(-2.62) + 0.01), "z")
    # tow cable along the left sponson with eye loops and clamps
    cz = 1.66
    k.strut(H, (-1.31, -0.15, cz), (-1.31, -2.6, cz), 0.022, mat="steel", segs=10)
    for y in (-0.15, -2.6):
        k.ring(H, 0.07, 0.018, (-1.31, y + (0.07 if y > -1 else -0.07), cz), rot=(0, PI / 2, 0), mat="steel")
    for y in (-0.6, -1.4, -2.2):
        k.box(H, (0.04, 0.05, 0.08), (-1.305, y, cz), mat="paint", bevel=0.006)


def engine_deck(k, H):
    """M4A4 deck: two big hinged engine doors behind the turret, fuel fillers at
    the edges, a thin air-inlet grille ahead of the break, and the square-cornered
    radiator bulge on the gentle rear slope."""
    for sx in S:
        x = sx * 0.53
        k.box(H, (0.93, 0.98, 0.018), (x, -1.5, ROOF + 0.009), bevel=0.005)
        for y in (-1.15, -1.85):
            k.cyl_y(H, 0.024, 0.16, (sx * 0.08, y, ROOF + 0.02), mat="steel", segs=10)
        k.bar(H, (x - 0.12, -1.93, ROOF + 0.035), (x + 0.12, -1.93, ROOF + 0.035), 0.018, 0.018, mat="steel")
        for y in (-1.0, -2.05):
            k.cyl(H, 0.065, 0.035, (sx * 1.07, y, ROOF + 0.017), mat="steel", segs=20)
            k.cyl(H, 0.028, 0.02, (sx * 1.07, y, ROOF + 0.04), mat="steel", segs=12)
    k.weld(H, (-UPPER_HALF, -0.95, ROOF), (UPPER_HALF, -0.95, ROOF), r=0.009)
    k.weld(H, (-UPPER_HALF, DECK_BREAK, ROOF), (UPPER_HALF, DECK_BREAK, ROOF), r=0.009)
    # thin air-inlet grille across the deck
    gy = DECK_BREAK + 0.1
    k.box(H, (1.9, 0.12, 0.024), (0, gy, ROOF + 0.012), bevel=0.004)
    for i in range(24):
        k.box(H, (0.012, 0.1, 0.03), (-0.92 + i * 0.08, gy, ROOF + 0.024), mat="dark", bevel=0)
    # radiator bulge with its filler cap, lying on the rear slope
    tilt = (DECK_TILT, 0, 0)
    ry = (DECK_BREAK + REAR_TOP[0]) / 2 - 0.03
    k.box(H, (2.2, 0.36, 0.1), (0, *on_deck(ry, 0.05)), rot=tilt, bevel=0.008)
    k.cyl(H, 0.07, 0.04, (0.0, *on_deck(ry + 0.02, 0.12)), rot=tilt, mat="steel", segs=20)
    k.bolts(H, [(x / 10, *on_deck(y, 0.1)) for x in range(-10, 11, 2) for y in (ry + 0.15, ry - 0.15)], "z", r=0.012, h=0.008)
    # pioneer tools along the deck edges: shovel, crowbar, axe
    k.strut(H, (-1.2, -1.38, ROOF + 0.03), (-1.2, -2.12, ROOF + 0.03), 0.016, mat="paint")
    k.box(H, (0.17, 0.24, 0.02), (-1.2, -1.24, ROOF + 0.025), bevel=0.004, mat="steel")
    k.strut(H, (1.2, -1.05, ROOF + 0.03), (1.2, -2.15, ROOF + 0.03), 0.014, mat="steel")
    k.strut(H, (1.12, -1.22, ROOF + 0.03), (1.12, -1.92, ROOF + 0.03), 0.017, mat="paint")
    k.box(H, (0.07, 0.13, 0.07), (1.12, -1.2, ROOF + 0.04), mat="steel", bevel=0.01)
    for y in (-1.5, -1.95):
        for x in (-1.2, 1.2):
            k.box(H, (0.06, 0.04, 0.04), (x, y, ROOF + 0.03), mat="steel", bevel=0.004)


def rear_plate(k, H):
    """Upper rear plate leaning forward at the top with the tail lights, square
    air cleaners and the British stowage bin; the angled lower rear plate under it
    with the exhaust deflector and towing pintle."""
    rot = (-REAR_TILT, 0, 0)
    n = (-math.cos(REAR_TILT), math.sin(REAR_TILT))  # out of the plate, rearward

    def on_rear(z, out):
        return (rear(z) + n[0] * out, z + n[1] * out)

    for sx in S:
        k.box(H, (0.1, 0.06, 0.07), (sx * 1.02, *on_rear(1.64, 0.03)), rot=rot, mat="steel", bevel=0.01)
        k.box(H, (0.07, 0.012, 0.045), (sx * 1.02, *on_rear(1.64, 0.062)), rot=rot, mat="dark", bevel=0)
        for x in (0.94, 1.1):
            k.strut(H, (sx * x, *on_rear(1.58, 0.0)), (sx * x, *on_rear(1.7, 0.11)), 0.01)
        # square air cleaners and their intake pipes
        c = on_rear(1.36, 0.13)
        k.box(H, (0.3, 0.24, 0.42), (sx * 0.72, *c), rot=rot, bevel=0.02)
        k.box(H, (0.32, 0.03, 0.03), (sx * 0.72, *on_rear(1.58, 0.13)), rot=rot, mat="steel", bevel=0.005)
        for z in (1.25, 1.47):
            k.box(H, (0.32, 0.25, 0.02), (sx * 0.72, *on_rear(z, 0.13)), rot=rot, mat="steel", bevel=0.004)
        k.strut(H, (sx * 0.72, *on_rear(1.58, 0.1)), (sx * 0.72, *on_rear(1.7, 0.0)), 0.045, mat="rubber", segs=12)
    # British stowage bin between the air cleaners
    k.box(H, (1.0, 0.3, 0.38), (0, *on_rear(1.5, 0.16)), rot=rot, bevel=0.015)
    k.box(H, (1.02, 0.32, 0.03), (0, *on_rear(1.7, 0.16)), rot=rot, bevel=0.008)
    for x in (-0.35, 0.35):
        k.box(H, (0.06, 0.02, 0.08), (x, *on_rear(1.58, 0.32)), rot=rot, mat="steel", bevel=0.004)
    # exhaust deflector under the overhang of the rear plate
    k.hull(H, [(sx * 0.5, y, z) for sx in S for y, z in [(-2.95, 1.17), (-3.14, 1.12), (-3.2, 1.0), (-3.1, 0.93), (-2.88, 1.08)]],
           bevel=0.01, smooth=50)
    # towing pintle on the angled lower rear plate
    py = BELLY_REAR[0] + (0.8 - BELLY_REAR[1]) * (REAR_FOOT[0] - BELLY_REAR[0]) / (REAR_FOOT[1] - BELLY_REAR[1])
    k.box(H, (0.18, 0.16, 0.13), (0, py - 0.05, 0.8), mat="steel", bevel=0.02)
    k.cyl(H, 0.05, 0.18, (0, py - 0.14, 0.8), mat="steel", segs=14)


def stowage(k, H):
    # bedroll and tarpaulin strapped on the radiator bulge, crew kit bags on the doors
    ry = (DECK_BREAK + REAR_TOP[0]) / 2 - 0.03
    y, z = on_deck(ry, 0.24)
    k.cyl_x(H, 0.15, 1.75, (0, y, z), mat="canvas", segs=28, bevel=0.03, scale=(0.85, 1, 1))
    for x in (-0.6, 0.0, 0.6):
        k.ring(H, 0.152, 0.012, (x, y, z), rot=(0, PI / 2, 0), mat="rubber", segs=28, sides=4)
    for x, y, w in ((-0.6, -1.78, 0.42), (0.55, -1.74, 0.36)):
        k.box(H, (w, 0.3, 0.22), (x, y, ROOF + 0.12), mat="canvas", bevel=0.07, segs=3)
        k.bar(H, (x - w / 2, y, ROOF + 0.23), (x + w / 2, y, ROOF + 0.23), 0.04, 0.008, mat="rubber")


def markings(k, H):
    """Fictional only: bridge-class discs, a crew-painted name."""
    dy = 1.6
    base = on_glacis(dy, 0.004, -0.98)
    k.disc(H, 0.1, base, GLACIS_N, "mark_yellow")
    k.decal(H, "30", 0.1, on_glacis(dy, 0.0075, -0.98), GLACIS_N, "mark_black")
    for sx in S:
        k.decal(H, "BRAMBLE", 0.17, (sx * (UPPER_HALF + 0.0045), -1.55, 1.5), (sx, 0, 0), "mark_white")


# ------------------------------------------------------------ turret


# Side profile of the D50878 low-bustle turret off the cutaway: the roof is only about
# 1.2 m long because the front slopes back steeply above the gun shield and the bustle
# is chamfered all round its top; the walls lean in toward the roof.
TURRET_RINGS = [  # z, half width, forward reach, rearward reach (plan superellipse)
    (1.87, 0.93, 0.93, 0.93),  # on the ring; the bustle overhangs the deck above it
    (1.905, 0.962, 0.955, 0.985),
    (1.97, 0.985, 0.975, 1.05),
    (2.05, 0.99, 0.975, 1.085),
    (2.17, 0.985, 0.965, 1.1),
    (2.3, 0.97, 0.93, 1.1),
    (2.38, 0.955, 0.84, 1.095),
    (2.45, 0.935, 0.71, 1.07),
    (2.52, 0.9, 0.64, 1.02),
    (2.58, 0.86, 0.6, 0.955),
    (2.63, 0.815, 0.56, 0.885),
    (2.66, 0.77, 0.515, 0.83),
    (2.68, 0.7, 0.47, 0.78),
]
TURRET_N = 2.85
# The loader's .50 pintle on the turret roof (x right, y forward), clear of the
# ventilator dome and the commander's hatch; the game reads it as LOADER_ROOF.
ROOF_M2 = (-0.38, -0.72)
TURRET_CY = -0.03
ROOF_T = TURRET_RINGS[-1][0]


def ring_at(z):
    """Half width, forward and rearward reach of the turret wall at height z."""
    for (za, *a), (zb, *b) in zip(TURRET_RINGS, TURRET_RINGS[1:]):
        if za <= z <= zb:
            t = (z - za) / (zb - za)
            return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
    return tuple(TURRET_RINGS[-1][1:] if z > ROOF_T else TURRET_RINGS[0][1:])


def turret_wall(angle, z):
    """Point on the turret shell at plan angle (0 = forward, +pi/2 = right) and
    height z, with its outward plan normal."""
    hx, fr, rr = ring_at(z)
    c, s = math.cos(angle), math.sin(angle)
    e = 2 / TURRET_N
    x = hx * math.copysign(abs(s) ** e, s)
    y = (fr if c > 0 else rr) * math.copysign(abs(c) ** e, c) + TURRET_CY
    n = Vector((math.copysign(abs(s) ** (2 - e), s) / hx, math.copysign(abs(c) ** (2 - e), c) / (fr if c > 0 else rr), 0)).normalized()
    return Vector((x, y, z)), n


def turret(k, T):
    rings = [C.superellipse(z, hx, f, r, TURRET_N, 96, cy=TURRET_CY) for z, hx, f, r in TURRET_RINGS]
    k.add(T, C.bm_loft(rings), "cast", 0.0, smooth=55)
    # casting parting line round the wall and the weld fillet at the base
    band = []
    for z, grow in ((2.09, 0.002), (2.1, 0.007), (2.11, 0.002)):
        hx, f, r = ring_at(z)
        band.append(C.superellipse(z, hx + grow, f + grow, r + grow, TURRET_N, 96, cy=TURRET_CY))
    k.add(T, C.bm_loft(band), "cast", 0.0, smooth=70)
    k.cyl(T, 0.95, 0.06, (0, 0, RING_Z + 0.01), mat="paint", segs=72)
    # gun opening in the front wall: a recessed cylindrical face behind the rotor shield
    ty, tz = TRUNNION
    pts = []
    for deg in range(-40, 41, 5):
        a = math.radians(deg)
        for x in (-0.52, 0.52):
            for R in (0.17, 0.2):
                pts.append((x, ty + R * math.cos(a), tz + R * math.sin(a)))
    k.hull(T, pts, mat="dark", bevel=0.0)
    # cheek appliqué over the gunner's right front, where the casting was ground thin
    pts = []
    for deg in range(28, 66, 6):
        for z in (2.06, 2.18, 2.3):
            p, n = turret_wall(math.radians(deg), z)
            for d in (-0.005, 0.03):
                pts.append(tuple(p + n * d))
    k.hull(T, pts, mat="cast", bevel=0.012)
    # pistol port plug on the left wall
    p, n = turret_wall(math.radians(-100), 2.3)
    k.disc(T, 0.09, tuple(p + n * 0.01), tuple(n), "cast", depth=0.05)
    k.disc(T, 0.045, tuple(p + n * 0.04), tuple(n), "steel", depth=0.03)
    # commander's split hatch with its ring, hinges and handles, thrown open:
    # the gunner rides head and shoulders out of it. Each half swings up about
    # its hinge at the outer edge; the front one stands leaning forward, the
    # rear one lies back over the bustle, both clear of the periscope and the
    # loader's .50.
    hx_, hy_ = 0.32, -0.32
    roof = ROOF_T
    k.cyl(T, 0.3, 0.08, (hx_, hy_, roof - 0.005), mat="cast", segs=48, bevel=0.012)
    k.ring(T, 0.29, 0.012, (hx_, hy_, roof + 0.035), mat="paint", segs=48)
    # the open hatch: dark inside the ring
    k.cyl(T, 0.262, 0.01, (hx_, hy_, roof + 0.036), mat="dark", segs=48, bevel=0.0)
    for sy in S:
        hinge = Vector((0, hy_ + sy * 0.25, roof + 0.05))
        swing = Matrix.Rotation(-sy * math.radians(125 if sy > 0 else 163), 4, "X")

        def opened(p):
            return tuple(hinge + swing @ (Vector(p) - hinge))

        pts = []
        for i in range(25):
            a = PI * i / 24
            for z in (roof + 0.035, roof + 0.062):
                pts.append(opened((hx_ + math.cos(a) * 0.262, hy_ + sy * (0.006 + math.sin(a) * 0.262), z)))
        k.hull(T, pts, mat="paint", bevel=0.006)
        k.bar(T, opened((hx_ - 0.08, hy_ + sy * 0.13, roof + 0.075)), opened((hx_ + 0.08, hy_ + sy * 0.13, roof + 0.075)), 0.016, 0.016, mat="steel")
        for x in (hx_ - 0.08, hx_ + 0.08):
            k.hull(T, [opened((x + dx, hy_ + sy * 0.13 + dy, roof + 0.05 + dz)) for dx in (-0.008, 0.008) for dy in (-0.008, 0.008) for dz in (0, 0.03)], mat="steel", bevel=0.003)
        k.cyl_x(T, 0.02, 0.16, (hx_, hy_ + sy * 0.25, roof + 0.05), mat="steel", segs=10)
    # periscopes: gunner's (right, linked to the gun) and loader's (left), with guards
    for x, y in ((0.36, 0.2), (-0.36, 0.16)):
        k.cyl(T, 0.1, 0.04, (x, y, roof), mat="cast", segs=24, bevel=0.008)
        k.box(T, (0.12, 0.2, 0.1), (x, y, roof + 0.07), bevel=0.012)
        k.box(T, (0.1, 0.012, 0.05), (x, y + 0.104, roof + 0.08), mat="dark", bevel=0)
        k.box(T, (0.16, 0.035, 0.12), (x, y + 0.15, roof + 0.07), bevel=0.008)
        for dx in (-0.08, 0.08):
            k.strut(T, (x + dx, y - 0.1, roof + 0.01), (x + dx, y + 0.14, roof + 0.16), 0.008, mat="paint", segs=6)
    # ventilator dome on the bustle roof, 2 in smoke mortar, two aerial bases (No. 19 set)
    vx, vy = -0.26, -0.52
    k.cyl(T, 0.15, 0.03, (vx, vy, roof), mat="cast", segs=32)
    k.add(T, C.bm_sphere(0.12, (vx, vy, roof + 0.02), (1, 1, 0.55)), "cast", 0.0)
    for i in range(8):
        a = 2 * PI * i / 8
        k.box(T, (0.012, 0.035, 0.02), (vx + math.cos(a) * 0.12, vy + math.sin(a) * 0.12, roof + 0.03), rot=(0, 0, a), mat="dark", bevel=0)
    k.cyl(T, 0.045, 0.17, (-0.46, 0.2, roof + 0.06), rot=(-0.75, 0.25, 0), mat="steel", segs=16)
    k.cyl(T, 0.065, 0.05, (-0.46, 0.14, roof + 0.0), mat="cast", segs=20)
    # No. 19 set aerial bases on the chamfered top of the bustle. The whips are
    # bowed back and tied down to the stowage bin, as crews did to keep them off
    # branches and wires: standing up they would cut through the loader's view
    # over the .50 from the left rear of the roof.
    for sx in (-1, 1):
        p, n = turret_wall(sx * math.radians(152), 2.57)
        k.cyl(T, 0.06, 0.12, tuple(p - n * 0.02), mat="steel", segs=16)
        k.cyl(T, 0.035, 0.08, tuple(p - n * 0.02 + Vector((0, 0, 0.09))), mat="dark", segs=12)
        b0 = p - n * 0.02 + Vector((0, 0, 0.12))
        tie = Vector((sx * 0.4, -1.42, 2.375))  # the bin's top rear edge
        c1, c2 = b0 + Vector((0, 0.0, 0.32)), tie + Vector((0, 0.12, 0.36))
        whip = [b0 * (1 - t) ** 3 + c1 * 3 * (1 - t) ** 2 * t + c2 * 3 * (1 - t) * t * t + tie * t ** 3 for t in (i / 14 for i in range(15))]
        for a, b in zip(whip, whip[1:]):
            k.strut(T, tuple(a), tuple(b), 0.006, mat="dark", segs=6)
        k.box(T, (0.05, 0.03, 0.025), tuple(tie + Vector((0, 0.005, -0.004))), mat="steel", bevel=0.004)
    # lifting eyes
    for sx in S:
        for deg in (70, 150):
            p, n = turret_wall(sx * math.radians(deg), 2.5)
            k.eye(T, tuple(p + n * 0.01), "x")
    # .50 cal M2 on its pintle, cocked up for air defence as in the official M4A4
    # photographs: socket, post, cradle, receiver with feed cover and spade grips,
    # jacketed heavy barrel, ammunition box on the left. Here it stands at the
    # left rear of the roof, the loader's side, since he works it from the roof
    # with the gunner up in the commander's hatch; its own node ("roof_m2",
    # mount ROOF_M2) so the loader's first-person gun can stand in for it.
    shell, T = T, "roof_gun"
    px, py = ROOF_M2
    k.cyl(T, 0.05, 0.05, (px, py, roof + 0.01), mat="cast", segs=16)
    k.cyl(T, 0.024, 0.24, (px, py, roof + 0.14), mat="steel", segs=12)
    piv = Vector((px, py, roof + 0.29))
    k.box(T, (0.13, 0.07, 0.06), tuple(piv - Vector((0, 0, 0.02))), mat="steel", bevel=0.008)
    el = math.radians(30)
    fwd = Vector((0, math.cos(el), math.sin(el)))
    up = Vector((0, -math.sin(el), math.cos(el)))
    rot = (el, 0, 0)
    rc = piv + up * 0.06 - fwd * 0.04
    k.box(T, (0.1, 0.56, 0.13), tuple(rc), rot=rot, mat="steel", bevel=0.01)
    k.box(T, (0.11, 0.2, 0.03), tuple(rc + up * 0.075 + fwd * 0.08), rot=rot, mat="steel", bevel=0.006)
    k.lathe(T, [(0, 0), (0.034, 0), (0.034, 0.26), (0.027, 0.28), (0.022, 0.28), (0.022, 1.02), (0.028, 1.04), (0.028, 1.1), (0.012, 1.1), (0, 1.07)],
            20, loc=tuple(rc + fwd * 0.27), rot=(el - PI / 2, 0, 0), mat="steel")
    for i in range(6):
        k.box(T, (0.072, 0.025, 0.01), tuple(rc + fwd * (0.31 + i * 0.042) + up * 0.033), rot=rot, mat="dark", bevel=0)
    for dx in (-0.045, 0.045):
        g0 = rc - fwd * 0.28 + Vector((dx, 0, 0))
        k.strut(T, tuple(g0), tuple(g0 - fwd * 0.08 - up * 0.07), 0.014, mat="dark", segs=8)
    k.box(T, (0.1, 0.27, 0.18), tuple(rc - Vector((0.13, 0, 0)) - up * 0.04), rot=rot, mat="paint", bevel=0.008)
    k.box(T, (0.06, 0.02, 0.012), tuple(rc - Vector((0.13, 0, 0)) + up * 0.055), rot=rot, mat="steel", bevel=0.002)
    # British crews' stowage bin welded to the back of the bustle
    T = shell
    k.box(T, (0.92, 0.3, 0.32), (0.0, -1.28, 2.2), bevel=0.012)
    k.box(T, (0.95, 0.33, 0.025), (0.0, -1.28, 2.37), bevel=0.006)
    for x in (-0.3, 0.3):
        k.box(T, (0.05, 0.02, 0.07), (x, -1.435, 2.29), mat="steel", bevel=0.004)
        k.bar(T, (x, -1.1, 2.08), (x, -1.14, 2.08), 0.04, 0.05, mat="paint")
    for sx in S:  # fictional turret number
        p, n = turret_wall(sx * math.radians(95), 2.22)
        k.decal(T, "21", 0.26, tuple(p + n * 0.006), tuple(n), "mark_white")


def gun(k, G):
    """M34A1 combination mount on the trunnions: the wide rotor shield, the full
    face gun shield with its barrel collar, the coaxial .30 port to the left of
    the gun and the telescope aperture to the right, and the 75 mm M3 tube."""
    ty, tz = TRUNNION

    def arc(r, deg):
        a = math.radians(deg)
        return ty + r * math.cos(a), tz + r * math.sin(a)

    # rotor shield (2 in): a curved casting about the trunnion axis, with cheeks
    pts = []
    for deg in range(-40, 43, 4):
        for R in (0.21, 0.26):
            y, z = arc(R, deg)
            for x in (-0.5, 0.5):
                pts.append((x, y, z))
    k.hull(G, pts, mat="cast", bevel=0.025, segs=3, smooth=50)
    for sx in S:
        k.hull(G, [(sx * x, *arc(R, deg)) for x in (0.47, 0.53) for R in (0.08, 0.25) for deg in (-38, 40)], mat="cast", bevel=0.015)
    # gun shield (3 in), bolted to the rotor
    pts = []
    for deg in range(-30, 35, 4):
        for R in (0.26, 0.34):
            y, z = arc(R, deg)
            for sx in S:
                w = 0.37 - 0.04 * (abs(deg) / 32) ** 2
                pts.append((sx * w, y, z))
    k.hull(G, pts, mat="cast", bevel=0.03, segs=3, smooth=40)
    k.bolts(G, [(x, *arc(0.345, deg)) for x in (-0.33, 0.33) for deg in (-22, 0, 24)], "y", r=0.017, h=0.012, mat="cast")
    # barrel collar standing out of the shield
    k.lathe(G, [(0.0, 0.0), (0.125, 0.0), (0.122, 0.05), (0.105, 0.1), (0.09, 0.13), (0.0, 0.13)], 32,
            loc=(0, ty + 0.33, tz), rot=(-PI / 2, 0, 0), mat="cast", smooth=45)
    # coaxial .30 port left of the gun, telescope aperture right and above
    cx, cz = -0.2, tz - 0.015
    k.cyl_y(G, 0.045, 0.05, (cx, ty + 0.355, cz), mat="cast", segs=16, bevel=0.006)
    k.cyl_y(G, 0.022, 0.008, (cx, ty + 0.382, cz), mat="dark", segs=12, bevel=0)
    k.strut(G, (cx, ty + 0.37, cz), (cx, ty + 0.44, cz), 0.012, mat="dark", segs=10)
    sx_, sz = 0.27, tz + 0.075
    k.cyl_y(G, 0.04, 0.04, (sx_, ty + 0.345, sz), mat="cast", segs=16, bevel=0.006)
    k.cyl_y(G, 0.022, 0.006, (sx_, ty + 0.368, sz), mat="dark", segs=12, bevel=0)
    # lifting eyes on top of the shield
    for x in (-0.22, 0.22):
        k.ring(G, 0.035, 0.01, (x, *arc(0.31, 30)), rot=(0, PI / 2, 0), mat="cast")
    # 75 mm M3: tapering tube with a slight swell at the muzzle
    b0 = ty + 0.44
    L = MUZZLE_Y - b0
    prof = [(0.0, 0.0), (0.075, 0.0), (0.072, 0.3), (0.066, 0.8), (0.061, L - 0.3), (0.059, L - 0.15), (0.063, L - 0.12),
            (0.064, L - 0.02), (0.06, L), (0.0375, L), (0.0375, L - 0.2), (0.0, L - 0.2)]
    k.lathe(G, prof, 36, loc=(0, b0, tz), rot=(-PI / 2, 0, 0), mat="paint", smooth=40)
    k.cyl_y(G, 0.0374, 0.004, (0, MUZZLE_Y - 0.198, tz), mat="dark", segs=20, bevel=0)


# ------------------------------------------------------------ build


def build(k):
    H = "hull"
    lower_hull(k, H)
    upper_hull(k, H)
    hoods(k, H)
    front_fittings(k, H)
    side_fittings(k, H)
    engine_deck(k, H)
    rear_plate(k, H)
    stowage(k, H)
    markings(k, H)

    RG = "gear"
    rollers = []
    for sx in S:
        for yb in BOGIES:
            rollers.append(vvss_bogie(k, RG, sx, yb))
    k.realise(RG, "running_gear", {"dirt": 0.55})

    pressed_spoke_wheel(k, "roadwheel")
    rw = k.realise("roadwheel", "roadwheel_mesh", {"dirt": 0.8})
    vvss_sprocket(k, "sprocket")
    sp = k.realise("sprocket", "sprocket_mesh", {"dirt": 0.6})
    spoked_idler(k, "idler")
    idl = k.realise("idler", "idler_mesh", {"dirt": 0.7})

    circles = [(*SPROCKET, SPROCKET_R), (*IDLER, IDLER_R + LINK_HALF)] + sorted(set(rollers))
    wheels = []
    for yb in BOGIES:
        for dy in (-WHEEL_DY, WHEEL_DY):
            circles.append((yb + dy, WHEEL_Z, WHEEL_R + LINK_HALF))
            wheels.append((rw, (yb + dy, WHEEL_Z), WHEEL_R))
    wheels.append((sp, SPROCKET, SPROCKET_R))
    wheels.append((idl, IDLER, IDLER_R))

    k.add("link", t48_link_bm(), "rubber", 0.0)
    link = k.realise("link", "track_link", {"dirt": 1.0})

    turret(k, "turret")
    gun(k, "gun")
    return dict(xt=XT, trunnion=TRUNNION, muzzle=MUZZLE_Y, ring_z=RING_Z, circles=circles, wheels=wheels, link=link, pitch=PITCH)
