"""Build public/art/hill192/cover.glb: the Hill 192 cover prototypes.

Normandy bocage, summer 1944: earth hedge banks, drystone field walls, the
gutted stone farm and barn at A, the hilltop farmhouse at B, rubble, charred
timbers and the woodland props the runtime scatters along the hedges.

Run with `npm run art:cover` (tools/blender/build_cover.sh), which uses Blender
when BLENDER points at an install, otherwise a Python with the bpy wheel
(PYTHON, default python3):

    blender --background --factory-startup --python tools/blender/build_hill192_cover.py -- [--render DIR]
    $PYTHON tools/blender/build_hill192_cover.py -- [--render DIR]

Coordinates: Blender +X east, +Y north, +Z up (the glTF exporter turns them
into three.js +X east, +Y up, +Z south). Every prototype sits at its origin:

- Bank_A/B/C: 4 m earth-bank segments along +X (x -2..2), 3.4 m wide at the
  toe, about 1.1 m high. Their ends share one profile so any order tiles;
  the runtime bends them along the hedge polylines and lays them on the
  ground. Bank_End is a 2 m tapering end from x 0 (full profile) to x 2.
- Wall_Intact / Wall_Broken: drystone walls exactly filling the 7 x 1.2 x 1.5 m
  collision box (centred, base at z 0, running east-west), footing below 0.
- Ruin_Farm (10 x 14 x 6), Ruin_Barn (8 x 12 x 5), Ruin_Farmhouse (12 x 9 x 5.5):
  roofless stone ruins whose outer faces stand on their collision box.
- Props: Rubble_Heap, Rubble_Spill, Beam_Charred, Fern_A, Fern_B, Nettle,
  Roots, DeadTrunk.

Sources (Poly Haven, CC0) are pinned with SHA-256 in sources/manifest.tsv.
"""
import argparse
import hashlib
import math
import os
from pathlib import Path
import random
import sys
import urllib.request

import bpy  # first: the bpy wheel only exposes bmesh after it
import addon_utils
import bmesh
from mathutils import Matrix, Vector, noise
from mathutils.geometry import tessellate_polygon

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "tools/blender/sources"
OUT = ROOT / "public/art/hill192/cover.glb"
SKY = ROOT / "public/art/sky/kloofendal_48d_partly_cloudy_puresky_1k.hdr"
COVER_SOURCES = ("forest_leaves_02", "broken_wall", "rock_boulder_dry", "rough_wood",
                 "models/fern_02/", "models/root_cluster_01/", "models/nettle_plant/",
                 "models/dead_tree_trunk/")
rng = random.Random(1944)


# ------------------------------------------------------------------ sources

def fetch_sources():
    rows = []
    for line in (SOURCES / "manifest.tsv").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        file, digest, _author, _page, *url = line.split("\t")
        if file.startswith(COVER_SOURCES):
            rows.append((file, digest, url[0] if url else ""))
    opener = urllib.request.build_opener()
    opener.addheaders = [("User-Agent", "hill192-cover-build/1.0")]
    for file, digest, url in rows:
        path = SOURCES / file
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            with opener.open(url) as response:
                path.write_bytes(response.read())
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise SystemExit(f"checksum mismatch: {file}")
    print(f"[cover] {len(rows)} source files verified")


# ---------------------------------------------------------------- materials

def image(path, colour="sRGB", size=None):
    img = bpy.data.images.load(str(path), check_existing=True)
    img.colorspace_settings.name = colour
    if size and img.size[0] > size:
        img.scale(size, size)
    return img


def surface(name, diffuse, normal=None, roughness=0.92, alpha=None, size=1024,
            normal_strength=1.0):
    """Tiling PBR material; the mesh's colour attribute multiplies the photo."""
    mat = bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except AttributeError:
        pass
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image(diffuse, "sRGB", size)
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = 1.0
    nt.links.new(tex.outputs["Color"], mix.inputs[6])
    nt.links.new(attr.outputs["Color"], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    if normal:
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = image(normal, "Non-Color", size)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    mat.use_backface_culling = True
    if alpha:
        atex = nt.nodes.new("ShaderNodeTexImage")
        atex.image = image(alpha, "Non-Color", size)
        nt.links.new(atex.outputs["Color"], bsdf.inputs["Alpha"])
        mat.blend_method = "CLIP" if hasattr(mat, "blend_method") else None
        try:
            mat.surface_render_method = "DITHERED"
        except AttributeError:
            pass
        mat.use_backface_culling = False
    return mat


def materials():
    s = SOURCES
    return {
        "soil": surface("bank_soil", s / "forest_leaves_02_diffuse_1k.jpg",
                        s / "forest_leaves_02_nor_gl_1k.jpg", 0.97),
        "masonry": surface("masonry", s / "broken_wall_diff_1k.jpg",
                           s / "broken_wall_nor_gl_1k.jpg", 0.9),
        "stone": surface("fieldstone", s / "rock_boulder_dry_diff_1k.jpg",
                         s / "rock_boulder_dry_nor_gl_1k.jpg", 0.88),
        "wood": surface("charred_wood", s / "rough_wood_diff_1k.jpg",
                        s / "rough_wood_nor_gl_1k.jpg", 0.95, size=512),
    }


# ------------------------------------------------------------------- meshes

class Builder:
    """One bmesh with per-vertex colour and UVs, realised as a mesh object."""

    def __init__(self, mats):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.col = self.bm.verts.layers.float_color.new("Col")
        self.mats = mats  # ordered material keys
        self.index = {key: i for i, key in enumerate(mats)}

    def face(self, verts, mat, uvs, colours=None):
        vs = [self.bm.verts.new(v) for v in verts]
        for v, c in zip(vs, colours or [(1, 1, 1, 1)] * len(vs)):
            v[self.col] = c
        f = self.bm.faces.new(vs)
        f.material_index = self.index[mat]
        for loop, uv in zip(f.loops, uvs):
            loop[self.uv].uv = uv
        return f

    def realise(self, name, library, smooth_angle=48, parent=None, gamma=1.5):
        # Tints are picked by eye as display values; glTF colours are linear.
        for v in self.bm.verts:
            c = v[self.col]
            v[self.col] = (c[0] ** gamma, c[1] ** gamma, c[2] ** gamma, 1.0)
        mesh = bpy.data.meshes.new(name)
        self.bm.normal_update()
        self.bm.to_mesh(mesh)
        self.bm.free()
        for key in self.mats:
            mesh.materials.append(library[key])
        for p in mesh.polygons:
            p.use_smooth = True
        mesh.set_sharp_from_angle(angle=math.radians(smooth_angle))
        if mesh.color_attributes:
            mesh.color_attributes.active_color = mesh.color_attributes["Col"]
            mesh.color_attributes.render_color_index = 0
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if parent:
            obj.parent = parent
        return obj


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, v))


