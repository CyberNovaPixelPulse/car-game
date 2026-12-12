import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

let art: Promise<THREE.Object3D | undefined> | undefined;

/** The gunner's figure (tools/blender/crew_commander.py), loaded once. */
function loadArt(manager?: THREE.LoadingManager) {
  // Only a page can fetch the model; elsewhere he is simply not drawn.
  if (typeof window === "undefined") return Promise.resolve(undefined);
  art ??= new Promise((resolve) => {
    new GLTFLoader(manager).load(
      "/art/crew/commander.glb",
      (gltf) => resolve(gltf.scene.getObjectByName("commander") ?? undefined),
      undefined,
      () => resolve(undefined),
    );
  });
  return art;
}

/**
 * The gunner as the loader sees him from the roof: standing in the
 * commander's hatch, head and chest out, riding the turret round. His head
 * turns where he is looking (turret.look) and tips with his sight. Only the
 * loader's view draws him; the gunner's own camera is at his eyes.
 */
export class CommanderFigure {
  private readonly root = new THREE.Group();
  private head?: THREE.Object3D;
  private rest = new THREE.Quaternion();
  private turn = new THREE.Quaternion();
  private euler = new THREE.Euler(0, 0, 0, "YXZ");
  private disposed = false;

  constructor(turret: THREE.Object3D, manager?: THREE.LoadingManager) {
    // The hatch ring's centre in the turret's frame (sherman.py): 0.32 m
    // right of and 0.32 m behind the ring centre, on the roof 0.82 m over it.
    this.root.position.set(0.32, 0.82, 0.32);
    this.root.visible = false;
    turret.add(this.root);
    void loadArt(manager).then((model) => {
      if (!model || this.disposed) return;
      const figure = model.clone(true);
      figure.position.set(0, 0, 0);
      figure.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });
      this.head = figure.getObjectByName("commander_head");
      if (this.head) this.rest.copy(this.head.quaternion);
      this.root.add(figure);
    });
  }

  /** `look` is the gunner's head turned off the gun (right positive); `pitch` his sight's. */
  pose(visible: boolean, look: number, pitch: number) {
    this.root.visible = visible;
    if (!visible || !this.head) return;
    this.euler.set(Math.max(-0.4, Math.min(0.4, pitch)) * 0.7, -look, 0);
    this.head.quaternion
      .copy(this.rest)
      .multiply(this.turn.setFromEuler(this.euler));
  }

  /** Geometry and textures are shared with the cached model; only detach. */
  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
  }
}
