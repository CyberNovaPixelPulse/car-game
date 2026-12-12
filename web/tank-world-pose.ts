export interface HullPose {
  x: number;
  y?: number;
  z: number;
  yaw: number;
  /** Forward track climbs when pitch is positive. Absent on the flat field. */
  pitch?: number;
  /** Right track stands higher when roll is positive. Absent on the flat field. */
  roll?: number;
}

export interface TurretAim {
  yaw: number;
  pitch: number;
}

export interface CannonPose extends TurretAim {
  x: number;
  y?: number;
  z: number;
  hullYaw: number;
  hullPitch?: number;
  hullRoll?: number;
  turretYaw?: number;
  turretPitch?: number;
}

/**
 * Transform a fixture from hull-local right/up/forward to the battlefield:
 * roll about the hull's length, then pitch about its width, then yaw. The
 * same order as the rendered model's "YXZ" rotation.
 */
export function hullPoint(
  hull: HullPose,
  right: number,
  up: number,
  forward: number,
) {
  const pitch = hull.pitch ?? 0;
  const roll = hull.roll ?? 0;
  const rolledRight = Math.cos(roll) * right - Math.sin(roll) * up;
  const rolledUp = Math.sin(roll) * right + Math.cos(roll) * up;
  const hullForward = Math.cos(pitch) * forward - Math.sin(pitch) * rolledUp;
  return {
    x:
      hull.x +
      Math.cos(hull.yaw) * rolledRight +
      Math.sin(hull.yaw) * hullForward,
    y: (hull.y ?? 0) + Math.cos(pitch) * rolledUp + Math.sin(pitch) * forward,
    z:
      hull.z +
      Math.sin(hull.yaw) * rolledRight -
      Math.cos(hull.yaw) * hullForward,
  };
}

/** A hull-local direction (right/up/forward) as a battlefield yaw and pitch. */
export function hullDirection(
  hull: HullPose,
  right: number,
  up: number,
  forward: number,
) {
  const pitch = hull.pitch ?? 0;
  const roll = hull.roll ?? 0;
  const rolledRight = Math.cos(roll) * right - Math.sin(roll) * up;
  const rolledUp = Math.sin(roll) * right + Math.cos(roll) * up;
  const tiltedForward = Math.cos(pitch) * forward - Math.sin(pitch) * rolledUp;
  const tiltedUp = Math.cos(pitch) * rolledUp + Math.sin(pitch) * forward;
  return {
    yaw: hull.yaw + Math.atan2(rolledRight, tiltedForward),
    pitch: Math.atan2(tiltedUp, Math.hypot(rolledRight, tiltedForward)),
  };
}

export const CANNON_PIVOT_HEIGHT = 2.48;

export function cannonPivot(hull: HullPose) {
  return hullPoint(hull, 0, CANNON_PIVOT_HEIGHT, 0);
}

/** Compose the actual hull and turret axes. A traversed gun follows the same
 * tilted turret ring, so a sideways gun takes the hull's roll as its
 * elevation rather than the whole hull pitch. */
export function cannonWorldPose(hull: HullPose, aim: TurretAim): CannonPose {
  const pose: CannonPose = {
    x: hull.x,
    y: hull.y,
    z: hull.z,
    hullYaw: hull.yaw,
    yaw: hull.yaw + aim.yaw,
    pitch: aim.pitch,
  };
  if (hull.pitch === undefined && hull.roll === undefined) return pose;
  pose.hullPitch = hull.pitch ?? 0;
  if (hull.roll !== undefined) pose.hullRoll = hull.roll;
  pose.turretYaw = aim.yaw;
  pose.turretPitch = aim.pitch;
  if (!hull.pitch && !hull.roll) return pose;

  const world = hullDirection(
    hull,
    Math.sin(aim.yaw) * Math.cos(aim.pitch),
    Math.sin(aim.pitch),
    Math.cos(aim.yaw) * Math.cos(aim.pitch),
  );
  pose.yaw = world.yaw;
  pose.pitch = world.pitch;
  return pose;
}

