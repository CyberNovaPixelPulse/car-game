"""Sprite atlases for the battle effects, rendered offline with numpy.

Smoke puffs are ray-marched through fractal-noise density fields lit from
above (self-shadowed, so they read as billows, not discs); the fireball is a
64-frame flipbook of a turbulent ball that burns white, orange, then out;
muzzle flashes are star-shaped petal bursts. Glow sprites are additive RGB on
black; smoke and dirt carry straight alpha.

python3 tools/fx/make_fx_textures.py   ->  public/art/fx/{glow,smoke}.png
Then run tools/fx/make_explosion_textures.py: it replaces the smoke puffs with
billowing volumetric ones and adds the fireball, fire-lit smoke and sprays of
earth the shell explosions use. The cell layout is mirrored in SPRITES in
web/tank-battle-effects.ts.
"""

import os

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public", "art", "fx")
rng = np.random.default_rng(1944)


def noise3(n, scales=(4, 8, 16, 32), weights=(0.5, 0.27, 0.15, 0.08), seed=None):
    """Smooth fractal noise in [0, 1] on an n^3 grid (periodic enough for sprites)."""
    r = np.random.default_rng(seed)
    acc = np.zeros((n, n, n), np.float32)
    for s, w in zip(scales, weights):
        base = r.random((s, s, s)).astype(np.float32)
        acc += w * ndimage.zoom(base, n / s, order=3, mode="grid-wrap")[:n, :n, :n]
    acc -= acc.min()
    return acc / max(1e-6, acc.max())


def grid(n):
    c = (np.arange(n, dtype=np.float32) + 0.5) / n * 2 - 1
    return np.meshgrid(c, c, c, indexing="ij")  # x (cols), y (rows, +down), z (depth)


def march(density, light_dir_y=True, sigma=9.0, ambient=0.42, direct=0.75):
    """Front-to-back integral along z; light from the top (rows decreasing)."""
    n = density.shape[0]
    dz = 2.0 / n
    # transmittance toward the light: cumulative density above each voxel (row axis 1)
    above = np.cumsum(density, axis=1) - density
    t_light = np.exp(-sigma * 0.55 * above * dz)
    col = np.zeros(density.shape[:2], np.float32)
    trans = np.ones(density.shape[:2], np.float32)
    for k in range(n):
        d = density[:, :, k]
        a = 1 - np.exp(-sigma * d * dz)
        lit = ambient + direct * t_light[:, :, k]
        col += trans * a * lit
        trans *= 1 - a
    alpha = 1 - trans
    rgb = np.where(alpha > 1e-4, col / np.maximum(alpha, 1e-4), 0)
    return rgb.T, alpha.T  # to image rows/cols


