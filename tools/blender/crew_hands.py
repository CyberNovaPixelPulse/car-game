"""The crew's own arms for the first-person views: leather work gloves and the
sleeves of the tanker's jacket, with its knit wrist cuffs.

The glove is modelled open, as one smooth leather surface (the finger and
palm volumes fused by a voxel remesh and relaxed), with stitched points on
the back and a welted cuff baked in. It carries shape keys for the hand
shapes the game blends between: `relaxed`; `grip` (fingers and thumb wrapped
round a 38 mm handle across the palm: the driver's steering levers, the
M2's spade grips); `cradle` (round the side of a 75 mm round's case lying
across the palm); `fist` (ramming the round home); `hook` (fingers crooked
over the M2's charging knob or a belt). Each key is the open glove skinned
to its finger joints and posed, so the leather follows the bones; the grip
and cradle curls are solved so the fingers lie on the cylinder they hold.
The left glove is the right one mirrored.

Game axes (three.js): glove origin at the wrist, fingers along +Y, the back
of the hand toward +Z (the palm faces -Z), thumb toward -X on the right
glove. `glove_R_grip` / `glove_R_cradle` (and `_L`) mark the axis of the
handle and of the case each shape holds, both running along X. Sleeves run
along +Y from their origin: `sleeve_upper` from the shoulder to the elbow
(0.33 m), `sleeve_fore` from the elbow to the wrist (0.31 m), with the
inside of the elbow toward -Z on both.

python3 tools/blender/crew_hands.py -- [--out public/art/crew/hands.glb]
    [--tex 1024] [--preview out.png --pose grip]
"""

import math
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402  (first: the bpy wheel only exposes bmesh after it)
import bmesh  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common as C  # noqa: E402

PI = math.pi
UPPER = 0.33
FORE = 0.31
# Game axes (x right, y along the fingers, z out of the back of the hand) to
# Blender's, so that the glTF exporter hands the game its own axes back.
G2B = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
B2G = G2B.inverted()

# The right glove's bones, game axes, metres from the wrist. Splay tilts a
# finger toward +X (degrees); radii are the gloved finger's, segment by segment.
FINGERS = [
    dict(name="index", mcp=(-0.029, 0.089, 0.003), lengths=(0.043, 0.026, 0.022), radii=(0.0104, 0.0097, 0.0091), splay=-5.0),
    dict(name="middle", mcp=(-0.009, 0.093, 0.004), lengths=(0.047, 0.029, 0.024), radii=(0.0106, 0.0099, 0.0093), splay=-1.0),
    dict(name="ring", mcp=(0.011, 0.090, 0.003), lengths=(0.044, 0.027, 0.023), radii=(0.0101, 0.0095, 0.0089), splay=3.0),
    dict(name="little", mcp=(0.029, 0.082, 0.001), lengths=(0.034, 0.021, 0.020), radii=(0.0091, 0.0086, 0.0081), splay=8.0),
]
THUMB = dict(cmc=(-0.017, 0.012, -0.004), mcp=(-0.046, 0.043, -0.016), lengths=(0.031, 0.027),
             radii=(0.0136, 0.0121, 0.0112), dir=(-0.27, 0.85, -0.45))
PALM_FRONT = 0.016  # palm surface ahead (-Z) of the bones
HANDLE = 0.019  # 38 mm: lever handles and spade grips
CASE = 0.0425  # 75 mm round's case
GRIP_AT = (0.0, 0.074, -(PALM_FRONT + HANDLE))
CRADLE_AT = (0.0, 0.056, -(PALM_FRONT + CASE))


def unit(v):
    v = np.asarray(v, dtype=float)
    return v / np.linalg.norm(v)


# ---------------------------------------------------------------- bones


def finger_joints(f):
    s = math.radians(f["splay"])
    d = np.array([math.sin(s), math.cos(s), 0.0])
    j = [np.array(f["mcp"], dtype=float)]
    for length in f["lengths"]:
        j.append(j[-1] + d * length)
    return j, d


def thumb_joints():
    d = unit(THUMB["dir"])
    j = [np.array(THUMB["cmc"], dtype=float), np.array(THUMB["mcp"], dtype=float)]
    for length in THUMB["lengths"]:
        j.append(j[-1] + d * length)
    return j, d


