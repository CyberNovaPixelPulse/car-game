import assert from "node:assert/strict";
import { test } from "node:test";
import { BattleSounds, type PlayOptions } from "../web/tank-battle-audio.ts";
import type { OneShot } from "../web/tank-audio-synth.ts";
import { wreckOf } from "../web/tank-wreck.ts";

function field(time: number) {
  return {
    time,
    tank: { x: 0, z: 0, yaw: 0 },
    turret: { yaw: 0 },
    repair: { status: "idle" },
    weapon: {
      mg: { yaw: 0 },
      targets: [
        { id: 7, kind: "panzer", x: 0, z: -60, hp: 10, flashUntil: -1 },
      ],
      impacts: [] as {
        id: number;
        shell: string;
        x: number;
        y: number;
        z: number;
      }[],
    },
    battle: {
      projectiles: [],
      lastHitAt: -100,
      lastDamage: 0,
      failed: false,
      won: true,
    },
  };
}

function listen(change: (state: ReturnType<typeof field>) => void) {
  const sounds = new BattleSounds();
  const before = field(1);
  sounds.remember(before as never);
  const after = field(1.1);
  change(after);
  const plays: { kind: OneShot; options: PlayOptions }[] = [];
  sounds.present(
    after as never,
    { role: "gunner", outside: false },
    10,
    (kind, _at, options = {}) => plays.push({ kind, options }),
  );
  return plays;
}

test("a high-explosive burst plays one of the recorded shell bursts when there are any", () => {
  const plays = listen((s) => {
    s.weapon.impacts.push({ id: 3, shell: "he", x: 0, y: 0, z: -40 });
  });
  const burst = plays.find((p) => p.kind === "explosion");
  assert.ok(burst);
  assert.equal(burst.options.prefer, "explosion");
  assert.equal(burst.options.preferGain, 2.5);
  assert.equal(burst.options.world, true);
});

test("a tank going up roars with the recorded wreck blast", () => {
  const plays = listen((s) => {
    s.weapon.targets[0].hp = 0;
  });
  const blast = plays.find((p) => p.kind === "cook-off");
  assert.ok(blast);
  assert.equal(blast.options.prefer, "wreck-blast");
});

test("armour-piercing and smoke rounds keep their own sounds", () => {
  const plays = listen((s) => {
    s.weapon.impacts.push({ id: 4, shell: "ap", x: 0, y: 0, z: -40 });
    s.weapon.impacts.push({ id: 5, shell: "smoke", x: 0, y: 0, z: -30 });
  });
  assert.deepEqual(
    plays.map((p) => [p.kind, p.options.prefer]),
    [
      ["ap-impact", undefined],
      ["smoke-pop", undefined],
    ],
  );
});

test("a wreck's rounds cook off with muffled thumps on the same schedule its hatches flare", () => {
  const sounds = new BattleSounds();
  const state = field(1);
  sounds.remember(state as never);
  const plays: { kind: OneShot; options: PlayOptions; time: number }[] = [];
  const hear = () =>
    sounds.present(
      state as never,
      { role: "gunner", outside: false },
      state.time,
      (kind, _at, options = {}) =>
        plays.push({ kind, options, time: state.time }),
    );
  state.time = 1.1;
  state.weapon.targets[0].hp = 0;
  hear();
  assert.equal(
    plays.filter((p) => p.options.prefer === "wreck-blast").length,
    1,
  );
  for (let t = 1.1; t < 90; t += 1 / 30) {
    state.time = t;
    hear();
  }
  const pops = plays.filter((p) => p.kind === "cook-off" && p.options.slice);
  const schedule = wreckOf(7).cookOffs;
  assert.equal(pops.length, schedule.length);
  pops.forEach((p, i) => {
    assert.ok(Math.abs(p.time - 1.1 - schedule[i].at) < 0.05);
    assert.ok(p.options.world);
    assert.ok((p.options.lowpass ?? Infinity) <= 2600, "muffled by the hull");
  });
  // The one that goes up hard is heard as a deep bang too.
  assert.ok(
    plays.some((p) => p.kind === "explosion" && p.options.lowpass! <= 900),
  );
});
