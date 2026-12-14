import { HILL_192_LEVEL } from "../web/hill192-level";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CrewRole } from "../web/crew";
import { GameRuntime } from "../web/game-runtime";
import { Session } from "../web/network";
import { AIM, BATTLEFIELD, DRIVE, TankCore } from "../web/tank-core";
import { BOCAGE_LEVEL } from "../web/bocage-level";
import {
  loadOccupationMap,
  occupationMap,
  occupationObjective,
  occupationRadio,
  occupationStatusText,
  RADIO_SECONDS,
} from "../web/occupation-maps";
import type { OccupationLevel } from "../web/tank-occupation";
import { FIRE } from "../web/tank-weapons";

await Promise.all([
  loadOccupationMap("hill-192"),
  loadOccupationMap("bocage-village"),
]);
const roles: CrewRole[] = ["driver", "gunner", "loader"];
const start = { participants: [0, 1, 2], seed: 1000, practice: true };
// The focused rule fixtures stay small while the playable level is expanded.
const fixture: OccupationLevel = {
  id: "hill-192",
  battlefield: BATTLEFIELD,
  spawn: { x: 0, z: 0, yaw: 0 },
  zone: { x: 0, z: -9, radius: 6.5 },
  captureSeconds: 12,
  decayPerSecond: 0.12,
  enemies: [{ kind: "panzer", x: 18, z: -9 }],
};

function startOccupation(level: OccupationLevel) {
  const core = new TankCore((slot) => roles[slot]);
  core.start({ ...start, occupation: level });
  return core;
}

test("an occupation can be won with normal solo controls and restarted", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  const frame = (seconds: number) => {
    now += seconds * 1000;
    return runtime.frame(now).view;
  };
  runtime.startPractice(1000, "driver", HILL_192_LEVEL);
  // The counterattack stays off the field until A falls.
  assert.equal(
    frame(0).weapon.targets.length,
    HILL_192_LEVEL.enemies.filter((e) => e.deployment?.mode !== "reserve")
      .length,
  );
  assert.equal(frame(0).occupation?.phase, "approach");

  runtime.startPractice(1000, "driver", fixture);
  runtime.setInput(DRIVE.forward);
  assert.equal(frame(2).occupation?.phase, "capturing");
  runtime.setInput(0);
  const won = frame(fixture.captureSeconds + 1);
  assert.equal(won.occupation?.progress, 1);
  assert.equal(won.battle.won, true);
  assert.equal(won.battle.failed, false);
  assert.equal(frame(1).time, won.time);

  runtime.startPractice(1001, "driver", fixture);
  const fresh = frame(0);
  assert.equal(fresh.battle.won, false);
  assert.equal(fresh.occupation?.progress, 0);
  assert.equal(fresh.weapon.targets.length, fixture.enemies.length);
  assert.equal(fresh.time, 0);
});

test("a living enemy entering the occupied zone pauses capture and withdrawal decays it", () => {
  const level: OccupationLevel = {
    ...fixture,
    spawn: { x: -5, z: -9, yaw: 0 },
    enemies: [{ kind: "panzer", x: 13, z: -9 }],
  };
  const core = startOccupation(level);
  core.step(2);
  assert.equal(core.view().occupation?.phase, "capturing");
  assert.ok(core.view().occupation!.progress > 0);
  core.step(4);
  const occupation = core.view().occupation!;
  assert.equal(occupation.phase, "contested");
  const beforeRetreat = occupation.progress;
  core.step(1);
  assert.equal(occupation.progress, beforeRetreat);
  assert.equal(core.view().battle.won, false);

  core.input(0, DRIVE.reverse);
  core.step(2);
  core.input(0, 0);
  assert.equal(occupation.phase, "retreating");
  assert.ok(occupation.progress > 0 && occupation.progress < beforeRetreat);
  core.step(8);
  assert.equal(occupation.progress, 0);
  assert.equal(occupation.phase, "approach");
});

