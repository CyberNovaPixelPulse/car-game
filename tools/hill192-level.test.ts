import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HILL_192_COVER,
  HILL_192_COVER_PLAN,
  HILL_192_HEDGES,
  HILL_192_LEVEL,
  HILL_192_ROADS,
  HILL_192_RUINS,
  HILL_192_WALLS,
  HILL_192_WRECKS,
  hedgeBoxes,
  roadDistance,
} from "../web/hill192-level";
import { nextCoverWaypoint } from "../web/tank-enemies";
import { terrainHeightAt, terrainSegmentHit } from "../web/tank-terrain";
import { boxHit } from "../web/tank-weapons";

const level = HILL_192_LEVEL;
const { battlefield } = level;
const { cover, limit, tankRadius } = battlefield;
const terrain = battlefield.terrain!;
const A = level.checkpoint!;
const B = level.zone;
type Point = { readonly x: number; readonly z: number };
type Rect = { x: number; z: number; width: number; depth: number };

const insideCover = (x: number, z: number, margin: number) =>
  cover.some(
    (c) =>
      Math.abs(x - c.x) < c.width / 2 + margin &&
      Math.abs(z - c.z) < c.depth / 2 + margin,
  );

/** Nearest distance from a point to an axis-aligned box. */
const boxDistance = (x: number, z: number, c: Rect) =>
  Math.hypot(
    Math.max(0, Math.abs(x - c.x) - c.width / 2),
    Math.max(0, Math.abs(z - c.z) - c.depth / 2),
  );

/**
 * Grid flood fill for a tank hull: a 1 m cell is open when its centre keeps
 * a hull radius from every cover box and the field edge. `allowed` keeps the
 * search inside one route's corridor; `blockers` stand in for closed routes.
 */
function reachable(
  from: Point,
  allowed: (x: number, z: number) => boolean = () => true,
  blockers: readonly Rect[] = [],
) {
  const cell = 1;
  const size = Math.round((2 * limit) / cell);
  const open = new Uint8Array(size * size).fill(1);
  const edge = limit - tankRadius;
  const centre = (i: number) => -limit + (i + 0.5) * cell;
  for (const c of [...cover, ...blockers]) {
    const x0 = Math.max(
      0,
      Math.floor((c.x - c.width / 2 - tankRadius + limit) / cell),
    );
    const x1 = Math.min(
      size - 1,
      Math.ceil((c.x + c.width / 2 + tankRadius + limit) / cell),
    );
    const z0 = Math.max(
      0,
      Math.floor((c.z - c.depth / 2 - tankRadius + limit) / cell),
    );
    const z1 = Math.min(
      size - 1,
      Math.ceil((c.z + c.depth / 2 + tankRadius + limit) / cell),
    );
    for (let row = z0; row <= z1; row++)
      for (let column = x0; column <= x1; column++)
        if (
          Math.abs(centre(column) - c.x) < c.width / 2 + tankRadius &&
          Math.abs(centre(row) - c.z) < c.depth / 2 + tankRadius
        )
          open[row * size + column] = 0;
  }
  for (let row = 0; row < size; row++)
    for (let column = 0; column < size; column++) {
      const x = centre(column),
        z = centre(row);
      if (Math.abs(x) > edge || Math.abs(z) > edge || !allowed(x, z))
        open[row * size + column] = 0;
    }
  const index = (p: Point) =>
    Math.floor((p.z + limit) / cell) * size + Math.floor((p.x + limit) / cell);
  const seen = new Uint8Array(size * size);
  const queue = [index(from)];
  assert.ok(open[queue[0]], `start ${from.x},${from.z} is open`);
  seen[queue[0]] = 1;
  while (queue.length) {
    const i = queue.pop()!;
    const column = i % size;
    for (const n of [
      column > 0 ? i - 1 : -1,
      column < size - 1 ? i + 1 : -1,
      i - size,
      i + size,
    ])
      if (n >= 0 && n < open.length && open[n] && !seen[n]) {
        seen[n] = 1;
        queue.push(n);
      }
  }
  return (p: Point) => seen[index(p)] === 1;
}

const near = (p: Point, r: number) => (x: number, z: number) =>
  Math.hypot(x - p.x, z - p.z) <= r;
const within =
  (x0: number, x1: number, z0: number, z1: number) => (x: number, z: number) =>
    x >= x0 && x <= x1 && z >= z0 && z <= z1;
const either =
  (...areas: ((x: number, z: number) => boolean)[]) =>
  (x: number, z: number) =>
    areas.some((area) => area(x, z));
