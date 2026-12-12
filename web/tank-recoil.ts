import * as THREE from "three";
import type { TankState } from "./tank-core";

/**
 * A damped spring for one axis of motion, kicked by impulses and integrated
 * in short steps so it stays stable at any frame rate.
 */
export class Spring {
  x = 0;
  v = 0;
  constructor(
    private hertz: number,
    private damping: number,
  ) {}

  kick(velocity: number) {
    this.v += velocity;
  }

  step(dt: number) {
    const w = 2 * Math.PI * this.hertz;
    const steps = Math.max(1, Math.ceil(dt * 240));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.v += (-w * w * this.x - 2 * this.damping * w * this.v) * h;
      this.x += this.v * h;
    }
  }

  get moving() {
    return Math.abs(this.x) > 1e-5 || Math.abs(this.v) > 1e-4;
  }

  reset() {
    this.x = this.v = 0;
  }
}

/**
 * The 75 mm M3 on the M34A1 mount: about 12 in (0.30 m) of recoil, taken in
 * some 45 ms; a short dwell at the end of the stroke, then the recuperator
 * runs the gun out and the buffer eases it into battery (TM 9-731A).
 */
export const CANNON_RECOIL = {
  stroke: 0.3,
  back: 0.045,
  dwell: 0.03,
  runOut: 0.65,
} as const;

/** How far behind battery the gun is `t` seconds after firing, metres. */
export function barrelTravel(t: number, stroke: number = CANNON_RECOIL.stroke) {
  const { back, dwell, runOut } = CANNON_RECOIL;
  if (t < 0) return 0;
  if (t < back) return stroke * Math.sin(((t / back) * Math.PI) / 2);
  if (t < back + dwell) return stroke;
  const u = (t - back - dwell) / runOut;
  if (u >= 1) return 0;
  return stroke * (1 - u * u * (3 - 2 * u));
}

/** Radians per second of hull pitch rate the shot imparts (about 0.9 degrees of rock). */
const ROCK = 0.2;

/**
 * The hull on its volute springs: pitch and roll as two damped springs.
 * The gun's recoil, delivered at the trunnions above the hull's centre of
 * mass, rocks it back along the turret's bearing (nose up when firing ahead,
 * rolling away when firing abeam); the run-out nudges it forward again a
 * quarter second later; a hit on the armour jars it. Every crew view rides
 * on the hull, so the cameras take the same motion.
 */
export class HullRock {
  pitch = new Spring(1.5, 0.2);
  roll = new Spring(1.9, 0.22);
  private shots = -1;
  private hitAt = Number.NaN;
  private runOut = { at: -100, yaw: 0 };
  private time = Number.NaN;

  update(state: TankState) {
    const now = state.time;
    if (!(now >= this.time - 0.5)) this.reset();
    const dt = Number.isNaN(this.time)
      ? 0
      : Math.min(0.1, Math.max(0, now - this.time));
    this.time = now;
    const w = state.weapon;
    if (this.shots >= 0 && w.shotsFired > this.shots) {
      this.push(state.turret.yaw, 1);
      this.runOut = { at: now + 0.25, yaw: state.turret.yaw };
    }
    this.shots = w.shotsFired;
    if (this.runOut.at > 0 && now >= this.runOut.at) {
      this.push(this.runOut.yaw, -0.35);
      this.runOut.at = -100;
    }
    const hit = state.battle.lastHitAt;
    if (
      !Number.isNaN(this.hitAt) &&
      hit !== this.hitAt &&
      state.battle.lastDamage
    ) {
      // The shell's blow shoves the hull the way it was flying: rearward
      // along the opposite bearing, so a hit on the bow rocks us back.
      let heading: number | undefined;
      for (const e of state.battle.shellEvents)
        if (e.kind === "hull-hit" && e.at === hit) heading = e.heading;
      const from =
        heading === undefined
          ? Math.random() * Math.PI * 2
          : heading - state.tank.yaw + Math.PI;
      this.push(from, 0.7 + state.battle.lastDamage / 12);
    }
    this.hitAt = hit;
    this.pitch.step(dt);
    this.roll.step(dt);
  }

