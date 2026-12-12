"""The gunner riding head and shoulders out of the Sherman's commander's
hatch, as the loader sees him from the roof: M1938 tanker's helmet with its
padded ribs, ear flaps and goggles pushed up on the brow, the face under it,
the knit collar and olive drab of the tanker's jacket, forearms resting on
the hatch ring in work gloves.

Game axes (three.js), metres: origin at the centre of the hatch ring on the
turret roof, +Y up, forward -Z, right +X. He stands on the ring's inboard
side, his eye at (-0.08, 0.52, -0.02) (COMMANDER_HATCH in
web/tank-battle-view.ts: 3.2 m over the ground, the roof being 2.68 m).
Node `commander_head` is the neck pivot; the head, helmet and goggles turn
with it.

python3 tools/blender/crew_commander.py -- [--out public/art/crew/commander.glb]
    [--tex 1024] [--preview out.png]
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
import sdf  # noqa: E402
from crew_hands import G2B, _base, _finish, capsule, ellipsoid, fuse, jacket, leather  # noqa: E402

PI = math.pi
X0 = -0.04  # the torso's middle, a little inboard of the ring's centre
EYE = Vector((-0.08, 0.52, -0.02))
HEAD = EYE + Vector((0.0, 0.025, 0.075))  # skull centre, behind and above the eyes
SKULL = (0.074, 0.1, 0.094)  # half width, half height, half depth
NECK = Vector((X0 - 0.03, 0.4, 0.055))  # the head turns about here
COLLAR = 0.285  # the knit collar starts here
SKIRT = 0.82  # below the skull's widest part the helmet hangs straight down
SHELL = (SKULL[0] + 0.02, SKULL[1] + 0.014, SKULL[2] + 0.016)  # the helmet over the skull


def loft_into(bm, rings):
    loft = C.bm_loft(rings)
    me = bpy.data.meshes.new("tmp")
    loft.to_mesh(me)
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def body_volume():
    """Torso, shoulders and arms in the jacket (game axes)."""
    bm = bmesh.new()
    rings = []
    # waist inside the turret up to the collar round the neck
    for y, hx, hz, cz in ((-0.34, 0.155, 0.105, 0.055), (-0.12, 0.165, 0.112, 0.052), (0.06, 0.178, 0.118, 0.05),
                          (0.18, 0.186, 0.12, 0.05), (0.24, 0.18, 0.112, 0.052), (0.275, 0.155, 0.095, 0.055),
                          (0.3, 0.1, 0.075, 0.058), (0.33, 0.072, 0.066, 0.06)):
        rings.append([(X0 + hx * math.cos(a), y, cz + hz * math.sin(a)) for a in np.linspace(0, 2 * PI, 40, endpoint=False)])
    loft_into(bm, rings)
    # the knit collar standing up round the neck
    ellipsoid(bm, (X0 - 0.025, 0.352, 0.072), (0.09, 0.055, 0.088))
    # shoulders sloping from the neck, and the chest under the jacket
    for sx in (-1, 1):
        ellipsoid(bm, (X0 + sx * 0.16, 0.225, 0.055), (0.075, 0.055, 0.07))
    ellipsoid(bm, (X0, 0.27, 0.07), (0.14, 0.05, 0.07))
    ellipsoid(bm, (X0, 0.17, 0.0), (0.15, 0.08, 0.07))
    # arms: down from the shoulders, elbows on the hatch ring, forearms forward
    # along it, hands resting on its front
    for sx, elbow, wrist in ((-1, (X0 - 0.235, 0.075, 0.03), (X0 - 0.14, 0.07, -0.2)),
                             (1, (X0 + 0.235, 0.075, 0.03), (X0 + 0.15, 0.07, -0.205))):
        shoulder = (X0 + sx * 0.18, 0.235, 0.06)
        capsule(bm, shoulder, elbow, 0.05, segs=20)
        ellipsoid(bm, elbow, (0.052, 0.048, 0.052))
        capsule(bm, elbow, wrist, 0.043, segs=20)
        ellipsoid(bm, ((elbow[0] + wrist[0]) / 2, elbow[1] + 0.008, (elbow[2] + wrist[2]) / 2), (0.05, 0.045, 0.09))
    bm.transform(G2B)
    return bm


def glove_volume():
    """The hands resting on the front of the ring, in work gloves."""
    bm = bmesh.new()
    for wrist, sx in (((X0 - 0.14, 0.07, -0.2), -1), ((X0 + 0.15, 0.07, -0.205), 1)):
        w = Vector(wrist)
        palm = w + Vector((sx * 0.012, -0.004, -0.06))
        ellipsoid(bm, palm, (0.045, 0.022, 0.05))
        for i in range(4):
            base = palm + Vector((-0.03 + i * 0.02, -0.004, -0.04))
            capsule(bm, base, base + Vector((0.0, -0.03, -0.035)), 0.0105, segs=12)
        thumb = palm + Vector((-sx * 0.04, 0.0, -0.01))
        capsule(bm, thumb, thumb + Vector((-sx * 0.01, -0.02, -0.04)), 0.012, segs=12)
        capsule(bm, w + Vector((0, 0, 0.02)), w + Vector((0, 0, -0.03)), 0.04, segs=16)  # the cuff
    bm.transform(G2B)
    return bm


def at(dx, dy, dz):
    """A point measured from the eye (game axes)."""
    return (EYE.x + dx, EYE.y + dy, EYE.z + dz)


def head_field():
    """Neck, skull and face as one smooth sculpt (game axes), laid out from
    the eye: brow ridge over the eyes, cheekbones under them, the nose's tip
    4 cm below the eyes, mouth, a firm chin and the jaw back to the ears."""
    f = sdf.Field((EYE.x - 0.1, 0.3, EYE.z - 0.07), (EYE.x + 0.1, 0.665, HEAD.z + 0.11), 0.001)
    f.add(sdf.ellipsoid(HEAD, SKULL))
    f.add(sdf.capsule((NECK.x, 0.33, NECK.z + 0.013), (NECK.x, 0.46, NECK.z + 0.01), 0.063), k=0.03)
    f.add(sdf.ellipsoid((NECK.x, 0.37, NECK.z + 0.012), (0.074, 0.035, 0.07)), k=0.025)  # widening into the collar
    # lower face: the jaw from under the ears round to the chin
    f.add(sdf.ellipsoid(at(0, -0.068, 0.032), (0.05, 0.045, 0.055)), k=0.02)
    for sx in (-1, 1):
        f.add(sdf.capsule(at(sx * 0.018, -0.098, -0.014), at(sx * 0.052, -0.078, 0.06), 0.013), k=0.012)
    f.add(sdf.ellipsoid(at(0, -0.096, -0.02), (0.022, 0.017, 0.016)), k=0.012)  # chin
    f.add(sdf.ellipsoid(at(0, -0.058, -0.006), (0.036, 0.024, 0.025)), k=0.012)  # over the teeth
    for sx in (-1, 1):
        f.add(sdf.ellipsoid(at(sx * 0.047, 0.012, 0.0), (0.014, 0.02, 0.016)), k=0.01)  # orbit's outer rim
        f.add(sdf.ellipsoid(at(sx * 0.045, -0.02, 0.0), (0.022, 0.014, 0.018)), k=0.01)  # cheekbones
        f.add(sdf.ellipsoid(at(sx * 0.035, -0.045, -0.002), (0.026, 0.028, 0.022)), k=0.014)  # cheeks
        f.add(sdf.ellipsoid(at(sx * 0.069, -0.018, 0.08), (0.009, 0.029, 0.019)), k=0.004)  # ears
    f.add(sdf.ellipsoid(at(0, 0.017, -0.006), (0.058, 0.013, 0.017)), k=0.01)  # brow ridge
    for sx in (-1, 1):  # lids round the eyeballs
        f.add(sdf.ellipsoid(at(sx * 0.032, 0.0, -0.002), (0.0135, 0.0125, 0.0135)), k=0.005)
    # nose: bridge widening to the tip, and the nostrils' wings
    f.add(sdf.capsule(at(0, 0.01, -0.017), at(0, -0.033, -0.035), 0.0075, 0.0105), k=0.006)
    f.add(sdf.ellipsoid(at(0, -0.039, -0.034), (0.012, 0.0105, 0.01)), k=0.005)
    for sx in (-1, 1):
        f.add(sdf.ellipsoid(at(sx * 0.013, -0.043, -0.027), (0.009, 0.0075, 0.009)), k=0.008)
    f.add(sdf.ellipsoid(at(0, -0.063, -0.03), (0.021, 0.0065, 0.0075)), k=0.007)  # upper lip
    f.add(sdf.ellipsoid(at(0, -0.0745, -0.028), (0.019, 0.0065, 0.008)), k=0.004)  # lower lip
    # carved: the eye openings and the line of the mouth
    for sx in (-1, 1):
        f.cut(sdf.ellipsoid(at(sx * 0.032, -0.001, -0.016), (0.0125, 0.0042, 0.006)), k=0.002)
    f.cut(sdf.ellipsoid(at(0, -0.069, -0.0385), (0.0115, 0.0014, 0.005)), k=0.001)
    f.clip_below(0.31)
    return f


def eyes_volume(face):
    """Eyeballs inside the lids, and the brows laid on the brow ridge."""
    bm = bmesh.new()
    for sx in (-1, 1):
        ellipsoid(bm, at(sx * 0.032, 0.0, -0.002), (0.0115, 0.0105, 0.0115))
        brow = [Vector(face.onto(at(sx * x, y, -0.02), 0.0)) for x, y in ((0.013, 0.023), (0.03, 0.027), (0.049, 0.023))]
        capsule(bm, brow[0], brow[1], 0.0033, segs=8)
        capsule(bm, brow[1], brow[2], 0.0026, segs=8)
    bm.transform(G2B)
    return bm


def strap_volume(face):
    """The helmet's chin strap from the ear flaps down the jaw to the buckle
    under the chin, laid on the skin."""
    bm = bmesh.new()
    for sx in (-1, 1):
        pts = [Vector(face.onto(at(sx * x, y, z), 0.003)) for x, y, z in
               ((0.075, -0.04, 0.072), (0.064, -0.08, 0.05), (0.04, -0.1, 0.02), (0.012, -0.112, -0.004))]
        for a, b in zip(pts, pts[1:]):
            capsule(bm, a, b, 0.0035, segs=8)
    bm.transform(G2B)
    return bm


def shell_point(t, phi, lift=0.0, shift=0.0):
    """A point on (or `lift` off) the helmet shell: t round the head from the
    front, phi up from the head's middle; `shift` slides it sideways."""
    rx, ry, rz = SHELL[0] + lift, SHELL[1] + lift, SHELL[2] + lift
    return Vector((HEAD.x + shift + rx * math.sin(t) * math.cos(phi), HEAD.y + 0.006 + ry * math.sin(phi),
                   HEAD.z - rz * math.cos(t) * math.cos(phi)))