const roadCorridor =
  (road: (typeof HILL_192_ROADS)[number], verge: number) =>
  (x: number, z: number) =>
    roadDistance(x, z, road) <= road.width / 2 + verge;

test("hedge polylines become a modest set of merged axis-aligned boxes", () => {
  // A straight run with a mid vertex merges into one long box.
  const [run] = hedgeBoxes([
    [
      [0, 0],
      [0, 40],
      [0.5, 90],
    ],
  ]);
  assert.equal(
    hedgeBoxes([
      [
        [0, 0],
        [0, 40],
        [0.5, 90],
      ],
    ]).length,
    1,
  );
  assert.ok(run.depth >= 90 && run.width <= 5);
  // A diagonal steps along its length without opening a hull-wide gap.
  const diagonal = hedgeBoxes([
    [
      [0, 0],
      [30, 30],
    ],
  ]);
  for (let t = 0; t <= 1; t += 0.02)
    assert.ok(
      diagonal.some((c) => boxDistance(30 * t, 30 * t, c) === 0),
      `diagonal covered at ${t}`,
    );

  const hedges = HILL_192_COVER_PLAN.filter((c) => c.kind === "hedge");
  assert.ok(HILL_192_HEDGES.length >= 10);
  assert.ok(hedges.length < 100, `${hedges.length} hedge boxes`);
  // Cut further where the ground under a long bank rises.
  assert.ok(cover.length < 150, `${cover.length} cover boxes`);
  for (const c of hedges) assert.equal(c.height, 3.5);
  for (const c of HILL_192_COVER.filter((c) => c.kind === "hedge"))
    assert.ok(
      c.height >= 3.5 && c.height <= 5 + 1e-9,
      `hedge height ${c.height}`,
    );
  for (const wall of HILL_192_WALLS)
    assert.ok(
      HILL_192_COVER_PLAN.some(
        (c) =>
          c.kind === "wall" &&
          c.x === wall.x &&
          c.z === wall.z &&
          c.height === 1.5,
      ),
    );
  assert.equal(cover.length, HILL_192_COVER.length);
  // Every box stands on the lowest ground under it and its top clears the
  // highest ground by its nominal height.
  for (const c of HILL_192_COVER)
    for (const [u, v] of [
      [-0.5, -0.5],
      [0.5, 0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
      [0, 0],
    ]) {
      const ground = terrainHeightAt(
        terrain,
        c.x + c.width * u,
        c.z + c.depth * v,
      );
      assert.ok(c.y <= ground + 1e-9);
      assert.ok(
        c.y + c.height >= ground + (c.kind === "hedge" ? 3.5 : 0) - 1e-9,
      );
    }
});

test("the authored layout keeps ruins, wrecks and walls for the art pass", () => {
  assert.deepEqual(HILL_192_RUINS.map((ruin) => ruin.kind).sort(), [
    "barn",
    "farm",
    "farmhouse",
  ]);
  assert.equal(HILL_192_WRECKS.filter((wreck) => wreck.roadblock).length, 4);
  assert.ok(HILL_192_WRECKS.length >= 7);
  for (const wreck of HILL_192_WRECKS)
    assert.ok(
      [0, Math.PI / 2, Math.PI, -Math.PI / 2].includes(wreck.yaw),
      "wrecks stay axis-aligned so their box matches",
    );
  assert.equal(HILL_192_WALLS.length, 6);
});

test("spawn, objectives, enemies and reserve routes sit in bounds and clear of cover", () => {
  const margin = tankRadius;
  const points: Point[] = [level.spawn, A, B, ...level.enemies];
  for (const enemy of level.enemies)
    if (enemy.deployment && enemy.deployment.mode !== "guard")
      points.push(...enemy.deployment.points);
  for (const point of points) {
    assert.ok(Math.abs(point.x) < limit - margin);
    assert.ok(Math.abs(point.z) < limit - margin);
    assert.ok(!insideCover(point.x, point.z, margin), `${point.x},${point.z}`);
  }
  // Both capture circles are open ground.
  for (const zone of [A, B])
    for (const c of cover)
      assert.ok(
        boxDistance(zone.x, zone.z, c) > zone.radius,
        `cover at ${c.x},${c.z} intrudes on ${zone.x},${zone.z}`,
      );
});

test("roads stay open and are blocked only at the eastern roadblocks", () => {
  const [main, loop, spur, eastB, eastA] = HILL_192_ROADS;
  const samples = (road: typeof main, step = 4) =>
    road.points.slice(1).flatMap(([bx, bz], i) => {
      const [ax, az] = road.points[i];
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / step);
      const length = Math.hypot(bx - ax, bz - az);
      return Array.from({ length: n }, (_, k) => ({
        x: ax + ((bx - ax) * k) / n,
        z: az + ((bz - az) * k) / n,
        // Across the road, for passing a wreck on the verge.
        across: { x: -(bz - az) / length, z: (bx - ax) / length },
      }));
    });
  const inField = (p: Point) =>
    Math.abs(p.x) < limit - tankRadius && Math.abs(p.z) < limit - tankRadius;
  for (const road of [main, loop, spur]) {
    const points = samples(road).filter(inField);
    const open = reachable(
      road === main ? level.spawn : A,
      // The spur is reached along the loop road.
      either(
        roadCorridor(road, 6),
        roadCorridor(loop, road === spur ? 6 : 0),
        near(A, 6),
      ),
    );
    for (const p of points) {
      const offsets = Array.from(
        { length: 2 * road.width + 1 },
        (_, i) => i - road.width,
      );
      assert.ok(
        offsets.some((o) =>
          open({ x: p.x + p.across.x * o, z: p.z + p.across.z * o }),
        ),
        `road open at ${p.x.toFixed(0)},${p.z.toFixed(0)}`,
      );
    }
  }
  for (const [road, from, block] of [
    [eastA, A, -40],
    [eastB, B, -19],
  ] as const) {
    const open = reachable(from, either(roadCorridor(road, 6), near(from, 6)));
    const points = samples(road).filter(inField);
    const before = points.filter((p) => p.x < block - 8);
    const beyond = points.filter((p) => p.x > block + 8);
    assert.ok(before.length > 3 && beyond.length > 3);
    for (const p of before)
      assert.ok(
        open(p),
        `east road open before the roadblock at ${p.x},${p.z}`,
      );
    for (const p of beyond)
      assert.ok(
        !open(p),
        `east road blocked beyond the roadblock at ${p.x},${p.z}`,
      );
  }
  // Only the roadblock wrecks (and nothing taller than a low wall) sit on a
  // road; other wrecks leave a hull's width beside them.
  const roadblocks = HILL_192_WRECKS.filter((wreck) => wreck.roadblock);
  for (const road of HILL_192_ROADS)
    for (const c of HILL_192_COVER_PLAN) {
      if (c.kind !== "hedge" && c.kind !== "ruin") continue;
      for (let u = -0.5; u <= 0.5; u += 0.05)
        for (let v = -0.5; v <= 0.5; v += 0.05) {
          const x = c.x + c.width * u,
            z = c.z + c.depth * v;
          assert.ok(
            roadDistance(x, z, road) > road.width / 2 ||
              roadblocks.some(
                (wreck) => Math.hypot(wreck.x - x, wreck.z - z) < 8,
              ),
            `${c.kind} at ${c.x},${c.z} sits on a road`,
          );
        }
    }
});

