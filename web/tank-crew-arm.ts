import * as THREE from "three";
import { disposeArt } from "./tank-art-materials";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const UPPER = 0.33;
const FORE = 0.31;
const UP = new THREE.Vector3(0, 1, 0);

/** Hand shapes the modelled glove carries (tools/blender/crew_hands.py). */
export type HandShape = "relaxed" | "grip" | "cradle" | "fist" | "hook";
/**
 * Where, in the glove's own frame (palm -Z, fingers +Y, origin at the wrist),
 * each holding shape closes on what it holds: the axis of a 38 mm handle
 * (grip) and of a 75 mm case (cradle), both running across the palm along X,
 * and the crook of the hooked fingers. The model's markers replace the first
 * two once it has loaded.
 */
const HELD: Record<"grip" | "cradle" | "hook", THREE.Vector3> = {
  grip: new THREE.Vector3(0, 0.074, -0.035),
  cradle: new THREE.Vector3(0, 0.056, -0.0585),
  hook: new THREE.Vector3(0, 0.125, -0.024),
};

interface ArmArt {
  glove: Record<string, THREE.Mesh>;
  upper: THREE.Mesh;
  fore: THREE.Mesh;
}
let art: Promise<ArmArt | undefined> | undefined;

/** The modelled sleeves and gloves, loaded once for every arm. */
function loadArt(manager?: THREE.LoadingManager) {
  // Only a page can fetch the model; elsewhere the stand-ins remain.
  if (typeof window === "undefined") return Promise.resolve(undefined);
  art ??= new Promise<ArmArt | undefined>((resolve) => {
    new GLTFLoader(manager).load(
      "/art/crew/hands.glb",
      (gltf) => {
        const mesh = (name: string) => {
          const o = gltf.scene.getObjectByName(name);
          return o instanceof THREE.Mesh ? o : undefined;
        };
        const left = mesh("glove_L"),
          right = mesh("glove_R"),
          upper = mesh("sleeve_upper"),
          fore = mesh("sleeve_fore");
        if (!left || !right || !upper || !fore) {
          disposeArt(gltf.scene);
          return resolve(undefined);
        }
        for (const key of ["grip", "cradle"] as const) {
          const marker = gltf.scene.getObjectByName(`glove_R_${key}`);
          if (marker) HELD[key].copy(marker.position);
        }
        for (const m of [left, right, upper, fore]) {
          m.removeFromParent();
          m.position.set(0, 0, 0);
          m.quaternion.identity();
          m.castShadow = true;
          m.receiveShadow = true;
          m.frustumCulled = false;
        }
        resolve({ glove: { "-1": left, "1": right }, upper, fore });
      },
      undefined,
      () => resolve(undefined),
    );
  }).then((loaded) => {
    if (!loaded) art = undefined;
    return loaded;
  });
  return art;
}

/** Work-jacket sleeves and leather gloves, shared by a crew member's arms. */
export class ArmMaterials {
  private all: THREE.Material[] = [];
  readonly sleeve = this.mat(0x5a5a3c, 0.95);
  readonly cuff = this.mat(0x4a4a30, 0.95);
  readonly glove = this.mat(0x5b3d25, 0.75);
  readonly seam = this.mat(0x3b2716, 0.8);

  private mat(color: number, roughness: number) {
    const material = new THREE.MeshStandardMaterial({ color, roughness });
    this.all.push(material);
    return material;
  }

  dispose() {
    for (const m of this.all) m.dispose();
    this.all.length = 0;
  }
}

/**
 * One of a crew member's arms seen from his own eyes: upper arm and forearm
 * in the tanker jacket's sleeve and a gloved hand, posed by two-bone IK from
 * the shoulder to wherever the hand has to be. `side` is -1 for the left arm.
 * Primitive stand-ins show until the modelled arm (muscled sleeves, a leather
 * glove whose fingers close in its hand shapes) has loaded.
 */
export class CrewArm {
  readonly shoulder = new THREE.Vector3();
  readonly upper: THREE.Mesh;
  readonly fore: THREE.Mesh;
  readonly hand: THREE.Group;
  private art?: { upper: THREE.Mesh; fore: THREE.Mesh; glove: THREE.Mesh };
  private lengths: { upper: number; fore: number };
  private artOnly: boolean;
  private shown = true;
  private disposed = false;
  private shapes: [HandShape, HandShape, number] = ["relaxed", "relaxed", 0];
  private posed?: [
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
    THREE.Quaternion,
  ];
  private m = new THREE.Matrix4();