test("pause and solo role switching preserve occupation and game time", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  const level: OccupationLevel = {
    ...fixture,
    spawn: { x: fixture.zone.x, z: fixture.zone.z, yaw: 0 },
    enemies: [],
  };
  runtime.startPractice(1000, "driver", level);
  now = 1000;
  runtime.pausePractice(true);
  const state = runtime.presentation.view();
  const frozen = { time: state.time, progress: state.occupation!.progress };
  assert.ok(frozen.progress > 0);
  runtime.switchPracticeRole("gunner");
  now = 20000;
  const paused = runtime.frame(now).view;
  assert.equal(paused.time, frozen.time);
  assert.equal(paused.occupation?.progress, frozen.progress);
  runtime.pausePractice(false);
  now = 21000;
  const resumed = runtime.frame(now).view;
  assert.ok(resumed.time > frozen.time);
  assert.ok(resumed.occupation!.progress > frozen.progress);
});

test("a parked occupation driver can hand over the tank and aim before directing AI to move", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  const frame = (seconds: number) => {
    now += seconds * 1000;
    return runtime.frame(now).view;
  };
  // Park inside the zone but well off its centre, so the AI driver still has
  // somewhere to go once directed to move.
  const level = {
    ...fixture,
    zone: { x: 8, z: -9, radius: 9 },
    enemies: [{ kind: "panzer", x: 30, z: -31, readyAfter: 100 }],
  } satisfies OccupationLevel;
  runtime.startPractice(1000, "driver", level);
  runtime.setInput(DRIVE.forward);
  frame(2);
  runtime.setInput(0);
  const parked = frame(2.2);
  const { x, z, speed } = parked.tank;
  const progress = parked.occupation!.progress;
  const time = parked.time;
  assert.ok(z < 0);
  assert.equal(speed, 0);
  assert.ok(progress > 0);
  assert.equal(parked.weapon.chamber, "loaded");

  runtime.pausePractice(true);
  runtime.switchPracticeRole("gunner");
  assert.equal(runtime.practice?.driverStopped, true);
  assert.equal(runtime.practice?.driverStatus, "依指令停車");
  const frozen = frame(1.5);
  assert.equal(frozen.time, time);
  assert.equal(frozen.occupation?.progress, progress);
  assert.equal(frozen.weapon.chamber, "loaded");

  runtime.pausePractice(false);
  runtime.setInput(AIM.up);
  const aimed = frame(1);
  assert.ok(aimed.turret.pitch > 0);
  assert.deepEqual([aimed.tank.x, aimed.tank.z, aimed.tank.speed], [x, z, 0]);
  runtime.action(FIRE);
  assert.equal(aimed.weapon.shotsFired, 1);

  runtime.pausePractice(true);
  runtime.switchPracticeRole("loader");
  assert.equal(frame(1).weapon.chamber, "ejecting");
  runtime.pausePractice(false);
  runtime.commandPractice({ type: "toggle-driver" });
  assert.equal(runtime.practice?.driverStopped, false);
  const driving = frame(3);
  assert.ok(Math.hypot(driving.tank.x - x, driving.tank.z - z) > 0.2);
});

test("the occupation AI gunner requires authorization before warning and firing", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  runtime.startPractice(1000, "driver", {
    ...fixture,
    enemies: [{ kind: "panzer", x: 0, z: -12, readyAfter: 100 }],
  });
  assert.equal(runtime.practice?.firing, false);
  const state = runtime.presentation.view();
  assert.equal(state.weapon.chamber, "empty");
  now = 8000;
  // The command advances old time before it grants permission.
  runtime.commandPractice({ type: "toggle-fire" });
  assert.equal(state.weapon.chamber, "loaded");
  assert.equal(state.weapon.shotsFired, 0);
  assert.equal(runtime.practice?.gunnerStatus, "待命・等候交戰指令");
  assert.ok(state.time >= 7.99);
  assert.equal(runtime.practice?.firing, true);

  now += 500;
  runtime.frame(now);
  assert.equal(state.weapon.shotsFired, 0);
  assert.match(runtime.practice!.gunnerStatus, /即將開火/);
  now += 1500;
  runtime.frame(now);
  assert.equal(state.weapon.shotsFired, 1);

  runtime.startPractice(1000, "driver");
  assert.equal(runtime.practice?.firing, true);
  runtime.startPractice(1000, "driver", fixture);
  assert.equal(runtime.practice?.firing, false);
});

test("occupation engagement orders still require the AI gunner to see a target", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  runtime.startPractice(1000, "driver", {
    ...fixture,
    enemies: [{ kind: "panzer", x: 0, z: -36, readyAfter: 100 }],
  });
  runtime.commandPractice({ type: "toggle-fire" });
  now = 6000;
  const state = runtime.frame(now).view;
  assert.equal(state.weapon.chamber, "loaded");
  assert.equal(state.weapon.shotsFired, 0);
  assert.equal(runtime.practice?.gunnerStatus, "搜尋可見敵車");
});