test("the east half is closed, and both routes to A and both routes to B are open", () => {
  const all = reachable(level.spawn);
  assert.ok(all(A) && all(B));
  for (const east of [
    { x: 50, z: 0 },
    { x: 0, z: -200 },
    { x: 100, z: 150 },
    { x: 0, z: 250 },
  ])
    assert.ok(!all(east), `east half sealed at ${east.x},${east.z}`);

  // S→A (1): the main road lane between the hedges.
  assert.ok(
    reachable(
      level.spawn,
      either(within(-127, -96, -300, -60), near(A, A.radius)),
    )(A),
  );
  // S→A (2): round the north end of the west hedge and down the west field,
  // out onto the loop road and east into A.
  const westField = either(
    within(-168, -100, -300, -266),
    within(-168, -126, -300, -95),
    roadCorridor(
      { ...HILL_192_ROADS[1], points: HILL_192_ROADS[1].points.slice(0, 2) },
      8,
    ),
    near(A, A.radius),
  );
  assert.ok(reachable(level.spawn, westField)(A));
  // The flank does not sneak through the main lane.
  assert.ok(
    !reachable(level.spawn, westField, [
      { x: -150, z: -270, width: 60, depth: 4 },
    ])(A),
  );

  // A→B (1): the central lane between the lane hedges.
  assert.ok(
    reachable(
      A,
      either(within(-124, -97, -80, 95), near(A, A.radius), near(B, B.radius)),
    )(B),
  );
  // A→B (2): the west loop road, with the central lane closed off.
  const loop = either(
    roadCorridor(HILL_192_ROADS[1], 6),
    near(A, A.radius),
    near(B, B.radius),
  );
  assert.ok(reachable(A, loop)(B));
  assert.ok(
    reachable(A, () => true, [{ x: -110, z: 0, width: 30, depth: 4 }])(B),
  );
});

