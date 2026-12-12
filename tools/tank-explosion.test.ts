import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";

// The effects draw a scorch texture on a canvas and load atlases; neither
// matters here, only where the sprites go.
(globalThis as { document?: unknown }).document = {
  createElement: () => ({
    width: 64,
    height: 64,
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {},
    }),
  }),
};
THREE.TextureLoader.prototype.load = function () {
  return new THREE.Texture();
} as typeof THREE.TextureLoader.prototype.load;

const { BattleEffects } = await import("../web/tank-battle-effects.ts");
const { HILL_192_LEVEL } = await import("../web/tank-core.ts");
const { terrainHeightAt } = await import("../web/tank-terrain.ts");

const terrain = HILL_192_LEVEL.battlefield.terrain!;

function battle(impacts: unknown[] = []) {
  return {
    time: 0,
    occupation: { levelId: HILL_192_LEVEL.id },
    weapon: {
      shotsFired: 0,
      bow: { shots: 0, tracers: [] },
      mg: { shots: 0, tracers: [] },
      targets: [],
      impacts,
      projectiles: [],
    },
    battle: { lastHitAt: -100, shellEvents: [], projectiles: [] },
    tank: { x: 0, z: 0, yaw: 0 },
    turret: { yaw: 0 },
  };
}

type Sprites = { n: number; at: (i: number) => THREE.Vector3; alpha: (i: number) => number };
function sprites(fx: unknown, name: "smoke" | "glow"): Sprites {
  const mesh = (fx as Record<string, { mesh: THREE.Mesh }>)[name].mesh;
  const g = mesh.geometry as THREE.InstancedBufferGeometry;
  const offset = g.getAttribute("offset").array as Float32Array;
  const tint = g.getAttribute("tint").array as Float32Array;
  return {
    n: g.instanceCount,
    at: (i) => new THREE.Vector3(offset[i * 3], offset[i * 3 + 1], offset[i * 3 + 2]),
    alpha: (i) => tint[i * 4 + 3],
  };
}

function burst(x: number, z: number) {
  const fx = new BattleEffects(new THREE.Scene(), "medium");
  const anchors = { enemyMuzzle: () => undefined, view: "gunner" as const };
  const y = terrainHeightAt(terrain, x, z);
  const state = battle();
  fx.update(state as never, anchors);
  const hit = { shell: "he", id: 1, x, y, z, until: 10 };
  state.weapon.impacts = [hit] as never[];
  const step = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      state.time += 1 / 60;
      fx.update(state as never, anchors);
    }
  };
  return { fx, step, y };
}

test("a shell burst on the hill stands on the hill, not under it", () => {
  // A slope well above the flat field's sea level.
  const x = HILL_192_LEVEL.spawn.x + 30,
    z = HILL_192_LEVEL.spawn.z - 40;
  const { fx, step, y } = burst(x, z);
  assert.ok(y > 5, "the test needs raised ground");
  step(0.4);
  for (const name of ["smoke", "glow"] as const) {
    const s = sprites(fx, name);
    assert.ok(s.n > 20, `${name} is drawn`);
    let below = 0;
    for (let i = 0; i < s.n; i++) {
      const p = s.at(i);
      if (p.y < terrainHeightAt(terrain, p.x, p.z) - 0.6) below++;
    }
    assert.equal(below, 0, `${name}: no sprite buried in the hill`);
  }
  // The scorch and shock marks are draped over the ground under them.
  const decals = (fx as unknown as { decals: { mesh: THREE.Mesh }[] }).decals;
  assert.ok(decals.length >= 2);
  for (const { mesh } of decals) {
    const position = mesh.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 7) {
      const ground = terrainHeightAt(terrain, position.getX(i), position.getZ(i));
      assert.ok(Math.abs(position.getY(i) - ground - 0.07) < 1e-4);
    }
  }
  // Clods thrown out land on the slope and are gone; fires keep burning.
  step(3);
  const clods = (fx as unknown as { clods: unknown[] }).clods;
  assert.equal(clods.length, 0);
  assert.ok(fx.busy);
});

test("a flame's soot travels unseen with it and shows as the flame chokes", () => {
  const { fx, step } = burst(HILL_192_LEVEL.spawn.x, HILL_192_LEVEL.spawn.z - 30);
  step(1 / 60);
  const early = sprites(fx, "smoke");
  let hidden = 0;
  for (let i = 0; i < early.n; i++) if (early.alpha(i) === 0) hidden++;
  assert.ok(hidden >= 5, "soot waits for its flame");
  step(1.2);
  const later = sprites(fx, "smoke");
  let dark = 0;
  for (let i = 0; i < later.n; i++) if (later.alpha(i) > 0.3) dark++;
  assert.ok(dark >= 5, "the smoke has taken over");
});