  constructor(
    readonly side: number,
    materials: ArmMaterials,
    private parent: THREE.Object3D,
    /** The elbow bends toward this direction. */
    readonly pole: THREE.Vector3,
    options: {
      lengths?: { upper: number; fore: number };
      /** Show nothing until the modelled arm has loaded. */
      artOnly?: boolean;
      manager?: THREE.LoadingManager;
    } = {},
  ) {
    this.lengths = options.lengths ?? { upper: UPPER, fore: FORE };
    this.artOnly = !!options.artOnly;
    this.upper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.058, 0.07, 1, 12),
      materials.sleeve,
    );
    this.fore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.058, 1, 12),
      materials.sleeve,
    );
    this.hand = buildHand(side, materials);
    for (const part of [this.upper, this.fore]) {
      part.castShadow = true;
      parent.add(part);
    }
    parent.add(this.hand);
    if (this.artOnly) this.showPrimitive(false);
    void loadArt(options.manager).then((loaded) => {
      if (!loaded || this.disposed) return;
      const upper = loaded.upper.clone(),
        fore = loaded.fore.clone(),
        glove = loaded.glove[String(this.side)].clone();
      // Three installs a per-renderer morph texture disposer on this geometry.
      // A shared glove would keep old renderers alive across role changes.
      glove.geometry = glove.geometry.clone();
      // A cabin and an exterior renderer can alternate on the same page.
      // Keep their material uniforms independent, sharing only the source maps.
      const material = (glove.material as THREE.Material).clone();
      upper.material = fore.material = glove.material = material;
      // The sleeves carry the forearm's outer muscle on their +X side, which
      // is the outside of a left arm; a right arm wears them mirrored.
      if (this.side > 0) upper.scale.x = fore.scale.x = -1;
      upper.scale.y = this.lengths.upper / UPPER;
      fore.scale.y = this.lengths.fore / FORE;
      this.art = { upper, fore, glove };
      this.parent.add(upper, fore, glove);
      this.showPrimitive(false);
      this.setShape();
      // Never drawn before it has been posed (it would sit on the eye).
      upper.visible = fore.visible = glove.visible = this.shown && !!this.posed;
      if (this.posed) this.place(...this.posed);
    });
  }

  /** True once the modelled arm is showing. */
  get modelled() {
    return !!this.art;
  }

  /** The glove's hand shape: `shape`, or `mix` (0 to 1) of the way to `toward`. */
  shape(shape: HandShape, toward: HandShape = shape, mix = 0) {
    this.shapes = [shape, toward, mix];
    this.setShape();
  }

  /**
   * Close the hand on something: the place where `shape` holds (a handle, a
   * case or a hooked knob, its axis across the palm) goes to `point`, with
   * fingers and palm facing as in reach.
   */
  hold(
    point: THREE.Vector3,
    fingers: THREE.Vector3,
    palm: THREE.Vector3,
    shape: keyof typeof HELD,
    toward: keyof typeof HELD = shape,
    mix = 0,
  ) {
    const { x, y, z } = basis(fingers, palm);
    const held = HELD[shape]
      .clone()
      .lerp(HELD[toward], THREE.MathUtils.clamp(mix, 0, 1));
    const wrist = point
      .clone()
      .addScaledVector(x, -held.x * this.side)
      .addScaledVector(y, -held.y)
      .addScaledVector(z, -held.z);
    this.reach(wrist, fingers, palm);
  }

  /**
   * Put the hand at `target`, its fingers running along `fingers` and its palm
   * facing `palm`; the elbow bends toward the pole. Out of reach, the
   * shoulder follows the hand, as a man leans into the work.
   */
  reach(target: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3) {
    const { upper: UPPER, fore: FORE } = this.lengths;
    const reach = UPPER + FORE - 0.02;
    const toHand = target.clone().sub(this.shoulder);
    let distance = toHand.length();
    if (distance > reach) {
      this.shoulder.addScaledVector(toHand.normalize(), distance - reach);
      toHand.copy(target).sub(this.shoulder);
      distance = reach;
    }
    const dir = toHand.clone().normalize();
    const along =
      (distance * distance + UPPER * UPPER - FORE * FORE) / (2 * distance);
    const lift = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
    const bend = this.pole
      .clone()
      .addScaledVector(dir, -this.pole.dot(dir))
      .normalize();
    const elbow = this.shoulder
      .clone()
      .addScaledVector(dir, along)
      .addScaledVector(bend, lift);
    segment(this.upper, this.shoulder, elbow);
    segment(this.fore, elbow, target);
    // Palm normal (-Z) faces `palm`; fingers (+Y) run along `fingers`.
    const { x, y, z } = basis(fingers, palm);
    this.hand.quaternion.setFromRotationMatrix(this.m.makeBasis(x, y, z));
    this.hand.position.copy(target);
    this.posed = [
      this.shoulder.clone(),
      elbow,
      target.clone(),
      this.hand.quaternion.clone(),
    ];
    if (this.art) {
      this.place(...this.posed);
      const { upper, fore, glove } = this.art;
      upper.visible = fore.visible = glove.visible = this.shown;
    }
  }

  set visible(visible: boolean) {
    this.shown = visible;
    if (this.art) {
      const { upper, fore, glove } = this.art;
      upper.visible = fore.visible = glove.visible = visible && !!this.posed;
    } else if (!this.artOnly) this.showPrimitive(visible);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.art) {
      this.art.glove.geometry.dispose();
      (this.art.glove.material as THREE.Material).dispose();
      for (const part of Object.values(this.art)) part.removeFromParent();
    }
    for (const part of [this.upper, this.fore, this.hand]) {
      part.removeFromParent();
      part.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
  }

  private showPrimitive(visible: boolean) {
    this.upper.visible = this.fore.visible = this.hand.visible = visible;
  }

  private setShape() {
    const glove = this.art?.glove;
    const weights = glove?.morphTargetInfluences;
    const names = glove?.morphTargetDictionary;
    if (!weights || !names) return;
    const [shape, toward, mix] = this.shapes;
    const k = THREE.MathUtils.clamp(mix, 0, 1);
    weights.fill(0);
    if (names[shape] !== undefined) weights[names[shape]] += 1 - k;
    if (names[toward] !== undefined) weights[names[toward]] += k;
  }

  /** Pose the modelled sleeves (inside of the elbow toward -Z) and glove. */
  private place(
    shoulder: THREE.Vector3,
    elbow: THREE.Vector3,
    wrist: THREE.Vector3,
    hand: THREE.Quaternion,
  ) {
    const { upper, fore, glove } = this.art!;
    const outward = this.pole;
    sleeve(upper, shoulder, elbow, wrist.clone().sub(elbow), outward, this.m);
    sleeve(fore, elbow, wrist, shoulder.clone().sub(elbow), outward, this.m);
    glove.position.copy(wrist);
    glove.quaternion.copy(hand);
  }
}