test("defeat and restart coexist with the original free practice", () => {
  const level: OccupationLevel = {
    ...fixture,
    enemies: [{ kind: "panzer", x: 0, z: -8, readyAfter: 0 }],
  };
  const core = startOccupation(level);
  core.step(150);
  assert.equal(core.view().tank.hp, 0);
  assert.equal(core.view().battle.failed, true);
  assert.equal(core.view().battle.won, false);

  core.start({ ...start, occupation: level });
  assert.equal(core.view().battle.failed, false);
  assert.ok(core.view().tank.hp > 0);
  assert.equal(core.view().occupation?.progress, 0);

  core.start(start);
  assert.equal(core.view().occupation, undefined);
  assert.equal(core.view().weapon.targets.length, 0);
  core.startPracticeRound();
  assert.equal(core.practiceRound, 1);
  assert.equal(core.view().weapon.targets.length, 1);
  core.start({ ...start, practice: false });
  assert.equal(core.view().occupation, undefined);
  assert.equal(core.view().battle.wave, 1);
  assert.equal(core.view().weapon.targets.length, 2);
});

// A small two-objective fixture: checkpoint west-south, final objective east.
const twoStage: OccupationLevel = {
  ...fixture,
  spawn: { x: 0, z: 0, yaw: 0 },
  checkpoint: { x: -28, z: 20, radius: 6, captureSeconds: 3 },
  zone: { x: 25, z: 30, radius: 6 },
  captureSeconds: 3,
  enemies: [],
};

test("a two-objective level only counts the final zone once the checkpoint holds", () => {
  const core = startOccupation({
    ...twoStage,
    spawn: { x: 25, z: 30, yaw: 0 },
  });
  core.step(5);
  const occupation = core.view().occupation!;
  // Standing in the final zone does nothing before the checkpoint is secured.
  assert.equal(occupation.stage, "checkpoint");
  assert.equal(occupation.progress, 0);
  assert.equal(occupation.phase, "approach");
  assert.deepEqual(core.objective, twoStage.checkpoint);
  assert.equal(core.view().battle.won, false);
});

test("the objective the AI driver reads every frame is one stable object per stage", () => {
  const core = startOccupation(twoStage);
  const checkpoint = core.objective;
  assert.equal(core.objective, checkpoint);
  core.view().occupation!.stage = "final";
  const final = core.objective;
  assert.deepEqual(final, { ...twoStage.zone, captureSeconds: 3 });
  assert.equal(core.objective, final);
});

test("Hill 192 is taken in two stages: A at the farm crossroads, then B on the summit", () => {
  assert.deepEqual(HILL_192_LEVEL.checkpoint, {
    x: -110,
    z: -75,
    radius: 18,
    captureSeconds: 10,
  });
  assert.deepEqual(HILL_192_LEVEL.zone, { x: -110, z: 95, radius: 18 });
  assert.equal(HILL_192_LEVEL.captureSeconds, 15);

  const core = new TankCore((slot) => roles[slot]);
  // Parked on A with the garrison away, to read the objective flow alone.
  core.start({
    ...start,
    occupation: {
      ...HILL_192_LEVEL,
      spawn: { x: -110, z: -75, yaw: Math.PI },
      enemies: [],
    },
  });
  core.input(0, 0);
  const objective = () => occupationObjective(core.view().occupation!);
  assert.equal(objective().name, "A 點・南側農莊路口");
  assert.deepEqual(
    [objective().x, objective().z, objective().radius],
    [-110, -75, 18],
  );
  core.step(5);
  assert.equal(
    occupationStatusText(core.view().occupation!, false),
    "A 點・南側農莊路口・占領中 50%",
  );
  core.step(5.5);
  const occupation = core.view().occupation!;
  assert.equal(occupation.stage, "final");
  assert.equal(occupation.progress, 0);
  assert.equal(objective().name, "B 點・192 高地頂");
  assert.deepEqual(
    [objective().x, objective().z, objective().radius],
    [-110, 95, 18],
  );
  assert.equal(
    occupationStatusText(occupation, false),
    "B 點・192 高地頂・前往占領區 0%",
  );
  assert.equal(
    occupationStatusText(occupation, true),
    "B 點・192 高地頂・占領失敗 0%",
  );
  // Leaving A behind never loses it.
  core.input(0, DRIVE.forward);
  core.step(6);
  assert.equal(core.view().occupation!.stage, "final");
});