def smoothstep(e0, e1, v):
    t = clamp((v - e0) / (e1 - e0))
    return t * t * (3 - 2 * t)


def nz(p):
    """Perlin noise clamped to [-1, 1]; the raw basis spikes on some inputs."""
    return clamp(noise.noise(Vector(p) + Vector((0.37, 0.61, 0.13))), -1.0, 1.0)


def fbm(p, octaves=3):
    return 0.6 * noise.fractal(Vector(p), 1.0, 2.0, octaves, noise_basis="PERLIN_ORIGINAL")


# Weathering colours multiplied with the photo textures.
MOSS = (0.62, 0.78, 0.42, 1)
LICHEN = (0.95, 0.93, 0.80, 1)
GRIME = (0.52, 0.49, 0.43, 1)
SOOT = (0.16, 0.14, 0.13, 1)
CLEAN = (1.0, 0.96, 0.88, 1)


def primitive(b, make):
    """Build a primitive in a scratch bmesh and copy it in; returns its verts."""
    t = bmesh.new()
    make(t)
    vmap = {v: b.bm.verts.new(v.co) for v in t.verts}
    for f in t.faces:
        b.bm.faces.new([vmap[v] for v in f.verts])
    t.free()
    return list(vmap.values())


def stone(b, mat, centre, size, yaw=0.0, tilt=(0.0, 0.0), seed=0, rough=0.16,
          shade=None, uv_scale=0.9):
    """A weathered fieldstone: a subdivided, rounded and displaced block."""
    def make(t):
        bmesh.ops.create_cube(t, size=1.0)
        bmesh.ops.subdivide_edges(t, edges=list(t.edges), cuts=1, use_grid_fill=True)
    verts = primitive(b, make)
    rot = (Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(tilt[0], 4, "X")
           @ Matrix.Rotation(tilt[1], 4, "Y"))
    sx, sy, sz = size
    offset = Vector((seed * 7.31, seed * 3.17, seed * 1.93))
    for v in verts:
        p = v.co.copy()
        round_p = p.normalized() * 0.62
        p = p.lerp(round_p, 0.35)
        n = nz(p * 2.6 + offset)
        p *= 1 + n * rough * 2
        local = Vector((p.x * sx, p.y * sy, p.z * sz))
        v.co = Vector(centre) + (rot @ local)
        world_up = (rot @ p.normalized()).z
        base = shade or CLEAN
        c = mix(base, MOSS, smoothstep(0.35, 0.95, world_up) * (0.55 + 0.45 * nz(v.co * 1.7)))
        c = mix(c, GRIME, smoothstep(0.6, 0.0, v.co.z) * 0.6)
        v[b.col] = c
    faces = {f for v in verts for f in v.link_faces}
    ou, ov = rng.random(), rng.random()
    for f in faces:
        f.material_index = b.index[mat]
        f.normal_update()
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        a, c = [(1, 2), (0, 2), (0, 1)][ax]
        for loop in f.loops:
            co = loop.vert.co
            loop[b.uv].uv = (co[a] / uv_scale + ou, co[c] / uv_scale + ov)
    return faces


def beam(b, start, end, width=0.2, height=0.24, seed=0, char=0.85):
    """A charred timber from start to end, with burnt, splintered ends."""
    s, e = Vector(start), Vector(end)
    axis = e - s
    length = axis.length
    rot = axis.to_track_quat("X", "Z").to_matrix().to_4x4()
    def make(t):
        bmesh.ops.create_cube(t, size=1.0)
        edges = [ed for ed in t.edges if abs((ed.verts[0].co - ed.verts[1].co).x) > 0.5]
        bmesh.ops.subdivide_edges(t, edges=edges, cuts=5)
    verts = primitive(b, make)
    for v in verts:
        p = v.co.copy()
        t = p.x + 0.5
        end_burn = max(smoothstep(0.18, 0.0, t), smoothstep(0.82, 1.0, t))
        shrink = 1 - end_burn * 0.45 * (0.6 + 0.4 * nz(p * 9 + Vector((seed, 0, 0))))
        local = Vector((t * length, p.y * width * shrink, p.z * height * shrink))
        local.x += end_burn * 0.12 * nz(p * 13 + Vector((0, seed, 0)))
        v.co = s + rot @ local
        dark = clamp(char + end_burn * 0.3)
        v[b.col] = mix((0.62, 0.55, 0.47, 1), SOOT, dark)
    faces = {f for v in verts for f in v.link_faces}
    for f in faces:
        f.material_index = b.index["wood"]
        for loop in f.loops:
            co = rot.inverted() @ (loop.vert.co - s)
            loop[b.uv].uv = (co.x / 1.6, (co.y + co.z) / 0.6 + seed * 0.37)
    return faces


# ---------------------------------------------------------------- earth bank

