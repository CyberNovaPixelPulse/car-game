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

/** The 75 mm's bore line: the Sherman's M34A1 mount has its trunnions 0.78 m
 * ahead of the ring centre at the 88 in (2.24 m) fire height
 * (tools/blender/sherman.py TRUNNION). */
export const GUN_TRUNNION = { forward: 0.78, height: 2.24 } as const;

/**
 * The gunner watches the fight the way the commander does, head and
 * shoulders out of the split hatch on the right rear of the turret roof
 * (tools/blender/sherman.py: hatch centre 0.32 m right of and 0.32 m behind
 * the ring centre on the 2.68 m roof). He stands on its inboard side, so the
 * gunner's periscope ahead of the hatch sits low and to the right; the .50
 * cocked up on the pintle behind him passes overhead, out of the view unless
 * he lays the gun high. The view swings with the turret and is laid so it
 * crosses the gun's bore line `zero` metres out; the sight is drawn where the
 * bore line actually strikes.
 */
export const COMMANDER_HATCH = {
  right: 0.24,
  back: 0.3,
  /** Eye height: head out of the hatch, a third of a metre over its rim. */
  height: 3.08,
  zero: 25,
} as const;

/** Where the 75 mm's bore line starts (the trunnions) and which way it runs. */
export function gunLine(
  tank: { x: number; z: number; yaw: number },
  aim: { yaw: number; pitch: number },
) {
  const yaw = tank.yaw + aim.yaw;
  const cos = Math.cos(aim.pitch);
  return {
    x: tank.x + Math.sin(yaw) * GUN_TRUNNION.forward,
    y: GUN_TRUNNION.height,
    z: tank.z - Math.cos(yaw) * GUN_TRUNNION.forward,
    dx: Math.sin(yaw) * cos,
    dy: Math.sin(aim.pitch),
    dz: -Math.cos(yaw) * cos,
  };
}

/**
 * Where a crew member's eye is and where it looks. `aim.look` is the
 * gunner's head turned away from the gun: the view swings, and its tilt
 * eases from the gun's elevation to level as he looks aside.
 */
export function battleView(
  tank: { x: number; z: number; yaw: number },
  aim: { yaw: number; pitch: number; look?: number },
  view: BattleView,
) {
  if (view === "driver") return driverView(tank);
  const yaw = tank.yaw + aim.yaw;
  if (view === "machine-gun")
    return { x: tank.x, y: 3.1, z: tank.z, yaw, pitch: aim.pitch };
  const { right, back, height, zero } = COMMANDER_HATCH;
  const x = tank.x - Math.sin(yaw) * back + Math.cos(yaw) * right;
  const z = tank.z + Math.cos(yaw) * back + Math.sin(yaw) * right;
  // Lay the view on the bore line `zero` metres out.
  const line = gunLine(tank, aim);
  const dx = line.x + line.dx * zero - x,
    dy = line.y + line.dy * zero - height,
    dz = line.z + line.dz * zero - z;
  const look = aim.look ?? 0;
  return {
    x,
    y: height,
    z,
    yaw: Math.atan2(dx, -dz) + look,
    pitch: Math.atan2(dy, Math.hypot(dx, dz)) * Math.max(0, Math.cos(look)),
  };
}
