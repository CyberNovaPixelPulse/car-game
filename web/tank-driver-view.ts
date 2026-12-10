/** The driver's fixed eye and the actual clear opening, shared by art and scouting.
 * Angles are radians; right/forward are metres in hull-local coordinates.
 */
export const DRIVER_VIEW = {
  // The seat sits 0.25 m further back than the old eye; the vision block and
  // fenders stay where they are on the hull, so the opening is further away.
  eye: { right: -0.6, height: 1.65, forward: 1.3 },
  horizontalFov: (84 * Math.PI) / 180,
  verticalFov: (24 * Math.PI) / 180,
  openingDistance: 0.87,
  armourDepth: 0.28,
  /** The real Sherman hull: half its width over the tracks (matches the baked
   * model's 2.65 m hull and track outer edges) and the nose ahead of the eye. */
  hull: { halfWidth: 1.34, nose: 1.7 },
  // The camera also sees the opaque surround; this is not the clear opening's FOV.
  cameraHorizontalFov: (112 * Math.PI) / 180,
  /** The render camera looks this far down so the instrument panel, steering
   * levers and pedals show below the slit. Scouting keeps a level eye. */
  cameraPitch: (13 * Math.PI) / 180,
} as const;

export function driverView(tank: { x: number; z: number; yaw: number }) {
  const { right, height, forward } = DRIVER_VIEW.eye;
  return {
    x: tank.x + Math.cos(tank.yaw) * right + Math.sin(tank.yaw) * forward,
    y: height,
    z: tank.z + Math.sin(tank.yaw) * right - Math.cos(tank.yaw) * forward,
    yaw: tank.yaw,
    pitch: 0,
    horizontalFov: DRIVER_VIEW.horizontalFov,
    verticalFov: DRIVER_VIEW.verticalFov,
  };
}
