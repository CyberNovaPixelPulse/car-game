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
