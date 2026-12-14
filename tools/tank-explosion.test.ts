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
const { loadOccupationMap } = await import("../web/occupation-maps.ts");
const { level: HILL_192_LEVEL } = await loadOccupationMap("hill-192");
const { terrainHeightAt } = await import("../web/tank-terrain.ts");
const { restingHullPitch, restingHullRoll } =
  await import("../web/tank-suspension.ts");
const { hullPoint } = await import("../web/tank-world-pose.ts");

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

type Sprites = {
  n: number;
  at: (i: number) => THREE.Vector3;
  alpha: (i: number) => number;
  size: (i: number) => number;
};
function sprites(fx: unknown, name: "smoke" | "glow"): Sprites {
  const mesh = (fx as Record<string, { mesh: THREE.Mesh }>)[name].mesh;
  const g = mesh.geometry as THREE.InstancedBufferGeometry;
  const offset = g.getAttribute("offset").array as Float32Array;
  const tint = g.getAttribute("tint").array as Float32Array;
  const size = g.getAttribute("size").array as Float32Array;
  return {
    n: g.instanceCount,
    at: (i) =>
      new THREE.Vector3(offset[i * 3], offset[i * 3 + 1], offset[i * 3 + 2]),
    alpha: (i) => tint[i * 4 + 3],
    size: (i) => size[i],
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
  // The scorch mark is draped over the ground under it.
  const decals = (fx as unknown as { decals: { mesh: THREE.Mesh }[] }).decals;
  assert.equal(decals.length, 1);
  for (const { mesh } of decals) {
    const position = mesh.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 7) {
      const ground = terrainHeightAt(
        terrain,
        position.getX(i),
        position.getZ(i),
      );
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
  const { fx, step } = burst(
    HILL_192_LEVEL.spawn.x,
    HILL_192_LEVEL.spawn.z - 30,
  );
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

function enemyAt(x: number, z: number, hp = 200) {
  return {
    id: 101,
    kind: "panzer",
    x,
    y: terrainHeightAt(terrain, x, z),
    z,
    yaw: 0.4,
    turretYaw: 0.4,
    width: 3.2,
    height: 3,
    depth: 5.5,
    hp,
    maxHp: 200,
    phase: "aiming",
    flashUntil: -1,
  };
}

test("an armour-piercing round that does not kill sets the engine burning, and the fire rides with the tank", () => {
  const fx = new BattleEffects(new THREE.Scene(), "medium");
  const anchors = { enemyMuzzle: () => undefined, view: "gunner" as const };
  const x = HILL_192_LEVEL.spawn.x + 20,
    z = HILL_192_LEVEL.spawn.z - 50;
  const enemy = enemyAt(x, z);
  const state = battle();
  state.weapon.targets = [enemy] as never[];
  fx.update(state as never, anchors);
  // Struck on its flank, a metre and a half up; it survives the hit.
  enemy.hp = 20;
  const at = {
    x: x + Math.cos(enemy.yaw) * 1.7,
    z: z + Math.sin(enemy.yaw) * 1.7,
  };
  state.time = 1 / 60;
  state.weapon.impacts = [
    { shell: "ap", id: 1, x: at.x, y: enemy.y + 1.5, z: at.z, until: 10 },
  ] as never[];
  fx.update(state as never, anchors);
  const fires = (fx as unknown as { hullFires: { key: number }[] }).hullFires;
  assert.deepEqual(
    fires.map((f) => f.key),
    [101],
  );
  // Flame bursts out of the plate right away.
  const glow = sprites(fx, "glow");
  let near = 0;
  for (let i = 0; i < glow.n; i++)
    if (glow.at(i).distanceTo(new THREE.Vector3(at.x, enemy.y + 1.5, at.z)) < 3)
      near++;
  assert.ok(near >= 3);
  // It drives off; flames still lick out of the same hole on its flank.
  const step = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      state.time += 1 / 60;
      enemy.x += 2 / 60;
      enemy.z += 1 / 60;
      enemy.y = terrainHeightAt(terrain, enemy.x, enemy.z);
      fx.update(state as never, anchors);
    }
  };
  step(2);
  // The fire is on its engine deck, behind the turret, wherever it was hit.
  const pose = {
    x: enemy.x,
    y: enemy.y,
    z: enemy.z,
    yaw: enemy.yaw,
    pitch: restingHullPitch(terrain, enemy),
    roll: restingHullRoll(terrain, enemy),
  };
  const deck = hullPoint(pose, 0, 1.78, -1.75);
  const engine = new THREE.Vector3(deck.x, deck.y, deck.z);
  const flames = sprites(fx, "glow");
  let riding = 0;
  for (let i = 0; i < flames.n; i++)
    if (flames.at(i).distanceTo(engine) < 2) riding++;
  assert.ok(riding >= 3, "the engine burns and the fire follows the tank");
  // A second hit feeds the same fire.
  state.weapon.impacts = [
    { shell: "ap", id: 2, x: at.x, y: enemy.y + 1.5, z: at.z, until: 10 },
  ] as never[];
  step(1 / 60);
  assert.equal((fx as unknown as { hullFires: unknown[] }).hullFires.length, 1);
  // Nine tenths gone: the engine deck smokes and burns until it is killed,
  // and then the wreck's own fires take over.
  const own = fx as unknown as {
    hullFires: unknown[];
    damage: Map<number, unknown>;
  };
  assert.ok(own.damage.has(101));
  enemy.hp = 0;
  step(1 / 60);
  assert.equal(own.hullFires.length, 0);
  assert.equal(own.damage.has(101), false);
});

test("nothing draws a hard yellow ring on the ground any more", () => {
  const fx = new BattleEffects(new THREE.Scene(), "medium");
  const pool = (
    fx as unknown as {
      decalPool: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
    }
  ).decalPool;
  assert.ok(pool.length > 0);
  for (const mesh of pool) {
    assert.equal(mesh.material.blending, THREE.NormalBlending);
    assert.ok(mesh.material.map, "every mark is the soft scorch texture");
  }
});

test("a knocked-out tank goes up inside: flame out of its hatches, not one great fireball, and its turret is not thrown", () => {
  const fx = new BattleEffects(new THREE.Scene(), "medium");
  const anchors = { enemyMuzzle: () => undefined, view: "gunner" as const };
  const x = HILL_192_LEVEL.spawn.x + 25,
    z = HILL_192_LEVEL.spawn.z - 60;
  const enemy = enemyAt(x, z);
  const state = battle();
  state.weapon.targets = [enemy] as never[];
  fx.update(state as never, anchors);
  enemy.hp = 0;
  const model = {
    root: new THREE.Group(),
    turret: new THREE.Group(),
    elevation: new THREE.Group(),
  };
  model.root.add(model.turret);
  model.turret.add(model.elevation);
  model.turret.position.set(0, 1.8, 0);
  let thrown = 0,
    tipped = 0,
    biggest = 0;
  const pose = () => {
    model.root.position.set(enemy.x, enemy.y, enemy.z);
    model.turret.rotation.set(0, -(enemy.turretYaw - enemy.yaw), 0);
    model.elevation.rotation.x = 0;
    fx.poseWreck(enemy, model);
    thrown = Math.max(
      thrown,
      model.turret.position.distanceTo(new THREE.Vector3(0, 1.8, 0)),
    );
    tipped = Math.max(
      tipped,
      Math.abs(model.turret.rotation.x),
      Math.abs(model.turret.rotation.z),
    );
  };
  const step = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      state.time += 1 / 60;
      fx.update(state as never, anchors);
      pose();
      const glow = sprites(fx, "glow");
      for (let i = 0; i < glow.n; i++)
        biggest = Math.max(biggest, glow.size(i));
    }
  };
  // Posed the frame it is knocked out, before the effects have seen it go:
  // still whole, not already a burnt-out wreck for a frame.
  pose();
  assert.equal(fx.wreckAge(enemy.id, enemy.hp), 0);
  assert.equal(model.elevation.rotation.x, 0);
  assert.equal(thrown, 0);
  step(0.25);
  // Flame jets out of the commander's cupola, on the turret's rear roof.
  const ground = {
    x: enemy.x,
    y: enemy.y,
    z: enemy.z,
    yaw: enemy.yaw,
    pitch: restingHullPitch(terrain, enemy),
    roll: restingHullRoll(terrain, enemy),
  };
  const c = hullPoint(ground, 0, 2.72, -0.6);
  const cupola = new THREE.Vector3(c.x, c.y, c.z);
  const glow = sprites(fx, "glow");
  let jet = 0;
  for (let i = 0; i < glow.n; i++) {
    const p = glow.at(i);
    if (
      Math.hypot(p.x - cupola.x, p.z - cupola.z) < 1.2 &&
      p.y > cupola.y - 0.2
    )
      jet++;
  }
  assert.ok(jet >= 4, "a jet of flame stands out of the cupola");
  // Smoke blows out all round under the lifted turret.
  const smoke = sprites(fx, "smoke");
  const ring = new Set<number>();
  for (let i = 0; i < smoke.n; i++) {
    const p = smoke.at(i);
    const r = Math.hypot(p.x - enemy.x, p.z - enemy.z);
    if (r > 1 && r < 4 && p.y < enemy.y + 3)
      ring.add(
        Math.floor(
          ((Math.atan2(p.z - enemy.z, p.x - enemy.x) + Math.PI) /
            (2 * Math.PI)) *
            6,
        ),
      );
  }
  assert.ok(ring.size >= 5, "out round the ring on every side");
  step(3);
  assert.ok(biggest < 10, "no fireball swallowing the whole tank");
  assert.ok(thrown < 0.3, "the turret only lifts a hand's breadth");
  assert.ok(tipped < 0.1, "and never turns over");
  // Down crooked and the gun sagging on its stop.
  assert.ok(model.turret.position.distanceTo(new THREE.Vector3(0, 1.8, 0)) > 0);
  assert.ok(model.elevation.rotation.x < -0.1);
});

test("a wreck burns at its hatches and engine deck for most of a minute, then smoulders", () => {
  const fx = new BattleEffects(new THREE.Scene(), "medium");
  const anchors = { enemyMuzzle: () => undefined, view: "gunner" as const };
  const enemy = enemyAt(
    HILL_192_LEVEL.spawn.x + 25,
    HILL_192_LEVEL.spawn.z - 60,
  );
  const state = battle();
  state.weapon.targets = [enemy] as never[];
  fx.update(state as never, anchors);
  enemy.hp = 0;
  const run = (until: number) => {
    while (state.time < until) {
      state.time += 1 / 30;
      fx.update(state as never, anchors);
    }
  };
  const flames = () => {
    const glow = sprites(fx, "glow");
    let n = 0;
    for (let i = 0; i < glow.n; i++)
      if (
        glow.alpha(i) > 0.2 &&
        Math.hypot(glow.at(i).x - enemy.x, glow.at(i).z - enemy.z) < 3.5
      )
        n++;
    return n;
  };
  run(20);
  assert.ok(flames() >= 5, "burning hard at twenty seconds");
  run(300);
  assert.equal(flames(), 0, "only smouldering after five minutes");
  assert.ok(sprites(fx, "smoke").n > 0, "but still smoking");
});
