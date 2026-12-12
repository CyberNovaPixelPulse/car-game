import * as THREE from "three";
import { DRIVE, type TankState } from "./tank-core";
import { DRIVER_VIEW } from "./tank-driver-view";
import { DRIVING, ENGINE, TANK_RULES } from "./tank-settings";
import { ArmMaterials, CrewArm } from "./tank-crew-arm";

/**
 * The driver's compartment below the vision slit, seen from his seat: an
 * instrument panel of brass-bezelled steam gauges (speed, engine rpm, hull
 * integrity) on the front wall, the two steering-brake levers in his gloved
 * fists, and his boots on the brake and accelerator pedals.
 *
 * Purely presentation. It reads the authoritative snapshot and, for instant
 * feedback, the local driver's held keys; it never changes any rule. It lives
 * in its own small scene with its own dim lighting and is drawn over the
 * battlefield after a depth clear, so outdoor sun and sky never light it.
 *
 * Coordinates are metres in a level frame at the eye: +X right, +Y up, -Z
 * towards the nose (the render camera itself is pitched down).
 */

const SWEEP = (270 * Math.PI) / 180;
const SPEED_MAX = 40; // km/h on the dial
const RPM_MAX = 3000;

interface GaugeSpec {
  min: number;
  max: number;
  major: number;
  minor: number;
  label: (value: number) => string;
  title: string;
  sub?: string;
  zones?: { from: number; to: number; color: string }[];
  inner?: { max: number; step: number; unit: string };
}

interface Needle {
  pivot: THREE.Object3D;
  angle: number;
  velocity: number;
  target: number;
}

interface Arm {
  shoulder: THREE.Vector3;
  pole: THREE.Vector3;
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  hand: THREE.Group;
}

interface Lever {
  pivot: THREE.Group;
  pull: number;
  arm: Arm;
  /** The modelled arm (muscled sleeve, gripping glove), once loaded. */
  crew: CrewArm;
}

interface Pedal {
  hinge: THREE.Group;
  press: number;
  boot: THREE.Group;
  thigh: THREE.Mesh;
  shin: THREE.Mesh;
  hip: THREE.Vector3;
  knee: THREE.Vector3;
}

const UP = new THREE.Vector3(0, 1, 0);
const UPPER_ARM = 0.3;
const FOREARM = 0.29;
const LEVER_PIVOT = { x: 0.07, y: -1.05, z: -0.66 };
const LEVER_GRIP = { x: 0.12, y: -0.43, z: -0.47 };
const LEVER_PULL = 0.2; // radians back towards the driver at full pull
const PEDAL_X = 0.36;
const PEDAL_REST = 0.72; // pad tilt from vertical, radians
const PEDAL_TRAVEL = 0.3;

export class DriverCockpit {
  readonly scene = new THREE.Scene();
  private root = new THREE.Group();
  private level = new THREE.Matrix4().makeRotationX(DRIVER_VIEW.cameraPitch);
  private textures: THREE.Texture[] = [];
  private materials: THREE.Material[] = [];
  private speed!: Needle;
  private rpm!: Needle;
  private hull!: Needle;
  private levers: Lever[] = [];
  private armMaterials = new ArmMaterials();
  private pedals: Pedal[] = [];
  private warning!: THREE.MeshStandardMaterial;
  private engineRpm: number = ENGINE.idle;
  private lastTime = -1;
  private lastHit = -Infinity;
  private moving = false;
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private m = new THREE.Matrix4();