BANK_LENGTH = 4.0
BANK_HALF = 1.7     # toe half-width
BANK_HEIGHT = 1.12
BANK_SKIRT = 2.05   # buried edge half-width


def bank_profile(y):
    """Shared cross-section: a rounded hump from toe to toe, buried beyond."""
    a = abs(y) / BANK_HALF
    if a <= 1:
        return BANK_HEIGHT * (1 - a ** 2.4) ** 0.85
    return -0.45 * smoothstep(1.0, BANK_SKIRT / BANK_HALF, a)


def bank_segment(lib, name, seed, end=False):
    """A 4 m bank segment (or the 2 m tapering end) with soil, roots and stones."""
    b = Builder(["soil", "stone"])
    length = 2.0 if end else BANK_LENGTH
    nx, ny = (8 if end else 12), 16
    x0 = 0.0 if end else -length / 2
    grid = []
    offset = Vector((seed * 11.3, seed * 5.1, 0))
    for i in range(nx + 1):
        u = i / nx
        x = x0 + u * length
        row = []
        # Seam window: the ends of every variant share the bare profile.
        window = 1.0 if end else math.sin(math.pi * u) ** 0.6
        taper = 1.0 - smoothstep(0.0, 1.0, u) if end else 1.0
        width_scale = (0.45 + 0.55 * math.sqrt(max(taper, 0))) if end else 1.0
        if end:
            window = math.sin(math.pi * min(u * 2, 1) * 0.5) ** 0.6
        for j in range(ny + 1):
            v = j / ny
            y = (v * 2 - 1) * BANK_SKIRT * width_scale
            h = bank_profile(y / width_scale)
            if end:
                h = h * taper ** 0.7 if h > 0 else h
            p = Vector((x, y, 0)) * 0.9 + offset
            bump = fbm(p * 0.8, 4) * 0.22 + nz(p * 3.1) * 0.05
            slump = 0.18 * nz(Vector((x * 0.6, seed * 3.7, 0)))
            inside = smoothstep(BANK_SKIRT, BANK_HALF * 0.8, abs(y))
            z = h + (bump + slump * (1 - abs(y) / BANK_SKIRT)) * window * inside
            # Faces lean out a little where the bank has slumped onto the verge.
            y += 0.12 * nz(p * 0.7 + Vector((3, 0, 0))) * window * inside
            top = smoothstep(0.35, 1.0, h / BANK_HEIGHT)
            # The leaf-litter photo is warm; pull it toward mossy olive loam.
            colour = mix((0.5, 0.48, 0.36, 1), (0.46, 0.56, 0.3, 1), top)
            colour = mix(colour, (0.42, 0.4, 0.3, 1), smoothstep(0.35, 0.0, h) * 0.7)
            colour = mix(colour, (0.42, 0.52, 0.26, 1), clamp(nz(p * 0.45 + Vector((9, 9, 0))) * 0.9 + 0.1) * 0.6)
            row.append((Vector((x, y, z)), colour))
        grid.append(row)
    bm = b.bm
    verts = [[bm.verts.new(p) for p, _c in row] for row in grid]
    for i, row in enumerate(grid):
        for j, (_p, c) in enumerate(row):
            verts[i][j][b.col] = c
    # Across-profile arc length for the texture's v.
    arcs = []
    for row in grid:
        acc, out = 0.0, [0.0]
        for (a, _), (c, _) in zip(row, row[1:]):
            acc += (c - a).length
            out.append(acc)
        arcs.append(out)
    for i in range(nx):
        for j in range(ny):
            quad = [verts[i][j], verts[i + 1][j], verts[i + 1][j + 1], verts[i][j + 1]]
            f = bm.faces.new(quad)
            f.material_index = 0
            for loop, (ii, jj) in zip(f.loops, [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]):
                xu = (x0 + ii / nx * length + 2.0) / 2.0
                loop[b.uv].uv = (xu, arcs[ii][jj] / 2.0)
    if end:  # close the bank's rounded nose under ground level
        pass
    # Stones bedded in the bank faces.
    for _ in range(1 if end else rng.randint(2, 5)):
        x = x0 + rng.uniform(0.15, 0.85) * length
        side = rng.choice((-1, 1))
        y = side * rng.uniform(0.95, 1.55)
        z = bank_profile(y) - 0.05
        r = rng.uniform(0.14, 0.32)
        stone(b, "stone", (x, y, z - r * 0.35), (r * 1.4, r, r * 0.8), yaw=rng.uniform(0, 6.3),
              tilt=(side * 0.4, 0), seed=rng.random() * 50, rough=0.24,
              shade=(0.5, 0.52, 0.42, 1))
    return b.realise(name, lib, smooth_angle=70, gamma=2.2)


# ------------------------------------------------------------ drystone walls

