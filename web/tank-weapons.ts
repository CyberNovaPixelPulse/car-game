import type { DamageMark, Structure } from "./tank-structures";
import {
  terrainHeightAt,
  terrainSegmentHit,
  type TerrainHeightGrid,
} from "./tank-terrain";
import { cannonPivot, type CannonPose } from "./tank-world-pose";
import {
  JAM_RULES,
  WEAPON_TIMING,
  SHELL_DAMAGE,
  BALLISTICS,
  ENEMY_RULES,
  FIRING_FEEDBACK,
  MG_RULES,
  BOW_MG,
} from "./tank-settings";
export { SHELL_DAMAGE } from "./tank-settings";
import { SMOKE_RADIUS, SMOKE_SECONDS, type SmokeCloud } from "./tank-smoke";
export const LOAD = 16;
export const FIRE = 4;
export const SELECT_HE = 5;
export const SELECT_AP = 6;
export const SELECT_SMOKE = 7;
export type ShellType = "he" | "ap" | "smoke";
export const SHELL_LABELS = {
  he: "高爆彈",
  ap: "穿甲彈",
  smoke: "煙霧彈",
} as const;
export const STOP_JAM = 9;
export const MODE = 8;
export { JAM_RULES } from "./tank-settings";
export const CROUCH = 32;
/** Fixed gameplay rule: ejected cases disable only the loader for five seconds. */
export const LOADER_STUN_SECONDS = 5;
export { WEAPON_TIMING } from "./tank-settings";
export interface ShellFlight {
  shell: ShellType;
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
}
export interface EnemyTarget {
  id: number;
  x: number;
  y?: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  hp: number;
  maxHp: number;
  kind: "panzer" | "tiger";
  yaw: number;
  turretYaw: number;
  phase:
    | "approaching"
    | "aiming"
    | "warning"
    | "reloading"
    | "blind-fire"
    | "searching"
    | "guarding"
    | "patrolling";
  patrolWaypoint?: number;
  fireSlope?: number;
  lastSeenX: number;
  lastSeenZ: number;
  lastSeenAt: number;
  readyAt: number;
  fireAt: number;
  flashUntil: number;
  /** Host-side tactics memory (web/tank-enemies.ts); absent in older snapshots. */
  lastHp?: number;
  /** World bearing, from our tank, of the flank this crew works round to. */
  flank?: number;
  /** Which way it last sidestepped (+1 or -1); it alternates. */
  side?: number;
  /** Earliest time it will dodge our gun again. */
  nextDodge?: number;
  /** Since when our loaded gun has been laid on it. */
  aimedSince?: number;
  /** A move in progress: dodging our gun, hiding behind cover or relocating. */
  tactic?: EnemyTactic;
}
export interface EnemyTactic {
  kind: "dodge" | "hide" | "relocate";
  x: number;
  z: number;
  until: number;
  /** Index of the cover it hides behind; the spot follows our tank. */
  cover?: number;
}
const finiteOrAbsent = (...values: unknown[]) =>
  values.every((v) => v === undefined || Number.isFinite(v));
function validTactics(t: EnemyTarget) {
  return (
    finiteOrAbsent(t.lastHp, t.flank, t.side, t.nextDodge, t.aimedSince) &&
    (t.tactic === undefined ||
      (["dodge", "hide", "relocate"].includes(t.tactic.kind) &&
        [t.tactic.x, t.tactic.z, t.tactic.until].every(Number.isFinite) &&
        finiteOrAbsent(t.tactic.cover)))
  );
}
export const SHELL_IMPACT_SECONDS = 0.6;