  constructor() {
    this.root.matrixAutoUpdate = false;
    this.scene.add(this.root);
    this.buildLights();
    this.buildShell();
    this.buildPanel();
    this.buildLevers();
    this.buildPedals();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.frustumCulled = false;
    });
  }

  /** True while a needle, lever or pedal is still travelling. */
  get busy() {
    return this.moving;
  }

  /** A short key that changes whenever the cockpit should be redrawn. */
  get pose() {
    const r = (n: number) => Math.round(n * 200);
    return [
      r(this.speed.angle),
      r(this.rpm.angle),
      r(this.hull.angle),
      ...this.levers.map((l) => r(l.pull)),
      ...this.pedals.map((p) => r(p.press)),
    ].join(",");
  }

  /** Advance the instruments and controls to this snapshot and these keys. */
  present(state: TankState, keys: number, now: number) {
    const dt =
      this.lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, now - this.lastTime));
    this.lastTime = now;
    const { tank, battle } = state;
    const alive = !battle.failed;

    // Controls follow the held keys immediately; authority still moves the hull.
    const want =
      Number(Boolean(keys & DRIVE.forward)) -
      Number(Boolean(keys & DRIVE.reverse));
    let throttle = 0;
    let brake = 0;
    if (alive && want !== 0) {
      // Asking for the other direction while still rolling: brake first.
      if (tank.speed * want < -0.15) brake = 1;
      else throttle = 1;
    }
    const pullLeft = alive && keys & DRIVE.left ? 1 : 0;
    const pullRight = alive && keys & DRIVE.right ? 1 : 0;
    let travelling = false;
    const ease = (from: number, to: number, seconds: number) => {
      const next = from + (to - from) * Math.min(1, dt / seconds);
      if (Math.abs(to - next) > 0.004) travelling = true;
      return Math.abs(to - next) < 0.001 ? to : next;
    };
    this.levers[0].pull = ease(this.levers[0].pull, pullLeft, 0.12);
    this.levers[1].pull = ease(this.levers[1].pull, pullRight, 0.12);
    this.pedals[0].press = ease(this.pedals[0].press, brake, 0.1);
    this.pedals[1].press = ease(this.pedals[1].press, throttle, 0.14);

    // Engine speed: what the sound model does, driven by the pedal instead
    // of acceleration so it leads the hull like a real throttle.
    const speedFraction = Math.min(1, Math.abs(tank.speed) / DRIVING.forward);
    const turning = Math.max(this.levers[0].pull, this.levers[1].pull);
    const effort = Math.min(
      1,
      0.45 * speedFraction +
        0.45 * this.pedals[1].press +
        0.15 * turning +
        (tank.blocked ? 0.4 * this.pedals[1].press : 0),
    );
    const rpmTarget = alive
      ? ENGINE.idle + (ENGINE.governed - ENGINE.idle) * effort
      : 0;
    const spool = rpmTarget > this.engineRpm ? 2.8 : alive ? 1.6 : 0.9;
    this.engineRpm += (rpmTarget - this.engineRpm) * Math.min(1, dt * spool);

    this.speed.target = dial(Math.abs(tank.speed) * 3.6, 0, SPEED_MAX);
    this.rpm.target = dial(this.engineRpm, 0, RPM_MAX);
    this.hull.target = dial(Math.max(0, tank.hp), 0, TANK_RULES.maxHp);
    if (battle.lastHitAt !== this.lastHit) {
      // A hit slams through the panel: every needle jumps.
      if (this.lastHit !== -Infinity && battle.lastHitAt > this.lastHit)
        for (const needle of [this.speed, this.rpm, this.hull])
          needle.velocity += (Math.random() - 0.5) * 9;
      this.lastHit = battle.lastHitAt;
    }
    for (const needle of [this.speed, this.rpm, this.hull])
      if (spring(needle, dt)) travelling = true;
    // The running radial shakes the panel; the needles shiver with it.
    const shiver =
      alive && this.engineRpm > 200
        ? 0.004 + 0.006 * (this.engineRpm / ENGINE.governed)
        : 0;
    for (const needle of [this.speed, this.rpm, this.hull])
      needle.pivot.rotation.z = -(
        needle.angle +
        (Math.random() - 0.5) * shiver * (needle === this.hull ? 0.3 : 1)
      );

    // Low hull integrity lights the red warning jewel; it blinks.
    const critical = alive && tank.hp <= TANK_RULES.maxHp * 0.25;
    this.warning.emissiveIntensity = critical
      ? Math.sin(now * 9) > 0
        ? 2.6
        : 0.3
      : 0.05;
    if (critical) travelling = true;

    for (const lever of this.levers) this.poseLever(lever);
    for (const pedal of this.pedals) this.posePedal(pedal);
    this.moving = travelling;
  }

  /** Draw over the battlefield from the same (pitched, shaken) camera. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    camera.updateMatrixWorld();
    this.root.matrix.copy(camera.matrixWorld).multiply(this.level);
    this.root.updateMatrixWorld(true);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, camera);
    renderer.autoClear = autoClear;
  }

  dispose() {
    // The modelled arms share the loaded model; they leave before the rest.
    for (const lever of this.levers) lever.crew.dispose();
    this.armMaterials.dispose();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
  }

  private mat(
    color: number,
    roughness: number,
    metalness = 0,
    extra: THREE.MeshStandardMaterialParameters = {},
  ) {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      ...extra,
    });
    this.materials.push(material);
    return material;
  }

  private add(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    parent: THREE.Object3D = this.root,
  ) {
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  private buildLights() {
    // Cold daylight leaking in through the slit, a little bounce off the
    // white enamel, and the warm panel lamp.
    this.scene.add(new THREE.HemisphereLight(0xa6b2be, 0x24201a, 0.75));
    const slit = new THREE.DirectionalLight(0xcfdae4, 1.1);
    slit.position.set(-0.1, 0.25, -1);
    slit.target.position.set(0, -0.7, -0.2);
    this.root.add(slit, slit.target);
    const lamp = new THREE.PointLight(0xffdcae, 0.07, 0.8, 2);
    lamp.position.set(0, -0.24, -0.47);
    this.root.add(lamp);
  }

  /** Front wall under the slit, the sloping glacis, floor, side wall and the
   * big rounded transmission housing to the driver's right. */
  private buildShell() {
    const both = { side: THREE.DoubleSide };
    const enamel = this.mat(0x8f8a79, 0.78, 0.05, both);
    const floor = this.mat(0x34322b, 0.92, 0.2, both);
    const casting = this.mat(0x434935, 0.7, 0.35, both);
    const wallTop = -0.245;
    const wallBottom = -0.47;
    const front = this.add(
      new THREE.PlaneGeometry(1.7, wallTop - wallBottom),
      enamel,
    );
    front.position.set(0.18, (wallTop + wallBottom) / 2, -0.6);
    // The glacis slopes forward and down to the floor ahead of the pedals.
    const glacisFrom = new THREE.Vector3(0, wallBottom, -0.6);
    const glacisTo = new THREE.Vector3(0, -1.15, -1.35);
    const run = glacisFrom.distanceTo(glacisTo);
    const glacis = this.add(new THREE.PlaneGeometry(1.7, run), enamel);
    glacis.position.set(
      0.18,
      (glacisFrom.y + glacisTo.y) / 2,
      (glacisFrom.z + glacisTo.z) / 2,
    );
    glacis.rotation.x = Math.atan2(
      glacisFrom.z - glacisTo.z,
      glacisFrom.y - glacisTo.y,
    );
    const ground = this.add(new THREE.PlaneGeometry(1.9, 1.7), floor);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0.25, -1.15, -0.5);
    const side = this.add(new THREE.PlaneGeometry(1.0, 0.9), enamel);
    side.rotation.y = Math.PI / 2;
    side.position.set(-0.62, -0.7, -0.15);
    // Rounded top half of the housing, its axis along the hull.
    const housing = new THREE.CylinderGeometry(
      0.36,
      0.36,
      1.3,
      24,
      1,
      false,
      0,
      Math.PI,
    );
    housing.rotateX(Math.PI / 2);
    housing.rotateZ(Math.PI / 2);
    const transmission = this.add(housing, casting);
    transmission.position.set(0.82, -0.98, -0.6);
    const skirt = this.add(new THREE.BoxGeometry(0.72, 0.17, 1.3), casting);
    skirt.position.set(0.82, -1.065, -0.6);
    // Ribs cast into the housing.
    for (const z of [-0.2, -0.5, -0.8, -1.1]) {
      const rib = this.add(
        new THREE.TorusGeometry(0.365, 0.014, 6, 20, Math.PI),
        casting,
      );
      rib.position.set(0.82, -0.98, z);
    }
  }

  private buildPanel() {
    const plate = this.mat(0x3c4230, 0.62, 0.45);
    const rivet = this.mat(0x5d6249, 0.45, 0.6);
    const panel = this.add(new THREE.BoxGeometry(0.72, 0.215, 0.018), plate);
    panel.position.set(0, -0.355, -0.588);
    for (const x of [-0.34, 0.34])
      for (const y of [-0.262, -0.448]) {
        const head = this.add(new THREE.SphereGeometry(0.008, 8, 6), rivet);
        head.position.set(x, y, -0.578);
      }
    // Lamp hood above the centre gauge.
    const hood = this.add(new THREE.BoxGeometry(0.07, 0.02, 0.05), plate);
    hood.position.set(0, -0.255, -0.565);

    const y = -0.33;
    const z = -0.575;
    const radius = 0.068;
    this.speed = this.gauge(
      {
        min: 0,
        max: SPEED_MAX,
        major: 10,
        minor: 2,
        label: (v) => String(v),
        title: "KM/H",
        sub: "SPEED",
        inner: { max: SPEED_MAX / 1.609, step: 5, unit: "M.P.H." },
      },
      new THREE.Vector3(-0.205, y, z),
      radius,
      "時速",
    );
    this.rpm = this.gauge(
      {
        min: 0,
        max: RPM_MAX / 100,
        major: 5,
        minor: 1,
        label: (v) => String(v),
        title: "R.P.M.",
        sub: "× 100",
        zones: [
          { from: ENGINE.governed / 100, to: RPM_MAX / 100, color: "#b3261e" },
        ],
      },
      new THREE.Vector3(0, y, z),
      radius,
      "引擎轉速",
    );
    this.hull = this.gauge(
      {
        min: 0,
        max: TANK_RULES.maxHp,
        major: 20,
        minor: 5,
        label: (v) => String(v),
        title: "HULL",
        sub: "%",
        zones: [
          { from: 0, to: 25, color: "#b3261e" },
          { from: 25, to: 50, color: "#c98a1c" },
        ],
      },
      new THREE.Vector3(0.205, y, z),
      radius,
      "生命值",
    );
    // Ignition switch, starter button and the red warning jewel.
    const steel = this.mat(0x8a8c82, 0.35, 0.85);
    for (const x of [-0.325, -0.3]) {
      const toggle = this.add(
        new THREE.CylinderGeometry(0.004, 0.005, 0.03, 8),
        steel,
      );
      toggle.rotation.x = Math.PI / 2 + 0.5;
      toggle.position.set(x, -0.43, -0.568);
    }
    const button = this.add(
      new THREE.CylinderGeometry(0.009, 0.009, 0.012, 14),
      this.mat(0x1c1c1a, 0.5),
    );
    button.rotation.x = Math.PI / 2;
    button.position.set(0.31, -0.43, -0.574);
    this.warning = this.mat(0x7a1610, 0.25, 0, {
      emissive: 0xff2a14,
      emissiveIntensity: 0.05,
    });
    const jewel = this.add(
      new THREE.SphereGeometry(0.011, 14, 10),
      this.warning,
    );
    jewel.position.set(0.325, -0.4, -0.575);
    jewel.scale.z = 0.6;
  }

  /** A brass-bezelled steam gauge: aged ivory face, black spade needle. */
  private gauge(
    spec: GaugeSpec,
    at: THREE.Vector3,
    radius: number,
    placard: string,
  ): Needle {
    const brass = this.mat(0xb5904f, 0.32, 0.9);
    const steel = this.mat(0x2b2c28, 0.55, 0.6);
    const group = new THREE.Group();
    group.position.copy(at);
    this.root.add(group);
    const cup = this.add(
      new THREE.CylinderGeometry(radius + 0.01, radius + 0.012, 0.04, 32),
      steel,
      group,
    );
    cup.rotation.x = Math.PI / 2;
    cup.position.z = -0.02;
    const map = dialTexture(spec);
    this.textures.push(map);
    const face = this.add(
      new THREE.CircleGeometry(radius, 48),
      this.mat(0xffffff, 0.55, 0, {
        map,
        emissive: 0xffffff,
        emissiveMap: map,
        emissiveIntensity: 0.16,
      }),
      group,
    );
    face.position.z = 0.001;
    const bezel = this.add(
      new THREE.TorusGeometry(radius + 0.004, 0.0075, 10, 48),
      brass,
      group,
    );
    bezel.position.z = 0.006;
    const pivot = new THREE.Group();
    pivot.position.z = 0.006;
    group.add(pivot);
    const shape = new THREE.Shape();
    const r = radius;
    shape.moveTo(-0.0035, -0.16 * r);
    shape.lineTo(-0.0028, 0.55 * r);
    shape.lineTo(-0.0055, 0.62 * r); // spade
    shape.lineTo(0, 0.86 * r);
    shape.lineTo(0.0055, 0.62 * r);
    shape.lineTo(0.0028, 0.55 * r);
    shape.lineTo(0.0035, -0.16 * r);
    shape.closePath();
    const needle = this.add(
      new THREE.ShapeGeometry(shape),
      this.mat(0x111111, 0.35, 0.3, { side: THREE.DoubleSide }),
      pivot,
    );
    needle.position.z = 0.001;
    const weight = this.add(
      new THREE.CircleGeometry(0.0085, 16),
      needle.material as THREE.Material,
      pivot,
    );
    weight.position.set(0, -0.16 * r, 0.001);
    const hub = this.add(
      new THREE.CylinderGeometry(0.0055, 0.0065, 0.006, 16),
      brass,
      group,
    );
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 0.009;
    // Domed glass: a faint sheen and the lamp's crescent reflection.
    const glare = glareTexture();
    this.textures.push(glare);
    const glass = this.add(
      new THREE.CircleGeometry(radius, 40),
      new THREE.MeshBasicMaterial({
        map: glare,
        transparent: true,
        depthWrite: false,
        opacity: 0.55,
        toneMapped: false,
      }),
      group,
    );
    this.materials.push(glass.material as THREE.Material);
    glass.position.z = 0.012;
    glass.renderOrder = 2;
    // Engraved brass placard under the gauge, so a player can read it.
    const label = placardTexture(placard);
    this.textures.push(label);
    const plate = this.add(
      new THREE.PlaneGeometry(0.1, 0.026),
      this.mat(0xffffff, 0.4, 0.75, {
        map: label,
        emissive: 0xffffff,
        emissiveMap: label,
        emissiveIntensity: 0.08,
      }),
    );
    plate.position.set(at.x, at.y - radius - 0.03, at.z + 0.002);
    for (const side of [-1, 1]) {
      const screw = this.add(new THREE.SphereGeometry(0.003, 6, 4), brass);
      screw.position.set(
        at.x + side * 0.045,
        at.y - radius - 0.03,
        at.z + 0.004,
      );
    }
    const zero = dial(spec.min, spec.min, spec.max);
    return { pivot, angle: zero, velocity: 0, target: zero };
  }

  /** Two steering-brake levers rising from the floor between the knees,
   * each in a gloved fist. Pulling one back brakes that track. */
  private buildLevers() {
    const steel = this.mat(0x55574f, 0.42, 0.8);
    const rubber = this.mat(0x151412, 0.85, 0);
    const sleeve = this.mat(0x4e5034, 0.95);
    const glove = this.mat(0x5b3d25, 0.75);
    const cuff = this.mat(0x48492f, 0.95);
    const grip = new THREE.Vector3(LEVER_GRIP.x, LEVER_GRIP.y, LEVER_GRIP.z);
    for (const side of [-1, 1]) {
      const base = new THREE.Vector3(
        side * LEVER_PIVOT.x,
        LEVER_PIVOT.y,
        LEVER_PIVOT.z,
      );
      const top = grip.clone().setX(side * LEVER_GRIP.x);
      const pivot = new THREE.Group();
      pivot.position.copy(base);
      this.root.add(pivot);
      const length = top.distanceTo(base);
      const lean = top.clone().sub(base).normalize();
      // The lever is built along local +Y and leaned once into place.
      const lever = new THREE.Group();
      lever.quaternion.setFromUnitVectors(UP, lean);
      pivot.add(lever);
      const rod = this.add(
        new THREE.CylinderGeometry(0.012, 0.016, length, 12),
        steel,
        lever,
      );
      rod.position.y = length / 2;
      const handle = this.add(
        new THREE.CylinderGeometry(0.019, 0.019, 0.13, 14),
        rubber,
        lever,
      );
      handle.position.y = length - 0.02;
      const cap = this.add(
        new THREE.SphereGeometry(0.02, 12, 8),
        rubber,
        lever,
      );
      cap.position.y = length + 0.045;
      // Ratchet latch and the quadrant it rides in.
      const latch = this.add(
        new THREE.BoxGeometry(0.012, 0.09, 0.02),
        steel,
        lever,
      );
      latch.position.set(0, length - 0.16, 0.022);
      const quadrant = this.add(
        new THREE.BoxGeometry(0.05, 0.12, 0.2),
        this.mat(0x3a3d31, 0.6, 0.5),
      );
      quadrant.position.set(base.x, base.y - 0.02, base.z);
      const hand = fist(glove, cuff);
      hand.position.y = length - 0.015;
      hand.scale.setScalar(0.9);
      lever.add(hand);
      const upper = this.add(
        new THREE.CylinderGeometry(0.05, 0.06, 1, 12),
        sleeve,
      );
      const fore = this.add(
        new THREE.CylinderGeometry(0.038, 0.05, 1, 12),
        sleeve,
      );
      // Elbows hang low and close in, so the forearms drop nearly
      // straight down and leave the boots in view.
      const pole = new THREE.Vector3(side * 0.35, -1, 0.35).normalize();
      this.levers.push({
        pivot,
        pull: 0,
        arm: {
          shoulder: new THREE.Vector3(side * 0.19, -0.33, 0.12),
          pole,
          upper,
          fore,
          hand,
        },
        crew: new CrewArm(side, this.armMaterials, this.root, pole, {
          lengths: { upper: UPPER_ARM, fore: FOREARM },
          artOnly: true,
        }),
      });
    }
  }

  /** Brake under the left boot, accelerator under the right, hinged at the heel. */
  private buildPedals() {
    const steel = this.mat(0x4b4d45, 0.5, 0.7);
    const tread = this.mat(0x2a2a27, 0.7, 0.6);
    const trouser = this.mat(0x4a4a33, 0.95);
    const legging = this.mat(0x8d8063, 0.92);
    const leather = this.mat(0x3b2618, 0.6, 0);
    for (const side of [-1, 1]) {
      const accelerator = side > 0;
      const hinge = new THREE.Group();
      hinge.position.set(side * PEDAL_X, -1.12, -0.85);
      this.root.add(hinge);
      // Pad along local +Y (up and forward once tilted), face towards local +Z.
      const width = accelerator ? 0.075 : 0.11;
      const length = accelerator ? 0.28 : 0.2;
      const pad = this.add(
        new THREE.BoxGeometry(width, length, 0.012),
        steel,
        hinge,
      );
      pad.position.set(0, length / 2 + 0.02, 0);
      for (let i = 0; i < 5; i++) {
        const ridge = this.add(
          new THREE.BoxGeometry(width - 0.01, 0.006, 0.005),
          tread,
          hinge,
        );
        ridge.position.set(0, 0.05 + i * (length / 5.5), 0.008);
      }
      const bracket = this.add(
        new THREE.BoxGeometry(width + 0.02, 0.04, 0.04),
        steel,
      );
      bracket.position.set(side * PEDAL_X, -1.13, -0.85);
      // Service boot with canvas leggings, sole on the pad.
      const boot = new THREE.Group();
      boot.position.set(0, 0.0, 0.012);
      hinge.add(boot);
      const sole = this.add(
        new THREE.BoxGeometry(0.105, 0.3, 0.022),
        this.mat(0x1b1410, 0.9),
        boot,
      );
      sole.position.set(0, 0.13, 0.011);
      const upper = this.add(
        new THREE.CapsuleGeometry(0.048, 0.2, 4, 12),
        leather,
        boot,
      );
      upper.position.set(0, 0.13, 0.062);
      upper.scale.set(1.05, 1, 0.85);
      const toe = this.add(
        new THREE.SphereGeometry(0.05, 14, 10),
        leather,
        boot,
      );
      toe.position.set(0, 0.25, 0.05);
      toe.scale.set(1, 0.8, 0.75);
      const ankle = this.add(
        new THREE.CylinderGeometry(0.052, 0.058, 0.11, 12),
        legging,
        boot,
      );
      ankle.position.set(0, 0.06, 0.12);
      ankle.rotation.x = -0.9;
      const thigh = this.add(
        new THREE.CylinderGeometry(0.075, 0.085, 1, 12),
        trouser,
      );
      const shin = this.add(
        new THREE.CylinderGeometry(0.056, 0.068, 1, 12),
        legging,
      );
      this.pedals.push({
        hinge,
        press: 0,
        boot,
        thigh,
        shin,
        hip: new THREE.Vector3(side * 0.22, -0.82, 0.02),
        knee: new THREE.Vector3(side * 0.33, -0.6, -0.5),
      });
    }
  }

  private poseLever(lever: Lever) {
    lever.pivot.rotation.x = LEVER_PULL * lever.pull;
    lever.pivot.updateMatrixWorld(true);
    const hand = lever.arm.hand;
    const { crew } = lever;
    if (crew.modelled) {
      // The modelled glove closes round the rubber handle: knuckles forward,
      // thumb up the lever, palm toward the driver's middle.
      hand.visible = lever.arm.upper.visible = lever.arm.fore.visible = false;
      this.root.updateMatrixWorld();
      const toRoot = this.m.copy(this.root.matrixWorld).invert();
      const centre = this.root.worldToLocal(
        hand.localToWorld(new THREE.Vector3(0, -0.005, 0)),
      );
      const along = (x: number, y: number, z: number) =>
        new THREE.Vector3(x, y, z)
          .transformDirection(hand.matrixWorld)
          .transformDirection(toRoot);
      crew.shoulder.copy(lever.arm.shoulder);
      crew.hold(centre, along(0, 0, -1), along(-crew.side, 0, 0), "grip");
      crew.shape("grip");
      return;
    }
    // Wrist sits behind the fist, towards the driver.
    const wrist = hand.localToWorld(this.v.set(0, -0.035, 0.075));
    this.root.worldToLocal(wrist);
    reach(lever.arm, wrist.clone());
  }

  private posePedal(pedal: Pedal) {
    pedal.hinge.rotation.x = -(PEDAL_REST + PEDAL_TRAVEL * pedal.press);
    pedal.hinge.updateMatrixWorld(true);
    const ankle = pedal.boot.localToWorld(this.v.set(0, 0.06, 0.14));
    this.root.worldToLocal(ankle);
    const knee = this.w.copy(pedal.knee);
    knee.z -= 0.05 * pedal.press;
    knee.y -= 0.02 * pedal.press;
    segment(pedal.thigh, pedal.hip, knee);
    segment(pedal.shin, knee, ankle);
  }
}