def drystone_wall(lib, name, length=7.0, thickness=1.2, height=1.5, broken=False):
    """Coursed fieldstone with a battered face and a cock-and-hen coping."""
    b = Builder(["stone"])
    half = length / 2
    gap = (rng.uniform(-1.6, 0.6), 0.0) if broken else None
    if gap:
        gap = (gap[0], gap[0] + rng.uniform(1.2, 1.8))
    # Hearting: rough core so no daylight shows between the faces.
    for k in range(int(length / 0.7)):
        x = -half + 0.35 + k * 0.7
        stone(b, "stone", (x, 0, 0.55), (0.75, thickness * 0.62, 1.25), seed=k + 100,
              rough=0.08, shade=(0.55, 0.52, 0.47, 1))
    coping_base = height - 0.36
    for side in (-1, 1):
        z = -0.25
        course = 0
        while z < coping_base - 0.05:
            h = rng.uniform(0.16, 0.27) if course else 0.3
            x = -half - rng.uniform(0, 0.2)
            while x < half:
                l = rng.uniform(0.28, 0.58)
                cx = min(x + l / 2, half - 0.1)
                batter = 0.13 * (z + h / 2) / height
                y = side * (thickness / 2 - 0.2 - batter)
                missing = gap and gap[0] < cx < gap[1] and z > coping_base - 0.45
                if not missing:
                    stone(b, "stone", (cx, y, z + h / 2),
                          (l * 0.98, rng.uniform(0.36, 0.46), h * 1.05),
                          yaw=rng.uniform(-0.12, 0.12), tilt=(rng.uniform(-0.08, 0.08), rng.uniform(-0.1, 0.1)),
                          seed=rng.random() * 100,
                          shade=mix(CLEAN, LICHEN, rng.random() * 0.5))
                x += l
            z += h
            course += 1
    # Coping: stones set on edge across the top.
    x = -half + 0.08
    while x < half - 0.05:
        t = rng.uniform(0.13, 0.2)
        hh = rng.uniform(0.32, 0.42)
        if not (gap and gap[0] < x < gap[1]):
            stone(b, "stone", (x + t / 2, 0, coping_base + hh / 2 + 0.02),
                  (t, thickness * 0.72, hh), yaw=rng.uniform(-0.1, 0.1),
                  tilt=(0, rng.uniform(-0.18, 0.18)), seed=rng.random() * 100,
                  shade=mix(CLEAN, MOSS, 0.25 + rng.random() * 0.4))
        x += t + rng.uniform(0.0, 0.03)
    if gap:
        # The gap's stones lie at the foot of the wall, outside it, low.
        side = rng.choice((-1, 1))
        for _ in range(16):
            r = rng.uniform(0.14, 0.26)
            stone(b, "stone", (rng.uniform(gap[0] - 0.5, gap[1] + 0.5),
                               side * (thickness / 2 + rng.uniform(0.05, 0.9)), r * 0.45),
                  (r * 1.6, r * 1.2, r * 0.8), yaw=rng.uniform(0, 6.3),
                  tilt=(rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4)), seed=rng.random() * 100,
                  shade=mix(CLEAN, MOSS, 0.3))
        # Patch the coping gap down to the next course so it stays full height-ish.
        for k in range(int((gap[1] - gap[0]) / 0.3)):
            stone(b, "stone", (gap[0] + 0.15 + k * 0.3, rng.uniform(-0.2, 0.2), height - 0.22),
                  (0.32, 0.5, 0.26), yaw=rng.uniform(0, 6.3), tilt=(rng.uniform(-0.3, 0.3), 0),
                  seed=rng.random() * 100, shade=mix(CLEAN, MOSS, 0.5))
    return b.realise(name, lib, smooth_angle=55)


def rubble(b, centre, radius, height, count, spread=1.0, seed=0, shade=CLEAN, mat="stone",
           min_size=0.12, max_size=0.42):
    """A mound of tumbled stone: a soft core with loose stones on its surface."""
    cx, cy, cz = centre
    for k in range(count):
        a = rng.uniform(0, 2 * math.pi)
        r = radius * math.sqrt(rng.random()) * spread
        x, y = cx + math.cos(a) * r, cy + math.sin(a) * r * 0.8
        fall = 1 - (r / (radius * spread)) ** 2
        z = cz + height * max(fall, 0) ** 0.8 * rng.uniform(0.7, 1.0)
        s = rng.uniform(min_size, max_size)
        stone(b, mat, (x, y, z), (s * rng.uniform(1, 1.8), s * rng.uniform(0.8, 1.3), s * 0.75),
              yaw=rng.uniform(0, 6.3), tilt=(rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6)),
              seed=seed + k, rough=0.2, shade=shade)
    # Earthy core under the stones.
    core = {"verts": primitive(b, lambda t: bmesh.ops.create_uvsphere(
        t, u_segments=14, v_segments=7, radius=1.0))}
    for v in core["verts"]:
        p = v.co.copy()
        p.z = max(p.z, -0.15)
        d = nz(p * 2 + Vector((seed, 0, 0))) * 0.15
        v.co = Vector((cx + p.x * radius * 0.95 * (1 + d), cy + p.y * radius * 0.8 * (1 + d),
                       cz + p.z * height * 0.88))
        v[b.col] = mix((0.55, 0.5, 0.44, 1), GRIME, 0.5)
    for f in {f for v in core["verts"] for f in v.link_faces}:
        f.material_index = b.index[mat]
        for loop in f.loops:
            co = loop.vert.co
            loop[b.uv].uv = (co.x / 1.2, (co.y + co.z) / 1.2)


# ------------------------------------------------------------------- ruins

