import { hullPoint, type HullPose } from "./tank-world-pose";

/** The driver's fixed eye and the actual clear opening, shared by art and scouting.
 * Angles are radians; right/forward are metres in hull-local coordinates.
 */
export const DRIVER_VIEW = {
  // The seat sits 0.25 m further back than the old eye; the vision block
  // stays where it is on the hull, so the opening is further away.
  eye: { right: -0.6, height: 1.65, forward: 1.3 },
  horizontalFov: (84 * Math.PI) / 180,
  verticalFov: (24 * Math.PI) / 180,
  openingDistance: 0.87,
  armourDepth: 0.28,
  // The camera also sees the opaque surround; this is not the clear opening's FOV.
  cameraHorizontalFov: (112 * Math.PI) / 180,
  /** The render camera looks this far down so the instrument panel, steering
   * levers and pedals show below the slit. Scouting keeps a level eye. */
  cameraPitch: (13 * Math.PI) / 180,
} as const;

export function driverView(tank: HullPose) {
  const { right, height, forward } = DRIVER_VIEW.eye;
  return {
    ...hullPoint(tank, right, height, forward),
    yaw: tank.yaw,
    pitch: tank.pitch ?? 0,
    // The vision block is part of the hull: the driver sees all of its tilt.
    roll: tank.roll ?? 0,
    horizontalFov: DRIVER_VIEW.horizontalFov,
    verticalFov: DRIVER_VIEW.verticalFov,
  };
}