test("single-zone levels keep their place name in the status bar", () => {
  const core = startOccupation(BOCAGE_LEVEL);
  const occupation = core.view().occupation!;
  assert.equal(occupation.stage, undefined);
  assert.equal(occupationObjective(occupation).name, "樹籬村莊十字路口");
  assert.deepEqual(
    [occupationObjective(occupation).x, occupationObjective(occupation).z],
    [BOCAGE_LEVEL.zone.x, BOCAGE_LEVEL.zone.z],
  );
  occupation.progress = 0.4;
  occupation.phase = "capturing";
  assert.equal(
    occupationStatusText(occupation, false),
    "樹籬村莊十字路口・占領中 40%",
  );
});

test("with no enemy in sight the occupation AI driver heads for the current objective", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  const frame = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      now += 100;
      runtime.frame(now);
    }
    return runtime.presentation.view();
  };
  runtime.startPractice(1000, "gunner", twoStage);
  const first = frame(4);
  assert.notEqual(runtime.practice?.driverStatus, "等待交戰・停車");
  assert.ok(Math.hypot(first.tank.x, first.tank.z) > 0.1, "the tank moves off");
  let state = first;
  for (let i = 0; i < 60 && state.occupation?.stage !== "final"; i++)
    state = frame(1);
  assert.equal(state.occupation?.stage, "final");
  for (let i = 0; i < 60 && !state.battle.won; i++) state = frame(1);
  assert.equal(state.battle.won, true);
  assert.ok(
    Math.hypot(state.tank.x - twoStage.zone.x, state.tank.z - twoStage.zone.z) <
      twoStage.zone.radius,
  );
});

// Garrison rules on an open, flat field: only the cover each test places.
const FLAT = {
  minX: -200,
  minZ: -200,
  spacing: 400,
  elevations: [
    [0, 0],
    [0, 0],
  ],
};
const openField = (cover: OccupationLevel["battlefield"]["cover"] = []) => ({
  limit: 150,
  tankRadius: 3.4,
  terrain: FLAT,
  cover,
});
const enemyAt = (core: TankCore) => core.view().weapon.targets[0];

test("a leashed guard chases only to its post radius and drives back when it loses us", () => {
  const post = { x: 0, z: -30 };
  const level = (leash?: number): OccupationLevel => ({
    ...fixture,
    battlefield: openField(),
    zone: { x: 0, z: 100, radius: 5 },
    enemies: [
      {
        kind: "panzer",
        ...post,
        readyAfter: 0,
        deployment: {
          mode: "guard",
          ...(leash === undefined ? {} : { leash }),
        },
      },
    ],
  });

  const free = startOccupation(level());
  free.step(20);
  const chaser = enemyAt(free);
  assert.ok(Math.hypot(chaser.x - post.x, chaser.z - post.z) > 10);

  const core = startOccupation(level(6));
  core.step(20);
  const guard = enemyAt(core);
  const reach = Math.hypot(guard.x - post.x, guard.z - post.z);
  assert.ok(reach > 5 && reach <= 6.01, `held ${reach} m out`);

  // Back off out of its sight: it returns to its post.
  core.input(0, DRIVE.reverse);
  core.step(12);
  core.input(0, 0);
  assert.ok(
    Math.hypot(core.view().tank.x - guard.x, core.view().tank.z - guard.z) > 34,
  );
  core.step(15);
  assert.ok(Math.hypot(guard.x - post.x, guard.z - post.z) < 1.6);
  assert.equal(guard.phase, "guarding");

  // Without a leash a guard that lost us stays where the fight left it.
  free.input(0, DRIVE.reverse);
  free.step(40);
  free.input(0, 0);
  const left = { x: chaser.x, z: chaser.z };
  free.step(15);
  assert.deepEqual({ x: chaser.x, z: chaser.z }, left);
  assert.ok(Math.hypot(chaser.x - post.x, chaser.z - post.z) > 10);
});

