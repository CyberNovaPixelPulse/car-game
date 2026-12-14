import * as THREE from "three";
import { ArmMaterials, CrewArm } from "./tank-crew-arm";

const UP = new THREE.Vector3(0, 1, 0);

/**
 * The loader's own arms, seen from his eyes: he swings a round off the ready
 * rack, turns it nose-first behind the breech, shoves it in with both hands
 * and rams the last stretch home with his left fist. Purely presentation:
 * the pose is a function of the authoritative load progress.
 */
export class LoaderHands {
  readonly group = new THREE.Group();
  /** Where the round he takes stands in the ready rack (its origin, nose up). */
  readonly rack = new THREE.Vector3(0.64, 0.75, -0.04);
  private materials = new ArmMaterials();
  private arms: CrewArm[];
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private c = new THREE.Vector3();

  constructor() {
    this.arms = [-1, 1].map(
      (side) =>
        new CrewArm(
          side,
          this.materials,
          this.group,
          new THREE.Vector3(side * 0.8, -1, 0.3).normalize(),
        ),
    );
    this.group.visible = false;
  }

  /**
   * Pose both arms. `round` is the shell group (body along local Z, nose at -Z);
   * `progress` is the load progress 0..1; `shake` rattles a jammed round.
   * Returns the shell's pose so the scene can place it.
   */
  pose(
    camera: THREE.Camera,
    round: THREE.Object3D,
    progress: number,
    shake: number,
    crouching: boolean,
  ) {
    this.group.visible = true;
    const p = progress;
    const ease = (t: number) => t * t * (3 - 2 * t);
    const clamp = THREE.MathUtils.clamp;
    // Shell path: lift off the rack, turn nose-first, then shove it home.
    const lift = ease(clamp(p / 0.3, 0, 1));
    const align = ease(clamp((p - 0.3) / 0.15, 0, 1));
    const push = ease(clamp((p - 0.45) / 0.45, 0, 1));
    const release = ease(clamp((p - 0.78) / 0.17, 0, 1));
    const ram = ease(clamp((p - 0.9) / 0.1, 0, 1));
    // Points in the turret (tools/blender/interior.py): up out of the rack by
    // the loader's wall, low across his front, then onto the gun axis just
    // behind the open breech (its face is at z = -0.2). The preview there
    // draws this same curve.
    const rack = this.a.copy(this.rack);
    const top = this.b.set(0.42, 1.18, 0.12);
    const cradle = this.c.set(0.15, 1.36, 0.2);
    // Quadratic Bezier from the rack, over the top, to the cradle.
    const u = lift;
    round.position
      .copy(rack)
      .multiplyScalar((1 - u) * (1 - u))
      .addScaledVector(top, 2 * u * (1 - u))
      .addScaledVector(cradle, u * u);
    round.rotation.set(
      (Math.PI / 2) * (1 - lift),
      0.5 * (1 - align) * lift,
      0.3 * Math.sin(lift * Math.PI),
    );
    if (p > 0.3) {
      round.position.lerp(this.a.set(0, 1.47, 0.25), align);
      round.position.z = THREE.MathUtils.lerp(round.position.z, -0.25, push);
      round.position.z -= 0.25 * ram;
    }
    if (shake > 0) {
      round.position.x += Math.sin(shake * 61) * 0.012;
      round.position.y += Math.sin(shake * 47) * 0.01;
      round.rotation.z += Math.sin(shake * 53) * 0.04;
    }
    round.updateMatrixWorld();

    // Shoulders hang below and either side of the eye.
    camera.updateMatrixWorld();
    const eye = camera.getWorldPosition(this.a);
    const drop = crouching ? 0.22 : 0.3;
    this.arms[0].shoulder.set(eye.x - 0.2, eye.y - drop, eye.z + 0.08);
    this.arms[1].shoulder.set(eye.x + 0.2, eye.y - drop, eye.z + 0.02);

    const axis = this.b.set(0, 0, -1).transformDirection(round.matrixWorld);
    const [left, right] = this.arms;
    if (right.modelled) {
      // Supporting hand under the case, fingers wrapped up round its far side;
      // it lets go and drops away for the final ram.
      const across = new THREE.Vector3(-1, 0, 0).transformDirection(
        round.matrixWorld,
      );
      const under = new THREE.Vector3(0, 1, 0).transformDirection(
        round.matrixWorld,
      );
      right.hold(
        round.localToWorld(new THREE.Vector3(0, 0, 0.06)),
        across,
        under,
        "cradle",
      );
      if (release > 0) {
        const wrist = right.hand.position.clone();
        right.reach(
          wrist
            .lerp(new THREE.Vector3(0.3, 1.15, 0.35), release)
            .addScaledVector(under, -0.08 * Math.sin(Math.PI * release)),
          across,
          under,
        );
      }
      right.shape("cradle", "relaxed", release);
    } else {
      // Supporting hand cradles the case from below; it lets go for the final ram.
      const rightGrip = round.localToWorld(
        new THREE.Vector3(0.02, -0.06, 0.04),
      );
      const rightRest = new THREE.Vector3(0.3, 1.15, 0.35);
      right.reach(
        rightGrip.lerp(rightRest, release),
        new THREE.Vector3().copy(axis).lerp(UP, 0.2).normalize(),
        UP,
      );
    }
    // Free hand on the base, fingers hooked over its rim, then a fist
    // driving it forward.
    if (left.modelled) {
      // The crook of the fingers on the top of the rim, palm on the base.
      const up = new THREE.Vector3(0, 1, 0).transformDirection(
        round.matrixWorld,
      );
      const rim = round.localToWorld(new THREE.Vector3(0, 0.043, 0.338));
      if (ram > 0) rim.addScaledVector(axis, -0.02 * ram);
      left.hold(rim, up, axis, "hook");
    } else {
      const base = round.localToWorld(new THREE.Vector3(0.0, 0.0, 0.345));
      if (ram > 0) base.addScaledVector(axis, -0.02 * ram);
      left.reach(base, UP, axis);
    }
    left.shape("hook", "fist", ram);
    return round;
  }

  hide() {
    this.group.visible = false;
  }

  dispose() {
    for (const arm of this.arms) arm.dispose();
    this.materials.dispose();
  }
}
