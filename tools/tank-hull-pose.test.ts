import { HILL_192_LEVEL } from "../web/hill192-level";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import type { CrewRole } from "../web/crew";
import {
  COMMANDER_HATCH,
  battleView,
  gunLine,
  hullRollAlong,
} from "../web/tank-battle-view";
import { STILL_HEAD } from "../web/tank-camera-motion";
import { DRIVE, TankCore } from "../web/tank-core";
import { DRIVER_VIEW, driverView } from "../web/tank-driver-view";
import { applyHeadOffset } from "../web/tank-head-camera";
import { restingHullPitch, restingHullRoll } from "../web/tank-suspension";
import { FIRE, LOAD, SELECT_AP } from "../web/tank-weapons";
import {
  cannonPivot,
  cannonWorldPose,
  hullPoint,
} from "../web/tank-world-pose";

const roles: CrewRole[] = ["driver", "gunner", "loader"];
const start = { participants: [0, 1, 2], seed: 1000, practice: true };
const tolerance = 1e-6;

function loadRound(core: TankCore) {
  core.action(2, SELECT_AP);
  core.input(2, LOAD);
  core.step(3.25);
  core.input(2, 0);
  assert.equal(core.view().weapon.chamber, "loaded");
}

function direction(yaw: number, pitch: number) {
  return new THREE.Vector3(
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    -Math.cos(yaw) * Math.cos(pitch),
  );
}

test("the Hill 192 road pitches the hull, sights, and fired shell before the hull settles", () => {
  const core = new TankCore((slot) => roles[slot]);
  const level = { ...HILL_192_LEVEL, enemies: [] };
  core.start({ ...start, occupation: level });
  loadRound(core);
  const { tank, turret, weapon } = core.view();
  const initialPitch = tank.pitch!;
  // The gunner looks from the commander's hatch; his crosshair marks the bore
  // line, which is what the hull's pitch moves.
  const boreOf = () => {
    const line = gunLine(tank, turret);
    return {
      line,
      pitch: Math.asin(line.dy),
      axis: new THREE.Vector3(line.dx, line.dy, line.dz),
    };
  };
  const initialSight = boreOf().pitch;
  assert.ok(initialPitch > 0.025);
  assert.ok(
    Math.abs(initialSight) < tolerance,
    "start aligned with the horizon",
  );

  core.input(0, DRIVE.forward);
  core.step(1.7);
  assert.ok(tank.speed > 3);
  assert.ok(tank.z > level.spawn.z + 2);
  assert.ok(tank.pitch! - initialPitch > 0.015);
  const sight = battleView(tank, turret, "gunner");
  const { line, pitch: borePitch, axis: bore } = boreOf();
  assert.ok(borePitch - initialSight > 0.015);
  // The view from the hatch is laid to cross the bore line at the zero range.
  const zero = new THREE.Vector3(
    line.x + line.dx * COMMANDER_HATCH.zero,
    line.y + line.dy * COMMANDER_HATCH.zero,
    line.z + line.dz * COMMANDER_HATCH.zero,
  );
  assert.ok(
    zero
      .clone()
      .sub(new THREE.Vector3(sight.x, sight.y, sight.z))
      .normalize()
      .distanceTo(direction(sight.yaw, sight.pitch)) < tolerance,
  );

  // The comfort motion is offset after the nominal aim. It changes where the
  // crosshair projects, while the projectile still follows the sight's axis.
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 740);
  camera.position.set(sight.x, sight.y, sight.z);
  camera.lookAt(camera.position.clone().add(direction(sight.yaw, sight.pitch)));
  applyHeadOffset(camera, { ...STILL_HEAD, pitch: -0.034, yaw: 0.015 });
  assert.ok(
    camera
      .getWorldDirection(new THREE.Vector3())
      .distanceTo(direction(sight.yaw, sight.pitch)) > 0.02,
  );
  core.action(1, FIRE);
  const shot = weapon.projectiles[0];
  assert.ok(
    new THREE.Vector3(shot.vx, shot.vy, shot.vz).normalize().distanceTo(bore) <
      tolerance,
  );
  const pivot = cannonPivot(tank);
  const muzzle = new THREE.Vector3(pivot.x, pivot.y, pivot.z).addScaledVector(
    bore,
    4.8,
  );
  assert.ok(
    muzzle.distanceTo(new THREE.Vector3(shot.x, shot.y, shot.z)) < tolerance,
  );
  assert.ok(
    Math.abs(weapon.lastShotPose!.hullPitch! - tank.pitch!) < tolerance,
  );

  core.input(0, 0);
  core.step(3);
  assert.equal(tank.speed, 0);
  const parkedPitch = restingHullPitch(level.battlefield.terrain!, tank);
  assert.ok(Math.abs(tank.pitch! - parkedPitch) < 0.0002);
  const { z, pitch } = tank;
  core.step(1);
  assert.equal(tank.z, z);
  assert.ok(Math.abs(tank.pitch! - pitch!) < 0.0002);
});