def bones():
    """Segments the leather is skinned to: (bone, a, b, radius)."""
    out = []
    wrist = np.zeros(3)
    for f in FINGERS:
        j, _ = finger_joints(f)
        out.append(("palm", wrist + (j[0][0] * 0.6, 0.0, 0.0), j[0], 0.0135))
        for k in range(3):
            out.append((f"{f['name']}{k}", j[k], j[k + 1], f["radii"][k]))
    out.append(("palm", np.array((0, -0.06, 0.0)), wrist, 0.03))
    t, _ = thumb_joints()
    out.append(("thumb0", t[0], t[1], 0.016))
    out.append(("thumb1", t[1], t[2], THUMB["radii"][1]))
    out.append(("thumb2", t[2], t[3], THUMB["radii"][2]))
    return out


def rot(axis, degrees, about):
    a = math.radians(degrees)
    x, y, z = unit(axis)
    c, s, k = math.cos(a), math.sin(a), 1 - math.cos(a)
    r = np.array([
        [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
        [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
        [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
    ])
    m = np.eye(4)
    m[:3, :3] = r
    m[:3, 3] = np.asarray(about) - r @ np.asarray(about)
    return m


PALM_CENTRE = np.array((0.004, 0.064, -0.03))


def pose_matrices(pose):
    """Bone -> 4x4 transform (game axes) for a pose:
    {'fingers': [(mcp, pip, dip) per finger], 'thumb': (opposition, mcp, ip)}."""
    mats = {"palm": np.eye(4)}
    for f, (mcp, pip, dip) in zip(FINGERS, pose["fingers"]):
        j, d = finger_joints(f)
        hinge = np.cross(d, (0.0, 0.0, 1.0))
        # Curling toward the palm (-Z) turns about the hinge the negative way.
        m0 = rot(hinge, -mcp, j[0])
        m1 = m0 @ rot(hinge, -pip, j[1])
        m2 = m1 @ rot(hinge, -dip, j[2])
        mats[f"{f['name']}0"], mats[f"{f['name']}1"], mats[f"{f['name']}2"] = m0, m1, m2
    opp, mcp, ip = pose["thumb"]
    t, d = thumb_joints()
    # Opposition swings the thumb across the palm about its long axis.
    m0 = rot((0.15, 1.0, 0.0), -opp, t[0])
    flex1 = np.cross(d, PALM_CENTRE - t[1])
    flex2 = np.cross(d, PALM_CENTRE - t[2])
    m1 = m0 @ rot(flex1, mcp, t[1])
    m2 = m1 @ rot(flex2, ip, t[2])
    mats["thumb0"], mats["thumb1"], mats["thumb2"] = m0, m1, m2
    return mats


def solve_wrap(f, centre, radius):
    """Curl (mcp, pip, dip) that lays a finger on a cylinder along X."""
    j, d = finger_joints(f)
    y0, z0 = j[0][1], j[0][2]
    cy, cz = centre[1], centre[2]
    R = radius + np.mean(f["radii"])
    g = np.radians(np.arange(0, 112, 2.0))
    mcp, pip, dip = np.meshgrid(g[g <= math.radians(100)], g, g[g <= math.radians(80)], indexing="ij")
    a = [mcp, mcp + pip, mcp + pip + dip]
    y, z = np.full(mcp.shape, y0), np.full(mcp.shape, z0)
    cost = np.zeros(mcp.shape)
    for k, length in enumerate(f["lengths"]):
        for t in (0.34, 0.67, 1.0):
            py = y + np.cos(a[k]) * length * t
            pz = z - np.sin(a[k]) * length * t
            e = np.hypot(py - cy, pz - cz) - R
            cost += np.where(e < 0, 6.0, 1.0) * e * e
        y = y + np.cos(a[k]) * length
        z = z - np.sin(a[k]) * length
    i = np.unravel_index(np.argmin(cost), cost.shape)
    return tuple(round(math.degrees(v[i]), 1) for v in (mcp, pip, dip))


def poses():
    grip = [solve_wrap(f, GRIP_AT, HANDLE) for f in FINGERS]
    cradle = [solve_wrap(f, CRADLE_AT, CASE) for f in FINGERS]
    print("[tank-art] grip", grip, "cradle", cradle)
    return {
        "relaxed": dict(fingers=[(18, 26, 12), (20, 30, 14), (22, 32, 16), (24, 34, 16)], thumb=(18, 8, 10)),
        "grip": dict(fingers=grip, thumb=(58, 32, 26)),
        "cradle": dict(fingers=cradle, thumb=(26, 10, 8)),
        "fist": dict(fingers=[(86, 102, 62), (88, 104, 64), (90, 104, 64), (92, 106, 64)], thumb=(52, 38, 40)),
        "hook": dict(fingers=[(10, 84, 52), (10, 88, 54), (12, 88, 54), (14, 88, 54)], thumb=(12, 8, 14)),
    }


def skin_weights(verts):
    """Each vertex's share of each bone, from its distance to the bone surfaces."""
    segs = bones()
    names = sorted({s[0] for s in segs})
    d = np.full((len(verts), len(names)), np.inf)
    for name, a, b, r in segs:
        ab = b - a
        t = np.clip(((verts - a) @ ab) / (ab @ ab), 0.0, 1.0)
        dist = np.linalg.norm(verts - (a + t[:, None] * ab), axis=1) - r
        i = names.index(name)
        d[:, i] = np.minimum(d[:, i], np.maximum(dist, 0.0))
    near = d - d.min(axis=1, keepdims=True)
    w = np.where(near < 0.007, np.exp(-near / 0.0022), 0.0)
    return names, w / w.sum(axis=1, keepdims=True)


def posed(verts, names, weights, pose):
    mats = pose_matrices(pose)
    homo = np.c_[verts, np.ones(len(verts))]
    out = np.zeros_like(verts)
    for i, name in enumerate(names):
        out += weights[:, i:i + 1] * (homo @ mats[name].T)[:, :3]
    return out


# ---------------------------------------------------------------- glove


def capsule(bm, a, b, r, segs=16):
    """Cylinder with ball ends from a to b (game axes), appended to bm."""
    a, b = Vector(a), Vector(b)
    m, depth = C.strut_matrix(a, b)
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r,
                          depth=depth, matrix=m)
    for p in (a, b):
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2, radius=r,
                                  matrix=Matrix.Translation(p))


def ellipsoid(bm, at, radii):
    bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=12, radius=1.0,
                              matrix=Matrix.Translation(Vector(at)) @ Matrix.Diagonal((*radii, 1)))


