import * as THREE from "three";
import { disposeArt } from "./tank-art-materials";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { TankState } from "./tank-core";
import { buildBrowning } from "./tank-vehicle-model";
import { Spring, ViewJolt } from "./tank-recoil";
import { ArmMaterials, CrewArm } from "./tank-crew-arm";
import { M2Belt } from "./tank-m2-belt";
import { MG_RELOAD_MOTION as RELOAD, MG_RULES } from "./tank-settings";

/**
 * Metres the model's origin (rear face of the receiver) sits ahead of the
 * mount, which rides 0.35 m in front of the loader's eye. Keep in step with
 * MOUNT_BACK in tools/blender/m2hb.py.
 */
const MODEL_BACK = 0.1;
/**
 * The cradle's pivot on the pintle, from the mount: under the receiver,
 * level with the feedway. The gun bucks and climbs about this point, so the
 * grips dip as the muzzle rises.
 */
const PINTLE = new THREE.Vector3(0, -0.19, -0.56);
// With the mount's rest (0, -0.28, -0.35) this puts the pintle 0 m
// right, 0.47 m down and 0.91 m ahead of his eye: LOADER_ROOF.sight in
// web/tank-world-pose.ts stands him there behind the pintle on the roof.
/** Retracting slide travel, metres. */
const SLIDE_TRAVEL = 0.15;
/**
 * The loader racks the slide twice, in step with public/audio/mg-charge.mp3:
 * pull to the rear, hold, let it slam home. Seconds from taking the gun.
 */
const RACKS = [
  { pull: 0.12, back: 0.3, release: 0.44 },
  { pull: 1.0, back: 1.16, release: 1.32 },
] as const;
const SLAM = 0.035;
/** The rack is over and his hand back on the grip. */
const RACK_END = 1.75;
/** His left hand resting on the spade grip, out of sight below the view. */
const GRIP = new THREE.Vector3(-0.09, -0.38, -0.3);
const ease01 = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
/**
 * The M2HB's barrel and barrel extension recoil about 1 1/8 in inside the
 * receiver and barrel support before the bolt unlocks, and the buffer
 * returns them before the next round (TM 9-1225).
 */
const BARREL = { stroke: 0.029, back: 0.006, dwell: 0.009, home: 0.06 };

const ease = (t: number) => t * t * (3 - 2 * t);

/** Where one pull of the retracting slide has it `t` seconds in, 0 to 1. */
function slideAt(
  t: number,
  rack: { pull: number; back: number; release: number },
) {
  if (t >= rack.pull && t < rack.back)
    return ease((t - rack.pull) / (rack.back - rack.pull));
  if (t >= rack.back && t < rack.release) return 1;
  if (t >= rack.release && t < rack.release + SLAM)
    return 1 - (t - rack.release) / SLAM;
  return 0;
}

/** Barrel travel behind battery `t` seconds after a round, metres. */
function barrelTravel(t: number) {
  const { stroke, back, dwell, home } = BARREL;
  if (t < 0 || t > back + dwell + home) return 0;
  if (t < back) return stroke * (t / back);
  if (t < back + dwell) return stroke;
  return stroke * (1 - ease((t - back - dwell) / home));
}

/**
 * The loader's Browning M2HB on the cupola pintle, seen over the sights: the
 * baked model from tools/blender/m2hb.py (procedural stand-in if it cannot
 * load). Every round slams the barrel back in its jacket and kicks the gun
 * on its pintle: it bucks back, the muzzle climbs and twitches the way the
 * round went, and in a long burst the kicks pile up into a hard shudder that
 * shakes the loader's view too; the belt feeds a link a round and whips.
 * Every time he takes the gun his left hand comes up and racks the
 * retracting slide twice; when the belt runs out the same hand draws a fresh
 * one up out of the can, shuts the feed cover on it and racks the slide once.
 */
