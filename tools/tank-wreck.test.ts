import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WRECK,
  charLevel,
  cookOffsBetween,
  fireLevel,
  gunSag,
  heatLevel,
  hullHeave,
  turretJolt,
  wreckOf,
} from "../web/tank-wreck";

const ids = Array.from({ length: 200 }, (_, i) => i * 7 + 3);
const ages = Array.from({ length: 1200 }, (_, i) => i * 0.005).concat([
  10,
  30,
  60,
  300,
  Infinity,
]);

test("every crew sees the same wreck: it is seeded by the target's id", () => {
  assert.deepEqual(wreckOf(42), wreckOf(42));
  const distinct = new Set(ids.map((id) => JSON.stringify(wreckOf(id))));
  assert.equal(distinct.size, ids.length);
});

test("the turret is heaved off its ring and drops back crooked, never thrown or turned over", () => {
  for (const id of ids) {
    const spec = wreckOf(id);
    assert.ok(spec.lift >= WRECK.lift[0] && spec.lift <= WRECK.lift[1]);
    let highest = 0;
    for (const age of ages) {
      const j = turretJolt(spec, age);
      highest = Math.max(highest, j.lift);
      assert.ok(j.lift >= 0 && j.lift <= spec.lift + 1e-9);
      assert.ok(Math.abs(j.tiltX) <= WRECK.tilt + 1e-12);
      assert.ok(Math.abs(j.tiltZ) <= WRECK.tilt + 1e-12);
      assert.ok(Math.abs(j.slew) <= WRECK.slew[1] + 1e-12);
      assert.ok(Math.hypot(j.shiftX, j.shiftZ) <= WRECK.shift + 1e-12);
    }
    assert.ok(highest > spec.lift * 0.95, "it does lift");
    // Down within half a second, sitting where it landed for good.
    for (const age of [0.6, 5, 300, Infinity]) {
      const j = turretJolt(spec, age);
      assert.equal(j.lift, 0);
      assert.equal(j.slew, spec.slew);
      assert.equal(j.tiltX, spec.tiltX);
      assert.equal(j.shiftZ, spec.shiftZ);
    }
  }
  // Untouched until the moment it is knocked out.
  assert.deepEqual(turretJolt(wreckOf(1), 0), {
    lift: 0,
    slew: 0,
    tiltX: 0,
    tiltZ: 0,
    shiftX: 0,
    shiftZ: 0,
  });
});

test("the hull heaves a few centimetres and settles; the gun sags onto its stop", () => {
  let peak = 0;
  for (const age of ages) {
    peak = Math.max(peak, Math.abs(hullHeave(age)));
    assert.ok(Math.abs(hullHeave(age)) <= WRECK.heave);
  }
  assert.ok(peak > 0.03);
  assert.equal(hullHeave(2), 0);
  assert.equal(hullHeave(Infinity), 0);
  let last = 0;
  for (const age of ages) {
    const sag = gunSag(age);
    assert.ok(sag <= last + 1e-12, "it only ever drops");
    last = sag;
  }
  assert.equal(gunSag(0), 0);
  assert.equal(gunSag(WRECK.sag.after + WRECK.sag.over), WRECK.sag.to);
  assert.equal(gunSag(Infinity), WRECK.sag.to);
});

test("the fire catches within seconds, burns for most of a minute and dies to a smoulder", () => {
  assert.equal(fireLevel(0), 0);
  assert.ok(fireLevel(1) < 0.3);
  assert.equal(fireLevel(4), 1);
  assert.equal(fireLevel(WRECK.fire.full), 1);
  assert.ok(Math.abs(fireLevel(WRECK.fire.dying) - WRECK.fire.low) < 1e-9);
  assert.ok(Math.abs(fireLevel(WRECK.fire.out) - WRECK.fire.smoulder) < 1e-9);
  assert.equal(fireLevel(Infinity), WRECK.fire.smoulder);
  for (let age = 4; age < 400; age += 0.5)
    assert.ok(fireLevel(age + 0.5) <= fireLevel(age) + 1e-12);
  // The paint chars as it burns; the embers glow while it is fierce.
  assert.equal(charLevel(0), 0);
  assert.equal(charLevel(Infinity), 1);
  for (let age = 0; age < 60; age += 0.5)
    assert.ok(charLevel(age + 0.5) >= charLevel(age));
  assert.ok(heatLevel(10) > 0.9);
  assert.equal(heatLevel(Infinity), 0);
});

test("its rounds cook off a handful of times over most of a minute", () => {
  let all = 0;
  for (const id of ids) {
    const { cookOffs } = wreckOf(id);
    assert.ok(cookOffs.length >= 4 && cookOffs.length <= 7);
    assert.ok(cookOffs[0].at >= WRECK.cookOffs.first[0]);
    assert.ok(cookOffs[0].at <= WRECK.cookOffs.first[1]);
    for (let i = 1; i < cookOffs.length; i++) {
      const gap = cookOffs[i].at - cookOffs[i - 1].at;
      assert.ok(gap >= WRECK.cookOffs.gap[0] && gap <= WRECK.cookOffs.gap[1]);
    }
    for (const c of cookOffs) assert.ok(c.size >= 0.45 && c.size <= 1.4);
    assert.ok(
      cookOffs.some((c) => c.size > 0.9),
      "one of them goes hard",
    );
    // Frame by frame, each is heard and seen exactly once.
    const spec = wreckOf(id);
    let heard = 0;
    for (let t = 0; t < 80; t += 1 / 60)
      heard += cookOffsBetween(spec, t, t + 1 / 60).length;
    assert.equal(heard, cookOffs.length);
    // A wreck we only met already burnt out has nothing left to cook off.
    assert.equal(cookOffsBetween(spec, Infinity, Infinity).length, 0);
    all += cookOffs.length;
  }
  const counts = new Set(ids.map((id) => wreckOf(id).cookOffs.length));
  assert.deepEqual([...counts].sort(), [4, 5, 6, 7]);
  assert.ok(all > 0);
});
