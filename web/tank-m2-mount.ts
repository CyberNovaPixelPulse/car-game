import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { TankState } from "./tank-core";
import { buildBrowning } from "./tank-vehicle-model";

/**
 * Metres the model's origin (rear face of the receiver) sits ahead of the
 * mount, which rides 0.35 m in front of the loader's eye. Keep in step with
 * MOUNT_BACK in tools/blender/m2hb.py.
 */
const MODEL_BACK = 0.1;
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

const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * The loader's Browning M2HB on the cupola pintle, seen over the sights: the
 * baked model from tools/blender/m2hb.py (procedural stand-in if it cannot
 * load), bucking back with each round and racked twice when he takes it.
 */
export class M2Mount {
  readonly group = new THREE.Group();
  /** Where flash, smoke and tracers start. */
  readonly muzzle = new THREE.Group();
  /** Where spent cases fall from the bottom of the receiver. */
  readonly eject = new THREE.Group();
  private rest = new THREE.Vector3(0.25, -0.28, -0.35);
  private handle?: THREE.Object3D;
  private handleRest = new THREE.Vector3();
  private kick = { shots: -1, at: -100 };
  private mode?: TankState["weapon"]["mode"];
  private chargeAt = -100;

  constructor(
    camera: THREE.Object3D,
    manager: THREE.LoadingManager,
    disposed: () => boolean,
  ) {
    this.group.position.copy(this.rest);
    camera.add(this.group);
    this.muzzle.position.set(0, 0, -1.68);
    this.eject.position.set(0, -0.11, -0.2);
    this.group.add(this.muzzle, this.eject);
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
        this.group.add(art);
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
        const gun = buildBrowning(this.group, steel, paint, 0, 0, 0, manager);
        gun.root.traverse((object) => {
          if (object instanceof THREE.Mesh) object.castShadow = false;
        });
      },
    );
  }

  /** Still moving: a round's buck or the slide being racked. */
  busy(state: TankState) {
    return (
      (state.weapon.mode === "machine-gun" && this.mode !== "machine-gun") ||
      state.time - this.kick.at < 0.15 ||
      state.time - this.chargeAt < 1.6
    );
  }

  /** Per frame, from the shared state. */
  update(state: TankState) {
    const now = state.time;
    const mg = state.weapon.mg;
    if (this.kick.shots >= 0 && mg.shots > this.kick.shots) this.kick.at = now;
    this.kick.shots = mg.shots;
    if (state.weapon.mode === "machine-gun" && this.mode !== "machine-gun")
      this.chargeAt = now;
    this.mode = state.weapon.mode;
    // A sharp rearward buck that settles before the next round.
    const since = now - this.kick.at;
    let kick = since >= 0 && since < 0.14 ? Math.exp(-since / 0.035) : 0;
    const t = now - this.chargeAt;
    let slide = 0;
    for (const rack of RACKS) {
      if (t >= rack.pull && t < rack.back)
        slide = ease((t - rack.pull) / (rack.back - rack.pull));
      else if (t >= rack.back && t < rack.release) slide = 1;
      else if (t >= rack.release && t < rack.release + SLAM)
        slide = 1 - (t - rack.release) / SLAM;
      // The bolt slamming home jolts the whole gun a little.
      const home = t - rack.release - SLAM;
      if (home >= 0 && home < 0.12)
        kick = Math.max(kick, 0.3 * Math.exp(-home / 0.03));
    }
    if (this.handle)
      this.handle.position.set(
        this.handleRest.x,
        this.handleRest.y,
        this.handleRest.z + SLIDE_TRAVEL * slide,
      );
    this.group.position.set(
      this.rest.x + Math.sin(this.kick.at * 97) * 0.004 * kick,
      this.rest.y + 0.008 * kick,
      this.rest.z + 0.035 * kick,
    );
    this.group.rotation.x = 0.02 * kick;
  }
}
