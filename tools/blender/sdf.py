"""Signed-distance sculpting for organic shapes (faces, hands): primitives
joined with smooth unions so they flow into each other instead of reading
as separate lumps, carved with smooth subtractions, then meshed with
marching cubes.

    f = Field(lo, hi, step)              # box in game axes, metres
    f.add(ellipsoid((x, y, z), (rx, ry, rz)), k=0.008)
    f.cut(ellipsoid(...), k=0.003)
    ob = f.mesh("name", faces=8000)       # Blender object, Blender axes

Each primitive is evaluated only inside its own bounding box (grown by the
blend radius), which keeps a millimetre grid over a head to a few seconds.
"""

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

G2B = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))  # game (x, y, z) -> Blender


class ellipsoid:
    def __init__(self, at, radii):
        self.c = np.array(at, np.float32)
        self.r = np.array(radii, np.float32)
        self.lo, self.hi = self.c - self.r, self.c + self.r

    def __call__(self, X, Y, Z):
        x, y, z = (X - self.c[0]) / self.r[0], (Y - self.c[1]) / self.r[1], (Z - self.c[2]) / self.r[2]
        k0 = np.sqrt(x * x + y * y + z * z)
        k1 = np.sqrt((x / self.r[0]) ** 2 + (y / self.r[1]) ** 2 + (z / self.r[2]) ** 2) + 1e-9
        return k0 * (k0 - 1.0) / k1


class capsule:
    """Round-ended cylinder from a to b, its radius going r0 -> r1."""

    def __init__(self, a, b, r0, r1=None):
        self.a = np.array(a, np.float32)
        self.b = np.array(b, np.float32)
        self.r0, self.r1 = r0, r0 if r1 is None else r1
        r = max(self.r0, self.r1)
        self.lo, self.hi = np.minimum(self.a, self.b) - r, np.maximum(self.a, self.b) + r

    def __call__(self, X, Y, Z):
        ba = self.b - self.a
        px, py, pz = X - self.a[0], Y - self.a[1], Z - self.a[2]
        h = np.clip((px * ba[0] + py * ba[1] + pz * ba[2]) / float(ba @ ba), 0.0, 1.0)
        dx, dy, dz = px - ba[0] * h, py - ba[1] * h, pz - ba[2] * h
        return np.sqrt(dx * dx + dy * dy + dz * dz) - (self.r0 + (self.r1 - self.r0) * h)


def smin(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0.0) / k
    return np.minimum(a, b) - h * h * k * 0.25


class Field:
    def __init__(self, lo, hi, step):
        self.lo = np.array(lo, np.float32)
        self.step = float(step)
        n = np.ceil((np.array(hi, np.float32) - self.lo) / self.step).astype(int) + 1
        self.d = np.full(tuple(n), 1.0, np.float32)

    def _box(self, prim, grow):
        i0 = np.maximum(np.floor((prim.lo - grow - self.lo) / self.step).astype(int), 0)
        i1 = np.minimum(np.ceil((prim.hi + grow - self.lo) / self.step).astype(int) + 1, self.d.shape)
        if np.any(i1 <= i0):
            return None, None
        axes = [self.lo[i] + self.step * np.arange(i0[i], i1[i], dtype=np.float32) for i in range(3)]
        X, Y, Z = np.meshgrid(*axes, indexing="ij")
        return tuple(slice(i0[i], i1[i]) for i in range(3)), (X, Y, Z)

    def add(self, prim, k=0.0):
        sl, P = self._box(prim, k + 2 * self.step)
        if sl is not None:
            self.d[sl] = smin(self.d[sl], prim(*P), k)

    def cut(self, prim, k=0.0):
        sl, P = self._box(prim, k + 2 * self.step)
        if sl is not None:
            self.d[sl] = -smin(-self.d[sl], -prim(*P), k)

    def sample(self, p):
        """Trilinear value of the field at point p (game axes)."""
        u = (np.array(p, np.float32) - self.lo) / self.step
        i = np.clip(np.floor(u).astype(int), 0, np.array(self.d.shape) - 2)
        t = u - i
        c = self.d[i[0]:i[0] + 2, i[1]:i[1] + 2, i[2]:i[2] + 2].astype(np.float64)
        c = c[0] * (1 - t[0]) + c[1] * t[0]
        c = c[0] * (1 - t[1]) + c[1] * t[1]
        return float(c[0] * (1 - t[2]) + c[1] * t[2])

    def onto(self, p, lift=0.0):
        """Slide point p along the field's gradient until it sits `lift` off
        the surface (negative: inside it)."""
        p = np.array(p, np.float64)
        e = self.step
        for _ in range(8):
            g = np.array([self.sample(p + d) - self.sample(p - d) for d in np.eye(3) * e]) / (2 * e)
            n = np.linalg.norm(g)
            if n < 1e-9:
                break
            p = p - (self.sample(p) - lift) * g / (n * n)
        return tuple(p)

    def clip_below(self, y):
        """Close the shape with a flat floor at height y (game axes)."""
        ys = self.lo[1] + self.step * np.arange(self.d.shape[1], dtype=np.float32)
        self.d = np.maximum(self.d, (y - ys)[None, :, None])

    def mesh(self, name, faces=8000, smooth=2):
        from skimage.measure import marching_cubes

        verts, tris, _, _ = marching_cubes(self.d, 0.0, spacing=(self.step,) * 3, gradient_direction="ascent")
        verts = (verts + self.lo) @ np.array(G2B).T
        me = bpy.data.meshes.new(name + "_raw")
        me.from_pydata(verts.tolist(), [], tris.tolist())
        me.validate()
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name + "_raw", me)
        bpy.context.scene.collection.objects.link(ob)
        if smooth:
            s = ob.modifiers.new("smooth", "SMOOTH")
            s.factor = 0.5
            s.iterations = smooth
        dec = ob.modifiers.new("decimate", "DECIMATE")
        dec.ratio = min(1.0, faces / max(1, len(me.polygons)))
        dg = bpy.context.evaluated_depsgraph_get()
        final = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        final.name = name
        bpy.data.objects.remove(ob)
        bpy.data.meshes.remove(me)
        for p in final.polygons:
            p.use_smooth = True
        out = bpy.data.objects.new(name, final)
        bpy.context.scene.collection.objects.link(out)
        return out