/** Value to needle angle, clockwise from straight up. */
function dial(value: number, min: number, max: number) {
  const t = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return -SWEEP / 2 + SWEEP * t;
}

/** Damped needle: a little overshoot, like a real movement. True if moving. */
function spring(needle: Needle, dt: number) {
  const k = 110;
  const c = 12;
  let left = dt;
  while (left > 1e-6) {
    const step = Math.min(1 / 120, left);
    needle.velocity +=
      (k * (needle.target - needle.angle) - c * needle.velocity) * step;
    needle.angle += needle.velocity * step;
    left -= step;
  }
  return (
    Math.abs(needle.target - needle.angle) > 0.003 ||
    Math.abs(needle.velocity) > 0.02
  );
}

function segment(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  const d = to.clone().sub(from);
  mesh.position.copy(from).addScaledVector(d, 0.5);
  mesh.scale.set(1, d.length(), 1);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
}

/** Two-bone arm from shoulder to wrist, elbow bent towards the pole. */
function reach(arm: Arm, target: THREE.Vector3) {
  const shoulder = arm.shoulder.clone();
  const limit = UPPER_ARM + FOREARM - 0.01;
  const toHand = target.clone().sub(shoulder);
  let distance = toHand.length();
  if (distance > limit) {
    shoulder.addScaledVector(toHand.normalize(), distance - limit);
    distance = limit;
  }
  const dir = target.clone().sub(shoulder).normalize();
  const along =
    (distance * distance + UPPER_ARM * UPPER_ARM - FOREARM * FOREARM) /
    (2 * distance);
  const lift = Math.sqrt(Math.max(0, UPPER_ARM * UPPER_ARM - along * along));
  const bend = arm.pole
    .clone()
    .addScaledVector(dir, -arm.pole.dot(dir))
    .normalize();
  const elbow = shoulder
    .clone()
    .addScaledVector(dir, along)
    .addScaledVector(bend, lift);
  segment(arm.upper, shoulder, elbow);
  segment(arm.fore, elbow, target);
}