test("an enemy's own range lets it engage and hit past the default range", () => {
  const level = (range?: number): OccupationLevel => ({
    ...fixture,
    battlefield: openField(),
    zone: { x: 0, z: 100, radius: 5 },
    enemies: [
      {
        kind: "tiger",
        x: 0,
        z: -125,
        readyAfter: 0,
        ...(range === undefined ? {} : { range }),
        deployment: { mode: "guard", leash: 0.5 },
      },
    ],
  });
  const plain = startOccupation(level());
  plain.step(30);
  assert.equal(plain.view().battle.shots, 0);
  assert.equal(plain.view().tank.hp, 100);

  const sniper = startOccupation(level(130));
  sniper.step(30);
  assert.ok(sniper.view().battle.shots > 0);
  assert.ok(sniper.view().tank.hp < 100, "the long shot reaches the tank");
});

test("hull down behind a low wall some enemy rounds strike the wall or fly over", () => {
  const level = (
    cover: OccupationLevel["battlefield"]["cover"],
  ): OccupationLevel => ({
    ...fixture,
    battlefield: openField(cover),
    zone: { x: 0, z: 100, radius: 5 },
    enemies: [
      {
        kind: "panzer",
        x: 0,
        z: -30,
        readyAfter: 0,
        deployment: { mode: "guard", leash: 0.5 },
      },
    ],
  });
  const series = (cover: OccupationLevel["battlefield"]["cover"]) => {
    const core = startOccupation(level(cover));
    core.step(85);
    const { shots } = core.view().battle;
    const hits = (100 - core.view().tank.hp) / 6;
    return { shots, hits };
  };
  const open = series([]);
  assert.ok(open.shots >= 8);
  assert.equal(open.hits, open.shots);

  const wall = series([{ x: 0, z: -4.4, width: 7, depth: 1.2, height: 1.5 }]);
  assert.ok(wall.shots >= 8);
  assert.ok(wall.hits > 0, "the exposed turret is still hit");
  assert.ok(
    wall.hits < wall.shots,
    "the wall and the turret's height spoil some rounds",
  );
});

// A counterattack waits off the field until the checkpoint falls.
const reserveLevel = (
  points: readonly [{ x: number; z: number }, ...{ x: number; z: number }[]],
): OccupationLevel => ({
  ...fixture,
  battlefield: openField(),
  spawn: { x: 0, z: 0, yaw: 0 },
  checkpoint: { x: 0, z: 0, radius: 6, captureSeconds: 3 },
  zone: { x: 0, z: 140, radius: 6 },
  captureSeconds: 3,
  enemies: [
    {
      kind: "panzer",
      x: 0,
      z: 120,
      readyAfter: 1,
      deployment: { mode: "reserve", points },
    },
  ],
});

test("reserves stay off the field until the checkpoint falls, then drive their route and hold its end", () => {
  const route = [
    { x: 0, z: 100 },
    { x: 20, z: 90 },
    { x: 20, z: 70 },
  ] as const;
  const core = startOccupation(reserveLevel(route));
  assert.equal(core.view().weapon.targets.length, 0, "no reserve at start");
  core.step(2);
  assert.equal(
    core.view().weapon.targets.length,
    0,
    "still absent mid-capture",
  );
  core.step(1.5);
  const occupation = core.view().occupation!;
  assert.equal(occupation.stage, "final");
  assert.ok(occupation.checkpointAt! > 0);
  const [reserve] = core.view().weapon.targets;
  assert.ok(reserve, "the reserve joins once the checkpoint is secured");
  assert.ok(Math.hypot(reserve.x, reserve.z - 120) < 1, "from its start");
  assert.ok(reserve.readyAt > occupation.checkpointAt!);

  // Through each route point in order.
  const visited: number[] = [];
  for (let i = 0; i < 600; i++) {
    core.step(0.1);
    const e = enemyAt(core);
    route.forEach((p, index) => {
      if (Math.hypot(e.x - p.x, e.z - p.z) < 0.5 && !visited.includes(index))
        visited.push(index);
    });
  }
  assert.deepEqual(visited, [0, 1, 2]);
  const held = enemyAt(core);
  assert.ok(Math.hypot(held.x - 20, held.z - 70) < 0.5, "holds the last point");
  assert.equal(held.phase, "guarding");
  core.step(10);
  assert.ok(Math.hypot(held.x - 20, held.z - 70) < 0.5, "stays there");
});