/**
 * The gunner watches the fight the way the commander does, standing up in
 * the split hatch on the right rear of the turret roof, head and chest out
 * (tools/blender/sherman.py: hatch centre 0.32 m right of and 0.32 m behind
 * the ring centre on the 2.68 m roof; tools/blender/crew_commander.py is
 * him as the loader sees him). He stands on its inboard side, so the
 * gunner's periscope ahead of the hatch sits low and to the right, past the
 * front half of the hatch thrown open. The hatch turns with the turret and
 * tilts with the hull; the view is laid so it crosses the gun's bore line
 * `zero` metres out, and the sight is drawn where the bore line actually
 * strikes.
 */
export const COMMANDER_HATCH = {
  right: 0.24,
  back: 0.3,
  /** Eye height over the hull's ground point: standing in the hatch. */
  height: 3.2,
  zero: 25,
} as const;

/**
 * The loader up on the roof working the .50 (tools/blender/sherman.py,
 * ROOF_M2): its pintle stands on the turret's left rear, the loader's side,
 * clear of the gunner riding in the commander's hatch. He stands behind the
 * gun wherever he swings it, his eye where the first-person gun puts it:
 * the pintle is `sight` from his eye in his view (right, up, forward; the
 * mount's rest and PINTLE in web/tank-m2-mount.ts), so the gun he sees sits
 * on the pintle on the roof. Over the engine deck when he fires ahead, on
 * the roof or beside the turret otherwise. Turret-frame metres; `height` is
 * the cradle's pivot over the ground. The host traces his rounds from his eye.
 */
export const LOADER_ROOF = {
  right: -0.38,
  forward: -0.72,
  height: 2.97,
  sight: { right: 0.25, up: -0.47, forward: 0.91 },
  /** He keeps this far from the gunner's eye, across the roof. */
  clear: 0.55,
} as const;

/**
 * The loader's eye on the roof, for the turret's yaw on the hull, the gun's
 * yaw on the hull and its elevation (over the horizon).
 */
export function loaderEye(
  tank: HullPose,
  turretYaw: number,
  gunYaw: number,
  gunPitch = 0,
) {
  const { right, forward, height, sight } = LOADER_ROOF;
  const c = Math.cos(turretYaw),
    s = Math.sin(turretYaw);
  // The pintle, turned with the turret onto the hull and the ground...
  const pintle = hullPoint(
    tank,
    right * c + forward * s,
    height,
    -right * s + forward * c,
  );
  // ...and his eye back from it along his view of the gun.
  const yaw = tank.yaw + gunYaw;
  const sy = Math.sin(yaw),
    cy = Math.cos(yaw),
    sp = Math.sin(gunPitch),
    cp = Math.cos(gunPitch);
  const ahead = [sy * cp, sp, -cy * cp],
    across = [cy, 0, sy],
    above = [-sy * sp, cp, cy * sp];
  const offset = (k: number) =>
    sight.right * across[k] + sight.up * above[k] + sight.forward * ahead[k];
  const eye = {
    x: pintle.x - offset(0),
    y: pintle.y - offset(1),
    z: pintle.z - offset(2),
  };
  // Swung round to the rear left, the gun would put him where the gunner
  // stands in his hatch: he steps round him instead, keeping clear.
  const hatch = COMMANDER_HATCH;
  const gunner = hullPoint(
    tank,
    hatch.right * c - hatch.back * s,
    hatch.height,
    -hatch.right * s - hatch.back * c,
  );
  const dx = eye.x - gunner.x,
    dz = eye.z - gunner.z,
    apart = Math.hypot(dx, dz);
  if (apart < LOADER_ROOF.clear) {
    // Away from the gunner, or out to the turret's left if right on him.
    const ux = apart > 1e-6 ? dx / apart : -Math.cos(tank.yaw + turretYaw),
      uz = apart > 1e-6 ? dz / apart : -Math.sin(tank.yaw + turretYaw);
    eye.x = gunner.x + ux * LOADER_ROOF.clear;
    eye.z = gunner.z + uz * LOADER_ROOF.clear;
  }
  return eye;
}