/** A gloved fist closed round a vertical grip along local Y; knuckles face
 * forward (-Z), the wrist is towards the driver (+Z). */
function fist(glove: THREE.Material, cuff: THREE.Material) {
  const hand = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.035), glove);
  palm.position.set(0, -0.005, 0.038);
  hand.add(palm);
  for (let i = 0; i < 4; i++) {
    const curl = new THREE.TorusGeometry(0.03, 0.0115, 8, 12, Math.PI * 1.15);
    curl.rotateX(-Math.PI / 2);
    curl.rotateY(-0.075 * Math.PI);
    const finger = new THREE.Mesh(curl, glove);
    finger.position.y = 0.032 - i * 0.022;
    finger.scale.set(1.05, 1, 1.15);
    hand.add(finger);
  }
  const thumb = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.012, 0.045, 3, 8),
    glove,
  );
  thumb.position.set(0, 0.05, 0.012);
  thumb.rotation.set(Math.PI / 2 - 0.4, 0, 0);
  hand.add(thumb);
  const wrist = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.045, 0.09, 12),
    cuff,
  );
  wrist.rotation.x = Math.PI / 2 - 0.35;
  wrist.position.set(0, -0.025, 0.075);
  hand.add(wrist);
  return hand;
}

function canvas(width: number, height: number) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  return { element, c: element.getContext("2d")! };
}