export interface BowGun {
  heat: number;
  coolUntil: number;
  nextShot: number;
  flashUntil: number;
  shots: number;
  /**
   * Where the driver has laid it, radians from straight ahead in the hull's
   * own frame (right and up positive). Optional for snapshots that predate it.
   */
  yaw?: number;
  pitch?: number;
  tracers: {
    id: number;
    x: number;
    y: number;
    z: number;
    endX: number;
    endY: number;
    endZ: number;
    until: number;
    /** The burst struck a hostile tank (a harmless ricochet). */
    hit: boolean;
  }[];
}
export function createBowGun(): BowGun {
  return {
    heat: 0,
    coolUntil: 0,
    nextShot: 0,
    flashUntil: 0,
    shots: 0,
    yaw: 0,
    pitch: 0,
    tracers: [],
  };
}
export function validBowGun(b: BowGun) {
  const within = (v: number | undefined, limit: number) =>
    v === undefined || (Number.isFinite(v) && Math.abs(v) <= limit + 1e-9);
  return (
    !!b &&
    [b.heat, b.coolUntil, b.nextShot, b.flashUntil, b.shots].every(
      Number.isFinite,
    ) &&
    b.heat >= 0 &&
    b.heat <= 1 &&
    within(b.yaw, BOW_MG.traverse) &&
    within(b.pitch, BOW_MG.elevation) &&
    Array.isArray(b.tracers) &&
    b.tracers.every(
      (t) =>
        [t.id, t.x, t.y, t.z, t.endX, t.endY, t.endZ, t.until].every(
          Number.isFinite,
        ) && typeof t.hit === "boolean",
    )
  );
}
export interface WeaponState {
  mode: "loading" | "machine-gun" | "repair";
  mg: {
    yaw: number;
    pitch: number;
    heat: number;
    coolUntil: number;
    nextShot: number;
    flashUntil: number;
    shots: number;
    /** Absent on snapshots sent before the roof gun supported belts. */
    belt?: { rounds: number; reloadUntil: number };
    tracers: {
      id: number;
      x: number;
      y: number;
      z: number;
      endX: number;
      endY: number;
      endZ: number;
      until: number;
      /** The round struck a hostile tank. Optional for older snapshots. */
      hit?: boolean;
    }[];
  };
  /** Driver's bow gun. Optional for snapshots that predate it. */
  bow?: BowGun;
  selectedShell: ShellType;
  chamberShell: ShellType | null;
  chamber: "empty" | "loading" | "loaded" | "ejecting";
  crouching: boolean;
  stunnedUntil: number;
  loadProgress: number;
  ejectAt: number;
  shotsFired: number;
  lastShotPose?: CannonPose;
  flashUntil: number;
  randomState: number;
  jamChecked: boolean;
  jamPending: boolean;
  jam: {
    active: boolean;
    needle: number;
    direction: number;
    zone: number;
    retryAt: number;
    result: "trying" | "failed" | "cleared";
  };
  smoke: SmokeCloud[];
  projectiles: ShellFlight[];
  targets: EnemyTarget[];
  structures: DamageMark[];
  impacts: {
    id: number;
    x: number;
    y: number;
    z: number;
    shell: ShellType;
    until: number;
  }[];
}
interface Cover {
  structure?: Structure;
  x: number;
  y?: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}
/** Shared first-wave/reinforcement shape; callers own spawn positions and grace deadlines. */
export function createEnemyTarget(
  kind: EnemyTarget["kind"],
  id: number,
  x: number,
  z: number,
  readyAt: number,
): EnemyTarget {
  return {
    id,
    x,
    z,
    kind,
    width: kind === "tiger" ? 3.7 : 3.2,
    height: kind === "tiger" ? 3.2 : 3,
    depth: kind === "tiger" ? 6 : 5.5,
    hp: ENEMY_RULES.hp[kind],
    maxHp: ENEMY_RULES.hp[kind],
    yaw: Math.PI,
    turretYaw: Math.PI,
    phase: "approaching",
    lastSeenX: 0,
    lastSeenZ: 0,
    lastSeenAt: -100,
    readyAt,
    fireAt: 0,
    flashUntil: 0,
  };
}