# the shell's lower edge (degrees up from the head's middle) going round from
# the front: over the brow, staying up past the eyes' outer corners, then
# down steeply into the ear flaps, a notch behind them, the nape at the back
EDGE = ((0, 20), (40, 15), (64, -32), (90, -62), (118, -52), (150, -54), (180, -58))


def catmull(knots, x):
    """Catmull-Rom through (x, y) knots, mirrored past both ends; x in degrees."""
    xs = [k[0] for k in knots]
    ys = [k[1] for k in knots]
    xd = math.degrees(x)
    i = max(0, min(len(xs) - 2, sum(1 for v in xs if v <= xd) - 1))
    y0 = ys[i - 1] if i > 0 else ys[1]
    y3 = ys[i + 2] if i + 2 < len(ys) else ys[-2]
    u = (xd - xs[i]) / (xs[i + 1] - xs[i])
    y1, y2 = ys[i], ys[i + 1]
    return 0.5 * (2 * y1 + (-y0 + y2) * u + (2 * y0 - 5 * y1 + 4 * y2 - y3) * u * u + (-y0 + 3 * y1 - 3 * y2 + y3) * u ** 3)


def helmet_rings():
    """The M1938 helmet's shell over the skull: down to the brow in front,
    over the ears in flaps at the sides, to the nape behind."""
    rx, ry, rz = SHELL
    around = np.linspace(0, 2 * PI, 64, endpoint=False)

    def edge(t):  # elevation of the shell's lower edge; 0 = front
        return math.radians(catmull(EDGE, abs((t + PI) % (2 * PI) - PI)))

    rings = []
    for k in range(1, 13):
        f = k / 12
        ring = []
        for t in around:
            phi = PI / 2 - f * (PI / 2 - edge(t))
            out = max(math.cos(phi), SKIRT) if phi < 0 else math.cos(phi)
            ring.append((HEAD.x + rx * math.sin(t) * out, HEAD.y + 0.006 + ry * math.sin(phi),
                         HEAD.z - rz * math.cos(t) * out))
        rings.append(ring)
    return rings