def wall_panel(b, origin, direction, length, thickness, top, openings=(), base=-0.6,
               inner_soot=0.0, seed=0):
    """A masonry wall with a ragged top and openings, built from its elevation.

    `top(t)` gives the wall height at distance t along it. The panel's outer face
    lies on the line from origin along direction; thickness goes to its left.
    Openings are (t0, t1, z0, z1) rectangles with rough jambs.
    """
    o = Vector(origin)
    d = Vector(direction).normalized()
    left = Vector((-d.y, d.x, 0))
    steps = max(4, int(length / 0.22))
    outline = [(0.0, base), (length, base)]
    for k in range(steps, -1, -1):
        t = length * k / steps
        z = top(t) + 0.07 * nz(Vector((t * 2.3, seed, 0)))
        outline.append((t, z))
    holes = []
    for (t0, t1, z0, z1) in openings:
        ring = []
        for k in range(5):
            ring.append((t0 + (t1 - t0) * k / 4 + rng.uniform(-0.03, 0.03), z0 + rng.uniform(-0.03, 0.02)))
        for k in range(1, 5):
            ring.append((t1 + rng.uniform(-0.05, 0.05), z0 + (z1 - z0) * k / 4))
        for k in range(3, -1, -1):
            ring.append((t0 + (t1 - t0) * k / 4, z1 + rng.uniform(-0.02, 0.05)))
        for k in range(3, 0, -1):
            ring.append((t0 + rng.uniform(-0.05, 0.05), z0 + (z1 - z0) * k / 4))
        holes.append(ring[::-1])
    loops = [outline] + holes
    flat = [pt for loop in loops for pt in loop]
    tris = tessellate_polygon([[Vector((t, z, 0)) for t, z in loop] for loop in loops])

    def colour(t, z, inner):
        c = CLEAN
        c = mix(c, GRIME, smoothstep(1.0, -0.2, z) * 0.4)
        c = mix(c, MOSS, smoothstep(0.7, -0.1, z) * 0.3 * (0.5 + 0.5 * nz(Vector((t, z, 4)))))
        for (t0, t1, z0, z1) in openings:  # smoke licked out of the openings
            if t0 - 0.4 < t < t1 + 0.4 and z > z1 - 0.2:
                c = mix(c, SOOT, 0.75 * smoothstep(z1 + 2.2, z1, z) * (0.7 if not inner else 1))
        if inner:
            c = mix(c, SOOT, inner_soot * smoothstep(0.3, 2.5, z) * (0.6 + 0.4 * nz(Vector((t * 0.7, z, 7)))))
        streak = nz(Vector((t * 3.0, 0.2, seed)))
        c = mix(c, GRIME, clamp(streak) * 0.18)
        return c

    def place(t, z, depth):
        jitter = 0.035 * nz(Vector((t * 1.9, z * 1.9, depth * 5 + seed)))
        return o + d * t + left * (depth + jitter) + Vector((0, 0, z))

    bm = b.bm
    for depth, inner in ((0.0, False), (thickness, True)):
        vs = []
        for t, z in flat:
            v = bm.verts.new(place(t, z, depth))
            v[b.col] = colour(t, z, inner)
            vs.append(v)
        for tri in tris:
            idx = tri if inner else tri[::-1]
            try:
                f = bm.faces.new([vs[i] for i in idx])
            except ValueError:
                continue
            f.material_index = b.index["masonry"]
            for loop, i in zip(f.loops, idx):
                t, z = flat[i]
                loop[b.uv].uv = ((t if not inner else -t) / 2.4, z / 2.4)
    # Side faces around every loop (outline and openings).
    for loop in loops:
        n = len(loop)
        for k in range(n):
            (t0, z0), (t1, z1) = loop[k], loop[(k + 1) % n]
            quad = [place(t0, z0, 0), place(t1, z1, 0), place(t1, z1, thickness), place(t0, z0, thickness)]
            seg = math.hypot(t1 - t0, z1 - z0)
            uvs = [(0, 0), (seg / 2.4, 0), (seg / 2.4, thickness / 2.4), (0, thickness / 2.4)]
            cols = [colour(t0, z0, False), colour(t1, z1, False), colour(t1, z1, True), colour(t0, z0, True)]
            if loop is not outline:
                quad = quad[::-1]
                uvs = uvs[::-1]
                cols = cols[::-1]
            if loop is outline and k > 1:  # broken top: moss on the wall-head
                cols = [mix(c, MOSS, 0.55) for c in cols]
            b.face(quad, "masonry", uvs, cols)
    # Loose stones along the broken wall-head break its silhouette.
    for k in range(int(length / 0.55)):
        t = rng.uniform(0.2, length - 0.2)
        if any(t0 - 0.1 < t < t1 + 0.1 for (t0, t1, _a, _b) in openings if _b > top(t) - 0.4):
            continue
        z = top(t) + 0.05
        p = o + d * t + left * rng.uniform(0.15, thickness - 0.15) + Vector((0, 0, z))
        s = rng.uniform(0.14, 0.26)
        stone(b, "stone", p, (s * 1.5, s, s * 0.8), yaw=rng.uniform(0, 6.3),
              tilt=(rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3)), seed=rng.random() * 100,
              shade=mix(CLEAN, MOSS, 0.5))
    # Charred oak lintels over the openings.
    for (t0, t1, z0, z1) in openings:
        if z1 < top((t0 + t1) / 2) - 0.25:
            mid = left * (thickness / 2)
            beam(b, o + d * (t0 - 0.25) + mid + Vector((0, 0, z1 + 0.11)),
                 o + d * (t1 + 0.25) + mid + Vector((0, 0, z1 + 0.11)),
                 width=thickness * 0.9, height=0.2, seed=rng.random() * 10, char=0.75)


def ragged(levels, seed, amp=0.25):
    """Wall-head height from (t, z) control points plus broken-stone noise."""
    def top(t):
        for (t0, z0), (t1, z1) in zip(levels, levels[1:]):
            if t0 <= t <= t1:
                u = (t - t0) / (t1 - t0) if t1 > t0 else 0
                u = u * u * (3 - 2 * u)
                base = z0 + (z1 - z0) * u
                break
        else:
            base = levels[-1][1]
        z = base + amp * fbm(Vector((t * 0.9, seed, 0)), 3) * 1.6
        # Broken masonry steps down course by course.
        course = 0.24
        return math.floor(z / course) * course + 0.06 * nz((t * 4.0, seed, 1.0))
    return top


