import { HILL_192_LEVEL } from "../web/hill192-level";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CrewRole } from "../web/crew";
import { GameRuntime } from "../web/game-runtime";
import { HILL_192_ROADS } from "../web/hill192-level";
import { Session } from "../web/network";
import type { OccupationLevel } from "../web/tank-occupation";
import { DRIVE, TankCore } from "../web/tank-core";
import { terrainSegmentHit, type TerrainHeightGrid } from "../web/tank-terrain";
import { FIRE, LOAD, SELECT_AP, WEAPON_TIMING } from "../web/tank-weapons";

const level = HILL_192_LEVEL;
const A = level.checkpoint!;
const B = level.zone;
const roles: CrewRole[] = ["driver", "gunner", "loader"];
const start = { participants: [0, 1, 2], seed: 1000, practice: true };

function startCore(occupation: OccupationLevel) {
  const core = new TankCore((slot) => roles[slot]);
  core.start({ ...start, occupation });
  return core;
}

/** Steer with the normal driver keys through each point in turn. */
function driveTo(
  core: TankCore,
  points: readonly (readonly [number, number])[],
) {
  for (const [x, z] of points)
    for (let i = 0; ; i++) {
      const { tank } = core.view();
      if (Math.hypot(x - tank.x, z - tank.z) <= 3) break;
      assert.ok(i < 3000, `route stalled towards ${x}, ${z}`);
      assert.ok(
        !tank.blocked,
        `blocked at ${tank.x.toFixed(1)},${tank.z.toFixed(1)}`,
      );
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
    }
  core.input(0, 0);
}

test("a segment with clear endpoints still hits the shared terrain diagonal", () => {
  const valley: TerrainHeightGrid = {
    minX: 0,
    minZ: 0,
    spacing: 10,
    elevations: [
      [0, 8],
      [8, 0],
    ],
  };
  assert.equal(terrainSegmentHit(valley, [0, 4, 0], [10, 4, 10]), 0.25);
  assert.equal(terrainSegmentHit(valley, [0, 9, 0], [10, 9, 10]), undefined);
});

test("Hill 192 opens on the northern road facing south, with garrisons along both routes and a counterattack in reserve", () => {
  assert.deepEqual(level.spawn, { x: -117, z: -280, yaw: Math.PI });
  const guards = level.enemies.filter((e) => e.deployment?.mode === "guard");
  const reserves = level.enemies.filter(
    (e) => e.deployment?.mode === "reserve",
  );
  assert.equal(guards.length, 6);
  assert.equal(reserves.length, 2);
  assert.ok(!level.enemies.some((e) => e.deployment?.mode === "patrol"));
  assert.ok(level.enemies.every((e) => e.deployment));
  for (const guard of guards)
    assert.ok(
      guard.deployment?.mode === "guard" && guard.deployment.leash! <= 35,
    );
  // The two garrisons on the way to A stay down after a checkpoint restart.
  const beforeA = level.enemies.filter((e) => e.beforeCheckpoint);
  assert.equal(beforeA.length, 2);
  for (const e of beforeA) assert.ok(e.z < A.z, "garrison north of A");
  const tiger = level.enemies.filter((e) => e.kind === "tiger");
  assert.equal(tiger.length, 1);
  assert.ok(Math.hypot(tiger[0].x - B.x, tiger[0].z - B.z) < 40);
  assert.ok(tiger[0].range! >= 110);
  for (const reserve of reserves) {
    assert.ok(
      reserve.z > B.z,
      "the counterattack comes from behind the summit",
    );
    const points =
      reserve.deployment?.mode === "reserve" ? reserve.deployment.points : [];
    const last = points.at(-1)!;
    assert.ok(Math.hypot(last.x - A.x, last.z - A.z) < A.radius);
  }
});

test("the summit Tiger engages a tank parked a hundred metres down the central lane", () => {
  const tiger = level.enemies.find((e) => e.kind === "tiger")!;
  const core = startCore({
    ...level,
    spawn: { x: -110, z: 20, yaw: Math.PI },
    enemies: [tiger],
  });
  const { tank } = core.view();
  assert.ok(Math.hypot(tiger.x - tank.x, tiger.z - tank.z) > 100);
  const hp = tank.hp;
  for (let i = 0; i < 300 && tank.hp === hp; i++) core.step(0.1);
  assert.ok(core.view().battle.shots >= 1, "the Tiger fires");
  assert.ok(tank.hp < hp, "and its round reaches us");
});

test("a lane hedge hides a tank beyond it and stops the main gun", () => {
  const core = startCore({
    ...level,
    spawn: { x: -110, z: -40, yaw: -Math.PI / 2 },
    enemies: [
      {
        kind: "panzer",
        x: -140,
        z: -40,
        yaw: Math.PI / 2,
        readyAfter: 100,
        deployment: { mode: "guard" },
      },
    ],
  });
  core.input(1, 0, 16 / 9);
  core.action(2, SELECT_AP);
  core.input(2, LOAD);
  core.step(WEAPON_TIMING.load + 0.1);
  core.input(2, 0);
  const { weapon, intel } = core.view();
  assert.ok(!intel.contacts.some((contact) => contact.visible));
  const target = weapon.targets[0];
  core.action(1, FIRE);
  core.step(0.2);
  assert.equal(target.hp, target.maxHp);
  assert.ok(weapon.impacts.length > 0);
  // The round stops on the hedge's lane face, not in the panzer.
  assert.ok(
    Math.abs(weapon.impacts[0].x - -122.5) < 0.6,
    `${weapon.impacts[0].x}`,
  );
});

test("a normal crew drives the main road to A, holds it, then pushes up the central lane and takes B", () => {
  const core = startCore({ ...level, enemies: [] });
  driveTo(core, [
    [-118, -200],
    [-118, -140],
    [-112, -100],
    [A.x, A.z],
  ]);
  for (let i = 0; i < 200 && core.view().occupation?.stage !== "final"; i++)
    core.step(0.1);
  assert.equal(core.view().occupation?.stage, "final");
  driveTo(core, [
    [-110, -40],
    [B.x, B.z],
  ]);
  for (let i = 0; i < 200 && !core.view().battle.won; i++) core.step(0.1);
  assert.equal(core.view().battle.won, true);
});

test("the west flank and west loop are drivable from spawn to B", () => {
  const core = startCore({ ...level, enemies: [] });
  driveTo(core, [
    [-140, -275],
    [-145, -200],
    [-137, -165],
    [-140, -108],
    [A.x - 20, A.z - 8],
    [A.x, A.z],
  ]);
  for (let i = 0; i < 200 && core.view().occupation?.stage !== "final"; i++)
    core.step(0.1);
  assert.equal(core.view().occupation?.stage, "final");
  driveTo(core, HILL_192_ROADS[1].points.slice(1));
  for (let i = 0; i < 200 && !core.view().battle.won; i++) core.step(0.1);
  assert.equal(core.view().battle.won, true);
});

test("the solo AI driver finds its own way from spawn to A and on to B", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      now += 100;
      runtime.frame(now);
    }
    return runtime.presentation.view();
  };
  runtime.startPractice(1000, "gunner", { ...level, enemies: [] });
  let view = run(1);
  for (let i = 0; i < 120 && view.occupation?.stage !== "final"; i++)
    view = run(1);
  assert.equal(
    view.occupation?.stage,
    "final",
    `stuck at ${view.tank.x},${view.tank.z}`,
  );
  for (let i = 0; i < 120 && !view.battle.won; i++) view = run(1);
  assert.equal(view.battle.won, true, `stuck at ${view.tank.x},${view.tank.z}`);
});
