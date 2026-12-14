import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_HELD_KEYS } from "../web/network";
import { AIM, DRIVE, TankCore, type TankState } from "../web/tank-core";
import { DRIVER_VIEW } from "../web/tank-driver-view";
import {
  BOW_AIM,
  BOW_AIM_KEYS,
  BOW_FIRE,
  MG_FIRE,
} from "../web/tank-machine-gun";
import { BOW_MG } from "../web/tank-settings";
import { CROUCH, LOAD } from "../web/tank-weapons";

const driver = 0,
  gunner = 1,
  loader = 2;

function crew() {
  const roles = ["driver", "gunner", "loader"] as const;
  const core = new TankCore((participant) => roles[participant]);
  core.start({
    participants: [driver, gunner, loader],
    seed: 1000,
    practice: true,
  });
  return core;
}

function hold(
  core: TankCore,
  participant: number,
  keys: number,
  seconds: number,
) {
  core.input(participant, keys);
  for (let t = 0; t < seconds; t += 0.025) core.step(0.025);
  core.input(participant, 0);
}

const bow = (core: TankCore) => core.view().weapon.bow!;

test("the driver's arrows lay the bow gun, inside what his slit shows", () => {
  assert.ok(BOW_MG.traverse < DRIVER_VIEW.horizontalFov / 2);
  assert.ok(BOW_MG.elevation < DRIVER_VIEW.verticalFov / 2);
  const core = crew();
  assert.equal(bow(core).yaw, 0);
  hold(core, driver, BOW_AIM.right, 0.25);
  const partway = bow(core).yaw!;
  assert.ok(partway > 0.1 && partway < BOW_MG.traverse, `${partway}`);
  core.step(0.5);
  assert.equal(bow(core).yaw, partway, "it stays where he left it");

  hold(core, driver, BOW_AIM.right | BOW_AIM.up, 3);
  assert.equal(bow(core).yaw, BOW_MG.traverse);
  assert.equal(bow(core).pitch, BOW_MG.elevation);
  hold(core, driver, BOW_AIM.left | BOW_AIM.down, 5);
  assert.equal(bow(core).yaw, -BOW_MG.traverse);
  assert.equal(bow(core).pitch, -BOW_MG.elevation);
});

test("bow rounds fly where it is laid", () => {
  const core = crew();
  hold(core, driver, BOW_AIM.right | BOW_AIM.down, 3);
  core.input(driver, BOW_FIRE);
  core.step(0.025);
  const { tank, weapon } = core.view();
  const round = weapon.bow!.tracers.at(-1)!;
  assert.ok(round, "a round went out");
  const dx = round.endX - round.x,
    dy = round.endY - round.y,
    dz = round.endZ - round.z;
  const yaw = Math.atan2(dx, -dz) - tank.yaw;
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));
  // Laid in the hull's frame; the ball mount's wander is about a degree.
  const hullPitch = tank.pitch ?? 0;
  assert.ok(Math.abs(yaw - BOW_MG.traverse) < 0.03, `yaw ${yaw}`);
  assert.ok(
    Math.abs(pitch - (-BOW_MG.elevation + hullPitch)) < 0.03,
    `pitch ${pitch}`,
  );
});

test("only the driver lays the bow gun", () => {
  const core = crew();
  hold(core, gunner, BOW_AIM_KEYS | AIM.right, 1);
  hold(core, loader, BOW_AIM_KEYS, 1);
  assert.equal(bow(core).yaw, 0);
  assert.equal(bow(core).pitch, 0);
  // Driving keys do not swing it either.
  hold(core, driver, DRIVE.left | DRIVE.forward, 1);
  assert.equal(bow(core).yaw, 0);
});

test("a snapshot keeps the lay and refuses one beyond the ball mount", () => {
  const core = crew();
  hold(core, driver, BOW_AIM.left, 0.4);
  const saved: TankState = JSON.parse(core.snapshot());
  const copy = crew();
  copy.restore(JSON.stringify(saved));
  assert.equal(bow(copy).yaw, bow(core).yaw);
  // Snapshots from before the lay existed still load, pointing ahead.
  delete saved.weapon.bow!.yaw;
  delete saved.weapon.bow!.pitch;
  copy.restore(JSON.stringify(saved));
  assert.equal(bow(copy).yaw ?? 0, 0);
  saved.weapon.bow!.yaw = BOW_MG.traverse + 0.1;
  assert.throws(() => copy.restore(JSON.stringify(saved)));
});

test("every station's held keys get past the room host", () => {
  for (const keys of [
    15 | BOW_FIRE | BOW_AIM_KEYS,
    15 | AIM.lookLeft | AIM.lookRight,
    15 | LOAD | CROUCH | MG_FIRE,
  ])
    assert.ok(keys <= MAX_HELD_KEYS, `${keys}`);
});