  /** A shove rearward along `yaw` (relative to the hull). */
  private push(yaw: number, strength: number) {
    this.pitch.kick(ROCK * strength * Math.cos(yaw));
    this.roll.kick(ROCK * strength * Math.sin(yaw));
  }

  get moving() {
    return this.pitch.moving || this.roll.moving;
  }

  /** Tip the hull model; its rotation order lets yaw stay outermost. */
  pose(root: THREE.Object3D) {
    root.rotation.order = "YXZ";
    root.rotation.x = this.pitch.x;
    root.rotation.z = this.roll.x;
  }

  private before = new THREE.Matrix4();
  private after = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, "YXZ");
  private origin = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);

  /**
   * Move a crew camera with the hull: rotate it about the hull's pivot (the
   * tank's ground point) by the same pitch and roll the model shows.
   */
  carry(
    camera: THREE.Object3D,
    tank: { x: number; y?: number; z: number; yaw: number },
    scale = 1,
  ) {
    if (!this.moving || scale <= 0) return;
    this.origin.set(tank.x, tank.y ?? 0, tank.z);
    this.e.set(0, -tank.yaw, 0);
    this.before.compose(this.origin, this.q.setFromEuler(this.e), this.one);
    this.e.set(this.pitch.x * scale, -tank.yaw, this.roll.x * scale);
    this.after.compose(this.origin, this.q.setFromEuler(this.e), this.one);
    this.after.multiply(this.before.invert());
    camera.position.applyMatrix4(this.after);
    camera.quaternion.premultiply(this.q.setFromRotationMatrix(this.after));
  }

  reset() {
    this.pitch.reset();
    this.roll.reset();
    this.shots = -1;
    this.hitAt = Number.NaN;
    this.runOut.at = -100;
    this.time = Number.NaN;
  }
}

/**
 * A crew member's head and eyepiece jarred by a shot: a quick, stiff shake
 * (pitch up, a little yaw and roll, a jolt back) that dies away in a few
 * tenths of a second. Separate from the slow hull rock it rides on.
 */
export class ViewJolt {
  private pitch = new Spring(9, 0.28);
  private yaw = new Spring(9, 0.3);
  private roll = new Spring(7, 0.3);
  private back = new Spring(11, 0.35);
  private time = Number.NaN;

  /** `strength` 1 is the gunner's eyepiece when the 75 mm fires. */
  hit(strength: number, yaw = Math.random() - 0.5, roll = Math.random() - 0.5) {
    this.pitch.kick(1.0 * strength);
    this.yaw.kick(0.45 * strength * yaw);
    this.roll.kick(0.35 * strength * roll);
    this.back.kick(2.5 * strength);
  }

  step(now: number) {
    if (!(now >= this.time - 0.5)) this.reset();
    const dt = Number.isNaN(this.time)
      ? 0
      : Math.min(0.1, Math.max(0, now - this.time));
    this.time = now;
    for (const s of [this.pitch, this.yaw, this.roll, this.back]) s.step(dt);
  }

  get moving() {
    return [this.pitch, this.yaw, this.roll, this.back].some((s) => s.moving);
  }

  /** Apply in the camera's own frame, after it has been aimed. */
  apply(camera: THREE.Object3D, scale = 1) {
    if (!this.moving || scale <= 0) return;
    camera.translateZ(this.back.x * scale);
    camera.rotateX(this.pitch.x * scale);
    camera.rotateY(this.yaw.x * scale);
    camera.rotateZ(this.roll.x * scale);
  }

  reset() {
    for (const s of [this.pitch, this.yaw, this.roll, this.back]) s.reset();
    this.time = Number.NaN;
  }
}