/** Strict nearest segment hit. Cover wins ties; callers retain ground/range limits and damage. */
export function nearestHostileHit(
  from: number[],
  to: number[],
  cover: readonly Cover[],
  targets: readonly EnemyTarget[],
  initialFraction: number,
) {
  let fraction = initialFraction;
  let target: EnemyTarget | undefined;
  for (const candidate of [...cover, ...targets.filter((t) => t.hp > 0)]) {
    const base = candidate.y ?? 0;
    const hit = boxHit(
      from,
      to,
      [
        candidate.x - candidate.width / 2,
        base,
        candidate.z - candidate.depth / 2,
      ],
      [
        candidate.x + candidate.width / 2,
        base + candidate.height,
        candidate.z + candidate.depth / 2,
      ],
    );
    if (hit !== undefined && hit < fraction) {
      fraction = hit;
      target = "hp" in candidate ? (candidate as EnemyTarget) : undefined;
    }
  }
  return { fraction, target };
}

export function createWeaponState(seed = 1): WeaponState {
  return {
    mode: "loading",
    mg: {
      yaw: 0,
      pitch: -0.04,
      heat: 0,
      coolUntil: 0,
      nextShot: 0,
      flashUntil: 0,
      shots: 0,
      belt: { rounds: MG_RULES.beltCapacity, reloadUntil: 0 },
      tracers: [],
    },
    bow: createBowGun(),
    selectedShell: "he",
    chamberShell: null,
    chamber: "empty",
    crouching: false,
    stunnedUntil: 0,
    loadProgress: 0,
    ejectAt: 0,
    shotsFired: 0,
    flashUntil: 0,
    randomState: seed >>> 0,
    jamChecked: false,
    jamPending: false,
    jam: {
      active: false,
      needle: 0,
      direction: 1,
      zone: 0,
      retryAt: 0,
      result: "trying",
    },
    smoke: [],
    projectiles: [],
    impacts: [],
    structures: [],
    targets: [
      createEnemyTarget("panzer", 1, 0, -13, ENEMY_RULES.spawnGrace),
      createEnemyTarget("tiger", 2, 4, -29, ENEMY_RULES.initialTigerGrace),
    ],
  };
}
export function lastCannonFiredAt(w: WeaponState) {
  return w.shotsFired ? w.flashUntil - FIRING_FEEDBACK.cannon : -Infinity;
}

export function fireWeapon(
  w: WeaponState,
  pose: Omit<CannonPose, "hullYaw"> & { hullYaw?: number },
  now: number,
) {
  if (w.chamber !== "loaded") return;
  const dx = Math.sin(pose.yaw) * Math.cos(pose.pitch);
  const dy = Math.sin(pose.pitch);
  const dz = -Math.cos(pose.yaw) * Math.cos(pose.pitch);
  w.shotsFired++;
  const {
    x,
    z,
    yaw,
    pitch,
    hullYaw = yaw,
    hullPitch,
    hullRoll,
    turretYaw,
    turretPitch,
  } = pose;
  w.lastShotPose = { x, z, yaw, pitch, hullYaw, y: pose.y };
  if (hullPitch !== undefined)
    Object.assign(w.lastShotPose, { hullPitch, turretYaw, turretPitch });
  if (hullRoll !== undefined) w.lastShotPose.hullRoll = hullRoll;
  const pivot = cannonPivot({
    x,
    y: pose.y,
    z,
    yaw: hullYaw,
    pitch: hullPitch,
    roll: hullRoll,
  });
  w.flashUntil = now + FIRING_FEEDBACK.cannon;
  const speed = BALLISTICS.speed[w.chamberShell!];
  w.projectiles.push({
    shell: w.chamberShell!,
    id: w.shotsFired,
    x: pivot.x + dx * 4.8,
    y: pivot.y + dy * 4.8,
    z: pivot.z + dz * 4.8,
    vx: dx * speed,
    vy: dy * speed,
    vz: dz * speed,
    age: 0,
  });
  w.chamberShell = null;
  w.jamChecked = false;
  w.jamPending = false;
  w.chamber = "ejecting";
  w.ejectAt = now + WEAPON_TIMING.eject;
  w.loadProgress = 0;
}
function random(w: WeaponState) {
  w.randomState = (Math.imul(w.randomState, 1664525) + 1013904223) >>> 0;
  return w.randomState / 4294967296;
}
export function stopJam(w: WeaponState, now: number) {
  const j = w.jam;
  if (
    w.mode !== "loading" ||
    !loaderCanWork(w, now) ||
    !j.active ||
    j.result !== "trying"
  )
    return;
  if (j.needle >= j.zone && j.needle <= j.zone + JAM_RULES.width) {
    j.active = false;
    j.result = "cleared";
  } else {
    j.result = "failed";
    j.retryAt = now + JAM_RULES.retry;
  }
}
export function loaderCanWork(w: WeaponState, now: number) {
  return !w.crouching && now >= w.stunnedUntil;
}