export class M2Mount {
  readonly group = new THREE.Group();
  /** Where flash, smoke and tracers start. */
  readonly muzzle = new THREE.Group();
  /** Where spent cases fall from the bottom of the receiver. */
  readonly eject = new THREE.Group();
  /** The loader's head and eyes, jarred by each round. */
  readonly view = new ViewJolt();
  private pivot = new THREE.Group();
  private content = new THREE.Group();
  private rest = new THREE.Vector3(0, -0.28, -0.35);
  private handle?: THREE.Object3D;
  private handleRest = new THREE.Vector3();
  private knob?: THREE.Object3D;
  private belt?: M2Belt;
  private arm: CrewArm;
  private readonly armMaterials = new ArmMaterials();
  private rackPending = false;
  /** When the latest belt change began, on the shared clock. */
  private reloadAt = -100;
  /** Belt change knocks already given: the cover, then the slide. */
  private reloadKicks = 0;
  private barrel?: THREE.Object3D;
  private barrelRest = new THREE.Vector3();
  private shots = -1;
  private shotAt = -100;
  private mode?: TankState["weapon"]["mode"];
  private chargeAt = -100;
  /** Slams of the current rack already felt; all of them when none is on. */
  private slams: number = RACKS.length;
  private time = Number.NaN;
  private buck = new Spring(16, 0.32);
  private lift = new Spring(14, 0.35);
  private climb = new Spring(12, 0.3);
  private swing = new Spring(10, 0.3);
  private twist = new Spring(9, 0.3);

  dispose() {
    // Detach cached GLB parts before scene disposal closes shared bitmaps.
    this.arm.dispose();
    this.armMaterials.dispose();
  }

