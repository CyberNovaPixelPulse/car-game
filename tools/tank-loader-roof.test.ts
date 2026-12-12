import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { COMMANDER_HATCH, battleView } from "../web/tank-battle-view";
import { TankCore } from "../web/tank-core";
import { MG_FIRE } from "../web/tank-machine-gun";
import { MODE } from "../web/tank-weapons";
import {
  LOADER_ROOF,
  hullPoint,
  loaderEye,
  type HullPose,
} from "../web/tank-world-pose";

const near = (a: THREE.Vector3, b: THREE.Vector3, eps = 1e-9) =>
  a.distanceTo(b) < eps;

/** The roof's pintle in the world, for a turret yaw on the hull. */
function pintle(tank: HullPose, turretYaw: number) {
  const { right, forward, height } = LOADER_ROOF;
  const c = Math.cos(turretYaw),
    s = Math.sin(turretYaw);
  const p = hullPoint(
    tank,
    right * c + forward * s,
    height,
    -right * s + forward * c,
  );
  return new THREE.Vector3(p.x, p.y, p.z);
}

/** The gunner's eye up in the commander's hatch, turned with the turret. */
function gunnerEye(tank: HullPose, turretYaw: number) {
  const { right, back, height } = COMMANDER_HATCH;
  const c = Math.cos(turretYaw),
    s = Math.sin(turretYaw);
  const g = hullPoint(
    tank,
    right * c - back * s,
    height,
    -right * s - back * c,
  );
  return new THREE.Vector3(g.x, g.y, g.z);
}

test("standing behind the gun, the loader's view puts his first-person .50 on the roof's pintle", () => {
  const tanks: HullPose[] = [
    { x: 0, z: 0, yaw: 0 },
    { x: 12, y: 18, z: -30, yaw: 2.1, pitch: 0.07, roll: -0.05 },
  ];
  let checked = 0;
  for (const tank of tanks)
    for (const turretYaw of [0, 0.9, 3.4])
      for (const yaw of [0, 1.3, 2.4, 3.1, 5.2])
        for (const pitch of [-0.4, 0, 0.6]) {
          const view = battleView(
            tank,
            { yaw, pitch, turretYaw },
            "machine-gun",
          );
          const gunner = gunnerEye(tank, turretYaw);
          const apart = Math.hypot(view.x - gunner.x, view.z - gunner.z);
          // Stepping round the gunner, he stands just clear of him instead.
          if (apart < LOADER_ROOF.clear + 1e-9) {
            assert.ok(Math.abs(apart - LOADER_ROOF.clear) < 1e-9);
            continue;
          }
          // The camera as the scene lays it: yaw, then pitch.
          const camera = new THREE.Object3D();
          camera.position.set(view.x, view.y, view.z);
          camera.rotation.set(view.pitch, -view.yaw, 0, "YXZ");
          camera.updateMatrixWorld();
          // The first-person gun's pintle: 0.25 right, 0.47 down, 0.91 ahead.
          const { sight } = LOADER_ROOF;
          const seen = new THREE.Vector3(
            sight.right,
            sight.up,
            -sight.forward,
          ).applyMatrix4(camera.matrixWorld);
          assert.ok(near(seen, pintle(tank, turretYaw), 1e-6));
          checked++;
        }
  assert.ok(checked >= 75, `${checked} of 90 laid on the pintle`);
});

test("wherever he swings the gun, the loader never stands in the gunner", () => {
  const tank: HullPose = { x: 0, z: 0, yaw: 0 };
  for (const turretYaw of [0, 1.2, 2.5, 4.4]) {
    const gunner = gunnerEye(tank, turretYaw);
    for (let k = 0; k < 360; k++)
      for (const pitch of [-0.5, 0, 0.6]) {
        const e = loaderEye(tank, turretYaw, (k / 360) * Math.PI * 2, pitch);
        assert.ok(Math.hypot(e.x - gunner.x, e.z - gunner.z) > 0.549);
      }
  }
});

test("the host traces the roof gun's rounds from the loader's eye on the roof", () => {
  const core = new TankCore((participant) =>
    participant === 2 ? "loader" : "gunner",
  );
  core.start({ participants: [2, 1], seed: 1000, practice: true });
  core.action(2, MODE);
  core.input(2, MG_FIRE);
  const { tank, turret, weapon } = core.view();
  for (let i = 0; i < 160 && weapon.mg.tracers.length === 0; i++)
    core.step(0.025);
  assert.ok(weapon.mg.tracers.length > 0);
  const tracer = weapon.mg.tracers[weapon.mg.tracers.length - 1];
  const eye = loaderEye(tank, turret.yaw, weapon.mg.yaw, weapon.mg.pitch);
  assert.ok(
    near(
      new THREE.Vector3(tracer.x, tracer.y, tracer.z),
      new THREE.Vector3(eye.x, eye.y, eye.z),
      1e-9,
    ),
  );
  // Up on the roof: half a metre over the pintle, standing behind it.
  assert.ok(eye.y > 3.3 && eye.y < 3.6);
});
