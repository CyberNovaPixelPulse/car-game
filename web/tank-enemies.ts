import {
  LAST_SEEN_SECONDS,
  ENEMY_RULES,
  FIRING_FEEDBACK,
} from "./tank-settings";
import { smokeBlocks, type SmokeCloud } from "./tank-smoke";
import {
  terrainHeightAt,
  terrainSegmentHit,
  type TerrainHeightGrid,
} from "./tank-terrain";
import {
  FIRST_OCCUPATION_ENEMY_ID,
  type OccupationEnemy,
} from "./tank-occupation";
import { boxHit, createEnemyTarget, type EnemyTarget } from "./tank-weapons";

export { LAST_SEEN_SECONDS } from "./tank-settings";
export const ENEMY_LABELS = {
  panzer: "四號 H 型",
  tiger: "虎式 I 型",
} as const;
interface Box {
  x: number;
  y?: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}
interface Vehicle {
  x: number;
  y?: number;
  z: number;
  hp: number;
}
type EnemyShellEvent = { id: number; at: number } & (
  | { kind: "hull-hit"; heading: number; damage: number }
  | { kind: "muzzle" | "cover"; x: number; z: number }
);
const MAX_SHELL_EVENTS = 24;
/** Distance a standard round covers before it expires. */
const ENEMY_RANGE_COVERED =
  ENEMY_RULES.projectileSpeed * ENEMY_RULES.projectileLifetime - 1;
const SHELL_EVENT_RETENTION = 0.8;