def helmet_volume():
    bm = bmesh.new()
    rings = helmet_rings()
    # the shell, given a few millimetres of thickness so its edge stays clean
    # through the remesh, then the crown cap over the hole at the top
    loft_into(bm, rings)
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.008)
    edge = [Vector(p) for p in rings[-1]]
    for a, b in zip(edge, edge[1:] + edge[:1]):
        capsule(bm, a, b, 0.0052, segs=8)
    crown = HEAD + Vector((0, SKULL[1] + 0.02, 0))
    ellipsoid(bm, crown, (0.03, 0.006, 0.03))
    # the padded ridges over the crown, front to back, standing out of the shell
    for sx in (-0.042, -0.021, 0.0, 0.021, 0.042):
        pts = []
        for f in np.linspace(-0.72, 0.74, 16):
            t = 0.0 if f >= 0 else PI
            phi = PI / 2 - abs(f) * (PI / 2 - math.radians(30))
            pts.append(shell_point(t, phi, -0.001, sx))
        for a, b in zip(pts, pts[1:]):
            capsule(bm, a, b, 0.0075, segs=10)
    # the flaps' earphone housings
    for sx in (-1, 1):
        ellipsoid(bm, HEAD + Vector((sx * (SHELL[0] + 0.012), -0.012, 0.004)), (0.014, 0.034, 0.03))
    bm.transform(G2B)
    return bm