test("the tilted turret angles agree with its model and the driver eye follows its actual opening", () => {
  const hull = { x: 14, y: 22, z: -32, yaw: 1.43, pitch: 0.13 };
  const turret = { yaw: 1.12, pitch: -0.11 };
  const right = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const world = cannonWorldPose(hull, turret);
  const model = new THREE.Vector3(0, 0, -1)
    .applyAxisAngle(right, turret.pitch)
    .applyAxisAngle(up, -turret.yaw)
    .applyAxisAngle(right, hull.pitch)
    .applyAxisAngle(up, -hull.yaw);
  assert.ok(model.distanceTo(direction(world.yaw, world.pitch)) < tolerance);
  const driver = driverView(hull);
  const eye = new THREE.Vector3(
    DRIVER_VIEW.eye.right,
    DRIVER_VIEW.eye.height,
    -DRIVER_VIEW.eye.forward,
  )
    .applyAxisAngle(right, hull.pitch)
    .applyAxisAngle(up, -hull.yaw)
    .add(new THREE.Vector3(hull.x, hull.y, hull.z));
  assert.ok(
    eye.distanceTo(new THREE.Vector3(driver.x, driver.y, driver.z)) < tolerance,
  );
  assert.equal(driver.pitch, hull.pitch);
  assert.equal(driver.horizontalFov, DRIVER_VIEW.horizontalFov);
  assert.equal(driver.verticalFov, DRIVER_VIEW.verticalFov);
});

test("a flat practice snapshot keeps its original pose fields and launch geometry", () => {
  const core = new TankCore((slot) => roles[slot]);
  core.start(start);
  loadRound(core);
  core.action(1, FIRE);
  const saved = JSON.parse(core.snapshot());
  assert.equal("pitch" in saved.tank, false);
  assert.deepEqual(Object.keys(saved.weapon.lastShotPose), [
    "x",
    "z",
    "yaw",
    "pitch",
    "hullYaw",
  ]);
  assert.equal(saved.weapon.projectiles[0].y, 2.48);
  assert.equal(saved.weapon.projectiles[0].vy, 0);
});

/** A plane rising `east` metres per metre eastwards and `south` southwards. */
function slope(east: number, south: number) {
  const size = 41;
  const spacing = 2;
  const minX = -40,
    minZ = -40;
  return {
    minX,
    minZ,
    spacing,
    elevations: Array.from({ length: size }, (_, row) =>
      Array.from(
        { length: size },
        (_, column) =>
          east * (minX + column * spacing) + south * (minZ + row * spacing),
      ),
    ),
  };
}

test("a sideways slope rolls the hull toward the low side, whichever way it faces", () => {
  // The ground climbs to the east. Facing north, east is the right track.
  const ground = slope(0.1, 0);
  const north = { x: 0, z: 0, yaw: 0 };
  assert.ok(Math.abs(restingHullRoll(ground, north) - Math.atan(0.1)) < 1e-9);
  assert.ok(Math.abs(restingHullPitch(ground, north)) < 1e-9);
  // Facing south the right track is on the low, west side.
  const south = { x: 0, z: 0, yaw: Math.PI };
  assert.ok(Math.abs(restingHullRoll(ground, south) + Math.atan(0.1)) < 1e-9);
  // Facing east the same ground is a climb, not a lean.
  const east = { x: 0, z: 0, yaw: Math.PI / 2 };
  assert.ok(Math.abs(restingHullRoll(ground, east)) < 1e-9);
  assert.ok(Math.abs(restingHullPitch(ground, east) - Math.atan(0.1)) < 1e-9);
});

test("rolled fixtures and the gun agree with the model's YXZ rotation", () => {
  const hull = { x: 3, y: 7, z: -5, yaw: 0.8, pitch: 0.09, roll: -0.14 };
  const model = new THREE.Object3D();
  model.position.set(hull.x, hull.y, hull.z);
  model.rotation.set(hull.pitch, -hull.yaw, hull.roll, "YXZ");
  model.updateMatrixWorld();
  for (const [right, up, forward] of [
    [0.6, 1.4, 1.9],
    [-1.1, 2.48, -0.3],
    [0, 0, 0],
  ]) {
    const point = hullPoint(hull, right, up, forward);
    const expected = new THREE.Vector3(right, up, -forward).applyMatrix4(
      model.matrixWorld,
    );
    assert.ok(
      expected.distanceTo(new THREE.Vector3(point.x, point.y, point.z)) <
        tolerance,
    );
  }
  const turret = { yaw: -0.7, pitch: 0.05 };
  const gun = cannonWorldPose(hull, turret);
  const bore = new THREE.Vector3(0, 0, -1)
    .applyEuler(new THREE.Euler(turret.pitch, -turret.yaw, 0, "YXZ"))
    .applyQuaternion(model.quaternion);
  assert.ok(bore.distanceTo(direction(gun.yaw, gun.pitch)) < tolerance);
  assert.equal(gun.hullRoll, hull.roll);
});