export function validEnemyShellEvents(
  events: EnemyShellEvent[],
  now: number,
  shots: number,
) {
  if (!Array.isArray(events) || events.length > MAX_SHELL_EVENTS) return false;
  const seen = new Set<string>();
  for (const event of events) {
    if (
      !event ||
      !Number.isSafeInteger(event.id) ||
      event.id <= 0 ||
      event.id > shots ||
      !Number.isFinite(event.at) ||
      event.at < 0 ||
      event.at > now ||
      now - event.at >= SHELL_EVENT_RETENTION
    )
      return false;
    if (event.kind === "hull-hit") {
      if (
        !Number.isFinite(event.heading) ||
        !Number.isFinite(event.damage) ||
        event.damage <= 0
      )
        return false;
    } else if (
      (event.kind !== "muzzle" && event.kind !== "cover") ||
      !Number.isFinite(event.x) ||
      !Number.isFinite(event.z)
    )
      return false;
    // A single projectile can have one muzzle and at most one terminal event.
    const key = event.id + (event.kind === "muzzle" ? "-shot" : "-impact");
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function recordShellEvent(battle: EnemyBattle, event: EnemyShellEvent) {
  if (battle.shellEvents.length === MAX_SHELL_EVENTS)
    battle.shellEvents.shift();
  battle.shellEvents.push(event);
}

export interface EnemyBattle {
  wave: number;
  won: boolean;
  projectiles: {
    id: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy?: number;
    vz: number;
    damage: number;
    age: number;
    /** Seconds it flies, when longer than the standard projectile lifetime. */
    lifetime?: number;
  }[];
  shots: number;
  shellEvents: EnemyShellEvent[];
  lastHitAt: number;
  lastDamage: number;
  failed: boolean;
}
export const createEnemyBattle = (): EnemyBattle => ({
  wave: 1,
  won: false,
  projectiles: [],
  shots: 0,
  shellEvents: [],
  lastHitAt: -100,
  lastDamage: 0,
  failed: false,
});
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
function intersection(a: number[], b: number[], c: Box, margin = 0) {
  return boxHit(
    a,
    b,
    [c.x - c.width / 2 - margin, c.y ?? 0, c.z - c.depth / 2 - margin],
    [
      c.x + c.width / 2 + margin,
      (c.y ?? 0) + c.height,
      c.z + c.depth / 2 + margin,
    ],
  );
}
const NAVIGATION_REACH = 24;
/** The stretch of a long leg planned in detail; cover beyond it is ignored. */
export const NAVIGATION_HORIZON = 40;
/** Visibility graph around expanded cover corners: both crews can drive around solid cover. */
export function nextCoverWaypoint(
  enemy: Pick<EnemyTarget, "x" | "z" | "width" | "depth">,
  tank: Pick<Vehicle, "x" | "z">,
  allCover: readonly Box[],
) {
  const start = [enemy.x, enemy.z],
    goal = [tank.x, tank.z];
  const radius = Math.hypot(enemy.width, enemy.depth) / 2 + 0.2;
  // Plan round the cover near the first NAVIGATION_HORIZON metres of this leg
  // only: a large field holds hundreds of hedgerow boxes and the graph grows
  // with the cube of their number. The route still aims at the real goal, as
  // if the ground beyond the horizon were open; it is replanned every step.
  const leg = Math.hypot(goal[0] - start[0], goal[1] - start[1]);
  const ahead = Math.min(1, NAVIGATION_HORIZON / (leg || 1));
  const horizon = [
    start[0] + (goal[0] - start[0]) * ahead,
    start[1] + (goal[1] - start[1]) * ahead,
  ];
  const reach = NAVIGATION_REACH + radius;
  const cover = allCover.filter(
    (c) =>
      c.x + c.width / 2 > Math.min(start[0], horizon[0]) - reach &&
      c.x - c.width / 2 < Math.max(start[0], horizon[0]) + reach &&
      c.z + c.depth / 2 > Math.min(start[1], horizon[1]) - reach &&
      c.z - c.depth / 2 < Math.max(start[1], horizon[1]) + reach,
  );
  const clear = (a: number[], b: number[]) =>
    !cover.some(
      (c) =>
        intersection(
          [a[0], (c.y ?? 0) + 1, a[1]],
          [b[0], (c.y ?? 0) + 1, b[1]],
          c,
          radius,
        ) !== undefined,
    );
  if (clear(start, goal)) return goal;
  const nodes = [
    start,
    goal,
    ...cover.flatMap((c) =>
      [-1, 1].flatMap((x) =>
        [-1, 1].map((z) => [
          c.x + x * (c.width / 2 + radius + 0.15),
          c.z + z * (c.depth / 2 + radius + 0.15),
        ]),
      ),
    ),
  ];
  const distances = nodes.map(() => Infinity),
    previous = nodes.map(() => -1),
    visited = new Set<number>();
  distances[0] = 0;
  while (visited.size < nodes.length) {
    let i = -1;
    for (let n = 0; n < nodes.length; n++)
      if (!visited.has(n) && (i < 0 || distances[n] < distances[i])) i = n;
    if (i < 0 || !Number.isFinite(distances[i]) || i === 1) break;
    visited.add(i);
    for (let n = 1; n < nodes.length; n++)
      if (!visited.has(n) && clear(nodes[i], nodes[n])) {
        const d =
          distances[i] +
          Math.hypot(nodes[n][0] - nodes[i][0], nodes[n][1] - nodes[i][1]);
        if (d < distances[n]) {
          distances[n] = d;
          previous[n] = i;
        }
      }
  }
  if (previous[1] < 0) return start;
  let next = 1;
  while (previous[next] > 0) next = previous[next];
  return nodes[next];
}
function moveEnemy(
  enemy: EnemyTarget,
  goal: Pick<Vehicle, "x" | "z">,
  cover: readonly Box[],
  maxStep: number,
  terrain?: TerrainHeightGrid,
) {
  const [x, z] = nextCoverWaypoint(enemy, goal, cover);
  const dx = x - enemy.x;
  const dz = z - enemy.z;
  const distance = Math.hypot(dx, dz);
  if (distance <= 0.05) return;
  const step = Math.min(distance, maxStep);
  enemy.x += (dx / distance) * step;
  enemy.z += (dz / distance) * step;
  if (terrain) enemy.y = terrainHeightAt(terrain, enemy.x, enemy.z);
  enemy.yaw = Math.atan2(dx, -dz);
}

function stepDeployment(
  enemy: EnemyTarget,
  post: OccupationEnemy,
  cover: readonly Box[],
  dt: number,
  terrain?: TerrainHeightGrid,
) {
  const deployment = post.deployment!;
  if (deployment.mode === "guard") {
    // A leashed garrison that went out to fight drives back to its post; an
    // unleashed one holds wherever the fight left it.
    if (
      deployment.leash !== undefined &&
      Math.hypot(post.x - enemy.x, post.z - enemy.z) > 1.5
    ) {
      moveEnemy(
        enemy,
        post,
        cover,
        ENEMY_RULES.speed[enemy.kind] * dt,
        terrain,
      );
      enemy.phase = "patrolling";
    } else enemy.phase = "guarding";
    return;
  }
  const points = deployment.points;
  let index = (enemy.patrolWaypoint ?? 0) % points.length;
  const arrived =
    Math.hypot(points[index].x - enemy.x, points[index].z - enemy.z) <= 0.35;
  if (arrived && deployment.mode === "reserve") {
    // The counterattack holds the last point it was sent to.
    if (index === points.length - 1) {
      enemy.phase = "guarding";
      return;
    }
    index++;
  } else if (arrived) index = (index + 1) % points.length;
  enemy.patrolWaypoint = index;
  moveEnemy(
    enemy,
    points[index],
    cover,
    ENEMY_RULES.speed[enemy.kind] *
      dt *
      (deployment.mode === "reserve" ? 1 : 0.65),
    terrain,
  );
  const swing = angle(enemy.yaw - enemy.turretYaw);
  enemy.turretYaw +=
    Math.sign(swing) *
    Math.min(Math.abs(swing), dt * ENEMY_RULES.turn[enemy.kind]);
  enemy.phase = "patrolling";
}

/** A guard's fight destination, held within `leash` metres of its post. */
function leashed(
  destination: { x: number; z: number } | undefined,
  post: OccupationEnemy | undefined,
) {
  const leash =
    post?.deployment?.mode === "guard" ? post.deployment.leash : undefined;
  if (!destination || !post || leash === undefined) return destination;
  const dx = destination.x - post.x,
    dz = destination.z - post.z,
    d = Math.hypot(dx, dz);
  return d <= leash
    ? destination
    : { x: post.x + (dx / d) * leash, z: post.z + (dz / d) * leash };
}

/** Our tank as the enemy crews see it, with the bearing of our gun. */
export interface Opponent extends Vehicle {
  yaw: number;
  speed: number;
}
export interface OpponentGun {
  /** World bearing the main gun is laid on. */
  bearing: number;
  /** A round is in the chamber. */
  loaded: boolean;
}

const T = ENEMY_RULES.tactics;
/**
 * Height-based sight past low walls, metres above the target's ground: the
 * hull's centre (hidden ⇒ hull down), where the gunner then lays, and how far
 * a round strays up or down from it.
 */
export const HULL_DOWN = { hull: 1.1, aim: 2.1, spread: 1.2 } as const;
/**
 * Deterministic per-shot scatter in -1..1 for a hull-down shot: a sine of the
 * battle's shot count and the crew's id, so replays and every client agree.
 * The multipliers are arbitrary incommensurate numbers; they only keep
 * consecutive shots and neighbouring crews from landing on the same height.
 */
const SHOT_SCATTER_STEP = 78.233;
const CREW_SCATTER_STEP = 3.7;
const hullDownScatter = (shots: number, id: number) =>
  Math.sin((shots + 1) * SHOT_SCATTER_STEP + id * CREW_SCATTER_STEP);
const LIMIT = 38;
const clampField = (v: number) => Math.max(-LIMIT, Math.min(LIMIT, v));
const bearing = (
  from: { x: number; z: number },
  to: { x: number; z: number },
) => Math.atan2(to.x - from.x, -(to.z - from.z));

/**
 * The opening encounter (ids under 100) and a practice round keep the single
 * straight approach; later waves fan out so they come at us from the front
 * and both flanks.
 */
function slot(e: EnemyTarget) {
  if (e.id < 100 || e.id >= 1000) return 0;
  return [0, -1, 1, 2, -2][(e.id % 100) % 5];
}

/** Where our tank will be when a shell fired after `wait` seconds reaches it. */
function lead(e: EnemyTarget, tank: Opponent, wait: number) {
  const vx = Math.sin(tank.yaw) * tank.speed,
    vz = -Math.cos(tank.yaw) * tank.speed;
  let t =
    wait + Math.hypot(tank.x - e.x, tank.z - e.z) / ENEMY_RULES.projectileSpeed;
  let x = tank.x,
    z = tank.z;
  for (let i = 0; i < 3; i++) {
    x = clampField(tank.x + vx * t);
    z = clampField(tank.z + vz * t);
    t = wait + Math.hypot(x - e.x, z - e.z) / ENEMY_RULES.projectileSpeed;
  }
  return { x, z };
}

/** The far side of cover `c` from our tank: a spot it hides the crew from us. */
function behind(e: EnemyTarget, tank: Pick<Vehicle, "x" | "z">, c: Box) {
  const ux = c.x - tank.x,
    uz = c.z - tank.z,
    length = Math.hypot(ux, uz);
  if (length < 1) return undefined;
  const dx = ux / length,
    dz = uz / length;
  const edge = Math.min(
    Math.abs(c.width / 2 / (Math.abs(dx) > 1e-6 ? dx : 1e-6)),
    Math.abs(c.depth / 2 / (Math.abs(dz) > 1e-6 ? dz : 1e-6)),
  );
  const reach = edge + Math.hypot(e.width, e.depth) / 2 + 0.8;
  const x = c.x + dx * reach,
    z = c.z + dz * reach;
  if (Math.abs(x) > LIMIT || Math.abs(z) > LIMIT) return undefined;
  return intersection([x, 2.4, z], [tank.x, 2.4, tank.z], c) === undefined
    ? undefined
    : { x, z };
}

/** Nearest hiding place it can drive to within `reach` metres. */
function hidingPlace(
  e: EnemyTarget,
  tank: Pick<Vehicle, "x" | "z">,
  cover: readonly Box[],
  reach: number,
) {
  let best: { x: number; z: number; cover: number; d: number } | undefined;
  cover.forEach((c, i) => {
    const spot = behind(e, tank, c);
    if (!spot) return;
    const d = Math.hypot(spot.x - e.x, spot.z - e.z);
    if (d <= reach && (!best || d < best.d)) best = { ...spot, cover: i, d };
  });
  return best;
}

/** A spot `distance` metres to one side of the line from our tank. */
function sidestep(
  e: EnemyTarget,
  tank: Pick<Vehicle, "x" | "z">,
  cover: readonly Box[],
  distance: number,
) {
  const b = bearing(tank, e);
  const px = Math.cos(b),
    pz = Math.sin(b);
  for (const side of [e.side ?? 1, -(e.side ?? 1)]) {
    const x = clampField(e.x + px * side * distance),
      z = clampField(e.z + pz * side * distance);
    const r = Math.hypot(e.width, e.depth) / 2;
    if (
      !cover.some(
        (c) => intersection([e.x, 1, e.z], [x, 1, z], c, r) !== undefined,
      )
    ) {
      e.side = -side;
      return { x, z };
    }
  }
  return undefined;
}

/**
 * Enemy crews, run by the host. Each crew reads our tank only along its own
 * line of sight (smoke and cover hide us; it then works from where it last
 * saw us). It lays its gun where a moving tank will be when the shell gets
 * there, announces the shot with the warning and keeps tracking through it,
 * so a crew that holds its course is hit and one that brakes or swerves in
 * time is missed. Later waves spread to come at us from several sides.
 * Between shots a crew does not sit still: it reverses behind cover it can
 * reach before it has reloaded and pulls out ready to fire, or shifts its
 * position; with our loaded gun laid on it, or after a hit, it sidesteps.
 */
export function stepEnemies(
  b: EnemyBattle,
  enemies: EnemyTarget[],
  tank: Opponent,
  cover: readonly Box[],
  dt: number,
  now: number,
  smoke: readonly SmokeCloud[],
  terrain?: TerrainHeightGrid,
  deployments?: readonly OccupationEnemy[],
  gun?: OpponentGun,
) {
  if (b.failed || b.won) return;
  while (
    b.shellEvents.length &&
    now - b.shellEvents[0].at >= SHELL_EVENT_RETENTION
  )
    b.shellEvents.shift();
  for (const e of enemies) {
    if (e.hp <= 0) continue;
    const eye = [e.x, (e.y ?? 0) + 2.4, e.z];
    const aimHeight = (goal: Pick<Vehicle, "x" | "z">) =>
      terrainHeightAt(terrain, goal.x, goal.z) + 2.4;
    const hiddenBySmoke = smokeBlocks(
      smoke,
      eye,
      [tank.x, (tank.y ?? 0) + 2.4, tank.z],
      now,
    );
    const blockedTo = (goal: Pick<Vehicle, "x" | "z">) => {
      const sight = [goal.x, aimHeight(goal), goal.z];
      return (
        cover.some((c) => intersection(eye, sight, c) !== undefined) ||
        (terrain !== undefined &&
          terrainSegmentHit(terrain, eye, sight) !== undefined)
      );
    };
    const playerBlocked = blockedTo(tank);
    const post = deployments?.[e.id - FIRST_OCCUPATION_ENEMY_ID];
    const deployment = post?.deployment;
    const playerRange = Math.hypot(tank.x - e.x, tank.z - e.z);
    const fireRange = post?.range ?? ENEMY_RULES.fireRange;
    const visible =
      !hiddenBySmoke &&
      !playerBlocked &&
      (!deployment || playerRange < fireRange);
    // Occupation garrisons hold their post and fight plainly; the evasive tactics
    // belong to the wave crews.
    const tactical = deployments === undefined;
    if (visible) {
      e.lastSeenX = tank.x;
      e.lastSeenZ = tank.z;
      e.lastSeenAt = now;
    }
    const hurt = e.lastHp !== undefined && e.hp < e.lastHp;
    e.lastHp = e.hp;
    const remembered = now - e.lastSeenAt <= LAST_SEEN_SECONDS;
    // Solid-cover flanking retains the encounter's original navigation contract.
    // Smoke instead removes the live player position from ALL aim/path decisions.
    const goal = hiddenBySmoke ? { x: e.lastSeenX, z: e.lastSeenZ } : tank;
    const distance = Math.hypot(goal.x - e.x, goal.z - e.z);
    if (
      deployment &&
      e.phase !== "warning" &&
      (distance >= fireRange || (hiddenBySmoke ? !remembered : playerBlocked))
    ) {
      stepDeployment(e, post!, cover, dt, terrain);
      continue;
    }
    // Lay the gun where a moving tank will be when the shell arrives.
    const aim =
      visible && tactical
        ? lead(
            e,
            tank,
            e.phase === "warning"
              ? Math.max(0, e.fireAt - now)
              : ENEMY_RULES.warning,
          )
        : goal;
    const desired = bearing(e, aim);
    const searching = hiddenBySmoke && !remembered;
    const scan = searching
      ? Math.sin(
          (now - e.lastSeenAt - LAST_SEEN_SECONDS) *
            ENEMY_RULES.searchFrequency,
        ) * ENEMY_RULES.searchAmplitude
      : 0;
    const delta = angle(desired + scan - e.turretYaw);
    // Through the warning the gunner keeps tracking a target he can see.
    const traverse =
      e.phase !== "warning" ? 1 : visible && tactical ? T.warningTrack : 0;
    e.turretYaw +=
      Math.sign(delta) *
      Math.min(Math.abs(delta), dt * ENEMY_RULES.turn[e.kind] * traverse);
    const blocked = hiddenBySmoke ? blockedTo(goal) : playerBlocked;
    if (e.phase !== "warning") {
      // Our loaded gun laid on it, or a hit: sidestep out of the line.
      // The commander needs a moment to notice; a quick gunner gets his shot.
      const laid =
        tactical &&
        visible &&
        !!gun?.loaded &&
        Math.abs(angle(gun.bearing - bearing(tank, e))) < T.threatCone;
      if (!laid) e.aimedSince = undefined;
      else e.aimedSince ??= now;
      const threatened =
        e.aimedSince !== undefined && now - e.aimedSince >= T.notice;
      if (
        (threatened || hurt) &&
        !searching &&
        now >= (e.nextDodge ?? 0) &&
        e.tactic?.kind !== "hide"
      ) {
        const spot = sidestep(e, tank, cover, T.dodge.distance);
        if (spot) {
          e.tactic = { kind: "dodge", ...spot, until: now + T.dodge.seconds };
          e.nextDodge = now + T.dodge.seconds + T.dodge.rest;
        }
      }
      const tactic = e.tactic && now < e.tactic.until ? e.tactic : undefined;
      e.tactic = tactic;
      if (tactic?.kind === "hide" && tactic.cover !== undefined) {
        // The hiding place moves round the cover as our tank moves.
        const c = cover[tactic.cover];
        const spot = c && behind(e, tank, c);
        if (spot) Object.assign(tactic, spot);
        else e.tactic = undefined;
      }
      let destination: { x: number; z: number } | undefined;
      let pace = 1;
      if (e.tactic) {
        destination = e.tactic;
        if (e.tactic.kind === "dodge") pace = T.dodge.pace;
      } else {
        const range = searching
          ? ENEMY_RULES.searchStop
          : ENEMY_RULES.fightingStop;
        const flank = slot(e);
        if (flank !== 0 && !searching) {
          // Work round to this crew's own side of us, then hold at range.
          e.flank ??= bearing(tank, e) + flank * T.flankSpread;
          const engage = T.engage[e.kind];
          const spot = {
            x: clampField(goal.x + Math.sin(e.flank) * engage),
            z: clampField(goal.z - Math.cos(e.flank) * engage),
          };
          const there = Math.hypot(spot.x - e.x, spot.z - e.z) < 1.5;
          if (!there && (distance > range || blocked)) destination = spot;
          // On its spot but walled off from us: close in round the cover.
          else if (blocked) destination = goal;
        } else if (distance > range || blocked) destination = goal;
      }
      destination = leashed(destination, post);
      let moving = false;
      if (destination) {
        const point = nextCoverWaypoint(e, destination, cover);
        const dx = point[0] - e.x,
          dz = point[1] - e.z,
          length = Math.hypot(dx, dz);
        if (length > 0.05) {
          const speed = ENEMY_RULES.speed[e.kind] * pace;
          const step = Math.min(length, speed * dt);
          e.x += (dx / length) * step;
          e.z += (dz / length) * step;
          if (terrain) e.y = terrainHeightAt(terrain, e.x, e.z);
          // Reversing into cover keeps the front armour toward us.
          const heading = Math.atan2(dx, -dz);
          e.yaw =
            e.tactic &&
            e.tactic.kind !== "dodge" &&
            Math.abs(angle(heading - bearing(e, tank))) > Math.PI / 2
              ? heading + Math.PI
              : heading;
          moving = true;
        } else if (e.tactic && e.tactic.kind !== "hide")
          // Arrived; a hiding crew stays put until it is nearly reloaded.
          e.tactic = undefined;
      }
      if (moving && !(e.tactic && now < e.readyAt)) e.phase = "approaching";
      else e.phase = now < e.readyAt ? "reloading" : "aiming";
      if (hiddenBySmoke) e.phase = searching ? "searching" : "blind-fire";
    }
    // Shots from several crews land apart, never all at once.
    const clash = enemies.some(
      (o) =>
        o !== e &&
        o.hp > 0 &&
        o.phase === "warning" &&
        Math.abs(o.fireAt - (now + ENEMY_RULES.warning)) < T.stagger,
    );
    if (
      !blocked &&
      (!hiddenBySmoke || remembered) &&
      distance < fireRange &&
      Math.abs(delta) < ENEMY_RULES.alignment &&
      now >= e.readyAt &&
      e.phase !== "warning" &&
      e.tactic?.kind !== "hide" &&
      !clash
    ) {
      e.phase = "warning";
      e.tactic = undefined;
      e.fireAt = now + ENEMY_RULES.warning;
      if (terrain) {
        // Hull down behind a low wall, only the turret shows over it: the
        // gunner lays on the turret and the round may clip the wall or sail
        // over. Tall cover already hid us; this is the waist-high kind.
        const ground = terrainHeightAt(terrain, goal.x, goal.z);
        const hull = [goal.x, ground + HULL_DOWN.hull, goal.z];
        const hullDown = cover.some(
          (c) => intersection(eye, hull, c) !== undefined,
        );
        const height = hullDown
          ? ground +
            HULL_DOWN.aim +
            hullDownScatter(b.shots, e.id) * HULL_DOWN.spread
          : aimHeight(goal);
        e.fireSlope = (height - eye[1]) / Math.max(1, distance);
      }
    }
    if (e.phase === "warning" && now >= e.fireAt) {
      // Fire down the tracked heading; no gunner is perfect.
      const yaw = tactical
        ? e.turretYaw + Math.sin((b.shots + 1) * 12.9898 + e.id) * T.aimError
        : e.turretYaw;
      const dx = Math.sin(yaw),
        dz = -Math.cos(yaw);
      const y = (e.y ?? 0) + 2.4;
      const vy = (e.fireSlope ?? 0) * ENEMY_RULES.projectileSpeed;
      e.flashUntil = now + FIRING_FEEDBACK.cannon;
      b.projectiles.push({
        id: ++b.shots,
        // Sweep from the firing hull: a muzzle projecting past a nearby wall must not skip it.
        x: e.x,
        y,
        z: e.z,
        vx: dx * ENEMY_RULES.projectileSpeed,
        ...(terrain ? { vy } : {}),
        vz: dz * ENEMY_RULES.projectileSpeed,
        // The three-wave operation gives a coordinated crew time to load, clear
        // jams and traverse the turret, while ignoring incoming fire still loses.
        damage: ENEMY_RULES.damage[e.kind],
        age: 0,
        // A long-range gun's round flies for as long as it takes to reach.
        ...(fireRange > ENEMY_RANGE_COVERED
          ? { lifetime: fireRange / ENEMY_RULES.projectileSpeed + 1 }
          : {}),
      });
      recordShellEvent(b, {
        kind: "muzzle",
        id: b.shots,
        at: now,
        x: e.x,
        z: e.z,
      });
      e.readyAt =
        now +
        ENEMY_RULES.cooldown[e.kind] *
          (1 - (b.wave - 1) * ENEMY_RULES.waveCooldownReduction);
      e.phase = "reloading";
      // Shoot and scoot: back into cover it can reach while reloading, out
      // again just before it is ready; otherwise shift position.
      const reload = e.readyAt - now;
      const hide = tactical
        ? hidingPlace(
            e,
            tank,
            cover,
            ENEMY_RULES.speed[e.kind] * Math.max(0, reload - T.hideMargin),
          )
        : undefined;
      if (hide)
        e.tactic = {
          kind: "hide",
          x: hide.x,
          z: hide.z,
          cover: hide.cover,
          until: e.readyAt - T.leaveCover,
        };
      else if (tactical) {
        const spot = sidestep(e, tank, cover, T.relocate);
        if (spot)
          e.tactic = {
            kind: "relocate",
            ...spot,
            until: Math.min(e.readyAt - 0.5, now + 5),
          };
      }
    }
  }
  b.projectiles = b.projectiles.filter((p) => {
    const from = [p.x, p.y, p.z];
    p.x += p.vx * dt;
    p.y += (p.vy ?? 0) * dt;
    p.z += p.vz * dt;
    p.age += dt;
    const to = [p.x, p.y, p.z];
    let nearest = Infinity,
      hitTank = false;
    for (const c of cover) {
      const hit = intersection(from, to, c);
      if (hit !== undefined && hit < nearest) nearest = hit;
    }
    const hit = intersection(from, to, {
      ...tank,
      width: 3.8,
      depth: 6.1,
      height: 3,
    });
    if (hit !== undefined && hit < nearest) {
      nearest = hit;
      hitTank = true;
    }
    if (nearest <= 1) {
      if (hitTank) {
        tank.hp = Math.max(0, tank.hp - p.damage);
        b.lastHitAt = now;
        b.lastDamage = p.damage;
        recordShellEvent(b, {
          kind: "hull-hit",
          id: p.id,
          at: now,
          heading: Math.atan2(p.vx, -p.vz),
          damage: p.damage,
        });
      } else {
        recordShellEvent(b, {
          kind: "cover",
          id: p.id,
          at: now,
          x: from[0] + (to[0] - from[0]) * nearest,
          z: from[2] + (to[2] - from[2]) * nearest,
        });
      }
      return false;
    }
    return p.age < (p.lifetime ?? ENEMY_RULES.projectileLifetime);
  });
  b.failed = tank.hp <= 0;
}

/** Reinforcements enter as actual combatants. Deadlines use the current battle clock. */
export function createWaveTargets(wave: number, now: number): EnemyTarget[] {
  const positions =
    wave === 2
      ? [
          [0, -13],
          [-3.8, -13],
          [3.8, -13],
        ]
      : [
          [0, -13],
          [-3.8, -13],
          [3.8, -13],
          [4, -29],
        ];
  return positions.map(([x, z], index) => {
    const kind = wave === 3 && index === 3 ? "tiger" : "panzer";
    return createEnemyTarget(
      kind,
      wave * 100 + index,
      x,
      z,
      now + ENEMY_RULES.spawnGrace,
    );
  });
}
