import * as THREE from "three";

const UPPER = 0.33;
const FORE = 0.31;
const UP = new THREE.Vector3(0, 1, 0);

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
  }
}

/**
 * One of a crew member's arms seen from his own eyes: upper arm and forearm
 * in a work-jacket sleeve and a gloved hand, posed by two-bone IK from the
 * shoulder to wherever the hand has to be. `side` is -1 for the left arm.
 */
export class CrewArm {
  readonly shoulder = new THREE.Vector3();
  readonly upper: THREE.Mesh;
  readonly fore: THREE.Mesh;
  readonly hand: THREE.Group;
  private m = new THREE.Matrix4();

  constructor(
    readonly side: number,
    materials: ArmMaterials,
    parent: THREE.Object3D,
    /** The elbow bends toward this direction. */
    readonly pole: THREE.Vector3,
  ) {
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
  }

  /**
   * Put the hand at `target`, its fingers running along `fingers` and its palm
   * facing `palm`; the elbow bends toward the pole. Out of reach, the
   * shoulder follows the hand, as a man leans into the work.
   */
  reach(target: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3) {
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
    const z = palm.clone().negate().normalize();
    const y = fingers.clone().addScaledVector(z, -fingers.dot(z)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    this.hand.quaternion.setFromRotationMatrix(this.m.makeBasis(x, y, z));
    this.hand.position.copy(target);
  }

  set visible(visible: boolean) {
    this.upper.visible = this.fore.visible = this.hand.visible = visible;
  }

  dispose() {
    for (const part of [this.upper, this.fore, this.hand])
      part.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
  }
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
