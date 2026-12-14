import { terrainSegmentHit, type TerrainHeightGrid } from "./tank-terrain";
import { cannonWorldPose, hullPoint, type HullPose } from "./tank-world-pose";
import { MG_AIMING, MG_RULES, BOW_MG, FIRING_FEEDBACK } from "./tank-settings";
import {
  nearestHostileHit,
  loaderCanWork,
  createBowGun,
  type WeaponState,
} from "./tank-weapons";

export const MG_FIRE = 64;
/** Driver's held bow-gun trigger. */
export const BOW_FIRE = 128;
/** Driver's held arrow keys, laying the bow gun. */
export const BOW_AIM = { up: 256, down: 512, left: 1024, right: 2048 } as const;
export const BOW_AIM_KEYS =
  BOW_AIM.up | BOW_AIM.down | BOW_AIM.left | BOW_AIM.right;
export { MG_RULES } from "./tank-settings";
/**
 * Keep the roof gun inside its 270° of traverse (MG_AIMING.arc either side
 * of the turret's front). Both bearings are on the hull, radians; the gun
 * comes back in [0, 2π), and `stop` says which stop it is held against:
 * -1 the left, 1 the right, 0 neither. The turret traversing into a stop
 * carries the gun round with it.
 */
export function withinArc(gunYaw: number, turretYaw: number) {
  const off = Math.atan2(
    Math.sin(gunYaw - turretYaw),
    Math.cos(gunYaw - turretYaw),
  );
  const stop = off > MG_AIMING.arc ? 1 : off < -MG_AIMING.arc ? -1 : 0;
  if (!stop) return { yaw: gunYaw, stop };
  const yaw = turretYaw + stop * MG_AIMING.arc;
  return { yaw: ((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2), stop };
}

/** Which stop the roof gun is resting against, if any: -1 left, 1 right, 0 neither. */
export function gunAtStop(gunYaw: number, turretYaw: number) {
  const off = Math.atan2(
    Math.sin(gunYaw - turretYaw),
    Math.cos(gunYaw - turretYaw),
  );
  return Math.abs(off) >= MG_AIMING.arc - 1e-3 ? Math.sign(off) : 0;
}

/** Where the loader's eye is on the roof (loaderEye) and the gun's world bearing and elevation. */
interface Pose {
  x: number;
  y?: number;
  z: number;
  yaw: number;
  pitch: number;
}
interface Cover {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

/** Host-owned held fire. The only damage recipients are hostile targets. */
export function stepMachineGun(
  w: WeaponState,
  pose: Pose,
  held: boolean,
  dt: number,
  now: number,
  cover: readonly Cover[],
  terrain?: TerrainHeightGrid,
) {
  const mg = w.mg;
  const belt = (mg.belt ??= { rounds: MG_RULES.beltCapacity, reloadUntil: 0 });
  const wantsFire = held && w.mode === "machine-gun" && loaderCanWork(w, now);
  mg.tracers = mg.tracers.filter((t) => t.until > now);

  // A committed reload and thermal cooldown both use the shared game clock.
  if (belt.reloadUntil > 0 && now >= belt.reloadUntil) {
    belt.rounds = MG_RULES.beltCapacity;
    belt.reloadUntil = 0;
  } else if (belt.rounds === 0 && belt.reloadUntil === 0 && wantsFire) {
    belt.reloadUntil = now + MG_RULES.reload;
  }
  if (now < mg.coolUntil) {
    mg.heat = Math.min(1, (mg.coolUntil - now) / MG_RULES.cooldown);
    return;
  }
  if (!wantsFire || belt.reloadUntil > 0) {
    mg.heat = Math.max(0, mg.heat - dt * MG_RULES.cooling);
    return;
  }
  mg.heat = Math.min(1, mg.heat + dt / MG_RULES.burst);
  if (now >= mg.nextShot) {
    // Hold the gun's own cadence through uneven frames: the next round is due
    // one interval after this one was, not after the frame that noticed it.
    // A fresh burst starts from the trigger.
    const due = now - mg.nextShot < MG_RULES.interval ? mg.nextShot : now;
    mg.nextShot = due + MG_RULES.interval;
    mg.shots++;
    belt.rounds--;
    if (belt.rounds === 0) belt.reloadUntil = now + MG_RULES.reload;
    mg.flashUntil = now + FIRING_FEEDBACK.machineGun;
    // Traced from the loader's eye, which his sight is centred on.
    const y = pose.y ?? 0;
    const from = [pose.x, y, pose.z];
    // Recoil on the pintle: each round leaves a little off the line, and a
    // long burst shakes the gun wider and walks it upward. Deterministic per
    // round, so every client's gun twitches the way the round really went.
    const spread = 0.0015 + 0.0045 * mg.heat;
    const yaw = pose.yaw + Math.sin(mg.shots * 2.39) * spread;
    const pitch =
      pose.pitch + Math.cos(mg.shots * 1.73) * spread * 0.7 + mg.heat * 0.003;
    const to = [
      pose.x + Math.sin(yaw) * Math.cos(pitch) * MG_RULES.range,
      y + Math.sin(pitch) * MG_RULES.range,
      pose.z - Math.cos(yaw) * Math.cos(pitch) * MG_RULES.range,
    ];
    const { fraction: nearest, target } = nearestHostileHit(
      from,
      to,
      cover,
      w.targets,
      terrainSegmentHit(terrain, from, to) ?? 1,
    );
    if (target) target.hp = Math.max(0, target.hp - MG_RULES.damage);
    mg.tracers.push({
      id: mg.shots,
      x: from[0],
      y: from[1],
      z: from[2],
      endX: from[0] + (to[0] - from[0]) * nearest,
      endY: from[1] + (to[1] - from[1]) * nearest,
      endZ: from[2] + (to[2] - from[2]) * nearest,
      until: now + 0.08,
      hit: !!target,
    });
  }
  if (mg.heat >= 1 - 1e-8) {
    mg.heat = 1;
    mg.coolUntil = now + MG_RULES.cooldown;
  }
}

/**
 * Host-owned bow gun, laid by the driver's arrow keys (`aim`, BOW_AIM bits)
 * within the ball mount's swing; nearly harmless to armour.
 */
export function stepBowGun(
  w: WeaponState,
  tank: HullPose,
  held: boolean,
  dt: number,
  now: number,
  cover: readonly Cover[],
  terrain?: TerrainHeightGrid,
  aim = 0,
) {
  const bow = (w.bow ??= createBowGun());
  bow.tracers = bow.tracers.filter((t) => t.until > now);
  const sweep = (more: number, less: number) =>
    Number(Boolean(aim & more)) - Number(Boolean(aim & less));
  const clamp = (v: number, limit: number) =>
    Math.max(-limit, Math.min(limit, v));
  bow.yaw = clamp(
    (bow.yaw ?? 0) + sweep(BOW_AIM.right, BOW_AIM.left) * dt * BOW_MG.yawSpeed,
    BOW_MG.traverse,
  );
  bow.pitch = clamp(
    (bow.pitch ?? 0) + sweep(BOW_AIM.up, BOW_AIM.down) * dt * BOW_MG.pitchSpeed,
    BOW_MG.elevation,
  );
  if (now < bow.coolUntil) {
    bow.heat = Math.min(1, (bow.coolUntil - now) / BOW_MG.cooldown);
    return;
  }
  if (!held) {
    bow.heat = Math.max(0, bow.heat - dt * BOW_MG.cooling);
    return;
  }
  bow.heat = Math.min(1, bow.heat + dt / BOW_MG.burst);
  if (now >= bow.nextShot) {
    bow.nextShot = now + BOW_MG.interval;
    bow.shots++;
    bow.flashUntil = now + FIRING_FEEDBACK.machineGun;
    const { right, forward, height } = BOW_MG.mount;
    const mount = hullPoint(tank, right, height, forward);
    const from = [mount.x, mount.y, mount.z];
    // Laid in the hull's frame, so it rides the hull up and down slopes, with
    // a little ball-mount wander so a burst walks rather than threads a needle.
    const laid = cannonWorldPose(tank, {
      yaw: bow.yaw + Math.sin(bow.shots * 2.39) * 0.012,
      pitch: bow.pitch + Math.cos(bow.shots * 1.73) * 0.008,
    });
    const { yaw, pitch } = laid;
    const to = [
      from[0] + Math.sin(yaw) * Math.cos(pitch) * BOW_MG.range,
      from[1] + Math.sin(pitch) * BOW_MG.range,
      from[2] - Math.cos(yaw) * Math.cos(pitch) * BOW_MG.range,
    ];
    const { fraction, target } = nearestHostileHit(
      from,
      to,
      cover,
      w.targets,
      terrainSegmentHit(terrain, from, to) ?? 1,
    );
    if (target) target.hp = Math.max(0, target.hp - BOW_MG.damage);
    bow.tracers.push({
      id: bow.shots,
      x: from[0],
      y: from[1],
      z: from[2],
      endX: from[0] + (to[0] - from[0]) * fraction,
      endY: from[1] + (to[1] - from[1]) * fraction,
      endZ: from[2] + (to[2] - from[2]) * fraction,
      until: now + 0.09,
      hit: !!target,
    });
  }
  if (bow.heat >= 1 - 1e-8) {
    bow.heat = 1;
    bow.coolUntil = now + BOW_MG.cooldown;
  }
}