def glove_volume():
    """The open glove as overlapping solids (game axes), to be fused."""
    bm = bmesh.new()
    # Palm: a slab narrowing to the wrist, the metacarpals rising behind it.
    pts = []
    for y, half, front, back in ((0.004, 0.031, 0.012, 0.012), (0.03, 0.038, 0.014, 0.014),
                                 (0.062, 0.042, 0.015, 0.014), (0.086, 0.04, 0.013, 0.012)):
        for x in (-half, half):
            pts += [(x, y, -front), (x, y, back)]
    hull = C.bm_hull(pts)
    me = bpy.data.meshes.new("tmp")
    hull.to_mesh(me)
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    for f in FINGERS:
        j, d = finger_joints(f)
        capsule(bm, (j[0][0] * 0.55, 0.02, 0.004), j[0] + (0, 0, 0.001), 0.0118)
        spin = Matrix.Rotation(-math.radians(f["splay"]), 4, "Z")
        for k, r in enumerate(f["radii"]):
            # Each phalanx a little wider than deep, full in the middle, with
            # its pad on the palm side, rather than a tube.
            length = f["lengths"][k]
            mid = (j[k] + j[k + 1]) / 2
            at = Matrix.Translation(Vector(mid.tolist())) @ spin
            bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=12, radius=1.0,
                                      matrix=at @ Matrix.Diagonal((r * 1.12, length * 0.62, r * 0.9, 1)))
            pad = at @ Matrix.Translation((0, length * 0.05, -r * 0.32))
            bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0,
                                      matrix=pad @ Matrix.Diagonal((r * 0.95, length * 0.42, r * 0.72, 1)))
            # Knuckles stand proud on the back.
            bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=r * (1.06 if k else 1.16),
                                      matrix=Matrix.Translation(Vector((j[k] + (0, 0, 0.0012)).tolist())))
        # The tip rounds off under the nail.
        bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0,
                                  matrix=Matrix.Translation(Vector((j[3] - d * f["radii"][2] * 0.35).tolist()))
                                  @ Matrix.Diagonal((f["radii"][2] * 1.02, f["radii"][2], f["radii"][2] * 0.86, 1)))
    t, _ = thumb_joints()
    capsule(bm, t[0], t[1], THUMB["radii"][0])
    capsule(bm, t[1], t[2], THUMB["radii"][1])
    capsule(bm, t[2], t[3], THUMB["radii"][2])
    # Ball of the thumb and the heel of the hand.
    ellipsoid(bm, (-0.026, 0.032, -0.009), (0.021, 0.032, 0.018))
    ellipsoid(bm, (0.029, 0.04, -0.007), (0.015, 0.035, 0.014))
    # The back of the hand swells over the metacarpals.
    ellipsoid(bm, (0.0, 0.055, 0.006), (0.038, 0.04, 0.011))
    # Wrist and the flared, welted cuff the jacket's knit cuff tucks into.
    rings = []
    for y, rx, rz in ((0.022, 0.034, 0.025), (0.0, 0.036, 0.028), (-0.02, 0.04, 0.032),
                      (-0.036, 0.043, 0.035), (-0.039, 0.045, 0.037), (-0.044, 0.045, 0.037)):
        rings.append([(rx * math.cos(a), y, rz * math.sin(a)) for a in np.linspace(0, 2 * PI, 32, endpoint=False)])
    loft = C.bm_loft(rings)
    me = bpy.data.meshes.new("tmp")
    loft.to_mesh(me)
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    bm.transform(G2B)
    return bm


