import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { TankState } from "./tank-core";
import { buildBrowning } from "./tank-vehicle-model";
import { Spring, ViewJolt } from "./tank-recoil";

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
/**
 * The M2HB's barrel and barrel extension recoil about 1 1/8 in inside the
 * receiver and barrel support before the bolt unlocks, and the buffer
 * returns them before the next round (TM 9-1225).
 */
const BARREL = { stroke: 0.029, back: 0.006, dwell: 0.009, home: 0.06 };

const ease = (t: number) => t * t * (3 - 2 * t);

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
 * shakes the loader's view too. He racks the slide twice on taking the gun.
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
  private rest = new THREE.Vector3(0.25, -0.28, -0.35);
  private handle?: THREE.Object3D;
  private handleRest = new THREE.Vector3();
  private barrel?: THREE.Object3D;
  private barrelRest = new THREE.Vector3();
  private shots = -1;
  private shotAt = -100;
  private mode?: TankState["weapon"]["mode"];
  private chargeAt = -100;
  private slams = 0;
  private time = Number.NaN;
  private buck = new Spring(16, 0.32);
  private lift = new Spring(14, 0.35);
  private climb = new Spring(12, 0.3);
  private swing = new Spring(10, 0.3);
  private twist = new Spring(9, 0.3);

  constructor(
    camera: THREE.Object3D,
    manager: THREE.LoadingManager,
    disposed: () => boolean,
  ) {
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
        if (disposed()) return;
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

  /** Still moving: a round's kick, the slide being racked or the gun settling. */
  busy(state: TankState) {
    return (
      (state.weapon.mode === "machine-gun" && this.mode !== "machine-gun") ||
      state.weapon.mg.shots !== this.shots ||
      state.time - this.chargeAt < 1.6 ||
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
    if (this.shots >= 0 && mg.shots > this.shots) {
      for (let round = this.shots + 1; round <= mg.shots; round++)
        this.round(round, mg.heat);
      this.shotAt = now;
    }
    this.shots = mg.shots;
    if (state.weapon.mode === "machine-gun" && this.mode !== "machine-gun") {
      this.chargeAt = now;
      this.slams = 0;
    }
    this.mode = state.weapon.mode;

    // Racking the slide: two pulls, each ending with the bolt slamming home.
    const t = now - this.chargeAt;
    let slide = 0;
    RACKS.forEach((rack, i) => {
      if (t >= rack.pull && t < rack.back)
        slide = ease((t - rack.pull) / (rack.back - rack.pull));
      else if (t >= rack.back && t < rack.release) slide = 1;
      else if (t >= rack.release && t < rack.release + SLAM)
        slide = 1 - (t - rack.release) / SLAM;
      if (t >= rack.release + SLAM && this.slams === i) {
        this.slams++;
        this.buck.kick(0.5);
        this.climb.kick(0.2);
        this.view.hit(0.05);
      }
    });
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
  }
}