/** Palm normal (-Z) facing `palm`, fingers (+Y) along `fingers`. */
function basis(fingers: THREE.Vector3, palm: THREE.Vector3) {
  const z = palm.clone().negate().normalize();
  const y = fingers.clone().addScaledVector(z, -fingers.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return { x, y, z };
}

/**
 * A modelled sleeve from `from` to `to` (its +Y), with the inside of the
 * elbow (its -Z) toward `inside`; a straight arm bends away from `outward`.
 */
function sleeve(
  mesh: THREE.Mesh,
  from: THREE.Vector3,
  to: THREE.Vector3,
  inside: THREE.Vector3,
  outward: THREE.Vector3,
  m: THREE.Matrix4,
) {
  const y = to.clone().sub(from).normalize();
  let z = inside.clone().addScaledVector(y, -inside.dot(y));
  if (z.lengthSq() < 1e-6)
    z = outward.clone().negate().addScaledVector(y, outward.dot(y));
  z.normalize().negate();
  const x = new THREE.Vector3().crossVectors(y, z);
  mesh.position.copy(from);
  // A mirrored sleeve keeps its scale; the basis only turns it.
  mesh.quaternion.setFromRotationMatrix(m.makeBasis(x, y, z));
}

function segment(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  const d = to.clone().sub(from);
  mesh.position.copy(from).addScaledVector(d, 0.5);
  mesh.scale.set(1, d.length(), 1);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
}

/** Gloved hand: palm faces local -Z, fingers point local +Y. */
function buildHand(side: number, materials: ArmMaterials) {
  const { glove, seam, cuff } = materials;
  const hand = new THREE.Group();
  const palm = new THREE.Mesh(
    new THREE.BoxGeometry(0.085, 0.095, 0.035),
    glove,
  );
  palm.position.y = 0.02;
  hand.add(palm);
  const wrist = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.046, 0.07, 10),
    cuff,
  );
  wrist.position.y = -0.05;
  hand.add(wrist);
  // Four fingers in two joints, curled towards the palm as if gripping.
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.021;
    const length = [0.045, 0.05, 0.048, 0.038][i];
    const base = new THREE.Group();
    base.position.set(x, 0.068, 0);
    base.rotation.x = -0.45;
    const first = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.0105, length, 3, 8),
      glove,
    );
    first.position.y = length / 2;
    base.add(first);
    const tip = new THREE.Group();
    tip.position.y = length;
    tip.rotation.x = -0.75;
    const second = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.0095, length * 0.7, 3, 8),
      glove,
    );
    second.position.y = length * 0.35;
    tip.add(second);
    base.add(tip);
    hand.add(base);
  }
  const thumb = new THREE.Group();
  thumb.position.set(-side * 0.045, 0.0, -0.01);
  thumb.rotation.set(-0.5, 0, side * 0.9);
  const thumbMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.012, 0.05, 3, 8),
    glove,
  );
  thumbMesh.position.y = 0.03;
  thumb.add(thumbMesh);
  hand.add(thumb);
  // Stitched back seam reads as a work glove rather than a mitten.
  const stitch = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.08, 0.004),
    seam,
  );
  stitch.position.set(0, 0.02, 0.019);
  hand.add(stitch);
  hand.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  return hand;
}