test("crew views lean with the hull: all of it for the driver, most of it out of the hatch", () => {
  const hull = { x: 0, y: 0, z: 0, yaw: 0.3, pitch: 0, roll: 0.1 };
  assert.equal(driverView(hull).roll, 0.1);
  // Looking straight ahead the lean is the hull's roll.
  assert.ok(Math.abs(hullRollAlong(hull, hull.yaw, 0) - 0.1) < 1e-9);
  // Looking out to the right over a nose-up hull, the rear is on the right
  // and low: the view's right side drops.
  const climbing = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0.1 };
  assert.ok(Math.abs(hullRollAlong(climbing, Math.PI / 2, 0) + 0.1) < 1e-9);
  const hatch = battleView(hull, { yaw: 0, pitch: 0 }, "gunner");
  assert.ok(hatch.roll > 0 && hatch.roll < 0.1);
  const level = { x: 0, y: 0, z: 0, yaw: 0.3 };
  assert.equal(
    battleView(level, { yaw: 0.2, pitch: 0.1 }, "machine-gun").roll,
    0,
  );
});

test("driving round a bend leans the hull out of the turn, and it settles when parked", () => {
  const core = new TankCore((slot) => roles[slot]);
  // Flat, unobstructed ground isolates lean from terrain and hedge collisions.
  const { limit } = HILL_192_LEVEL.battlefield;
  const flat = {
    minX: -limit - 50,
    minZ: -limit - 50,
    spacing: 50,
    elevations: Array.from(
      { length: Math.ceil((2 * limit + 100) / 50) + 1 },
      () =>
        Array.from({ length: Math.ceil((2 * limit + 100) / 50) + 1 }, () => 0),
    ),
  };
  const level = {
    ...HILL_192_LEVEL,
    enemies: [],
    battlefield: { ...HILL_192_LEVEL.battlefield, terrain: flat, cover: [] },
  };
  core.start({ ...start, occupation: level });
  const { tank } = core.view();
  assert.equal(tank.roll, 0);
  core.input(0, DRIVE.forward);
  core.step(2);
  core.input(0, DRIVE.forward | DRIVE.right);
  core.step(1.5);
  assert.ok(tank.turnRate > 0.6 && tank.speed > 5 && !tank.blocked);
  // Turning right, the hull leans left: its right side rides higher.
  assert.ok(tank.roll! > 0.02 && tank.roll! < 0.03);
  core.input(0, DRIVE.forward | DRIVE.left);
  core.step(2.5);
  assert.ok(tank.speed > 5 && !tank.blocked);
  assert.ok(tank.roll! < -0.02);
  core.input(0, 0);
  core.step(4);
  assert.ok(Math.abs(tank.roll!) < 0.0002);
});

test("a shot fired on a sideways slope keeps the roll and leaves the rolled muzzle", () => {
  const core = new TankCore((slot) => roles[slot]);
  const { spawn } = HILL_192_LEVEL;
  // Climbing to the east under a tank that faces the spawn heading.
  const ground = slope(0, 0);
  const tilted = {
    ...ground,
    minX: spawn.x - 40,
    minZ: spawn.z - 40,
    elevations: ground.elevations.map((row, r) =>
      row.map((_, c) => 0.08 * (c * 2 - 40) - 0.03 * (r * 2 - 40)),
    ),
  };
  const level = {
    ...HILL_192_LEVEL,
    enemies: [],
    battlefield: { ...HILL_192_LEVEL.battlefield, terrain: tilted },
  };
  core.start({ ...start, occupation: level });
  const { tank, turret } = core.view();
  assert.ok(Math.abs(tank.roll!) > 0.01);
  // The gun starts level with the horizon even on the tilted ring.
  assert.ok(Math.abs(Math.asin(gunLine(tank, turret).dy)) < tolerance);
  loadRound(core);
  core.action(1, FIRE);
  const fired = core.view().weapon.lastShotPose!;
  assert.equal(fired.hullRoll, tank.roll);
  const pivot = cannonPivot(tank);
  const gun = cannonWorldPose(tank, turret);
  const shot = core.view().weapon.projectiles[0];
  const muzzle = new THREE.Vector3(pivot.x, pivot.y, pivot.z).addScaledVector(
    direction(gun.yaw, gun.pitch),
    4.8,
  );
  assert.ok(
    muzzle.distanceTo(new THREE.Vector3(shot.x, shot.y, shot.z)) < tolerance,
  );
});
