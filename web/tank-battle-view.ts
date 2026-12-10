import { DRIVER_VIEW, driverView } from "./tank-driver-view";

export type BattleView = "driver" | "gunner" | "machine-gun";
export const EXTERIOR_VERTICAL_FOV = (65 * Math.PI) / 180;
/** Same projection for actual pixels and host scouting. Aspect is CSS size,
 * never the quality-dependent drawing buffer. No default grants a view. */
export const validViewAspect = (aspect: unknown): aspect is number =>
  typeof aspect === "number" &&
  Number.isFinite(aspect) &&
  aspect > 0 &&
  aspect <= 100;

export function battleProjection(view: BattleView, aspect: number) {
  // The driver's camera is pitched down; it must still see the slit's top edge.
  const slitTop = DRIVER_VIEW.verticalFov / 2 + DRIVER_VIEW.cameraPitch;
  const verticalFov =
    view === "driver"
      ? Math.max(
          2 * (slitTop + (4 * Math.PI) / 180),
          2 * Math.atan(Math.tan(DRIVER_VIEW.cameraHorizontalFov / 2) / aspect),
        )
      : EXTERIOR_VERTICAL_FOV;
  return {
    verticalFov,
    horizontalFov: 2 * Math.atan(Math.tan(verticalFov / 2) * aspect),
  };
}

/** Where the driver's clear opening sits on screen, as fractions of the view
 * height from the top. The render camera is pitched down, the opening is level. */
export function driverOpeningOnScreen(aspect: number) {
  const half = Math.tan(battleProjection("driver", aspect).verticalFov / 2);
  const at = (angle: number) =>
    0.5 - Math.tan(angle + DRIVER_VIEW.cameraPitch) / (2 * half);
  return {
    top: at(DRIVER_VIEW.verticalFov / 2),
    bottom: at(-DRIVER_VIEW.verticalFov / 2),
  };
}

export function battleView(
  tank: { x: number; z: number; yaw: number },
  aim: { yaw: number; pitch: number },
  view: BattleView,
) {
  if (view === "driver") return driverView(tank);
  const yaw = tank.yaw + aim.yaw;
  const offset = view === "gunner" ? 1.9 : 0;
  return {
    x: tank.x + Math.sin(yaw) * offset,
    y: view === "gunner" ? 2.85 : 3.1,
    z: tank.z - Math.cos(yaw) * offset,
    yaw,
    pitch: aim.pitch,
  };
}