def goggles_volume():
    """M1944 goggles pushed up on the brow of the helmet, with their strap."""
    bm = bmesh.new()
    brow = math.radians(36)
    for sx in (-1, 1):
        t = sx * 0.38
        c = shell_point(t, brow, 0.012)
        n = (shell_point(t, brow, 0.03) - shell_point(t, brow, 0.0)).normalized()
        m, depth = C.strut_matrix(c - n * 0.012, c + n * 0.012)
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=24, radius1=0.026, radius2=0.023, depth=depth, matrix=m)
    capsule(bm, shell_point(-0.2, brow, 0.012), shell_point(0.2, brow, 0.012), 0.006, segs=8)
    # strap round the helmet at the same height, just proud of the shell
    ring = [shell_point(t, brow, 0.004) for t in np.linspace(0.62, 2 * PI - 0.62, 30)]
    for a, b in zip(ring, ring[1:]):
        capsule(bm, a, b, 0.0055, segs=8)
    bm.transform(G2B)
    return bm


def skin():
    """Weathered face and neck: warmer in the cheeks, a day's stubble."""
    mat, N, bsdf, coord, pos, nrm, crevice = _base("crew_skin")
    up = N.out(pos, "Z")
    base, warm = (0.37, 0.225, 0.15, 1), (0.45, 0.24, 0.16, 1)
    mott = N.noise(N.mapping(coord, (1, 1, 1)), 60.0, 4.0, 0.55)
    col = N.mix(N.ramp(mott, 0.35, 0.7), base, warm)
    stubble = N.math("MULTIPLY", N.math("SUBTRACT", 1.0, N.ramp(up, 0.43, 0.5)), N.ramp(up, 0.36, 0.4))
    col = N.mix(N.math("MULTIPLY", stubble, 0.35), col, (0.2, 0.13, 0.09, 1))
    col = N.mix(N.math("MULTIPLY", crevice, 0.4), col, (0.2, 0.1, 0.065, 1))
    rough = N.math("ADD", 0.5, N.math("MULTIPLY", mott, 0.12))
    height = N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 900.0, 3.0, 0.5), 0.15)
    return _finish(mat, N, bsdf, col, rough, height, 0.15)


def helmet_material():
    """Fibre shell in olive-brown, the ribs and flaps in darker leather."""
    mat, N, bsdf, coord, pos, nrm, crevice = _base("crew_helmet")
    up = N.out(pos, "Z")
    base, light = (0.07, 0.05, 0.028, 1), (0.12, 0.09, 0.05, 1)
    mott = N.noise(N.mapping(coord, (1, 1, 1)), 30.0, 5.0, 0.6)
    col = N.mix(N.ramp(mott, 0.3, 0.8), base, light)
    low = N.math("SUBTRACT", 1.0, N.ramp(up, 0.5, 0.56))
    col = N.mix(N.math("MULTIPLY", low, 0.7), col, (0.045, 0.025, 0.013, 1))
    col = N.mix(N.math("MULTIPLY", crevice, 0.85), col, (0.015, 0.01, 0.006, 1))
    rough = N.math("ADD", 0.6, N.math("MULTIPLY", mott, 0.15))
    height = N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 500.0, 3.0, 0.6), 0.25)
    return _finish(mat, N, bsdf, col, rough, height, 0.25)


