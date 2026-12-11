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
 * materials, so a scene must take its instances out of its graph before it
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
      art = scene;
      return scene;
    });
  if (manager && art === undefined) {
    manager.itemStart(URL);
    void request.then(() => manager.itemEnd(URL));
  }
  return request;
}

/** A fresh instance of one piece, or undefined until the art has arrived. */
export function ammoPiece(name: AmmoPiece): THREE.Object3D | undefined {
  const source = art?.getObjectByName(name);
  if (!source) return undefined;
  const copy = source.clone();
  copy.position.set(0, 0, 0);
  copy.quaternion.identity();
  copy.scale.set(1, 1, 1);
  return copy;
}
