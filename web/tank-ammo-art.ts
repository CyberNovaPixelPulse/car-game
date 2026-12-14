import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/**
 * The 75 mm rounds and the projectiles in flight, built in Blender by
 * tools/blender/ammo.py (US M61 APC-T, M48 HE, M64 WP, the M18 brass case,
 * German 7.5 cm / 8.8 cm Pzgr.39). Every piece has its axis along -Z, nose
 * first; complete rounds and the spent case put the case base at z = +0.30,
 * flying projectiles put their base (and tracer) at the origin.
 *
 * Loaded once and shared by every scene: instances share geometry and
 * textures, so a scene must take its instances out of its graph before it
 * disposes its own art.
 */
export type AmmoPiece =
  | "round_ap"
  | "round_he"
  | "round_smoke"
  | "case_spent"
  | "shell_ap"
  | "shell_he"
  | "shell_smoke"
  | "shell_pzgr75"
  | "shell_pzgr88";

const URL = "/art/ammo/shells.glb";
const loader = new GLTFLoader();
let request: Promise<THREE.Object3D | null> | undefined;
let art: THREE.Object3D | null | undefined;

/** Start (or join) the shared download; a renderer's barrier waits for it. */
export function loadAmmo(manager?: THREE.LoadingManager) {
  request ??= loader
    .loadAsync(URL)
    .then((gltf) => {
      gltf.scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      return gltf.scene as THREE.Object3D;
    })
    .catch((error: unknown) => {
      console.warn("砲彈模型載入失敗，改用簡易外形。", error);
      return null;
    })
    .then((scene) => {
      if (!scene) request = undefined;
      art = scene ?? undefined;
      return scene;
    });
  if (manager && art === undefined) {
    manager.itemStart(URL);
    void request.then(() => manager.itemEnd(URL));
  }
  return request;
}

/**
 * A rendered material holds its renderer's dispose callback. Never render
 * the global library's materials directly: a departed renderer would stay
 * reachable. Share one clone per source within a single renderer instead.
 */
export class SceneAmmo {
  private readonly materials = new Map<THREE.Material, THREE.Material>();

  private local = (source: THREE.Material) => {
    let material = this.materials.get(source);
    if (!material) {
      material = source.clone();
      this.materials.set(source, material);
    }
    return material;
  };

  piece(name: AmmoPiece, library = art) {
    const source = library?.getObjectByName(name);
    if (!source) return undefined;
    const copy = source.clone();
    copy.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.material = Array.isArray(object.material)
        ? object.material.map(this.local)
        : this.local(object.material);
    });
    copy.position.set(0, 0, 0);
    copy.quaternion.identity();
    copy.scale.set(1, 1, 1);
    return copy;
  }

  dispose() {
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
  }
}