def fuse(name, bm, voxel=0.0014, smooth=10, faces=7000):
    me = bpy.data.meshes.new(name + "_raw")
    bm.to_mesh(me)
    ob = bpy.data.objects.new(name + "_raw", me)
    bpy.context.scene.collection.objects.link(ob)
    r = ob.modifiers.new("remesh", "REMESH")
    r.mode = "VOXEL"
    r.voxel_size = voxel
    s = ob.modifiers.new("smooth", "SMOOTH")
    s.factor = 0.6
    s.iterations = smooth
    dg = bpy.context.evaluated_depsgraph_get()
    dense = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    ob.data = dense
    dec = ob.modifiers.new("decimate", "DECIMATE")
    dec.ratio = min(1.0, faces / max(1, len(dense.polygons)))
    dg = bpy.context.evaluated_depsgraph_get()
    final = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    final.name = name
    bpy.data.objects.remove(ob)
    for p in final.polygons:
        p.use_smooth = True
    out = bpy.data.objects.new(name, final)
    bpy.context.scene.collection.objects.link(out)
    return out


def coords(mesh):
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def to_game(blender):
    return np.c_[blender[:, 0], blender[:, 2], -blender[:, 1]]


def to_blender(game):
    return np.c_[game[:, 0], -game[:, 2], game[:, 1]]


def build_glove():
    ob = fuse("glove_R", glove_volume())
    verts = to_game(coords(ob.data))
    names, weights = skin_weights(verts)
    ob.shape_key_add(name="Basis", from_mix=False)
    for name, pose in poses().items():
        key = ob.shape_key_add(name=name, from_mix=False)
        key.data.foreach_set("co", to_blender(posed(verts, names, weights, pose)).ravel())
    print("[tank-art] glove", len(ob.data.vertices), "verts", len(ob.data.polygons), "faces")
    return ob


# ---------------------------------------------------------------- sleeves


def sleeve_rings(length, profile, folds, around=40, steps=48):
    """Rings along +Y (game axes): profile(t) -> (rx, rz), folds(t, angle) -> radial bulge."""
    rings = []
    for i in range(steps + 1):
        t = i / steps
        rx, rz = profile(t)
        ring = []
        for k in range(around):
            a = 2 * PI * k / around
            bulge = 1.0 + folds(t, a)
            ring.append((rx * bulge * math.cos(a), length * t, rz * bulge * math.sin(a)))
        rings.append(ring)
    return rings


def gauss(x, centre, width):
    return math.exp(-(((x - centre) / width) ** 2))


def toward(a, centre, width):
    """How much of a ring angle faces `centre` (radians), on a smooth fall-off."""
    d = math.atan2(math.sin(a - centre), math.cos(a - centre))
    return math.exp(-((d / width) ** 2))


FRONT, BACK, OUT = -PI / 2, PI / 2, 0.0  # -Z faces the inside of the elbow


