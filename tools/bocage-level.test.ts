import {
  createWeaponState,
  createEnemyTarget,
  stepWeapon,
  type ShellType,
} from "../web/tank-weapons";
import { Rubble, structureName } from "../web/tank-rubble";
import * as THREE from "three";

import assert from "node:assert/strict";
import { test } from "node:test";
import { BOCAGE_LEVEL, BOCAGE_ROADS } from "../web/bocage-level";
import type { CrewRole } from "../web/crew";
import { roadDistance } from "../web/hill192-level";
import { OCCUPATION_MAPS, occupationMap } from "../web/occupation-maps";
import { DRIVE, TankCore } from "../web/tank-core";
import { terrainHeightAt } from "../web/tank-terrain";

const roles: CrewRole[] = ["driver", "gunner", "loader"];
const level = BOCAGE_LEVEL;
const { battlefield } = level;
const terrain = battlefield.terrain!;

const insideCover = (x: number, z: number, margin: number) =>
  battlefield.cover.some(
    (c) =>
      Math.abs(x - c.x) < c.width / 2 + margin &&
      Math.abs(z - c.z) < c.depth / 2 + margin,
  );

test("every occupation map is listed once with its own copy", () => {
  const ids = OCCUPATION_MAPS.map((map) => map.level.id);
  assert.deepEqual([...new Set(ids)], ids);
  assert.equal(occupationMap("bocage-village").level, level);
});

test("bocage spawn, objective and enemies sit in bounds and clear of cover", () => {
  const margin = battlefield.tankRadius;
  for (const point of [level.spawn, level.zone, ...level.enemies]) {
    assert.ok(Math.abs(point.x) < battlefield.limit - margin);
    assert.ok(Math.abs(point.z) < battlefield.limit - margin);
    assert.ok(!insideCover(point.x, point.z, margin), `${point.x},${point.z}`);
  }
  for (const enemy of level.enemies)
    if (enemy.deployment?.mode === "patrol")
      for (const point of enemy.deployment.points)
        assert.ok(!insideCover(point.x, point.z, margin));
  // The capture circle is open ground, not a building interior.
  for (let a = 0; a < 16; a++) {
    const angle = (a * Math.PI) / 8;
    const r = level.zone.radius * 0.5;
    assert.ok(
      !insideCover(
        level.zone.x + Math.cos(angle) * r,
        level.zone.z + Math.sin(angle) * r,
        0,
      ),
    );
  }
});

test("lanes are never blocked by hedgerows or buildings", () => {
  for (const road of BOCAGE_ROADS)
    for (const cover of battlefield.cover)
      for (let u = -0.5; u <= 0.5; u += 0.05)
        for (let v = -0.5; v <= 0.5; v += 0.05)
          assert.ok(
            roadDistance(
              cover.x + cover.width * u,
              cover.z + cover.depth * v,
              road,
            ) >
              road.width / 2,
            `cover at ${cover.x},${cover.z} sits on a lane`,
          );
});

test("rolling bocage stays within a gentle grade", () => {
  const { elevations, spacing } = terrain;
  let steepest = 0;
  for (let row = 0; row < elevations.length - 1; row++)
    for (let column = 0; column < elevations[0].length - 1; column++) {
      const here = elevations[row][column];
      steepest = Math.max(
        steepest,
        Math.abs(elevations[row][column + 1] - here) / spacing,
        Math.abs(elevations[row + 1][column] - here) / spacing,
      );
    }
  assert.ok(steepest < 0.3, `steepest grade ${steepest}`);
});

test("a normal crew drives the main lane from spawn and captures the crossroads", () => {
  const core = new TankCore((slot) => roles[slot]);
  core.start({
    participants: [0, 1, 2],
    seed: 1000,
    practice: true,
    occupation: { ...level, enemies: [] },
  });
  const lane = BOCAGE_ROADS[0].points.filter(([, z]) => z < level.spawn.z);
  const route = [
    ...lane.filter(([, z]) => z > level.zone.z),
    [level.zone.x, level.zone.z] as const,
  ];
  for (const [x, z] of route) {
    for (let i = 0; ; i++) {
      const { tank } = core.view();
      if (Math.hypot(x - tank.x, z - tank.z) <= 3) break;
      assert.ok(i < 4000, `route stalled towards ${x}, ${z}`);
      assert.ok(!tank.blocked, "the lane is open");
      const desired = Math.atan2(x - tank.x, tank.z - z);
      const turn = Math.atan2(
        Math.sin(desired - tank.yaw),
        Math.cos(desired - tank.yaw),
      );
      const correction = turn - tank.turnRate * 0.22;
      const steer =
        Math.abs(correction) < 0.045
          ? 0
          : correction > 0
            ? DRIVE.right
            : DRIVE.left;
      core.input(0, steer | (Math.abs(turn) < 0.32 ? DRIVE.forward : 0));
      core.step(0.07);
      assert.equal(tank.y ?? 0, terrainHeightAt(terrain, tank.x, tank.z));
    }
  }
  core.input(0, 0);
  for (let i = 0; i < 400 && !core.view().battle.won; i++) core.step(0.07);
  assert.equal(core.view().occupation?.levelId, "bocage-village");
  assert.equal(core.view().battle.won, true);
});