def ruin(lib, name, width, depth, height, plan):
    """Roofless stone house: four walls on the box's faces, gutted interior."""
    b = Builder(["masonry", "stone", "wood"])
    w, d, th = width / 2, depth / 2, plan.get("thickness", 0.6)
    walls = plan["walls"]
    corners = {  # outer face start and direction, walking clockwise seen from above
        "south": ((-w, -d, 0), (1, 0, 0), width),
        "east": ((w, -d, 0), (0, 1, 0), depth),
        "north": ((w, d, 0), (-1, 0, 0), width),
        "west": ((-w, d, 0), (0, -1, 0), depth),
    }
    for side, (origin, direction, length) in corners.items():
        spec = walls[side]
        wall_panel(b, origin, direction, length, th, ragged(spec["top"], hash(side) % 97, spec.get("amp", 0.22)),
                   spec.get("openings", ()), inner_soot=0.85, seed=hash(side) % 13)
    # Interior: collapsed floors and roof as a mound of rubble and timbers.
    for (cx, cy, r, h, n) in plan["rubble"]:
        rubble(b, (cx, cy, 0), r, h, n, seed=rng.random() * 100, shade=mix(CLEAN, GRIME, 0.3))
    for (cx, cy, r, h, n) in plan.get("spill", ()):
        rubble(b, (cx, cy, 0), r, h, n, seed=rng.random() * 100, shade=mix(CLEAN, MOSS, 0.25),
               max_size=0.3)
    for (s, e) in plan["beams"]:
        beam(b, s, e, seed=rng.random() * 10)
    if "chimney" in plan:
        cx, cy, top_z = plan["chimney"]
        for k in range(int(top_z / 0.3)):
            z = k * 0.3 + 0.15
            stone(b, "stone", (cx, cy, z), (0.95, 0.75, 0.32), seed=k, rough=0.04,
                  shade=mix(CLEAN, SOOT, 0.35 + 0.4 * (z / top_z)))
    obj = b.realise(name, lib, smooth_angle=40)
    return obj


def farm_plan():
    """The farm east of A: a two-storey longère, 10 x 14 m, gables north and south."""
    return {
        "walls": {
            # West wall faces the crossroads: windows, and a shell breach.
            "west": {"top": [(0, 4.9), (4.5, 4.8), (6.0, 3.6), (8.5, 3.4), (10.0, 4.6), (14, 4.9)],
                     "openings": [(1.2, 2.3, 1.0, 2.3), (11.2, 12.3, 1.0, 2.3),
                                  (1.2, 2.2, 3.1, 4.1), (11.4, 12.3, 3.1, 4.1),
                                  (6.6, 7.6, 0.0, 2.2)]},
            "east": {"top": [(0, 4.8), (5, 4.9), (9, 4.7), (14, 4.6)],
                     "openings": [(2.0, 3.0, 1.0, 2.2), (9.5, 10.5, 1.0, 2.2), (6.0, 7.0, 3.0, 4.0)]},
            # North gable stands to the peak with its chimney.
            "north": {"top": [(0, 4.8), (5.0, 5.95), (10, 4.8)], "amp": 0.12,
                      "openings": [(4.4, 5.4, 3.2, 4.1)]},
            # South gable lost its peak.
            "south": {"top": [(0, 4.7), (3.5, 5.3), (5.0, 4.4), (7.0, 4.1), (10, 4.6)],
                      "openings": [(2.0, 3.0, 1.0, 2.2), (6.6, 7.6, 0.0, 2.2)]},
        },
        "rubble": [(0, 0, 3.6, 1.9, 70), (-1.5, -4, 2.6, 1.5, 40), (1.6, 3.8, 2.8, 1.7, 40),
                   (-4.6, 0.4, 1.5, 1.4, 20)],
        "beams": [((-4.4, 5.6, 4.6), (2.0, 1.0, 1.2)), ((4.3, 3.0, 4.5), (-1.5, 2.2, 1.4)),
                  ((-4.4, -2.0, 4.2), (0.8, -3.5, 1.3)), ((4.4, -4.8, 4.4), (-2.2, -2.5, 1.0)),
                  ((-4.4, 1.0, 3.0), (4.4, 1.2, 3.0)), ((-4.4, 6.6, 5.0), (0, 6.6, 5.9)),
                  ((4.4, 6.6, 5.0), (0, 6.6, 5.9)), ((0.5, -1.0, 1.6), (3.5, -6.2, 0.4))],
        "chimney": (2.6, 6.2, 6.0),
        "spill": [(-5.0, 0.2, 1.0, 0.55, 12), (5.0, -3.0, 0.7, 0.35, 6)],
    }


def barn_plan():
    """The barn west of A: 8 x 12 m, gables north and south, cart door to the road."""
    return {
        "walls": {
            # Cart door faces the road (east), choked with fallen timbers and stone.
            "east": {"top": [(0, 3.9), (6, 3.7), (12, 3.9)],
                     "openings": [(4.2, 7.6, 0.0, 3.0), (1.2, 1.8, 2.2, 2.9), (10.2, 10.8, 2.2, 2.9)]},
            "west": {"top": [(0, 3.9), (4, 3.8), (8, 3.6), (12, 3.9)],
                     "openings": [(3.0, 3.6, 2.2, 2.9), (8.4, 9.0, 2.2, 2.9)]},
            "north": {"top": [(0, 3.9), (4.0, 4.95), (8, 3.9)], "amp": 0.12,
                      "openings": [(3.6, 4.4, 3.0, 3.9)]},
            "south": {"top": [(0, 3.8), (2.2, 4.4), (4.4, 3.9), (8, 3.7)]},
        },
        "rubble": [(0, 0, 3.0, 1.6, 50), (2.6, 0.0, 1.8, 2.2, 40), (-1.5, 3.5, 2.0, 1.3, 25),
                   (0.6, -3.8, 2.2, 1.4, 25)],
        "beams": [((3.8, -1.4, 3.6), (4.6, 1.6, 0.2)), ((3.8, 1.8, 3.4), (4.3, -1.2, 0.4)),
                  ((-3.4, 4.0, 3.6), (2.0, 2.0, 0.8)), ((-3.4, -3.0, 3.7), (3.0, -1.5, 1.2)),
                  ((-3.4, 5.4, 3.9), (0, 5.4, 4.9)), ((3.4, 5.4, 3.9), (0, 5.4, 4.9)),
                  ((-3.4, -5.4, 3.7), (0.5, -2.0, 1.4)), ((4.5, 0.4, 2.6), (3.0, 0.2, 0.3))],
        "spill": [(3.4, 0.0, 1.4, 1.4, 20), (0.0, -6.0, 0.8, 0.4, 6)],
    }