  constructor(
    private camera: THREE.Camera,
    manager: THREE.LoadingManager,
    disposed: () => boolean,
  ) {
    this.arm = new CrewArm(
      -1,
      this.armMaterials,
      camera,
      new THREE.Vector3(-0.8, -1, 0.35).normalize(),
      { manager },
    );
    this.arm.visible = false;
    this.group.position.copy(this.rest);
    camera.add(this.group);
    this.pivot.position.copy(PINTLE);
    this.content.position.copy(PINTLE).negate();
    this.group.add(this.pivot);
    this.pivot.add(this.content);
    this.muzzle.position.set(0, 0, -1.68);
    this.eject.position.set(0, -0.11, -0.2);
    this.content.add(this.muzzle, this.eject);
    new GLTFLoader(manager).load(
      "/art/weapons/m2hb.glb",
      (gltf) => {
        if (disposed()) return disposeArt(gltf.scene);
        const art = gltf.scene;
        art.position.z = -MODEL_BACK;
        art.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.castShadow = false;
            object.receiveShadow = true;
          }
        });
        this.content.add(art);
        for (const [anchor, name] of [
          [this.muzzle, "muzzle"],
          [this.eject, "eject"],
        ] as const) {
          const node = art.getObjectByName(name);
          if (!node) continue;
          node.add(anchor);
          anchor.position.set(0, 0, 0);
        }
        this.handle = art.getObjectByName("charging_handle");
        if (this.handle) this.handleRest.copy(this.handle.position);
        this.knob = art.getObjectByName("charging_knob");
        this.belt = M2Belt.from(art);
        this.barrel = art.getObjectByName("barrel");
        if (this.barrel) this.barrelRest.copy(this.barrel.position);
      },
      undefined,
      () => {
        if (disposed()) return;
        const steel = new THREE.MeshStandardMaterial({
          color: 0x434a43,
          roughness: 0.65,
          metalness: 0.72,
        });
        const paint = new THREE.MeshStandardMaterial({
          color: 0x303a2c,
          roughness: 0.9,
        });
        const gun = buildBrowning(this.content, steel, paint, 0, 0, 0, manager);
        gun.root.traverse((object) => {
          if (object instanceof THREE.Mesh) object.castShadow = false;
        });
      },
    );
  }

  private get springs() {
    return [this.buck, this.lift, this.climb, this.swing, this.twist];
  }

  /** He has just taken the gun (again): rack the slide at the next frame. */
  rack() {
    this.rackPending = true;
  }

  /** Still moving: a round's kick, the slide being racked or the gun settling. */
  busy(state: TankState) {
    return (
      this.rackPending ||
      (state.weapon.mode === "machine-gun" && this.mode !== "machine-gun") ||
      state.weapon.mg.shots !== this.shots ||
      state.time - this.chargeAt < RACK_END + 0.1 ||
      (state.weapon.mg.belt?.reloadUntil ?? 0) > 0 ||
      state.time - this.reloadAt < RELOAD.done + 0.1 ||
      Boolean(this.belt?.moving) ||
      this.springs.some((s) => s.moving) ||
      this.view.moving
    );
  }

  /** Per frame, from the shared state. */
  update(state: TankState) {
    const now = state.time;
    if (!(now >= this.time - 0.5)) this.settle();
    const dt = Number.isNaN(this.time)
      ? 0
      : Math.min(0.1, Math.max(0, now - this.time));
    this.time = now;
    const mg = state.weapon.mg;
    const reloadUntil = mg.belt?.reloadUntil ?? 0;
    if (reloadUntil > 0 && reloadUntil - MG_RULES.reload !== this.reloadAt) {
      this.reloadAt = reloadUntil - MG_RULES.reload;
      this.reloadKicks = 0;
    }
    // Seconds into the latest belt change; it ends with the slide racked.
    const r = now - this.reloadAt;
    const reloading = r >= 0 && r < RELOAD.done;
    if (
      this.rackPending ||
      (state.weapon.mode === "machine-gun" && this.mode !== "machine-gun")
    ) {
      this.chargeAt = now;
      this.slams = 0;
      this.rackPending = false;
    }
    if (reloading) this.cancelRack();
    this.mode = state.weapon.mode;
    if (this.shots >= 0 && mg.shots > this.shots) {
      for (let round = this.shots + 1; round <= mg.shots; round++)
        this.round(round, mg.heat);
      this.shotAt = now;
      // Firing cuts the rack short: his hand drops back to the grip.
      if (now - this.chargeAt < RACK_END) this.cancelRack();
    }
    this.shots = mg.shots;
    // How far a fresh belt's first round has come up out of the can.
    const fresh =
      reloadUntil > 0 && r >= 0
        ? ease01((r - RELOAD.grab) / (RELOAD.lift - RELOAD.grab))
        : undefined;
    this.belt?.update(
      mg.shots,
      mg.belt?.rounds ?? MG_RULES.beltCapacity,
      fresh,
      dt,
    );

    // Racking the slide: two pulls, each ending with the bolt slamming home.
    const t = now - this.chargeAt;
    let slide = 0;
    RACKS.forEach((rack, i) => {
      slide = Math.max(slide, slideAt(t, rack));
      if (t >= rack.release + SLAM && this.slams === i) {
        this.slams++;
        this.slam();
      }
    });
    if (reloading) {
      slide = slideAt(r, RELOAD);
      // Knocks are felt as they happen, not when the view catches up late.
      if (r >= RELOAD.cover && this.reloadKicks === 0) {
        this.reloadKicks++;
        if (r < RELOAD.cover + 0.1) {
          // The feed cover banged shut on the new belt.
          this.belt?.jolt(1);
          this.buck.kick(0.25);
          this.view.hit(0.03);
        }
      }
      if (r >= RELOAD.release + SLAM && this.reloadKicks === 1) {
        this.reloadKicks++;
        if (r < RELOAD.release + SLAM + 0.1) this.slam();
      }
    }
    for (const s of this.springs) s.step(dt);
    this.view.step(now);

    if (this.handle)
      this.handle.position.set(
        this.handleRest.x,
        this.handleRest.y,
        this.handleRest.z + SLIDE_TRAVEL * slide,
      );
    if (this.barrel)
      this.barrel.position.set(
        this.barrelRest.x,
        this.barrelRest.y,
        this.barrelRest.z + barrelTravel(now - this.shotAt),
      );
    this.group.position.set(
      this.rest.x,
      this.rest.y + this.lift.x,
      this.rest.z + this.buck.x,
    );
    this.pivot.rotation.set(this.climb.x, this.swing.x, this.twist.x);
    if (!this.knob || !this.handle || !(reloading || (t >= 0 && t < RACK_END)))
      this.poseArm(undefined);
    else {
      this.camera.updateMatrixWorld();
      this.group.updateMatrixWorld(true);
      this.poseArm(
        reloading ? this.reloadHand(r, slide) : this.rackHand(t, slide),
      );
    }
  }

  /** His hand leaves the slide: no rack, and no slams still to come. */
  private cancelRack() {
    this.chargeAt = -100;
    this.slams = RACKS.length;
  }

  /** The bolt slammed home off the slide. */
  private slam() {
    this.buck.kick(0.5);
    this.climb.kick(0.2);
    this.view.hit(0.05);
  }

  /**
   * The knob where it is now, and where it sits forward and pulled back, in
   * the camera's frame.
   */
  private knobAt(slide: number) {
    const now = this.camera.worldToLocal(
      this.knob!.getWorldPosition(new THREE.Vector3()),
    );
    const back = new THREE.Vector3(0, 0, 1)
      .transformDirection(this.handle!.parent!.matrixWorld)
      .transformDirection(this.camera.matrixWorldInverse)
      .multiplyScalar(SLIDE_TRAVEL);
    const forward = now.clone().addScaledVector(back, -slide);
    return { now, forward, pulled: forward.clone().add(back) };
  }

  /**
   * His left hand on the retracting slide: up from the grip to the knob, back
   * with it, letting go as the bolt slams home, forward to grab it again, a
   * second pull, then down to the grip.
   */
  private rackHand(t: number, slide: number) {
    const { now, forward, pulled } = this.knobAt(slide);
    const [first, second] = RACKS;
    if (t < first.pull)
      return GRIP.clone().lerp(forward, ease01(t / first.pull));
    if (t < first.release) return now;
    if (t < first.release + 0.06) return pulled;
    if (t < second.pull - 0.05)
      return pulled.lerp(
        forward,
        ease01(
          (t - first.release - 0.06) /
            (second.pull - 0.05 - first.release - 0.06),
        ),
      );
    if (t < second.pull) return forward;
    if (t < second.release) return now;
    if (t < second.release + 0.06) return pulled;
    return pulled.lerp(
      GRIP,
      ease01((t - second.release - 0.06) / (RACK_END - second.release - 0.06)),
    );
  }

  /**
   * His left hand changing the belt: down to the can, up with the new belt's
   * first round into the feedway, across to the knob as the cover bangs shut,
   * one pull, then back to the grip.
   */
  private reloadHand(r: number, slide: number) {
    const { now, forward, pulled } = this.knobAt(slide);
    const hold = (fresh: number) =>
      this.belt
        ? this.camera.worldToLocal(
            this.belt.holdPoint(fresh, new THREE.Vector3()),
          )
        : forward.clone();
    const { grab, lift, cover, pull, release, done } = RELOAD;
    if (r < grab) return GRIP.clone().lerp(hold(0), ease01(r / grab));
    if (r < lift) return hold(ease01((r - grab) / (lift - grab)));
    if (r < cover) return hold(1);
    if (r < pull - 0.04)
      return hold(1).lerp(forward, ease01((r - cover) / (pull - 0.04 - cover)));
    if (r < pull) return forward;
    if (r < release) return now;
    if (r < release + 0.06) return pulled;
    return pulled.lerp(
      GRIP,
      ease01((r - release - 0.06) / (done - release - 0.06)),
    );
  }

  /**
   * His left hand to `hand` (the knob, the belt's round or the spade grip) in
   * the camera's frame; none hides the arm. Fingers hook round what they
   * hold, palm forward, and close into a grip as the hand nears the spade.
   */
  private poseArm(hand?: THREE.Vector3) {
    if (!hand) {
      this.arm.visible = false;
      return;
    }
    this.arm.visible = true;
    this.arm.shoulder.set(-0.22, -0.34, 0.14);
    const fingers = new THREE.Vector3(1, 0.15, -0.35).normalize();
    const palm = new THREE.Vector3(0.25, 0, -1).normalize();
    const toGrip = THREE.MathUtils.clamp(
      1 - hand.distanceTo(GRIP) / 0.25,
      0,
      1,
    );
    this.arm.shape("hook", "grip", toGrip);
    if (this.arm.modelled)
      this.arm.hold(hand, fingers, palm, "hook", "grip", toGrip);
    else
      this.arm.reach(
        hand.add(new THREE.Vector3(-0.02, 0.004, 0.03)),
        fingers,
        palm,
      );
  }

  /**
   * One round's kick. Its sideways twitch follows the host's wander for that
   * round (web/tank-machine-gun.ts), so the gun jumps the way the tracer goes;
   * a hot gun climbs harder.
   */
  private round(round: number, heat: number) {
    this.buck.kick(1.7);
    this.lift.kick(0.22);
    this.climb.kick(0.85 + 0.6 * heat);
    this.swing.kick(-0.45 * Math.sin(round * 2.39));
    this.twist.kick(0.3 * Math.cos(round * 1.73));
    this.view.hit(0.17, -Math.sin(round * 2.39), Math.cos(round * 1.73));
  }

  private settle() {
    for (const s of this.springs) s.reset();
    this.view.reset();
    this.shots = -1;
    this.time = Number.NaN;
    this.reloadAt = -100;
  }
}
