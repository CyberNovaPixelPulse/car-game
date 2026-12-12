"""Volumetric explosion sprites, baked in C and packed into the effect atlases.

Run after tools/fx/make_fx_textures.py (which draws the rest of both atlases):

    python3 tools/fx/make_explosion_textures.py

It compiles tools/fx/explosion_bake.c (gcc, OpenMP), runs it (about 45 s on
two cores) and writes into public/art/fx:

  glow.png  (2048x2048 RGB, additive)  fireball 8x4 frames of 256 at (0, 1024)
  smoke.png (2048x1024 RGBA, straight) billowing puffs 4x4 of 256 at (0, 0),
            the dirt clods kept at (1024, 0), fire-lit puffs 2x2 of 256 at
            (1536, 0), sprays of earth 2x2 of 512x256 at (1024, 512)

The cell layout is mirrored in SPRITES in web/tank-battle-effects.ts.
"""

import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ROOT, "public", "art", "fx")


def bake(work):
    binary = os.path.join(work, "explosion_bake")
    subprocess.run(
        ["gcc", "-O3", "-march=native", "-ffast-math", "-fopenmp", "-o", binary,
         os.path.join(HERE, "explosion_bake.c"), "-lm"],
        check=True,
    )
    subprocess.run([binary, work], check=True)
    load = lambda name, shape: np.fromfile(os.path.join(work, name), np.float32).reshape(shape)
    return (
        load("puffs.f32", (20, 256, 256, 4)),
        load("fireball.f32", (32, 256, 256, 4)),
        load("jets.f32", (4, 256, 512, 4)),
    )


def bleed(tile):
    """Straight alpha: carry the shade out under transparent texels so filtering
    and mipmaps do not darken the edges toward black."""
    a = tile[..., 3]
    weight = ndimage.gaussian_filter(a, 6) + 1e-6
    out = tile.copy()
    for c in range(3):
        fill = ndimage.gaussian_filter(tile[..., c] * a, 6) / weight
        out[..., c] = np.where(a > 0.02, tile[..., c], fill)
    return out


def to8(x):
    return (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)


def main():
    with tempfile.TemporaryDirectory() as work:
        puffs, fire, jets = bake(work)

    glow_path = os.path.join(OUT, "glow.png")
    glow = np.asarray(Image.open(glow_path).convert("RGB")).copy()
    for i in range(32):
        r, c = divmod(i, 8)
        glow[1024 + r * 256:1024 + (r + 1) * 256, c * 256:(c + 1) * 256] = to8(fire[i, ..., :3])
    Image.fromarray(glow, "RGB").save(glow_path)

    smoke_path = os.path.join(OUT, "smoke.png")
    old = np.asarray(Image.open(smoke_path).convert("RGBA"))
    smoke = np.zeros((1024, 2048, 4), np.uint8)
    smoke[0:512, 1024:1536] = old[0:512, 1024:1536]  # dirt clods
    for i in range(16):
        r, c = divmod(i, 4)
        # Lift the shadows toward the old puffs' brightness: every smoke in the
        # game (exhaust, dust, gun smoke) shares these cells and its tint.
        tile = puffs[i].copy()
        tile[..., :3] = tile[..., :3] ** 0.72
        smoke[r * 256:(r + 1) * 256, c * 256:(c + 1) * 256] = to8(bleed(tile))
    for i in range(4):
        r, c = divmod(i, 2)
        smoke[r * 256:(r + 1) * 256, 1536 + c * 256:1536 + (c + 1) * 256] = to8(bleed(puffs[16 + i]))
    for i in range(4):
        r, c = divmod(i, 2)
        smoke[512 + r * 256:512 + (r + 1) * 256, 1024 + c * 512:1024 + (c + 1) * 512] = to8(bleed(jets[i]))
    Image.fromarray(smoke, "RGBA").save(smoke_path)
    for path in (glow_path, smoke_path):
        print(os.path.relpath(path, ROOT), os.path.getsize(path), file=sys.stderr)


if __name__ == "__main__":
    main()