def farmhouse_plan():
    """The summit farmhouse west of B: 12 x 9 m, long walls north and south."""
    return {
        "walls": {
            "south": {"top": [(0, 4.4), (5.0, 4.3), (8.0, 3.4), (10.2, 3.3), (12, 4.0)],
                      "openings": [(1.4, 2.4, 1.0, 2.2), (5.0, 6.0, 0.0, 2.1), (8.6, 9.6, 1.0, 2.0),
                                   (1.4, 2.4, 2.9, 3.8)]},
            "north": {"top": [(0, 4.3), (12, 4.4)],
                      "openings": [(2.5, 3.5, 1.0, 2.2), (8.5, 9.5, 1.0, 2.2), (5.5, 6.5, 2.9, 3.8)]},
            # East gable faces B, broken down on its south half.
            "east": {"top": [(0, 3.5), (2.5, 3.3), (4.5, 4.4), (6.0, 5.2), (9, 4.3)],
                     "openings": [(5.6, 6.6, 1.0, 2.2)]},
            "west": {"top": [(0, 4.3), (4.5, 5.45), (9, 4.3)], "amp": 0.1,
                     "openings": [(1.5, 2.4, 1.0, 2.1)]},
        },
        "rubble": [(0, 0, 3.2, 1.8, 60), (4.0, -2.4, 2.4, 1.9, 40), (-3.5, 1.0, 2.4, 1.4, 30),
                   (4.6, 2.6, 1.6, 1.3, 15)],
        "beams": [((-5.4, 3.8, 4.3), (0.5, 0.0, 1.4)), ((-5.4, -3.4, 4.2), (-1.0, -1.0, 1.5)),
                  ((5.4, 3.0, 4.3), (1.6, 1.5, 1.6)), ((-2.0, 3.9, 4.3), (2.2, -2.0, 1.2)),
                  ((-5.6, -1.0, 2.8), (5.6, -0.6, 2.8)), ((5.6, 1.0, 5.0), (5.6, 3.6, 4.4)),
                  ((3.5, -3.9, 3.0), (6.0, -4.6, 0.3))],
        "chimney": (-5.0, 0.6, 5.6),
        "spill": [(3.8, -4.5, 1.0, 0.55, 12), (6.0, -2.6, 0.7, 0.4, 6)],
    }


# ------------------------------------------------------------------- props

def rubble_prop(lib, name, radius, height, count):
    b = Builder(["stone", "wood"])
    rubble(b, (0, 0, 0), radius, height, count, seed=rng.random() * 100,
           shade=mix(CLEAN, GRIME, 0.35), max_size=0.34)
    if radius > 1.5:
        beam(b, (-radius * 0.8, -0.4, 0.15), (radius * 0.6, 0.6, height * 0.8), seed=3)
    return b.realise(name, lib, smooth_angle=50)


def beam_prop(lib, name):
    b = Builder(["wood"])
    beam(b, (-2.2, 0, 0.12), (2.2, 0.1, 0.16), width=0.22, height=0.26, seed=7, char=0.9)
    return b.realise(name, lib)


def import_model(path, keep=None, target_tris=None, size=512, scale=1.0):
    """Import a Poly Haven glTF, keep chosen meshes, decimate, apply transforms."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH" and (keep is None or o.name in keep)]
    others = [o for o in new if o not in meshes]
    out = []
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = Matrix.Scale(scale, 4) @ mw
        bpy.context.view_layer.objects.active = o
        for ob in bpy.context.view_layer.objects:
            ob.select_set(ob == o)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        # Origin at the foot of the plant, centred.
        xs = [v.co.x for v in o.data.vertices]
        ys = [v.co.y for v in o.data.vertices]
        zs = [v.co.z for v in o.data.vertices]
        shift = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs)))
        o.data.transform(Matrix.Translation(-shift))
        if target_tris and len(o.data.polygons) > target_tris:
            dec = o.modifiers.new("decimate", "DECIMATE")
            dec.ratio = target_tris / len(o.data.polygons)
            bpy.ops.object.modifier_apply(modifier=dec.name)
        for slot in o.material_slots:
            for node in slot.material.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image and node.image.size[0] > size:
                    node.image.scale(size, size)
        out.append(o)
    for o in others:
        bpy.data.objects.remove(o)
    return out


def alpha_material(obj, alpha_path):
    """Poly Haven's glTF leaves the cut-out in a separate map; wire it in."""
    for slot in obj.material_slots:
        mat = slot.material
        nt = mat.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        if bsdf.inputs["Alpha"].is_linked:
            continue
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image(alpha_path, "Non-Color", 512)
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Alpha"])
        try:
            mat.surface_render_method = "DITHERED"
        except AttributeError:
            pass
        mat.blend_method = "CLIP" if hasattr(mat, "blend_method") else None


def prop_models(root):
    m = SOURCES / "models"
    props = {}
    ferns = import_model(m / "fern_02/fern_02_1k.gltf", keep={"fern_02_b", "fern_02_c"}, scale=1.25)
    for obj, name in zip(sorted(ferns, key=lambda o: o.name), ("Fern_A", "Fern_B")):
        alpha_material(obj, m / "fern_02/textures/fern_02_alpha_1k.png")
        props[name] = obj
    nettle = import_model(m / "nettle_plant/nettle_plant_1k.gltf", keep={"nettle_plant_tall_a_LOD0"},
                          target_tris=2600, scale=6.0)
    alpha_material(nettle[0], m / "nettle_plant/textures/nettle_plant_alpha_1k.png")
    props["Nettle"] = nettle[0]
    props["Roots"] = import_model(m / "root_cluster_01/root_cluster_01_1k.gltf", target_tris=2400,
                                  scale=0.45)[0]
    props["DeadTrunk"] = import_model(m / "dead_tree_trunk/dead_tree_trunk_1k.gltf", target_tris=1800,
                                      scale=1.6)[0]
    for name, obj in props.items():
        obj.name = name
        obj.data.name = name
        obj.parent = root
    return props