def smoke_puff(n, seed):
    x, y, z = grid(n)
    r = np.sqrt(x * x + y * y + z * z)
    nz = noise3(n, seed=seed)
    # a few lobes so silhouettes are cauliflower, not round
    shape = np.zeros_like(r)
    lr = np.random.default_rng(seed + 7)
    for _ in range(6):
        c = lr.normal(0, 0.22, 3)
        rad = lr.uniform(0.3, 0.48)
        d = np.sqrt((x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2)
        shape = np.maximum(shape, 1 - d / rad)
    dens = np.clip(shape * 1.6 + (nz - 0.5) * 1.3 * np.clip(shape * 2 + 0.2, 0, 1) - 0.18, 0, None)
    dens *= np.clip((0.98 - r) / 0.2, 0, 1)  # keep clear of the cell edge
    rgb, a = march(dens, sigma=10)
    return rgb, a


def fireball_frame(n, t, nz_a, nz_b):
    """t in [0, 1]: white-hot core swelling into rolling orange flame that cools to
    dull red and goes out (the smoke is separate particles)."""
    x, y, z = grid(n)
    grow = 0.5 + 0.4 * (1 - (1 - t) ** 2)
    rise = 0.1 * t
    r = np.sqrt(x * x + (y + rise) ** 2 + z * z)
    turb = (1 - t) * nz_a + t * nz_b
    rd = r * (1 + 0.55 * (turb - 0.5))  # billowing, licking edge
    dens = np.clip((grow - rd) / (0.3 * grow), 0, 1) * np.clip((0.97 - r) / 0.1, 0, 1)
    temp = np.clip(1.05 - (rd / grow) ** 1.6 * 0.8 + 0.45 * (nz_b - 0.5) - t * 1.0, 0, 1)
    dz = 2.0 / n
    col = np.zeros((n, n, 3), np.float32)
    trans = np.ones((n, n), np.float32)
    ramp = np.array([[0.12, 0.03, 0.01], [0.75, 0.16, 0.03], [1.0, 0.45, 0.07], [1.0, 0.75, 0.3], [1.0, 0.96, 0.82]], np.float32)
    for k in range(n):
        d = dens[:, :, k]
        tk = temp[:, :, k]
        idx = np.clip(tk * (len(ramp) - 1), 0, len(ramp) - 1.001)
        lo = np.floor(idx).astype(int)
        f = (idx - lo)[..., None]
        c = ramp[lo] * (1 - f) + ramp[lo + 1] * f
        emit = c * (0.35 + 3.0 * tk[..., None] ** 2)
        a = 1 - np.exp(-9 * d * dz)
        col += trans[..., None] * a[..., None] * emit
        trans *= 1 - a * 0.85
    col = col.transpose(1, 0, 2)
    return np.clip(col / 1.6, 0, 1)


def flash(n, seed):
    """Muzzle flash: hot core and five to eight flame petals, additive."""
    lr = np.random.default_rng(seed)
    c = (np.arange(n) + 0.5) / n * 2 - 1
    X, Y = np.meshgrid(c, c)
    R = np.sqrt(X * X + Y * Y)
    A = np.arctan2(Y, X)
    img = np.zeros((n, n), np.float32)
    for _ in range(lr.integers(5, 9)):
        a0 = lr.uniform(-np.pi, np.pi)
        length = lr.uniform(0.45, 0.92)
        width = lr.uniform(0.1, 0.22)
        da = np.angle(np.exp(1j * (A - a0)))
        along = R / length
        across = np.abs(da) * R / (width * (0.35 + along))
        img = np.maximum(img, np.exp(-(across**2) * 2.5) * np.clip(1 - along, 0, 1) ** 0.8)
    img = np.maximum(img, np.exp(-((R / 0.22) ** 2)))
    img *= np.clip((0.98 - R) / 0.1, 0, 1)
    rgb = np.stack([np.clip(img * 1.4, 0, 1), np.clip(img**1.3 * 1.05, 0, 1), np.clip(img**2.6 * 0.9, 0, 1)], -1)
    return rgb


def glow(n):
    c = (np.arange(n) + 0.5) / n * 2 - 1
    X, Y = np.meshgrid(c, c)
    R = np.sqrt(X * X + Y * Y)
    v = np.exp(-((R / 0.32) ** 2)) * 0.8 + np.exp(-((R / 0.1) ** 2)) * 0.4
    v *= np.clip((0.97 - R) / 0.15, 0, 1)
    return np.repeat(np.clip(v, 0, 1)[..., None], 3, -1)


def ring(n):
    c = (np.arange(n) + 0.5) / n * 2 - 1
    X, Y = np.meshgrid(c, c)
    R = np.sqrt(X * X + Y * Y)
    v = np.exp(-(((R - 0.8) / 0.07) ** 2))
    return np.repeat(v[..., None], 3, -1)


def streak(w, h):
    u = (np.arange(w) + 0.5) / w * 2 - 1
    v = (np.arange(h) + 0.5) / h * 2 - 1
    U, V = np.meshgrid(u, v)
    core = np.exp(-((V / 0.18) ** 2)) * np.clip(1 - np.abs(U) ** 3, 0, 1)
    head = np.exp(-(((U - 0.75) / 0.25) ** 2) - (V / 0.35) ** 2) * 0.6
    val = np.clip(core + head, 0, 1)
    return np.repeat(val[..., None], 3, -1)


def dirt_clump(n, seed):
    """Clods of earth: lumpy silhouettes, lit from above, grainy."""
    lr = np.random.default_rng(seed)
    c = (np.arange(n) + 0.5) / n * 2 - 1
    X, Y = np.meshgrid(c, c)
    wob = ndimage.gaussian_filter(lr.random((n, n)), 6)
    wob = (wob - wob.min()) / (wob.max() - wob.min())
    mask = np.zeros((n, n), np.float32)
    height = np.zeros((n, n), np.float32)
    for _ in range(lr.integers(3, 6)):
        cx, cy = lr.normal(0, 0.3, 2)
        rad = lr.uniform(0.14, 0.3)
        d = np.sqrt((X - cx) ** 2 + (Y - cy) ** 2) / (rad * (0.75 + 0.5 * wob))
        mask = np.maximum(mask, 1 - d)
        height = np.maximum(height, np.sqrt(np.clip(1 - d * d, 0, 1)))
    a = np.clip(mask * 6, 0, 1) * np.clip((0.95 - np.sqrt(X * X + Y * Y)) / 0.1, 0, 1)
    gy = np.gradient(height, axis=0)
    grain = ndimage.gaussian_filter(lr.random((n, n)), 0.8)
    shade = np.clip(0.62 - gy * 9 + (grain - 0.5) * 0.5, 0.25, 1)
    return np.stack([shade] * 3, -1), a


def to8(x):
    return (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)


def main():
    os.makedirs(OUT, exist_ok=True)
    # ---- glow atlas (RGB, additive): fire flipbook 8x8 in the left half
    G = np.zeros((2048, 2048, 3), np.float32)
    nf = 96
    nz_a = noise3(nf, seed=11)
    nz_b = noise3(nf, seed=12)
    for i in range(64):
        t = i / 63
        f = fireball_frame(nf, t, nz_a, np.roll(nz_b, int(t * 18), axis=1))
        f = np.asarray(Image.fromarray(to8(f)).resize((128, 128), Image.LANCZOS), np.float32) / 255
        r, c = divmod(i, 8)
        G[r * 128:(r + 1) * 128, c * 128:(c + 1) * 128] = f
    for i in range(4):  # flashes 2x2 of 256 at (1024, 0)
        r, c = divmod(i, 2)
        G[r * 256:(r + 1) * 256, 1024 + c * 256:1024 + (c + 1) * 256] = flash(256, 30 + i)
    G[0:256, 1536:1792] = glow(256)
    G[0:256, 1792:2048] = ring(256)
    G[256:384, 1536:2048] = streak(512, 128)
    Image.fromarray(to8(G), "RGB").save(os.path.join(OUT, "glow.png"), optimize=True)
    # ---- smoke atlas (RGBA): 4x4 lit puffs of 256 at (0, 0), 2x2 dirt clumps of 256 at (1024, 0)
    S = np.zeros((1024, 1536, 4), np.float32)
    for i in range(16):
        rgb, a = smoke_puff(112, 100 + i)
        tile = np.dstack([np.repeat(rgb[..., None], 3, -1), a])
        tile = np.asarray(Image.fromarray(to8(tile), "RGBA").resize((256, 256), Image.LANCZOS), np.float32) / 255
        r, c = divmod(i, 4)
        S[r * 256:(r + 1) * 256, c * 256:(c + 1) * 256] = tile
    for i in range(4):
        rgb, a = dirt_clump(256, 200 + i)
        r, c = divmod(i, 2)
        S[r * 256:(r + 1) * 256, 1024 + c * 256:1024 + (c + 1) * 256] = np.dstack([rgb, a])
    Image.fromarray(to8(S), "RGBA").save(os.path.join(OUT, "smoke.png"), optimize=True)
    for name in ("glow.png", "smoke.png"):
        print(name, os.path.getsize(os.path.join(OUT, name)))


if __name__ == "__main__":
    main()
