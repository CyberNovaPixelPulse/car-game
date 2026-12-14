/*
 * Volumetric sprites for the shell explosions (tools/fx/make_explosion_textures.py
 * compiles and runs this, then packs the results into public/art/fx).
 *
 *   puffs.f32   20 billowing smoke puffs, 256x256, straight alpha: 16 lit
 *               from above, then 4 of the same lit from below (fire glow).
 *   fireball.f32 32 frames of a rolling fireball, 256x256, additive RGB.
 *   jets.f32    4 sprays of thrown earth, 512x256, along +u, straight alpha.
 *
 * Each file is float32 RGBA, cell after cell, rows from the top.
 * Density fields are improved Perlin noise: "billow" (|noise|) displaces
 * lumpy lobes outward for cauliflower edges, finer fBm erodes wisps. The
 * smoke is self-shadowed by summing density toward the light along the
 * vertical axis and darkened in its folds by a blurred copy of itself.
 */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int P[512];

static void seed_noise(unsigned seed) {
  int p[256];
  for (int i = 0; i < 256; i++) p[i] = i;
  for (int i = 255; i > 0; i--) {
    seed = seed * 1664525u + 1013904223u;
    int j = (int)((seed >> 8) % (unsigned)(i + 1));
    int t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (int i = 0; i < 512; i++) P[i] = p[i & 255];
}

static inline float fade(float t) { return t * t * t * (t * (t * 6 - 15) + 10); }
static inline float lerp(float a, float b, float t) { return a + (b - a) * t; }
static inline float grad(int h, float x, float y, float z) {
  int k = h & 15;
  float u = k < 8 ? x : y;
  float v = k < 4 ? y : (k == 12 || k == 14 ? x : z);
  return ((k & 1) ? -u : u) + ((k & 2) ? -v : v);
}

/* Improved Perlin noise, roughly in [-1, 1]. */
static float noise(float x, float y, float z) {
  float fx = floorf(x), fy = floorf(y), fz = floorf(z);
  int X = (int)fx & 255, Y = (int)fy & 255, Z = (int)fz & 255;
  x -= fx;
  y -= fy;
  z -= fz;
  float u = fade(x), v = fade(y), w = fade(z);
  int A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z;
  int B = P[X + 1] + Y, BA = P[B] + Z, BB = P[B + 1] + Z;
  return lerp(
      lerp(lerp(grad(P[AA], x, y, z), grad(P[BA], x - 1, y, z), u),
           lerp(grad(P[AB], x, y - 1, z), grad(P[BB], x - 1, y - 1, z), u), v),
      lerp(lerp(grad(P[AA + 1], x, y, z - 1), grad(P[BA + 1], x - 1, y, z - 1), u),
           lerp(grad(P[AB + 1], x, y - 1, z - 1), grad(P[BB + 1], x - 1, y - 1, z - 1), u),
           v),
      w);
}

static float fbm(float x, float y, float z, int octaves) {
  float sum = 0, amp = 0.5f, f = 1;
  for (int i = 0; i < octaves; i++) {
    sum += amp * noise(x * f, y * f, z * f);
    f *= 2.07f;
    amp *= 0.5f;
  }
  return sum;
}

/* Rounded lobes with sharp creases between them: cumulus and smoke edges. */
static float billow(float x, float y, float z, int octaves) {
  float sum = 0, amp = 0.5f, f = 1, norm = 0;
  for (int i = 0; i < octaves; i++) {
    sum += amp * fabsf(noise(x * f, y * f, z * f));
    norm += amp;
    f *= 2.11f;
    amp *= 0.52f;
  }
  return sum / norm; /* about 0 .. 0.6 */
}

static float clampf(float v, float lo, float hi) { return v < lo ? lo : v > hi ? hi : v; }
static float smooth(float e0, float e1, float v) {
  float t = clampf((v - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

static unsigned rng_state = 1;
static float rnd(void) {
  rng_state = rng_state * 1664525u + 1013904223u;
  return (float)((rng_state >> 8) & 0xffffff) / 16777216.0f;
}

/* ---------------------------------------------------------------- smoke */

#define N 160 /* voxels per side of a puff volume */
#define CELL 256

static float density[N * N * N];
static float shadowTop[N * N * N];
static float shadowBottom[N * N * N];
static float folds[N * N * N];
static float scratch[N * N * N];

#define AT(x, y, z) ((size_t)(z) * N * N + (size_t)(y) * N + (size_t)(x))

static void build_puff(int index) {
  rng_state = 7919u * (unsigned)(index + 1);
  float cx[8], cy[8], cz[8], cr[8];
  int lobes = 6 + (int)(rnd() * 3);
  for (int i = 0; i < lobes; i++) {
    /* Lobes crowd toward the top: smoke rolls up and over itself. */
    cx[i] = (rnd() - 0.5f) * 0.6f;
    cy[i] = (rnd() - 0.6f) * 0.48f;
    cz[i] = (rnd() - 0.5f) * 0.45f;
    cr[i] = 0.17f + rnd() * 0.15f;
  }
  float ox = rnd() * 50, oy = rnd() * 50, oz = rnd() * 50;
#pragma omp parallel for schedule(dynamic, 4)
  for (int z = 0; z < N; z++)
    for (int y = 0; y < N; y++)
      for (int x = 0; x < N; x++) {
        /* Image convention: +y is up, so row 0 is the top. */
        float px = (x + 0.5f) / N * 2 - 1;
        float py = 1 - (y + 0.5f) / N * 2;
        float pz = (z + 0.5f) / N * 2 - 1;
        float sdf = 9;
        for (int i = 0; i < lobes; i++) {
          float dx = px - cx[i], dy = py - cy[i], dz = pz - cz[i];
          float d = sqrtf(dx * dx + dy * dy + dz * dz) - cr[i];
          /* smooth union keeps the lobes fused, not stacked balls */
          float h = clampf(0.5f + 0.5f * (d - sdf) / 0.12f, 0, 1);
          sdf = lerp(d, sdf, h) - 0.12f * h * (1 - h);
        }
        /* Warp, then push the surface out in rounded billows. */
        float wx = fbm(px * 1.7f + ox, py * 1.7f + oy, pz * 1.7f + oz, 3);
        float wy = fbm(px * 1.7f + oy, py * 1.7f + oz, pz * 1.7f + ox, 3);
        float qx = px + 0.22f * wx, qy = py + 0.22f * wy, qz = pz;
        float big = billow(qx * 2.6f + ox, qy * 2.6f + oy, qz * 2.6f + oz, 4);
        float fine = billow(qx * 7.5f + oz, qy * 7.5f + ox, qz * 7.5f + oy, 4);
        float s = sdf - 0.4f * big - 0.11f * fine;
        float wisp = fbm(px * 11 + oy, py * 11 + oz, pz * 11 + ox, 3);
        float d = smooth(0.035f, -0.06f, s + 0.035f * wisp);
        /* Denser cores, thinner skins; fade before the cell edge. */
        d *= 0.55f + 0.45f * smooth(0.0f, -0.25f, s);
        float r = sqrtf(px * px + py * py + pz * pz);
        d *= smooth(0.99f, 0.86f, r);
        density[AT(x, y, z)] = d;
      }
}

static void blur_axis(float *dst, const float *src, int axis, int radius) {
#pragma omp parallel for schedule(static)
  for (int a = 0; a < N; a++)
    for (int b = 0; b < N; b++) {
      float run = 0;
      int count = 0;
      size_t stride = axis == 0 ? 1 : axis == 1 ? N : (size_t)N * N;
      size_t base = axis == 0   ? (size_t)a * N * N + (size_t)b * N
                    : axis == 1 ? (size_t)a * N * N + (size_t)b
                                : (size_t)a * N + (size_t)b;
      for (int i = 0; i < radius && i < N; i++, count++) run += src[base + i * stride];
      for (int i = 0; i < N; i++) {
        if (i + radius < N) {
          run += src[base + (i + radius) * stride];
          count++;
        }
        if (i - radius - 1 >= 0) {
          run -= src[base + (i - radius - 1) * stride];
          count--;
        }
        dst[base + i * stride] = run / count;
      }
    }
}

static void light_puff(void) {
  const float sigma = 10.0f, dy = 2.0f / N;
  /* Toward a high sun (rows decreasing) and toward a fire below. */
#pragma omp parallel for schedule(static)
  for (int z = 0; z < N; z++)
    for (int x = 0; x < N; x++) {
      float above = 0;
      for (int y = 0; y < N; y++) {
        shadowTop[AT(x, y, z)] = expf(-sigma * above * dy);
        above += density[AT(x, y, z)];
      }
      float below = 0;
      for (int y = N - 1; y >= 0; y--) {
        shadowBottom[AT(x, y, z)] = expf(-sigma * below * dy);
        below += density[AT(x, y, z)];
      }
    }
  /* Folds: what lies close around each point, blurred three ways. */
  blur_axis(scratch, density, 0, 7);
  blur_axis(folds, scratch, 1, 7);
  blur_axis(scratch, folds, 2, 7);
  memcpy(folds, scratch, sizeof(folds));
}

static float sample(const float *v, float x, float y, float z) {
  x = clampf(x, 0, N - 1.001f);
  y = clampf(y, 0, N - 1.001f);
  z = clampf(z, 0, N - 1.001f);
  int x0 = (int)x, y0 = (int)y, z0 = (int)z;
  float fx = x - x0, fy = y - y0, fz = z - z0;
  float c00 = lerp(v[AT(x0, y0, z0)], v[AT(x0 + 1, y0, z0)], fx);
  float c10 = lerp(v[AT(x0, y0 + 1, z0)], v[AT(x0 + 1, y0 + 1, z0)], fx);
  float c01 = lerp(v[AT(x0, y0, z0 + 1)], v[AT(x0 + 1, y0, z0 + 1)], fx);
  float c11 = lerp(v[AT(x0, y0 + 1, z0 + 1)], v[AT(x0 + 1, y0 + 1, z0 + 1)], fx);
  return lerp(lerp(c00, c10, fy), lerp(c01, c11, fy), fz);
}

/* Front-to-back march toward the viewer; grey shade with straight alpha. */
static void render_puff(float *out, int fromBelow) {
  const float sigma = 10.0f, step = 2.0f / N;
#pragma omp parallel for schedule(dynamic, 8)
  for (int row = 0; row < CELL; row++)
    for (int col = 0; col < CELL; col++) {
      float gx = (col + 0.5f) / CELL * N - 0.5f;
      float gy = (row + 0.5f) / CELL * N - 0.5f;
      float shade = 0, trans = 1;
      for (int k = N - 1; k >= 0 && trans > 0.003f; k--) {
        float d = sample(density, gx, gy, (float)k);
        if (d < 0.002f) continue;
        float a = 1 - expf(-sigma * d * step);
        float occluded = 1 - 0.75f * clampf(sample(folds, gx, gy, (float)k) * 1.6f, 0, 1);
        float lit;
        if (!fromBelow) {
          float sun = sample(shadowTop, gx, gy, (float)k);
          /* soft multiple scattering: deep smoke still gets some light */
          lit = 0.2f + 0.26f * occluded + 0.7f * powf(sun, 0.6f) + 0.08f * sun * sun;
        } else {
          float fire = sample(shadowBottom, gx, gy, (float)k);
          lit = 0.06f + 0.18f * occluded + 0.95f * powf(fire, 0.85f);
        }
        shade += trans * a * lit;
        trans *= 1 - a;
      }
      float alpha = 1 - trans;
      float g = alpha > 1e-4f ? shade / alpha : 0;
      float *px = out + ((size_t)row * CELL + col) * 4;
      px[0] = px[1] = px[2] = clampf(g, 0, 1);
      px[3] = clampf(alpha, 0, 1);
    }
}

/* ------------------------------------------------------------- fireball */

/* Hot to cold: white, yellow, orange, deep red, soot. */
static void blackbody(float t, float *rgb) {
  static const float ramp[6][3] = {
      {0.02f, 0.005f, 0.0f}, {0.42f, 0.05f, 0.01f}, {0.95f, 0.25f, 0.03f},
      {1.0f, 0.55f, 0.12f},  {1.0f, 0.82f, 0.45f},  {1.0f, 0.97f, 0.88f},
  };
  float f = clampf(t, 0, 1) * 5;
  int i = (int)f;
  if (i >= 5) i = 4;
  f -= i;
  for (int c = 0; c < 3; c++) rgb[c] = lerp(ramp[i][c], ramp[i + 1][c], f);
}

static void render_fireball(float *out, float t) {
  /* Expands fast, then slows; cools from white-hot to dull red. */
  const float R = 0.38f + 0.47f * (1 - powf(1 - t, 2.2f));
  const float rise = 0.12f * t;
  const float base = 1.0f - 0.8f * powf(t, 0.75f);
  const float roll = 1.3f * t; /* the surface rolls up and over */
  const float cr = cosf(roll), sr = sinf(roll);
  const int steps = 112;
  const float span = 2.0f, dz = span / steps;
#pragma omp parallel for schedule(dynamic, 4)
  for (int row = 0; row < CELL; row++)
    for (int col = 0; col < CELL; col++) {
      float px = (col + 0.5f) / CELL * 2 - 1;
      float py = 1 - (row + 0.5f) / CELL * 2;
      float color[3] = {0, 0, 0}, trans = 1;
      if (px * px + (py - rise) * (py - rise) > 0.98f) goto write;
      for (int k = 0; k < steps && trans > 0.004f; k++) {
        float pz = 1 - (k + 0.5f) * dz;
        float x = px, y = py - rise, z = pz;
        float r = sqrtf(x * x + y * y + z * z);
        if (r > R * 1.6f + 0.05f) continue;
        /* noise coordinates roll about the horizontal axis and climb */
        float ny = y * cr - z * sr, nz = y * sr + z * cr;
        float b = billow(x * 2.3f + 3.1f, ny * 2.3f - 2.2f * t, nz * 2.3f + 7.7f, 5);
        float n = fbm(x * 5.5f + 11.0f, ny * 5.5f - 3.5f * t, nz * 5.5f, 3);
        float sdf = r - R * (0.7f + 0.85f * b + 0.15f * n);
        float d = smooth(0.03f, -0.3f * R, sdf);
        if (d < 0.003f) continue;
        float heat = clampf(base * (0.45f + 1.3f * (b - 0.12f) + 0.55f * n + 0.35f * (1 - r / (R * 1.2f))), 0, 1);
        float rgb[3];
        blackbody(heat, rgb);
        float glow = 0.2f + 2.6f * heat * heat;
        /* soot in the cooler folds hides what burns behind it */
        float a = 1 - expf(-7.0f * d * dz * 7.0f);
        for (int c = 0; c < 3; c++) color[c] += trans * a * rgb[c] * glow;
        trans *= 1 - a;
      }
    write:;
      float *o = out + ((size_t)row * CELL + col) * 4;
      for (int c = 0; c < 3; c++) o[c] = clampf(color[c] / 1.25f, 0, 1);
      o[3] = 1;
    }
}

/* ----------------------------------------------------------- earth jets */

#define JW 512
#define JH 256

static void render_jet(float *out, int index) {
  rng_state = 104729u * (unsigned)(index + 3);
  float ox = rnd() * 40, oy = rnd() * 40;
  /* Clods riding the spray, smeared a little along it. */
  float kx[160], ky[160], kr[160];
  int clods = 50 + (int)(rnd() * 30);
  for (int i = 0; i < clods; i++) {
    float u = 0.08f + 0.78f * powf(rnd(), 0.8f);
    kx[i] = u;
    ky[i] = (rnd() * 2 - 1) * (0.05f + 0.8f * powf(u, 0.9f)) * 0.85f;
    kr[i] = (0.004f + 0.01f * rnd()) * (0.5f + u);
  }
#pragma omp parallel for schedule(static)
  for (int row = 0; row < JH; row++)
    for (int col = 0; col < JW; col++) {
      float u = (col + 0.5f) / JW;        /* 0 at the crater, 1 at the head */
      float v = (row + 0.5f) / JH * 2 - 1; /* across the spray */
      float half = 0.05f + 0.8f * powf(u, 0.9f);
      float across = v / half;
      /* the spray splits into fingers of earth with gaps between */
      float fingers = fbm(across * 2.2f + ox, u * 1.1f + oy, 0.3f, 4);
      float finger = smooth(-0.12f, 0.16f, fingers + 0.22f - 0.26f * u);
      float streak = fbm(u * 3.2f + ox, across * 6.0f + oy, 0.5f, 5);
      float puff = billow(u * 6 + oy, v * 4 + ox, 1.7f, 4);
      float body = smooth(1.0f, 0.5f, fabsf(across)) * (0.25f + 0.75f * finger);
      float along = smooth(0.0f, 0.04f, u) * smooth(1.0f, 0.68f, u + 0.2f * puff);
      float d = body * along * (0.7f + 0.6f * clampf(streak + 0.3f, 0, 1));
      /* the head breaks into a billow of dust */
      float dust = smooth(1.25f, 0.3f, fabsf(across)) * smooth(0.4f, 0.95f, u) * smooth(1.0f, 0.86f, u) * (0.25f + puff) * 1.6f;
      float shade = 0.48f + 0.42f * clampf(puff * 1.6f, 0, 1) - 0.22f * clampf(streak, 0, 1);
      float alpha = clampf(d * 1.5f + dust, 0, 1);
      float g = shade * (1 - 0.35f * clampf(d, 0, 1));
      for (int i = 0; i < clods; i++) {
        float dx = (u - kx[i]) * (JW / (float)JH) * 0.25f, dy = (v - ky[i]) * 0.5f;
        float wob = 1 + 0.35f * noise(dx * 80 + i, dy * 80, 0.5f);
        float q = sqrtf(dx * dx + dy * dy) / (kr[i] * wob);
        if (q < 1) {
          float edge = smooth(1.0f, 0.7f, q);
          float top = 0.42f + 0.3f * (-dy / kr[i]);
          g = lerp(g, clampf(top, 0.18f, 0.8f), edge);
          alpha = fmaxf(alpha, edge);
        }
      }
      alpha *= smooth(1.0f, 0.9f, fabsf(v)); /* keep clear of the cell edge */
      float *o = out + ((size_t)row * JW + col) * 4;
      o[0] = o[1] = o[2] = clampf(g, 0, 1);
      o[3] = clampf(alpha, 0, 1);
    }
}

static void save(const char *dir, const char *name, const float *data, size_t floats) {
  char path[1024];
  snprintf(path, sizeof path, "%s/%s", dir, name);
  FILE *f = fopen(path, "wb");
  if (!f || fwrite(data, sizeof(float), floats, f) != floats) {
    perror(path);
    exit(1);
  }
  fclose(f);
}

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: %s <out dir>\n", argv[0]);
    return 2;
  }
  const char *dir = argv[1];
  seed_noise(1944);

  const size_t cell = (size_t)CELL * CELL * 4;
  float *puffs = calloc(20 * cell, sizeof(float));
  for (int i = 0; i < 16; i++) {
    build_puff(i);
    light_puff();
    render_puff(puffs + i * cell, 0);
    if (i < 4) render_puff(puffs + (16 + i) * cell, 1);
    fprintf(stderr, "puff %d\n", i);
  }
  save(dir, "puffs.f32", puffs, 20 * cell);
  free(puffs);

  float *fire = calloc(32 * cell, sizeof(float));
  for (int i = 0; i < 32; i++) {
    render_fireball(fire + i * cell, i / 31.0f);
    fprintf(stderr, "fireball %d\n", i);
  }
  save(dir, "fireball.f32", fire, 32 * cell);
  free(fire);

  const size_t jet = (size_t)JW * JH * 4;
  float *jets = calloc(4 * jet, sizeof(float));
  for (int i = 0; i < 4; i++) render_jet(jets + i * jet, i);
  save(dir, "jets.f32", jets, 4 * jet);
  free(jets);
  return 0;
}