def upper_arm(t, a):
    """Upper-arm sleeve radius at t (shoulder 0 to elbow 1), ring angle a:
    the deltoid capping the shoulder, the biceps swelling in front, the
    triceps behind, narrowing to the elbow; the cloth eases over them."""
    base = 0.058 - 0.008 * t
    muscle = (0.2 * gauss(t, 0.1, 0.17) * (0.75 + 0.25 * math.cos(a) ** 2)  # deltoid
              + 0.19 * gauss(t, 0.56, 0.2) * toward(a, FRONT, 0.95)  # biceps
              + 0.14 * gauss(t, 0.42, 0.24) * toward(a, BACK, 1.05)  # triceps
              - 0.05 * gauss(t, 0.9, 0.07))  # above the elbow
    return base * (1 + muscle)


def forearm(t, a):
    """Forearm sleeve radius: thick with the muscle bellies below the elbow,
    tapering hard to a flatter wrist."""
    base = 0.034 + 0.016 * (1 - min(t, 1.0)) ** 1.35
    muscle = (0.16 * gauss(t, 0.2, 0.17) * toward(a, OUT, 1.0)  # brachioradialis
              + 0.12 * gauss(t, 0.24, 0.2) * toward(a, FRONT, 1.1)  # flexors
              + 0.08 * gauss(t, 0.3, 0.2) * toward(a, BACK, 1.0))  # extensors
    flat = 1 + 0.12 * t * (math.cos(a) ** 2 - math.sin(a) ** 2)
    # Its elbow end tucks inside the upper sleeve's rounded end.
    tuck = 0.84 + 0.16 * min(1.0, t / 0.12) ** 0.7
    return base * (1 + muscle) * flat * tuck


def build_sleeves():
    def creases(t, a, centre, width, count, depth):
        # Folds bunch on the inside of the elbow (-Z, a = -pi/2).
        inside = toward(a, FRONT, 1.0)
        band = gauss(t, centre, width)
        return depth * band * (0.35 + 0.65 * inside) * math.sin(count * PI * (t - centre) / width + 1.3 * math.cos(a))

    cuff = 1 - 0.058 / FORE  # where the knit cuff starts

    def upper_ring(t, a):
        folds = creases(t, a, 0.9, 0.08, 3, 0.04) + 0.01 * math.sin(5 * a + 9 * t)
        return upper_arm(t, a) * (1 + folds)

    def fore_ring(t, a):
        if t >= cuff:
            u = (t - cuff) / (1 - cuff)
            # The knit cuff hugs the wrist, inside the glove's cuff, ribbed.
            rib = 0.035 * max(0.0, math.cos(26 * a)) ** 2
            return (0.034 - 0.004 * u) * (1 + rib) * (1 + 0.08 * (math.cos(a) ** 2 - math.sin(a) ** 2))
        folds = (creases(t, a, 0.08, 0.09, 3, 0.04) + creases(t, a, cuff - 0.05, 0.05, 2, 0.05)
                 + 0.008 * math.sin(4 * a + 11 * t))
        return forearm(t / cuff * 0.97, a) * (1 + folds)

    out = []
    around, steps = 48, 56
    for name, length, ring in (("sleeve_upper", UPPER, upper_ring), ("sleeve_fore", FORE, fore_ring)):
        rings = []
        for i in range(steps + 1):
            t = i / steps
            rings.append([(ring(t, a) * math.cos(a), length * t, ring(t, a) * math.sin(a))
                          for a in (2 * PI * k / around for k in range(around))])
        if name == "sleeve_upper":
            # The elbow end rounds over, so the joint never opens up.
            for k in range(1, 7):
                f = k / 7 * PI / 2
                rings.append([(upper_arm(1.0, a) * math.cos(f) * math.cos(a), length + 0.044 * math.sin(f),
                               upper_arm(1.0, a) * math.cos(f) * math.sin(a))
                              for a in (2 * PI * i / around for i in range(around))])
        bm = C.bm_loft(rings)
        bm.transform(G2B)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        out.append(ob)
    return out


# ---------------------------------------------------------------- materials


def _base(name):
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
    pos = N.new("ShaderNodeSeparateXYZ")
    N.feed(pos, "Vector", coord)
    nrm = N.new("ShaderNodeSeparateXYZ")
    N.feed(nrm, "Vector", N.out(geo, "Normal"))
    ao = N.new("ShaderNodeAmbientOcclusion", samples=16, only_local=True)
    N.feed(ao, "Distance", 0.012)
    crevice = N.math("SUBTRACT", 1.0, N.ramp(N.out(ao, "AO"), 0.25, 0.95))
    return mat, N, bsdf, coord, pos, nrm, crevice


