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
  const tiltedForward =
    Math.cos(pitch) * forward - Math.sin(pitch) * rolledUp;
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