/** Segment versus a box: catches a fast shell between two simulation frames. */
export function boxHit(
  from: number[],
  to: number[],
  low: number[],
  high: number[],
) {
  let enter = 0,
    leave = 1;
  for (let axis = 0; axis < 3; axis++) {
    const d = to[axis] - from[axis];
    if (Math.abs(d) < 1e-8) {
      if (from[axis] < low[axis] || from[axis] > high[axis]) return undefined;
    } else {
      const a = (low[axis] - from[axis]) / d;
      const b = (high[axis] - from[axis]) / d;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
      if (enter > leave) return undefined;
    }
  }
  return enter;
}
export function stepWeapon(
  w: WeaponState,
  loading: boolean,
  dt: number,
  now: number,
  cover: readonly Cover[],
  terrain?: TerrainHeightGrid,
) {
  if (w.chamber === "ejecting" && now >= w.ejectAt) {
    w.chamber = "empty";
    if (!w.crouching) w.stunnedUntil = w.ejectAt + LOADER_STUN_SECONDS;
  }
  const j = w.jam;
  if (j.active && w.mode === "loading" && loaderCanWork(w, now)) {
    if (j.result === "failed" && now >= j.retryAt) j.result = "trying";
    if (j.result === "trying") {
      j.needle += j.direction * dt * JAM_RULES.speed;
      if (j.needle > 1) {
        j.needle = 2 - j.needle;
        j.direction = -1;
      }
      if (j.needle < 0) {
        j.needle = -j.needle;
        j.direction = 1;
      }
    }
  }
  if (
    loading &&
    w.mode === "loading" &&
    loaderCanWork(w, now) &&
    !j.active &&
    (w.chamber === "empty" || w.chamber === "loading")
  ) {
    if (w.chamber === "empty") w.chamberShell = w.selectedShell;
    if (!w.jamChecked) {
      w.jamChecked = true;
      w.jamPending = random(w) < JAM_RULES.chance;
      j.result = "trying";
    }
    w.chamber = "loading";
    w.loadProgress = Math.min(1, w.loadProgress + dt / WEAPON_TIMING.load);
    if (w.jamPending && w.loadProgress >= JAM_RULES.progress) {
      w.loadProgress = JAM_RULES.progress;
      w.jamPending = false;
      j.active = true;
      j.needle = 0;
      j.direction = 1;
      j.zone = JAM_RULES.zoneStart + random(w) * JAM_RULES.zoneSpan;
      j.result = "trying";
    }
    if (w.loadProgress >= 1) w.chamber = "loaded";
  }
  w.smoke = w.smoke.filter((cloud) => now < cloud.until);
  w.impacts = w.impacts.filter((impact) => now < impact.until);
  let solid = cover;
  w.projectiles = w.projectiles.filter((p) => {
    const from = [p.x, p.y, p.z];
    p.x += p.vx * dt;
    p.y += p.vy * dt - 0.5 * BALLISTICS.gravity * dt * dt;
    p.z += p.vz * dt;
    p.vy -= BALLISTICS.gravity * dt;
    p.age += dt;
    const to = [p.x, p.y, p.z];
    const groundFraction = terrainSegmentHit(terrain, from, to) ?? Infinity;
    const { fraction: nearest, target } = nearestHostileHit(
      from,
      to,
      solid,
      w.targets,
      groundFraction,
    );
    if (nearest <= 1) {
      const point = from.map((v, axis) => v + (to[axis] - v) * nearest);
      const damage = SHELL_DAMAGE[p.shell];
      // Start just outside the impact surface so a wall shields its far
      // side without swallowing the entire blast on its exposed side.
      const origin = point.map((v, i) => v + (from[i] - v) * 0.0001);
      origin[1] = Math.max(
        origin[1],
        terrainHeightAt(terrain, origin[0], origin[2]) + 0.03,
      );
      const splash = (box: Cover) => {
        if (!damage.radius) return 0;
        const base = box.y ?? 0;
        const nearestPoint = [box.x, base + box.height / 2, box.z].map(
          (v, i) => {
            const half = [box.width, box.height, box.depth][i] / 2;
            return Math.max(v - half, Math.min(v + half, point[i]));
          },
        );
        const distance = Math.hypot(
          ...nearestPoint.map((v, i) => v - point[i]),
        );
        if (distance >= damage.radius) return 0;
        if (distance < 1e-6) return damage.splash;
        // A ground burst can meet the foot of a wall at terrain height.
        // Trace just above the ground, retaining the actual distance for falloff.
        if (terrain) {
          nearestPoint[1] = Math.max(
            nearestPoint[1],
            terrainHeightAt(terrain, nearestPoint[0], nearestPoint[2]) + 0.03,
          );
          if (terrainSegmentHit(terrain, origin, nearestPoint) !== undefined)
            return 0;
        }
        if (
          solid.some(
            (c) =>
              c !== box &&
              boxHit(
                origin,
                nearestPoint,
                [c.x - c.width / 2, c.y ?? 0, c.z - c.depth / 2],
                [c.x + c.width / 2, (c.y ?? 0) + c.height, c.z + c.depth / 2],
              ) !== undefined,
          )
        )
          return 0;
        return Math.round(damage.splash * (1 - distance / damage.radius));
      };
      for (const t of w.targets) {
        t.hp = Math.max(0, t.hp - (t === target ? damage.direct : splash(t)));
      }
      if (p.shell === "he") {
        for (const box of solid) {
          const spec = box.structure;
          if (!spec) continue;
          const amount = splash(box);
          if (!amount) continue;
          const previous = w.structures.find((m) => m.id === spec.id);
          const total = Math.min(
            spec.durability,
            (previous?.damage ?? 0) + amount,
          );
          const mark = {
            id: spec.id,
            damage: total,
            at: now,
            x: point[0],
            y: point[1],
            z: point[2],
            collapsed: total === spec.durability,
          };
          if (previous) Object.assign(previous, mark);
          else w.structures.push(mark);
        }
        solid = solid.filter(
          (c) =>
            !c.structure ||
            !w.structures.some((m) => m.collapsed && m.id === c.structure!.id),
        );
      }
      if (p.shell === "smoke")
        w.smoke.push({
          id: p.id,
          x: point[0],
          y: terrainHeightAt(terrain, point[0], point[2]) + 2.5,
          z: point[2],
          radius: SMOKE_RADIUS,
          until: now + SMOKE_SECONDS,
        });
      w.impacts.push({
        shell: p.shell,
        id: p.id,
        x: point[0],
        y: point[1],
        z: point[2],
        until: now + SHELL_IMPACT_SECONDS,
      });
      return false;
    }
    return p.age < BALLISTICS.lifetime;
  });
}
export function validWeapon(w: WeaponState | undefined): w is WeaponState {
  return (
    !!w &&
    ["loading", "machine-gun", "repair"].includes(w.mode) &&
    (w.bow === undefined || validBowGun(w.bow)) &&
    !!w.mg &&
    [
      w.mg.yaw,
      w.mg.pitch,
      w.mg.heat,
      w.mg.coolUntil,
      w.mg.nextShot,
      w.mg.shots,
    ].every(Number.isFinite) &&
    w.mg.heat >= 0 &&
    w.mg.heat <= 1 &&
    (w.mg.belt === undefined ||
      (!!w.mg.belt &&
        Number.isInteger(w.mg.belt.rounds) &&
        w.mg.belt.rounds >= 0 &&
        w.mg.belt.rounds <= MG_RULES.beltCapacity &&
        Number.isFinite(w.mg.belt.reloadUntil) &&
        w.mg.belt.reloadUntil >= 0 &&
        (w.mg.belt.reloadUntil === 0 || w.mg.belt.rounds === 0))) &&
    Array.isArray(w.mg.tracers) &&
    w.mg.tracers.every(
      (t) =>
        [t.id, t.x, t.y, t.z, t.endX, t.endY, t.endZ, t.until].every(
          Number.isFinite,
        ) &&
        (t.hit === undefined || typeof t.hit === "boolean"),
    ) &&
    ["he", "ap", "smoke"].includes(w.selectedShell) &&
    (w.chamberShell === null ||
      ["he", "ap", "smoke"].includes(w.chamberShell)) &&
    (w.lastShotPose === undefined ||
      (!!w.lastShotPose &&
        (w.lastShotPose.y === undefined || Number.isFinite(w.lastShotPose.y)) &&
        (w.lastShotPose.hullPitch === undefined ||
          (Number.isFinite(w.lastShotPose.hullPitch) &&
            Number.isFinite(w.lastShotPose.turretYaw) &&
            Number.isFinite(w.lastShotPose.turretPitch))) &&
        (w.lastShotPose.hullRoll === undefined ||
          Number.isFinite(w.lastShotPose.hullRoll)) &&
        [
          w.lastShotPose.x,
          w.lastShotPose.z,
          w.lastShotPose.yaw,
          w.lastShotPose.hullYaw,
          w.lastShotPose.pitch,
        ].every(Number.isFinite))) &&
    typeof w.crouching === "boolean" &&
    ["empty", "loading", "loaded", "ejecting"].includes(w.chamber) &&
    [w.loadProgress, w.ejectAt, w.shotsFired, w.stunnedUntil].every(
      Number.isFinite,
    ) &&
    Number.isInteger(w.randomState) &&
    w.randomState >= 0 &&
    w.randomState <= 0xffffffff &&
    typeof w.jamChecked === "boolean" &&
    typeof w.jamPending === "boolean" &&
    !!w.jam &&
    typeof w.jam.active === "boolean" &&
    [w.jam.needle, w.jam.direction, w.jam.zone, w.jam.retryAt].every(
      Number.isFinite,
    ) &&
    ["trying", "failed", "cleared"].includes(w.jam.result) &&
    Array.isArray(w.smoke) &&
    w.smoke.every(
      (c) =>
        [c.id, c.x, c.y, c.z, c.radius, c.until].every(Number.isFinite) &&
        c.radius > 0,
    ) &&
    Array.isArray(w.projectiles) &&
    w.projectiles.every(
      (p) =>
        ["he", "ap", "smoke"].includes(p.shell) &&
        [p.id, p.x, p.y, p.z, p.vx, p.vy, p.vz, p.age].every(Number.isFinite),
    ) &&
    Array.isArray(w.targets) &&
    w.targets.every(
      (t) =>
        (t.y === undefined || Number.isFinite(t.y)) &&
        (t.fireSlope === undefined || Number.isFinite(t.fireSlope)) &&
        (t.patrolWaypoint === undefined ||
          (Number.isInteger(t.patrolWaypoint) && t.patrolWaypoint >= 0)) &&
        [
          t.id,
          t.x,
          t.z,
          t.width,
          t.height,
          t.depth,
          t.hp,
          t.maxHp,
          t.yaw,
          t.turretYaw,
          t.lastSeenX,
          t.lastSeenZ,
          t.lastSeenAt,
          t.readyAt,
          t.fireAt,
        ].every(Number.isFinite) &&
        ["panzer", "tiger"].includes(t.kind) &&
        validTactics(t) &&
        [
          "approaching",
          "aiming",
          "warning",
          "reloading",
          "blind-fire",
          "searching",
          "guarding",
          "patrolling",
        ].includes(t.phase),
    ) &&
    Array.isArray(w.impacts) &&
    w.impacts.every(
      (i) =>
        ["he", "ap", "smoke"].includes(i.shell) &&
        [i.id, i.x, i.y, i.z, i.until].every(Number.isFinite),
    )
  );
}