def _finish(mat, N, bsdf, col, rough, height, strength):
    N.feed(bsdf, "Base Color", col)
    N.feed(bsdf, "Roughness", rough)
    N.feed(bsdf, "Metallic", 0.0)
    bump = N.new("ShaderNodeBump")
    N.feed(bump, "Strength", strength)
    N.feed(bump, "Distance", 0.0006)
    N.feed(bump, "Height", height)
    N.feed(bsdf, "Normal", N.out(bump, "Normal"))
    target = N.new("ShaderNodeTexImage")
    target.name = "bake_target"
    return mat


def leather():
    """Brown work-glove leather: pebbled grain, darker in the creases, rubbed
    lighter and creased across the knuckles, stitched points on the back and
    a welt round the cuff."""
    mat, N, bsdf, coord, pos, nrm, crevice = _base("glove_leather")
    x, up, back = N.out(pos, "X"), N.out(pos, "Z"), N.math("MULTIPLY", N.out(nrm, "Y"), -1.0)
    base, light = (0.085, 0.043, 0.02, 1), (0.16, 0.095, 0.05, 1)
    mott = N.noise(N.mapping(coord, (1, 1, 1)), 38.0, 5.0, 0.62)
    col = N.mix(N.ramp(mott, 0.35, 0.75), base, light)
    # Knuckles: rubbed lighter and creased across the finger.
    def band(centre, width):
        return N.math("SUBTRACT", 1.0, N.ramp(N.math("ABSOLUTE", N.math("SUBTRACT", up, centre)), width * 0.4, width))

    knuckles = N.math("MAXIMUM", band(0.091, 0.012), N.math("MAXIMUM", band(0.136, 0.009), band(0.164, 0.007)))
    knuckles = N.math("MULTIPLY", knuckles, N.ramp(back, 0.1, 0.7))
    col = N.mix(N.math("MULTIPLY", knuckles, 0.55), col, (0.22, 0.14, 0.08, 1))
    wrinkle = N.noise(N.mapping(coord, (55, 55, 520)), 1.0, 3.0, 0.5)
    creases = N.math("MULTIPLY", N.ramp(wrinkle, 0.45, 0.62), knuckles)
    # Stitched points between the metacarpals on the back of the hand.
    seam = None
    for sx in (-0.019, 0.001, 0.02):
        line = N.math("SUBTRACT", 1.0, N.ramp(N.math("ABSOLUTE", N.math("SUBTRACT", x, sx)), 0.0004, 0.0011))
        seam = line if seam is None else N.math("MAXIMUM", seam, line)
    span = N.math("MULTIPLY", N.ramp(up, 0.022, 0.03), N.math("SUBTRACT", 1.0, N.ramp(up, 0.07, 0.078)))
    seam = N.math("MULTIPLY", N.math("MULTIPLY", seam, span), N.ramp(back, 0.4, 0.8))
    stitch = N.ramp(N.math("SINE", N.math("MULTIPLY", up, 1400.0)), 0.2, 0.6)
    col = N.mix(N.math("MULTIPLY", seam, 0.8), col, (0.03, 0.017, 0.009, 1))
    col = N.mix(N.math("MULTIPLY", N.math("MULTIPLY", seam, stitch), 0.45), col, (0.17, 0.12, 0.07, 1))
    # The cuff's welt.
    welt = N.math("SUBTRACT", 1.0, N.ramp(N.math("ABSOLUTE", N.math("SUBTRACT", up, -0.0385)), 0.0012, 0.0028))
    col = N.mix(N.math("MULTIPLY", welt, 0.5), col, (0.04, 0.022, 0.011, 1))
    col = N.mix(N.math("MULTIPLY", crevice, 0.9), col, (0.02, 0.011, 0.006, 1))
    rough = N.math("ADD", 0.64, N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 90.0, 3.0, 0.5), 0.12))
    rough = N.mixf(knuckles, rough, 0.46)
    rough = N.mixf(crevice, rough, 0.85)
    grain = N.noise(N.mapping(coord, (1, 1, 1)), 1100.0, 4.0, 0.6)
    height = N.math("ADD", N.math("MULTIPLY", grain, 0.25), N.math("MULTIPLY", creases, 0.9))
    height = N.math("SUBTRACT", height, N.math("MULTIPLY", seam, 0.8))
    height = N.math("ADD", height, N.math("MULTIPLY", welt, 0.7))
    return _finish(mat, N, bsdf, col, rough, height, 0.35)