test("a reserve that meets the tank on its route fights it, unbound by any leash", () => {
  // The route runs past the checkpoint; the reserve leaves it to fight.
  const core = startOccupation(
    reserveLevel([
      { x: 0, z: 30 },
      { x: 60, z: 30 },
    ]),
  );
  core.step(3.5);
  assert.equal(core.view().occupation!.stage, "final");
  let closest = Infinity;
  for (let i = 0; i < 1400; i++) {
    core.step(0.1);
    const e = enemyAt(core);
    closest = Math.min(closest, Math.hypot(e.x, e.z));
  }
  assert.ok(core.view().battle.shots > 0, "it opens fire");
  assert.ok(core.view().tank.hp < 100, "and hits the tank");
  // Its route never comes nearer than 30 m; it closed in to fighting range.
  assert.ok(closest < 15, `closed to ${closest} m`);
});

test("Hill 192 sends two panzer reserves up the main road toward A", () => {
  const reserves = HILL_192_LEVEL.enemies.filter(
    (enemy) => enemy.deployment?.mode === "reserve",
  );
  assert.equal(reserves.length, 2);
  for (const reserve of reserves) {
    assert.equal(reserve.kind, "panzer");
    assert.equal(reserve.readyAfter, 4);
    assert.ok(reserve.deployment?.mode === "reserve");
    assert.deepEqual(reserve.deployment.points, [
      { x: -108, z: 120 },
      { x: -110, z: 60 },
      { x: -110, z: 0 },
      { x: -110, z: -60 },
    ]);
  }
  assert.deepEqual(
    reserves.map(({ x, z }) => [x, z]),
    [
      [-104, 170],
      [-116, 176],
    ],
  );
  const core = startOccupation(HILL_192_LEVEL);
  const reserveIds = HILL_192_LEVEL.enemies.flatMap((enemy, index) =>
    enemy.deployment?.mode === "reserve" ? [index] : [],
  );
  assert.ok(
    core
      .view()
      .weapon.targets.every((target) => !reserveIds.includes(target.id - 1000)),
  );
});

test("Hill 192 radio: briefing, counterattack warning and victory, each for about eight seconds", () => {
  const core = startOccupation({
    ...twoStage,
    spawn: { x: -28, z: 20, yaw: 0 },
    checkpoint: { x: -28, z: 20, radius: 6, captureSeconds: 3 },
    zone: { x: -28, z: 20, radius: 6 },
    captureSeconds: 12,
  });
  const radio = () => occupationRadio(core.view());
  assert.equal(radio()?.cue, "briefing");
  assert.match(radio()!.text, /\S/);
  assert.match(radio()!.speaker, /\S/);
  core.step(2.5);
  assert.equal(radio()?.cue, "briefing");
  core.step(1);
  assert.equal(core.view().occupation!.stage, "final");
  assert.equal(radio()?.cue, "counterattack", "A falls: the counterattack");
  core.step(RADIO_SECONDS - 1);
  assert.equal(radio()?.cue, "counterattack");
  core.step(1);
  assert.equal(radio(), undefined, "the warning clears");
  core.step(4);
  assert.equal(core.view().battle.won, true);
  assert.equal(radio()?.cue, "victory");
  const lines = new Set(
    (["briefing", "counterattack", "victory"] as const).map(
      (cue) => occupationMap("hill-192").radio?.[cue].text,
    ),
  );
  assert.equal(lines.size, 3, "three different messages");
});

test("the briefing clears after eight seconds and maps without radio stay silent", () => {
  const hill = startOccupation(HILL_192_LEVEL);
  hill.view().battle.failed = true;
  assert.equal(occupationRadio(hill.view()), undefined, "silent on defeat");
  hill.view().battle.failed = false;
  hill.step(RADIO_SECONDS + 0.5);
  assert.equal(hill.view().occupation!.stage, "checkpoint");
  assert.equal(occupationRadio(hill.view()), undefined);

  const bocage = startOccupation(BOCAGE_LEVEL);
  assert.equal(occupationMap("bocage-village").radio, undefined);
  assert.equal(occupationRadio(bocage.view()), undefined);
  bocage.view().battle.won = true;
  assert.equal(occupationRadio(bocage.view()), undefined);
});