def eyes_material():
    """Dark, wet eyes and brown brows."""
    mat, N, bsdf, coord, pos, nrm, crevice = _base("crew_eyes")
    forward = N.out(nrm, "Y")
    wet = N.ramp(forward, 0.4, 0.9)
    col = N.mix(wet, (0.05, 0.035, 0.025, 1), (0.03, 0.026, 0.024, 1))
    rough = N.mixf(wet, 0.75, 0.15)
    height = N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 900.0, 2.0, 0.5), 0.1)
    return _finish(mat, N, bsdf, col, rough, height, 0.1)


def goggles_material():
    """Smoked lenses in rubber-and-steel frames: the lens faces are the
    darkest, smoothest part; the frames and strap a worn khaki."""
    mat, N, bsdf, coord, pos, nrm, crevice = _base("crew_goggles")
    forward = N.out(nrm, "Y")  # game -Z is Blender +Y
    lens = N.ramp(forward, 0.62, 0.78)
    col = N.mix(lens, (0.11, 0.1, 0.07, 1), (0.012, 0.014, 0.016, 1))
    rough = N.mixf(lens, 0.7, 0.08)
    height = N.math("MULTIPLY", N.noise(N.mapping(coord, (1, 1, 1)), 400.0, 3.0, 0.5), 0.2)
    return _finish(mat, N, bsdf, col, rough, height, 0.15)


def build():
    body = fuse("commander_body", body_volume(), voxel=0.004, smooth=16, faces=4000)
    gloves = fuse("commander_gloves", glove_volume(), voxel=0.0025, smooth=8, faces=2000)
    face = head_field()
    head = face.mesh("commander_face", faces=18000, smooth=5)
    eyes = fuse("commander_eyes", eyes_volume(face), voxel=0.0009, smooth=4, faces=700)
    bm = helmet_volume()
    strap = strap_volume(face)
    me = bpy.data.meshes.new("strap")
    strap.to_mesh(me)
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    helmet = fuse("commander_helmet", bm, voxel=0.002, smooth=6, faces=5500)
    goggles = fuse("commander_goggles", goggles_volume(), voxel=0.0018, smooth=4, faces=1500)
    body.data.materials.append(jacket(knit_from=COLLAR))
    gloves.data.materials.append(leather())
    head.data.materials.append(skin())
    eyes.data.materials.append(eyes_material())
    helmet.data.materials.append(helmet_material())
    goggles.data.materials.append(goggles_material())
    return body, gloves, head, eyes, helmet, goggles


def preview(out, objs):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.render.resolution_x, scene.render.resolution_y = 900, 600
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.62, 0.72, 1)
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(150))
    scene.collection.objects.link(sun)
    # a disc for the turret roof and the hatch ring
    bpy.ops.mesh.primitive_cylinder_add(radius=0.9, depth=0.05, location=(0, 0, -0.025))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.29, minor_radius=0.03, location=(0, 0, 0.04))
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.lens = 35
    # where the loader stands (behind and to the left, a little above), and
    # from the front-left to see the face
    root, ext = os.path.splitext(out)
    for name, eye in (("", (-0.75, 0.77, 1.05)), ("_front", (-0.7, 0.62, -0.9)), ("_side", (-1.1, 0.55, -0.05))):
        eye = G2B @ Vector(eye)
        target = G2B @ Vector((-0.06, 0.38, 0.0))
        cam.location = eye
        cam.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = root + name + ext
        bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = dict(zip(argv[::2], argv[1::2]))
    out = os.path.abspath(args.get("--out", os.path.join(C.ROOT, "public", "art", "crew", "commander.glb")))
    tex = int(args.get("--tex", 1024))
    C.check_version()
    C.reset_scene()
    body, gloves, head, eyes, helmet, goggles = build()
    meshes = [body, gloves, head, eyes, helmet, goggles]
    if "--preview" in args:
        preview(os.path.abspath(args["--preview"]), meshes)
        return
    C.unwrap(meshes, margin=0.004)
    work = tempfile.mkdtemp(prefix="tank-commander-")
    files = C.bake_atlas(meshes, tex, work, samples=16)
    final = C.export_material("crew_commander", files)
    for ob in meshes:
        ob.data.materials.clear()
        ob.data.materials.append(final)
    root = C.empty("commander")
    for ob in (body, gloves):
        C.parent_keep(ob, root)
    pivot = C.empty("commander_head", tuple(G2B @ NECK), root)
    for ob in (head, eyes, helmet, goggles):
        C.parent_keep(ob, pivot)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    C.export_glb(root, out, quality=88)
    print("[tank-art] " + str(dict(out=out, bytes=os.path.getsize(out), work=work)))


if __name__ == "__main__":
    main()