/** Drive a hull along nextCoverWaypoint in 2 m steps; the steps it took. */
function drive(from: Point, to: Point, limitSteps: number) {
  const size = tankRadius * Math.SQRT2;
  const hull = { x: from.x, z: from.z, width: size, depth: size };
  let i = 0;
  for (; i < limitSteps && Math.hypot(to.x - hull.x, to.z - hull.z) > 1; i++) {
    const [x, z] = nextCoverWaypoint(hull, to, cover);
    const d = Math.hypot(x - hull.x, z - hull.z);
    assert.ok(
      d > 0.01,
      `${from.x},${from.z}→${to.x},${to.z} stalled at ${hull.x.toFixed(1)},${hull.z.toFixed(1)}`,
    );
    const step = Math.min(d, 2);
    hull.x += ((x - hull.x) / d) * step;
    hull.z += ((z - hull.z) / d) * step;
    assert.ok(!insideCover(hull.x, hull.z, tankRadius - 0.5));
  }
  return i;
}

test("a navigator steps both legs of the main route without stalling", () => {
  for (const [from, to] of [
    [level.spawn, A],
    [A, B],
  ] as const)
    assert.ok(drive(from, to, 400) < 400, `reached ${to.x},${to.z}`);
});

test("guards and reserves drive their long legs without stalling", () => {
  const legs: [Point, Point][] = [[level.spawn, B]];
  for (const enemy of level.enemies) {
    legs.push([enemy, A]);
    if (enemy.deployment?.mode === "reserve")
      legs.push([enemy, enemy.deployment.points.at(-1)!]);
  }
  for (const [from, to] of legs) {
    // Within 1.6 times the hull's straight-line steps: no wandering.
    const budget =
      Math.ceil((Math.hypot(to.x - from.x, to.z - from.z) / 2) * 1.6) + 20;
    assert.ok(
      drive(from, to, budget) < budget,
      `${from.x},${from.z} reached ${to.x},${to.z}`,
    );
  }
});

test("the summit Tiger sees and reaches most of the central lane", () => {
  const tiger = level.enemies.find((enemy) => enemy.kind === "tiger")!;
  const range = tiger.range!;
  const eye = [
    tiger.x,
    terrainHeightAt(terrain, tiger.x, tiger.z) + 2.4,
    tiger.z,
  ];
  let covered = 0,
    total = 0;
  for (let z = -56; z <= 76; z += 2)
    for (const x of [-110, -106, -114]) {
      total++;
      const sight = [x, terrainHeightAt(terrain, x, z) + 2.4, z];
      const hidden =
        cover.some(
          (c) =>
            boxHit(
              eye,
              sight,
              [c.x - c.width / 2, c.y ?? 0, c.z - c.depth / 2],
              [c.x + c.width / 2, (c.y ?? 0) + c.height, c.z + c.depth / 2],
            ) !== undefined,
        ) || terrainSegmentHit(terrain, eye, sight) !== undefined;
      if (!hidden && Math.hypot(x - tiger.x, z - tiger.z) < range) covered++;
    }
  assert.ok(covered / total >= 0.7, `Tiger covers ${covered}/${total}`);
});

test("one navigator query over the full cover set stays quick, even on long legs", () => {
  const size = tankRadius * Math.SQRT2;
  const legs: [Point, Point][] = [
    [level.spawn, A],
    [A, B],
    [level.spawn, B],
    [{ x: -232, z: -40 }, B],
    [{ x: -150, z: -150 }, A],
  ];
  // Guards running home to the far end of the field and reserves driving
  // down to A: the longest legs any crew plans every step.
  for (const enemy of level.enemies)
    legs.push([enemy, A], [enemy, level.spawn]);
  for (const [from, to] of legs) {
    const hull = { x: from.x, z: from.z, width: size, depth: size };
    nextCoverWaypoint(hull, to, cover);
    const started = performance.now();
    for (let i = 0; i < 3; i++) nextCoverWaypoint(hull, to, cover);
    const ms = (performance.now() - started) / 3;
    assert.ok(
      ms < 12,
      `${from.x},${from.z}→${to.x},${to.z} took ${ms.toFixed(1)} ms`,
    );
  }
});