// Checkpoint restart: a guard on the way to the checkpoint, one we leave
// standing, one guarding the final zone and a counterattack reserve.
const restartLevel: OccupationLevel = {
  ...twoStage,
  spawn: { x: -28, z: 20, yaw: 0 },
  enemies: [
    {
      kind: "panzer",
      x: -30,
      z: -6,
      readyAfter: 100,
      beforeCheckpoint: true,
      deployment: { mode: "guard" },
    },
    {
      kind: "panzer",
      x: -38,
      z: 2,
      readyAfter: 100,
      beforeCheckpoint: true,
      deployment: { mode: "guard" },
    },
    {
      kind: "panzer",
      x: 25,
      z: 38,
      readyAfter: 100,
      deployment: { mode: "guard" },
    },
    {
      kind: "panzer",
      x: 32,
      z: 36,
      readyAfter: 100,
      deployment: {
        mode: "reserve",
        points: [
          { x: 25, z: 30 },
          { x: -28, z: 20 },
        ],
      },
    },
  ],
};
const ids = (core: TankCore) =>
  core
    .view()
    .weapon.targets.map((target) => target.id)
    .sort((a, b) => a - b);
const destroyTank = (core: TankCore) => {
  core.view().tank.hp = 0;
  core.step(0.05);
  assert.equal(core.view().battle.failed, true);
};

test("restart from the checkpoint is only offered once it fell and the tank is lost", () => {
  const early = startOccupation(restartLevel);
  assert.equal(early.canRestartFromCheckpoint, false);
  destroyTank(early);
  assert.equal(early.view().occupation!.stage, "checkpoint");
  assert.equal(early.canRestartFromCheckpoint, false);
  assert.equal(early.restartFromCheckpoint(7), false);

  const core = startOccupation(restartLevel);
  core.step(3.5);
  assert.equal(core.view().occupation!.stage, "final");
  assert.equal(core.canRestartFromCheckpoint, false, "still fighting");
  assert.equal(core.restartFromCheckpoint(7), false);
  destroyTank(core);
  assert.equal(core.canRestartFromCheckpoint, true);

  // Single-zone levels never offer it.
  const single = startOccupation(fixture);
  destroyTank(single);
  assert.equal(single.canRestartFromCheckpoint, false);
});

test("restarting from the checkpoint keeps the approach cleared and resets the rest", () => {
  const core = startOccupation(restartLevel);
  const first = (index: number) => 1000 + index;
  assert.deepEqual(ids(core), [first(0), first(1), first(2)]);
  core.step(3.5);
  assert.deepEqual(ids(core), [first(0), first(1), first(2), first(3)]);
  const target = (id: number) =>
    core.view().weapon.targets.find((t) => t.id === id)!;
  // The approach guard and the summit guard go down; the reserve advances.
  target(first(0)).hp = 0;
  target(first(2)).hp = 0;
  Object.assign(target(first(3)), { x: 0, z: 25 });
  // Spent rounds and a hot machine gun from the fight.
  Object.assign(core.view().weapon, { shotsFired: 9, selectedShell: "he" });
  core.view().weapon.mg.heat = 0.8;
  core.view().tank.x = 10;
  destroyTank(core);

  assert.equal(core.restartFromCheckpoint(2000), true);
  const state = core.view();
  const freshState = new TankCore((slot) => roles[slot]);
  freshState.start({ ...start, seed: 2000, occupation: restartLevel });
  assert.equal(state.battle.failed, false);
  assert.equal(state.battle.won, false);
  assert.equal(state.tank.hp, freshState.view().tank.hp);
  assert.deepEqual(
    { ...state.weapon, targets: [] },
    { ...freshState.view().weapon, targets: [] },
  );
  assert.equal(state.tank.x, restartLevel.checkpoint!.x);
  assert.equal(state.tank.z, restartLevel.checkpoint!.z);
  assert.equal(state.tank.speed, 0);
  const { zone, checkpoint } = restartLevel;
  assert.ok(
    Math.abs(
      state.tank.yaw -
        Math.atan2(zone.x - checkpoint!.x, -(zone.z - checkpoint!.z)),
    ) < 1e-9,
    "facing the final zone",
  );
  assert.equal(state.occupation!.stage, "final");
  assert.equal(state.occupation!.progress, 0);
  assert.equal(state.occupation!.phase, "approach");
  assert.equal(state.occupation!.checkpointAt, state.time);
  assert.deepEqual([core.objective?.x, core.objective?.z], [zone.x, zone.z]);
  // The destroyed approach guard stays gone; everything else starts over.
  assert.deepEqual(ids(core), [first(1), first(2), first(3)]);
  for (const index of [1, 2, 3]) {
    const enemy = restartLevel.enemies[index];
    const reset = target(first(index));
    assert.equal(reset.hp, freshState.view().weapon.targets[0].hp);
    assert.deepEqual([reset.x, reset.z], [enemy.x, enemy.z]);
  }
  assert.ok(target(first(3)).readyAt > state.time, "reserve rolls out again");
  assert.equal(core.canRestartFromCheckpoint, false);

  // The final zone, not the checkpoint, is what counts after a restart.
  core.step(1);
  assert.equal(core.view().occupation!.stage, "final");

  // A second defeat still remembers the guard destroyed before the first.
  destroyTank(core);
  assert.equal(core.restartFromCheckpoint(2001), true);
  assert.deepEqual(ids(core), [first(1), first(2), first(3)]);
});