def jacket(knit_from=None):
    """Olive drab cotton duck of the tanker's jacket, with the weave in the
    bump and the folds darker; the forearm sleeve ends in the knit cuff."""
    mat, N, bsdf, coord, pos, nrm, crevice = _base("jacket_knit" if knit_from else "jacket")
    up = N.out(pos, "Z")
    base, light = (0.105, 0.092, 0.045, 1), (0.16, 0.142, 0.075, 1)
    mott = N.noise(N.mapping(coord, (1, 1, 1)), 25.0, 5.0, 0.6)
    col = N.mix(N.ramp(mott, 0.3, 0.8), base, light)
    weave = N.math("MULTIPLY", N.math("SINE", N.math("MULTIPLY", N.out(pos, "X"), 2600.0)),
                   N.math("SINE", N.math("MULTIPLY", up, 2600.0)))
    height = N.math("ADD", N.math("MULTIPLY", weave, 0.15), N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 400.0, 3.0, 0.6), 0.2))
    rough = N.math("ADD", 0.86, N.math("MULTIPLY", mott, 0.08))
    if knit_from:
        knit = N.ramp(up, knit_from - 0.002, knit_from + 0.002)
        col = N.mix(knit, col, N.mix(N.ramp(mott, 0.3, 0.8), (0.07, 0.06, 0.035, 1), (0.1, 0.085, 0.05, 1)))
        stitch = N.math("MULTIPLY", N.noise(N.mapping(coord, (900, 900, 300)), 1.0, 2.0, 0.5), knit)
        height = N.mixf(knit, height, N.math("MULTIPLY", stitch, 0.6))
        rough = N.mixf(knit, rough, 0.95)
    col = N.mix(N.math("MULTIPLY", crevice, 0.85), col, (0.03, 0.027, 0.014, 1))
    return _finish(mat, N, bsdf, col, rough, height, 0.3)


# ---------------------------------------------------------------- output


def mirror_glove(right):
    me = right.data.copy()
    me.transform(Matrix.Scale(-1, 4, (1, 0, 0)), shape_keys=True)
    me.flip_normals()
    me.name = "glove_L"
    left = bpy.data.objects.new("glove_L", me)
    bpy.context.scene.collection.objects.link(left)
    return left


def preview(out, objs, pose, view="back"):
    scene = bpy.context.scene
    C.use_gpu(scene, 32)
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("room")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.35, 0.36, 0.38, 1)
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = 3.5
    sun_ob = bpy.data.objects.new("sun", sun)
    sun_ob.rotation_euler = (math.radians(40), math.radians(10), math.radians(140))
    scene.collection.objects.link(sun_ob)
    glove = objs["glove_R"]
    if pose == "arm":
        return preview_arm(scene, objs, out, view)
    names = ["relaxed", "grip", "cradle", "fist", "hook"] if pose == "all" else [pose]
    grey = bpy.data.materials.new("steel")
    grey.diffuse_color = (0.3, 0.3, 0.3, 1)
    for i, name in enumerate(names):
        me = glove.data.copy()
        ob = bpy.data.objects.new(f"show_{name}", me)
        scene.collection.objects.link(ob)
        ob.location = ((i - (len(names) - 1) / 2) * 0.17, 0, 0)
        for key in me.shape_keys.key_blocks:
            key.value = 1.0 if key.name == name else 0.0
        held = {"grip": (GRIP_AT, HANDLE), "cradle": (CRADLE_AT, CASE)}.get(name)
        if held:
            at, r = held
            bm = C.bm_cyl(r, 0.14, 32, rot=(0, PI / 2, 0))
            bm.transform(Matrix.Translation(G2B @ Vector(at)))
            cm = bpy.data.meshes.new("held")
            bm.to_mesh(cm)
            cm.materials.append(grey)
            cyl = bpy.data.objects.new("held", cm)
            scene.collection.objects.link(cyl)
            cyl.location = ob.location
    glove.hide_render = True
    for k in ("sleeve_upper", "sleeve_fore"):
        objs[k].hide_render = True
    cam = bpy.data.cameras.new("cam")
    cam.lens = 50
    cam_ob = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(cam_ob)
    # Back of the hand faces Blender -Y; "palm" looks from the thumb and palm side.
    spread = 0.55 if pose == "all" else 0.3
    cam_ob.location = (0.22 * spread / 0.55, -spread * 1.5, 0.42 * spread / 0.55) if view == "back" \
        else (-0.3 * spread / 0.55, spread * 1.4, 0.3 * spread / 0.55)
    direction = Vector((0, 0, 0.1)) - cam_ob.location
    cam_ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_ob
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