# ------------------------------------------------------------------ review

def review(objects, folder):
    """Lay the prototypes out on a grass plane and render review stills."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    world = bpy.data.worlds.new("sky")
    scene.world = world
    world.use_nodes = True
    env = world.node_tree.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(str(SKY))
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Strength"].default_value = 0.6
    world.node_tree.links.new(env.outputs["Color"], bg.inputs["Color"])
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 4.0
    sun.data.angle = math.radians(2)
    sun.rotation_euler = (math.radians(45), 0, math.radians(-35))
    scene.collection.objects.link(sun)
    grass = bpy.data.materials.new("grass")
    grass.diffuse_color = (0.19, 0.24, 0.09, 1)
    try:
        grass.use_nodes = True
        grass.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (0.13, 0.17, 0.06, 1)
    except AttributeError:
        pass
    bpy.ops.mesh.primitive_plane_add(size=200)
    bpy.context.active_object.data.materials.append(grass)
    placed = []
    for obj in objects.values():
        obj.hide_render = True

    def put(name, x, y, rot=0.0):
        src = objects[name]
        dup = src.copy()
        dup.hide_render = False
        dup.parent = None
        dup.matrix_world = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(rot, 4, "Z")
        scene.collection.objects.link(dup)
        placed.append(dup)
        return dup

    for k, n in enumerate(["Bank_A", "Bank_B", "Bank_C", "Bank_A", "Bank_C"]):
        put(n, -8 + k * 4, 0)
    put("Bank_End", 2, 0)
    end = put("Bank_End", -10, 0, math.pi)
    for k in range(10):
        put("Fern_A" if k % 2 else "Fern_B", -9 + k * 1.3, 1.2 * (1 if k % 3 else -1), k)
    put("Roots", -3, -1.3, 0)
    put("Wall_Intact", 0, 8)
    put("Wall_Broken", 8, 8)
    put("Rubble_Heap", 5, 3.5)
    put("Rubble_Spill", 12, 4)
    put("Beam_Charred", 14, 1)
    put("Nettle", 4, 1.5)
    put("Nettle", 4.6, 1.9, 1.0)
    put("DeadTrunk", 10, -2, 0.3)
    put("Ruin_Farm", -10, 30)
    put("Ruin_Barn", 8, 30)
    put("Ruin_Farmhouse", 26, 30)
    shots = {
        "cover-bank-walls": ((6, -14, 3.2), (0, 3, 0.9)),
        "cover-bank-close": ((-4, -6, 1.6), (-5, 1, 0.6)),
        "cover-ruins": ((8, 5, 3.0), (8, 30, 2.5)),
        "cover-farm": ((-22, 16, 4.0), (-10, 30, 2.5)),
    }
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 28
    scene.collection.objects.link(cam)
    scene.camera = cam
    folder.mkdir(parents=True, exist_ok=True)
    for name, (eye, target) in shots.items():
        cam.location = eye
        direction = Vector(target) - Vector(eye)
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(folder / f"{name}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[cover] rendered {name}")


# -------------------------------------------------------------------- main

def main():
    args = argparse.ArgumentParser()
    args.add_argument("--render", type=Path)
    args.add_argument("--no-export", action="store_true")
    settings = args.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    fetch_sources()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable("io_scene_gltf2", default_set=True)
    lib = materials()
    root = bpy.data.objects.new("hill192_cover", None)
    bpy.context.scene.collection.objects.link(root)
    objects = {}
    for name, seed in (("Bank_A", 1), ("Bank_B", 2), ("Bank_C", 3)):
        objects[name] = bank_segment(lib, name, seed)
    objects["Bank_End"] = bank_segment(lib, "Bank_End", 4, end=True)
    objects["Wall_Intact"] = drystone_wall(lib, "Wall_Intact")
    objects["Wall_Broken"] = drystone_wall(lib, "Wall_Broken", broken=True)
    objects["Ruin_Farm"] = ruin(lib, "Ruin_Farm", 10, 14, 6, farm_plan())
    objects["Ruin_Barn"] = ruin(lib, "Ruin_Barn", 8, 12, 5, barn_plan())
    objects["Ruin_Farmhouse"] = ruin(lib, "Ruin_Farmhouse", 12, 9, 5.5, farmhouse_plan())
    objects["Rubble_Heap"] = rubble_prop(lib, "Rubble_Heap", 2.2, 1.2, 45)
    objects["Rubble_Spill"] = rubble_prop(lib, "Rubble_Spill", 1.2, 0.45, 22)
    objects["Beam_Charred"] = beam_prop(lib, "Beam_Charred")
    for obj in objects.values():
        obj.parent = root
    objects.update(prop_models(root))
    for name, obj in objects.items():
        print(f"[cover] {name}: {len(obj.data.vertices)} verts, {len(obj.data.polygons)} faces, "
              f"dims {tuple(round(v, 2) for v in obj.dimensions)}")
    if not settings.no_export:
        OUT.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        root.select_set(True)
        for obj in objects.values():
            obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=str(OUT), export_format="GLB", use_selection=True, export_yup=True,
            export_apply=True, export_image_format="WEBP", export_image_quality=82,
            export_vertex_color="ACTIVE", export_animations=False, export_cameras=False,
            export_lights=False, export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6, export_draco_position_quantization=14,
            export_draco_normal_quantization=10, export_draco_texcoord_quantization=12,
            export_draco_color_quantization=8)
        print(f"[cover] wrote {OUT} ({OUT.stat().st_size / 1e6:.2f} MB)")
    if settings.render:
        review(objects, settings.render)


if __name__ == "__main__":
    main()
