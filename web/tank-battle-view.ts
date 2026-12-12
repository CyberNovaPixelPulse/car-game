import { DRIVER_VIEW, driverView } from "./tank-driver-view";
import {
  cannonPivot,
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

/**
 * The gunner watches the fight the way the commander does, head and
 * shoulders out of the split hatch on the right rear of the turret roof
 * (tools/blender/sherman.py: hatch centre 0.32 m right of and 0.32 m behind
 * the ring centre on the 2.68 m roof). He stands on its inboard side, so the
 * gunner's periscope ahead of the hatch sits low and to the right; the .50
 * cocked up on the pintle behind him passes overhead, out of the view unless
 * he lays the gun high. The hatch turns with the turret and tilts with the
 * hull; the view is laid so it crosses the gun's bore line `zero` metres
 * out, and the sight is drawn where the bore line actually strikes.
 */
export const COMMANDER_HATCH = {
  right: 0.24,
  back: 0.3,
  /** Eye height over the hull's ground point: head out of the hatch. */
  height: 3.08,
  zero: 25,
} as const;

/**
 * The 75 mm's bore line as the host fires down it (web/tank-weapons.ts): from
 * the cannon pivot along the gun's world pose, hull pitch included.
 */
export function gunLine(tank: HullPose, aim: TurretAim) {
  const gun = cannonWorldPose(tank, aim);
  const pivot = cannonPivot(tank);
  const cos = Math.cos(gun.pitch);
  return {
    ...pivot,
    dx: Math.sin(gun.yaw) * cos,
    dy: Math.sin(gun.pitch),
    dz: -Math.cos(gun.yaw) * cos,
  };
}

/**
 * Where a crew member's eye is and where it looks. `aim.look` is the
 * gunner's head turned away from the gun: the view swings, and its tilt
 * eases from the gun's elevation to level as he looks aside.
 */
export function battleView(
  tank: HullPose,
  aim: TurretAim & { look?: number },
  view: BattleView,
) {
  if (view === "driver") return driverView(tank);
  // The loader's eye over the cupola pintle, where the host traces his rounds
  // from (web/tank-machine-gun.ts), on whatever ground the tank stands.
  if (view === "machine-gun") {
    const yaw = tank.yaw + aim.yaw;
    return {
      x: tank.x,
      y: (tank.y ?? 0) + 3.1,
      z: tank.z,
      yaw,
      pitch: aim.pitch,
      roll: HEAD_TILT.machineGun * hullRollAlong(tank, yaw, aim.pitch),
    };
  }
  // The hatch, turned with the turret into the hull's frame.
  const { right, back, height, zero } = COMMANDER_HATCH;
  const sin = Math.sin(aim.yaw),
    cos = Math.cos(aim.yaw);
  const eye = hullPoint(
    tank,
    right * cos - back * sin,
    height,
    -right * sin - back * cos,
  );
  // Lay the view on the bore line `zero` metres out.
  const line = gunLine(tank, aim);
  const dx = line.x + line.dx * zero - eye.x,
    dy = line.y + line.dy * zero - eye.y,
    dz = line.z + line.dz * zero - eye.z;
  const look = aim.look ?? 0;
  const yaw = Math.atan2(dx, -dz) + look;
  const pitch =
    Math.atan2(dy, Math.hypot(dx, dz)) * Math.max(0, Math.cos(look));
  return {
    ...eye,
    yaw,
    pitch,
    roll: HEAD_TILT.hatch * hullRollAlong(tank, yaw, pitch),
  };
}

/**
 * How much of the hull's tilt a head out in the open keeps. Standing in a
 * hatch or behind the cupola gun, a man rides the steel with his body but
 * holds his head part of the way level; the driver, pressed to his vision
 * block, takes all of it (web/tank-driver-view.ts).
 */
export const HEAD_TILT = { hatch: 0.7, machineGun: 0.6 } as const;

/**
 * The hull's tilt as seen looking along `yaw`/`pitch`: the roll a camera
 * there needs for its up to lean with the hull's up, positive when its right
 * side rises. Looking ahead it is the hull's roll; looking out to the side,
 * its pitch.
 */
export function hullRollAlong(tank: HullPose, yaw: number, pitch: number) {
  if (!tank.pitch && !tank.roll) return 0;
  const up = hullPoint({ ...tank, x: 0, y: 0, z: 0 }, 0, 1, 0);
  const sy = Math.sin(yaw),
    cy = Math.cos(yaw),
    sp = Math.sin(pitch),
    cp = Math.cos(pitch);
  // The camera's right and up before it rolls.
  const across = up.x * cy + up.z * sy;
  const above = -up.x * sy * sp + up.y * cp + up.z * cy * sp;
  return Math.atan2(-across, above);
}