test("the runtime restarts from the checkpoint in place with the same crew role", () => {
  let now = 0;
  const runtime = new GameRuntime(new Session(), () => now);
  const frame = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      now += 100;
      runtime.frame(now);
    }
    return runtime.presentation.view();
  };
  runtime.startPractice(1000, "driver", restartLevel);
  assert.equal(runtime.canRestartFromCheckpoint, false);
  assert.equal(runtime.restartFromCheckpoint(), false);
  assert.equal(frame(3.5).occupation!.stage, "final");
  runtime.presentation.view().tank.hp = 0;
  assert.equal(frame(0.1).battle.failed, true);
  assert.equal(runtime.canRestartFromCheckpoint, true);

  assert.equal(runtime.restartFromCheckpoint(), true);
  assert.equal(runtime.mode, "practice");
  assert.equal(runtime.paused, false);
  const restarted = runtime.presentation.view();
  assert.equal(restarted.battle.failed, false);
  assert.equal(restarted.occupation!.stage, "final");
  assert.equal(runtime.canRestartFromCheckpoint, false);
  // Still the driver: held keys move the tank off the checkpoint.
  runtime.setInput(DRIVE.forward);
  const moved = frame(1);
  assert.ok(
    Math.hypot(
      moved.tank.x - restartLevel.checkpoint!.x,
      moved.tank.z - restartLevel.checkpoint!.z,
    ) > 0.1,
  );
});

test("Hill 192 marks exactly the garrisons on the approach to A as guarding it", () => {
  // The approach is the ground between spawn and A: closer to the spawn than
  // A itself is. Garrisons past A (lane, west loop, summit) are not on it.
  const { checkpoint, spawn } = HILL_192_LEVEL;
  const toA = Math.hypot(checkpoint!.x - spawn.x, checkpoint!.z - spawn.z);
  let approach = 0;
  for (const enemy of HILL_192_LEVEL.enemies) {
    if (enemy.deployment?.mode === "reserve") {
      assert.ok(!enemy.beforeCheckpoint);
      continue;
    }
    const onApproach = Math.hypot(enemy.x - spawn.x, enemy.z - spawn.z) < toA;
    if (onApproach) approach++;
    assert.equal(!!enemy.beforeCheckpoint, onApproach, `${enemy.x},${enemy.z}`);
  }
  assert.ok(approach >= 2, "both routes to A are garrisoned");
});

test("restarting Hill 192 from A puts the counterattack warning back on air", () => {
  const A = HILL_192_LEVEL.checkpoint!;
  const core = startOccupation({
    ...HILL_192_LEVEL,
    spawn: { x: A.x, z: A.z, yaw: Math.PI },
    enemies: [],
  });
  const radio = () => occupationRadio(core.view());
  core.step(A.captureSeconds + 0.5);
  assert.equal(core.view().occupation!.stage, "final");
  assert.equal(radio()?.cue, "counterattack");
  core.step(RADIO_SECONDS + 0.5);
  assert.equal(radio(), undefined, "the first warning has cleared");
  destroyTank(core);
  assert.equal(radio(), undefined, "silent on the defeat screen");

  assert.equal(core.restartFromCheckpoint(2000), true);
  assert.equal(core.view().occupation!.checkpointAt, core.view().time);
  assert.equal(radio()?.cue, "counterattack", "the reserves roll out again");
  core.step(RADIO_SECONDS - 0.5);
  assert.equal(radio()?.cue, "counterattack");
  core.step(1);
  assert.equal(radio(), undefined);
});
