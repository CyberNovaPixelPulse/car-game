import { DRIVER_VIEW, driverView } from "./tank-driver-view";
import {
  cannonWorldPose,
  hullPoint,
  type HullPose,
  type TurretAim,
} from "./tank-world-pose";

/** Horizontal eye and sight line in the turret-fixed loader compartment. */
export const INTERIOR_VIEW = {
  eyeX: 1.35,
  eyeZ: 1.55,
  targetX: -0.05,
  targetZ: -0.7,
  standingTargetY: 1.16,
} as const;

/** Keep the authored horizontal workspace in frame as the HUD columns draw
 * closer. Below a square viewport, further narrowing only widens the lens. */
export function interiorFraming(aspect: number) {
  const zoom = Math.min(1, aspect / (16 / 9));
  const narrow = Math.min(0.4, 1 - zoom);
  return { zoom, loadingYaw: 0.64 * narrow, repairYaw: -0.65 * narrow };
}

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

/** The gunner's camera rides on the gun like a sight: it sits over the barrel
 * and turns with the elevation about the trunnions (the model's `elevation`
 * pivot), so the barrel holds still in view instead of sliding up the screen.
 * Metres from the tank centre along the turret's heading. */
export const GUNNER_CAMERA = {
  // The Sherman's M34A1 mount: trunnions 0.78 m ahead of the ring centre at
  // the 88 in (2.24 m) fire height (tools/blender/sherman.py TRUNNION).
  trunnion: { forward: 0.78, height: 2.24 },
  // From the trunnions, along the bore and square to it, at zero elevation:
  // just over the front of the gun shield and 0.46 m above the bore, so the
  // outer two thirds of the 75 mm tube lie in the lower part of the view.
  offset: { forward: 0.35, up: 0.46 },
} as const;

/**
 * Where a crew member's eye is and where it looks. `aim.look` is the
 * gunner's head turned away from his sight: the eye stays on the gun, the
 * view swings, and its tilt eases from the gun's elevation to level as he
 * looks aside.
 */
export function battleView(
  tank: HullPose,
  aim: TurretAim & { look?: number },
  view: BattleView,
) {
  if (view === "driver") return driverView(tank);
  if (view === "gunner" && tank.pitch !== undefined) {
    const gun = cannonWorldPose(tank, aim);
    return {
      ...hullPoint(
        tank,
        Math.sin(aim.yaw) * 1.9,
        2.85,
        Math.cos(aim.yaw) * 1.9,
      ),
      yaw: gun.yaw,
      pitch: gun.pitch,
    };
  }
  const yaw = tank.yaw + aim.yaw;
  if (view === "machine-gun")
    return { x: tank.x, y: 3.1, z: tank.z, yaw, pitch: aim.pitch };
  const { trunnion, offset } = GUNNER_CAMERA;
  const cos = Math.cos(aim.pitch),
    sin = Math.sin(aim.pitch);
  const forward = trunnion.forward + offset.forward * cos - offset.up * sin;
  const look = aim.look ?? 0;
  return {
    x: tank.x + Math.sin(yaw) * forward,
    y: (tank.y ?? 0) + trunnion.height + offset.forward * sin + offset.up * cos,
    z: tank.z - Math.cos(yaw) * forward,
    yaw: yaw + look,
    pitch: aim.pitch * Math.max(0, Math.cos(look)),
  };
}