function texture(element: HTMLCanvasElement) {
  const map = new THREE.CanvasTexture(element);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

/** Period steam-gauge face: aged ivory, black engraved numerals. */
function dialTexture(spec: GaugeSpec) {
  const size = 512;
  const { element, c } = canvas(size, size);
  const mid = size / 2;
  const R = size / 2;
  const face = c.createRadialGradient(mid, mid * 0.85, R * 0.1, mid, mid, R);
  face.addColorStop(0, "#f1e8d0");
  face.addColorStop(0.75, "#e3d6b2");
  face.addColorStop(1, "#b8a57a");
  c.fillStyle = face;
  c.fillRect(0, 0, size, size);
  // Age: foxing spots and a tobacco tint at the rim.
  let seed = spec.max * 13 + 5;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 60; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * R * 0.95;
    const r = 2 + rand() * 9;
    const g = c.createRadialGradient(
      mid + Math.cos(a) * d,
      mid + Math.sin(a) * d,
      0,
      mid + Math.cos(a) * d,
      mid + Math.sin(a) * d,
      r,
    );
    g.addColorStop(0, `rgba(120, 88, 40, ${0.05 + rand() * 0.12})`);
    g.addColorStop(1, "rgba(120, 88, 40, 0)");
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
  }
  const at = (angle: number, radius: number) => ({
    x: mid + Math.sin(angle) * radius,
    y: mid - Math.cos(angle) * radius,
  });
  const angleOf = (value: number) => dial(value, spec.min, spec.max);
  // Coloured bands just inside the ticks.
  for (const zone of spec.zones ?? []) {
    c.strokeStyle = zone.color;
    c.lineWidth = R * 0.07;
    c.beginPath();
    c.arc(
      mid,
      mid,
      R * 0.8,
      angleOf(zone.from) - Math.PI / 2,
      angleOf(zone.to) - Math.PI / 2,
    );
    c.stroke();
  }
  c.strokeStyle = "#16130e";
  c.lineCap = "butt";
  c.lineWidth = 3;
  c.beginPath();
  c.arc(
    mid,
    mid,
    R * 0.9,
    angleOf(spec.min) - Math.PI / 2,
    angleOf(spec.max) - Math.PI / 2,
  );
  c.stroke();
  for (let v = spec.min; v <= spec.max + 1e-6; v += spec.minor) {
    const major = Math.abs(v / spec.major - Math.round(v / spec.major)) < 1e-6;
    const a = angleOf(v);
    const from = at(a, R * (major ? 0.74 : 0.82));
    const to = at(a, R * 0.9);
    c.lineWidth = major ? 7 : 3;
    c.beginPath();
    c.moveTo(from.x, from.y);
    c.lineTo(to.x, to.y);
    c.stroke();
    if (major) {
      const p = at(a, R * 0.56);
      c.fillStyle = "#16130e";
      c.font = `bold ${R * 0.2}px Georgia, "Times New Roman", serif`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(spec.label(v), p.x, p.y);
    }
  }
  if (spec.inner) {
    // Small red second scale, like a dual-unit speedometer.
    c.fillStyle = "#8e1f16";
    c.strokeStyle = "#8e1f16";
    c.font = `bold ${R * 0.1}px Georgia, serif`;
    for (let v = 0; v <= spec.inner.max + 1e-6; v += spec.inner.step) {
      const a = angleOf((v / spec.inner.max) * spec.max);
      const p = at(a, R * 0.33);
      c.fillText(String(v), p.x, p.y);
    }
    c.font = `${R * 0.075}px Georgia, serif`;
    c.fillText(spec.inner.unit, mid, mid + R * 0.15);
  }
  c.fillStyle = "#16130e";
  c.font = `bold ${R * 0.13}px Georgia, "Times New Roman", serif`;
  c.textAlign = "center";
  c.fillText(spec.title, mid, mid + R * 0.42);
  if (spec.sub) {
    c.font = `${R * 0.095}px Georgia, serif`;
    c.fillText(spec.sub, mid, mid + R * 0.6);
  }
  c.font = `${R * 0.06}px Georgia, serif`;
  c.fillText("ORDNANCE DEPT.", mid, mid - R * 0.3);
  // Darkened rim where the bezel shades the face.
  const rim = c.createRadialGradient(mid, mid, R * 0.86, mid, mid, R);
  rim.addColorStop(0, "rgba(40, 30, 15, 0)");
  rim.addColorStop(1, "rgba(40, 30, 15, 0.55)");
  c.fillStyle = rim;
  c.fillRect(0, 0, size, size);
  return texture(element);
}

function glareTexture() {
  const size = 128;
  const { element, c } = canvas(size, size);
  c.fillStyle = "rgba(200, 215, 225, 0.06)";
  c.fillRect(0, 0, size, size);
  const g = c.createRadialGradient(44, 34, 4, 44, 34, 46);
  g.addColorStop(0, "rgba(255, 246, 225, 0.55)");
  g.addColorStop(1, "rgba(255, 246, 225, 0)");
  c.fillStyle = g;
  c.beginPath();
  c.ellipse(46, 36, 40, 18, -0.6, 0, Math.PI * 2);
  c.fill();
  return texture(element);
}

function placardTexture(text: string) {
  const { element, c } = canvas(256, 64);
  const g = c.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, "#c9a463");
  g.addColorStop(0.5, "#a9823f");
  g.addColorStop(1, "#7d5e2a");
  c.fillStyle = g;
  c.fillRect(0, 0, 256, 64);
  c.strokeStyle = "rgba(40, 26, 8, 0.6)";
  c.lineWidth = 3;
  c.strokeRect(4, 4, 248, 56);
  c.fillStyle = "#1e140a";
  c.font = 'bold 36px "Noto Serif TC", "PMingLiU", serif';
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, 128, 34);
  return texture(element);
}