function shot(shell: ShellType, x = 0, y = 1, z = 0) {
  return { shell, id: 1, x, y, z, vx: 0, vy: 0, vz: -100, age: 0 };
}

test("HE falls off from the nearest surface and respects walls, AP is direct only", () => {
  for (const shell of ["he", "ap", "smoke"] as const) {
    const w = createWeaponState();
    w.targets = [0, 2, 4, 7, -3].map((x, i) => ({
      ...createEnemyTarget("panzer", i, x, -3, 999),
      depth: 2,
      width: 2,
    }));
    w.projectiles = [shot(shell)];
    stepWeapon(w, false, 0.04, 1, [
      { x: -1.5, z: -2, width: 0.25, height: 3, depth: 3 },
    ]);
    assert.deepEqual(
      w.targets.map((t) => 200 - t.hp),
      shell === "he"
        ? [90, 72, 36, 0, 0]
        : shell === "ap"
          ? [180, 0, 0, 0, 0]
          : [0, 0, 0, 0, 0],
    );
  }
});

test("village damage survives restore, opens cover and resets next round", () => {
  const core = new TankCore((slot) => roles[slot]);
  const start = () =>
    core.start({
      participants: [0, 1, 2],
      seed: 1000,
      practice: true,
      occupation: { ...level, enemies: [] },
    });
  start();
  const box = battlefield.cover.find((c) => c.structure)!;
  const hit = (shell: ShellType) => {
    core
      .view()
      .weapon.projectiles.push(
        shot(shell, box.x, box.y! + 2, box.z + box.depth / 2 + 1),
      );
    core.step(0.02);
  };
  hit("ap");
  hit("smoke");
  assert.equal(core.view().weapon.structures.length, 0);
  hit("he");
  assert.equal(core.view().weapon.structures[0].damage, 90);
  assert.ok(core.battlefield.cover.includes(box));
  const partial = core.snapshot();
  hit("he");
  const destroyed = core.snapshot();
  assert.ok(!core.battlefield.cover.includes(box));
  assert.equal(core.battlefield.cover.length, battlefield.cover.length - 1);
  core.restore(partial);
  assert.ok(core.battlefield.cover.includes(box));
  core.restore(destroyed);
  assert.ok(!core.battlefield.cover.includes(box));
  const bad = JSON.parse(destroyed);
  bad.weapon.structures[0].damage = 2;
  assert.throws(() => core.restore(JSON.stringify(bad)));
  start();
  assert.equal(core.view().weapon.structures.length, 0);
  assert.ok(core.battlefield.cover.includes(box));
});

test("rubble settles identically on late join and restores intact geometry", () => {
  const box = battlefield.cover.find((c) => c.structure)!;
  const hit = {
    id: box.structure!.id,
    x: box.x,
    y: box.y! + 2,
    z: box.z + box.depth / 2,
    at: 1,
    damage: 180,
    collapsed: true,
  };
  function render(times: number[]) {
    const scene = new THREE.Scene(),
      building = new THREE.Group(),
      rubble = new Rubble();
    building.name = structureName(hit.id);
    scene.add(building);
    for (const time of times) rubble.update(scene, battlefield, [hit], time);
    assert.equal(building.visible, false);
    const mesh = scene.children[1] as THREE.InstancedMesh;
    const result = Array.from(
      mesh.instanceMatrix.array.slice(0, mesh.count * 16),
    );
    assert.ok(result.length > 0 && result.every(Number.isFinite));
    rubble.update(scene, battlefield, [], 0);
    assert.ok(building.visible);
    assert.equal(scene.children.length, 1);
    return result;
  }
  assert.deepEqual(render([1, 1.4, 2, 6]), render([20]));
  assert.notDeepEqual(render([1]), render([6]));
});

test("ground bursts reach a building base without crossing intervening terrain", () => {
  const flat = { minX: -10, minZ: -10, spacing: 20, elevations: [[0, 0], [0, 0]] };
  const w = createWeaponState();
  w.targets = [];
  w.projectiles = [{ ...shot("he"), vy: -100, vz: 0 }];
  const wall = {
    x: 3, z: 0, width: 2, depth: 4, height: 6,
    structure: { id: 0, durability: 180 },
  };
  stepWeapon(w, false, 0.02, 1, [wall], flat);
  assert.equal(w.structures[0]?.damage, 54);
});