def place(ob, origin, y_dir, inside):
    """Pose a game-axes part: its +Y along y_dir, its -Z toward inside (game axes)."""
    y = unit(y_dir)
    z = -unit(np.asarray(inside) - y * (np.asarray(inside) @ y))
    x = np.cross(y, z)
    basis = Matrix(((x[0], y[0], z[0], origin[0]), (x[1], y[1], z[1], origin[1]),
                    (x[2], y[2], z[2], origin[2]), (0, 0, 0, 1)))
    ob.matrix_world = G2B @ basis @ B2G


def preview_arm(scene, objs, out, view):
    """A right arm bent at the elbow, the glove on a lever handle: checks the
    elbow and cuff joins the way the game poses them."""
    shoulder = np.array((0.0, 0.0, 0.0))
    elbow = shoulder + unit((0.1, -0.85, 0.35)) * UPPER
    wrist = elbow + unit((-0.1, 0.15, -1.0)) * FORE
    inside = -unit((0.25, 0.0, 1.0))
    place(objs["sleeve_upper"], shoulder, elbow - shoulder, wrist - elbow)
    place(objs["sleeve_fore"], elbow, wrist - elbow, shoulder - elbow)
    glove = objs["glove_R"]
    for key in glove.data.shape_keys.key_blocks:
        key.value = 1.0 if key.name == "grip" else 0.0
    place(glove, wrist, wrist - elbow, (0.0, -1.0, 0.0))
    cam = bpy.data.cameras.new("cam")
    cam.lens = 35
    cam_ob = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(cam_ob)
    target = G2B @ Vector(((elbow + wrist) / 2).tolist())
    cam_ob.location = target + (Vector((0.55, -0.35, 0.25)) if view == "back" else Vector((-0.55, 0.3, -0.1)))
    cam_ob.rotation_euler = (target - cam_ob.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_ob
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = dict(zip(argv[::2], argv[1::2]))
    out = os.path.abspath(args.get("--out", os.path.join(C.ROOT, "public", "art", "crew", "hands.glb")))
    tex = int(args.get("--tex", 1024))
    C.check_version()
    C.reset_scene()
    glove = build_glove()
    upper, fore = build_sleeves()
    glove.data.materials.append(leather())
    upper.data.materials.append(jacket())
    fore.data.materials.append(jacket(knit_from=FORE - 0.058))
    objs = {"glove_R": glove, "sleeve_upper": upper, "sleeve_fore": fore}
    if "--preview" in args:
        preview(os.path.abspath(args["--preview"]), objs, args.get("--pose", "all"), args.get("--view", "back"))
        return
    meshes = [glove, upper, fore]
    C.unwrap(meshes, margin=0.004)
    work = tempfile.mkdtemp(prefix="tank-hands-")
    files = C.bake_atlas(meshes, tex, work, samples=16)
    final = C.export_material("crew_hands", files)
    for ob in meshes:
        ob.data.materials.clear()
        ob.data.materials.append(final)
    left = mirror_glove(glove)
    root = C.empty("crew_hands")
    for ob in (glove, left, upper, fore):
        C.parent_keep(ob, root)
    for side, ob, sign in (("R", glove, 1), ("L", left, -1)):
        for key, at in (("grip", GRIP_AT), ("cradle", CRADLE_AT)):
            C.empty(f"glove_{side}_{key}", tuple(G2B @ Vector((sign * at[0], at[1], at[2]))), ob)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    C.export_glb(root, out, quality=88)
    print("[tank-art] " + str(dict(out=out, bytes=os.path.getsize(out), work=work)))


if __name__ == "__main__":
    main()
