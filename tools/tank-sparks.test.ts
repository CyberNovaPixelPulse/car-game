import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { incandescence, SparkShower } from "../web/tank-sparks";

/** Every live spark's position, velocity and heat, read from the simulation. */
function sparks(shower: SparkShower) {
  const s = shower as unknown as {
    p: Float32Array;
    v: Float32Array;
    heat: Float32Array;
  };
  return Array.from({ length: shower.alive }, (_, i) => ({
    p: new THREE.Vector3(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]),
    v: new THREE.Vector3(s.v[i * 3], s.v[i * 3 + 1], s.v[i * 3 + 2]),
    heat: s.heat[i],
  }));
}

const strike = {
  at: new THREE.Vector3(0, 1.5, 0),
  normal: new THREE.Vector3(0, 0, 1),
  incoming: new THREE.Vector3(0.6, 0, -0.8),
};

test("a round on armour fans white-hot sparks along its ricochet", () => {
  const shower = new SparkShower(2000);
  shower.emit({ ...strike, surface: "armour" });
  const born = sparks(shower);
  assert.ok(born.length > 120, `${born.length} sparks`);
  assert.ok(born.every((s) => s.heat >= 0.8));
  // Out of the face, never into the plate.
  assert.ok(born.every((s) => s.v.z >= 0));
  // Most of the light follows the glancing round on past the plate.
  const mean = born.reduce(
    (m, s) => m.add(s.v.clone().normalize()),
    new THREE.Vector3(),
  );
  assert.ok(mean.x > 0, "fanned the way the round was going");
});

test("sparks slow in the air, fall, skip off the ground, cool and go out", () => {
  const shower = new SparkShower(2000);
  shower.ground = () => 0.4;
  shower.emit({ ...strike, surface: "armour" });
  const speed = (list: ReturnType<typeof sparks>) =>
    list.reduce((sum, s) => sum + s.v.length(), 0) / list.length;
  const start = speed(sparks(shower));
  // Mean heat: bursting flecks add fresh sparks, so the total can grow.
  const meanHeat = (list: ReturnType<typeof sparks>) =>
    list.reduce((sum, s) => sum + s.heat, 0) / list.length;
  const heat = meanHeat(sparks(shower));
  for (let t = 0; t < 0.25; t += 1 / 60) shower.step(1 / 60);
  const later = sparks(shower);
  assert.ok(speed(later) < start * 0.6, "air drag bleeds the speed");
  assert.ok(meanHeat(later) < heat * 0.8, "they cool");
  for (let t = 0; t < 6; t += 1 / 60) {
    shower.step(1 / 60);
    for (const s of sparks(shower))
      assert.ok(s.p.y >= 0.4, "never under ground");
  }
  assert.equal(shower.alive, 0, "all burnt out");
});

test("some steel flecks burst into forks", () => {
  const shower = new SparkShower(4000);
  shower.emit({
    ...strike,
    surface: "blast",
    normal: new THREE.Vector3(0, 1, 0),
  });
  const first = shower.alive;
  let most = first;
  for (let t = 0; t < 0.4; t += 1 / 60) {
    shower.step(1 / 60);
    most = Math.max(most, shower.alive);
  }
  assert.ok(most > first, "forks add sparks mid-flight");
});

test("steel glows white-hot, then yellow, orange and dull red as it cools", () => {
  const c = [0, 0, 0];
  const [r1, g1, b1] = incandescence(1, c);
  assert.ok(r1 > 0.9 && g1 > 0.85 && b1 > 0.6, "white-hot");
  const [r5, g5, b5] = incandescence(0.5, [0, 0, 0]);
  assert.ok(r5 > g5 && g5 > b5 && g5 < 0.6, "orange");
  const [r2, g2] = incandescence(0.2, [0, 0, 0]);
  assert.ok(r2 > 4 * g2, "dull red");
});
