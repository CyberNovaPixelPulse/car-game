import assert from "node:assert/strict";
import { test } from "node:test";
import { BattleSounds, type PlayOptions } from "../web/tank-battle-audio.ts";
import type { OneShot } from "../web/tank-audio-synth.ts";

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
