import * as THREE from "three";

/** What a round struck, which decides how its sparks fly. */
export type SparkSurface = "armour" | "cover" | "ground" | "bullet" | "blast";

export interface SparkBurst {
  at: THREE.Vector3;
  /** The way the struck face looks (unit). */
  normal: THREE.Vector3;
  /** The way the round was travelling (unit): sparks fan out along its ricochet. */
  incoming?: THREE.Vector3;
  surface: SparkSurface;
  /** Calibre and violence: 1 for a 75 mm round. */
  scale?: number;
}

const GRAVITY = 9.81;
/**
 * Air drag on a fleck of molten steel: deceleration = DRAG / radius × speed²
 * (3·ρair·Cd / 8·ρsteel), so the finest sparks lose their speed within a few
 * metres while the heavy drops sail on.
 */
const DRAG = 2.7e-5;
/** Seconds the eye (and a camera's shutter) smears a spark along its path. */
const SHUTTER = 1 / 50;
/** Heat lost per bounce off the ground. */
const QUENCH = 0.8;

const random = (min: number, max: number) => min + Math.random() * (max - min);
/** Many small, few large: spread evenly in the logarithm. */
const spread = (min: number, max: number) =>
  min * Math.pow(max / min, Math.random());

/**
 * Hot metal sparks, simulated one at a time. Each leaves the strike white-hot,
 * loses its speed to the air (the finest fastest), falls, skips off the
 * ground, and cools through yellow and orange to a dull red before going
 * dark; some steel flecks burst into little forks as their carbon burns.
 * Each is drawn as the streak it smears across one shutter interval, its
 * light spread along that streak, with a soft glow round the hot core.
 * Aged on the snapshot clock like the other battle effects.
 */
export class SparkShower {
  readonly mesh: THREE.Mesh;
  /** Ground height under a point; the battlefield's terrain on Hill 192. */
  ground: (x: number, z: number) => number = () => 0;
  private count = 0;
  private p: Float32Array;
  private v: Float32Array;
  private radius: Float32Array;
  private heat: Float32Array;
  private cool: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private burst: Float32Array;
  private bounces: Uint8Array;
  private glow: Float32Array;
  private head: THREE.InstancedBufferAttribute;
  private tail: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  private geometry: THREE.InstancedBufferGeometry;
  private material: THREE.ShaderMaterial;
  private births: number[][] = [];

  constructor(private capacity: number) {
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.radius = new Float32Array(capacity);
    this.heat = new Float32Array(capacity);
    this.cool = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.burst = new Float32Array(capacity);
    this.bounces = new Uint8Array(capacity);
    this.glow = new Float32Array(capacity);
    const geometry = new THREE.InstancedBufferGeometry();
    // x runs tail (0) to head (1), y across the streak.
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0],
        3,
      ),
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const attribute = (items: number) =>
      new THREE.InstancedBufferAttribute(
        new Float32Array(capacity * items),
        items,
      ).setUsage(THREE.DynamicDrawUsage);
    this.head = attribute(3);
    this.tail = attribute(3);
    this.tint = attribute(4);
    geometry.setAttribute("head", this.head);
    geometry.setAttribute("tail", this.tail);
    geometry.setAttribute("tint", this.tint);
    geometry.instanceCount = 0;
    this.geometry = geometry;
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: { viewport: { value: new THREE.Vector2(1920, 1080) } },
      vertexShader: `attribute vec3 head;
        attribute vec3 tail;
        attribute vec4 tint;
        uniform vec2 viewport;
        varying vec3 vColour;
        varying vec2 vAt;
        varying float vLength;
        varying float vCore;
        varying float vHalo;
        void main() {
          vec4 b = projectionMatrix * modelViewMatrix * vec4(head, 1.0);
          vec4 a = projectionMatrix * modelViewMatrix * vec4(tail, 1.0);
          if (b.w < 0.05) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          // A tail behind the lens is cut back to just in front of it.
          if (a.w < 0.05) a = mix(b, a, (b.w - 0.05) / max(1e-4, b.w - a.w));
          vec2 halfView = viewport * 0.5;
          vec2 sa = a.xy / a.w * halfView;
          vec2 sb = b.xy / b.w * halfView;
          vec2 d = sb - sa;
          float len = length(d);
          vec2 along = len > 1e-3 ? d / len : vec2(1.0, 0.0);
          vec2 across = vec2(-along.y, along.x);
          // Core: the spark's apparent size, never thinner than a pixel.
          // Keep near-camera sparks from blooming across the entire view.
          float core = clamp(tint.a * projectionMatrix[1][1] * halfView.y / b.w, 0.9, 4.0);
          float halo = core * 4.0;
          vec2 at = mix(sa - along * halo, sb + along * halo, position.x)
            + across * position.y * halo;
          float z = mix(a.z / a.w, b.z / b.w, position.x);
          // w = 1 keeps the streak's coordinates linear across the screen.
          gl_Position = vec4(at / halfView, z, 1.0);
          vAt = vec2(mix(-halo, len + halo, position.x), position.y * halo);
          vLength = len;
          vCore = core;
          vHalo = halo;
          // The light of one shutter interval is spread along the streak.
          vColour = tint.rgb * smoothstep(0.3, 1.5, b.w) / (1.0 + len / (core * 12.0));
        }`,
      fragmentShader: `varying vec3 vColour;
        varying vec2 vAt;
        varying float vLength;
        varying float vCore;
        varying float vHalo;
        void main() {
          float off = max(0.0, max(-vAt.x, vAt.x - vLength));
          float d2 = off * off + vAt.y * vAt.y;
          float light = exp(-d2 / (vCore * vCore)) + 0.16 * exp(-d2 / (vHalo * vHalo * 0.35));
          if (light < 0.003) discard;
          gl_FragColor = vec4(vColour * light, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  get alive() {
    return this.count;
  }

  setResolution(width: number, height: number) {
    this.material.uniforms.viewport.value.set(width, height);
  }

  /** Throw the sparks of one strike. `density` follows the scene quality. */
  emit(b: SparkBurst, density = 1) {
    const s = b.scale ?? 1;
    const n = b.normal.clone().normalize();
    const fan = b.incoming
      ? b.incoming
          .clone()
          .addScaledVector(n, -2 * b.incoming.dot(n))
          .normalize()
          .lerp(n, 0.3)
          .normalize()
      : n.clone();
    const count = (k: number) => Math.round(k * s * density);
    const dir = (axis: THREE.Vector3, focus: number) => {
      // A random way out of the face, gathered round `axis` by `focus`.
      const u = new THREE.Vector3(random(-1, 1), random(-1, 1), random(-1, 1));
      if (u.lengthSq() < 1e-4) u.set(0, 1, 0);
      u.normalize();
      if (u.dot(n) < 0) u.addScaledVector(n, -2 * u.dot(n));
      return u.addScaledVector(axis, focus).normalize();
    };
    const spark = (
      d: THREE.Vector3,
      speed: number,
      radius: number,
      heat: number,
      cool: number,
      life: number,
      burst = 0,
      glow = 1,
    ) =>
      this.spawn(
        b.at,
        d.multiplyScalar(speed),
        radius,
        heat,
        cool,
        life,
        Math.random() < burst ? random(0.04, 0.3) : -1,
        glow,
      );
    switch (b.surface) {
      case "armour":
        // The ricochet fan: the brightest, fastest streaks.
        for (let i = 0; i < count(110); i++)
          spark(
            dir(fan, 2.2),
            spread(18, 70) * Math.sqrt(s),
            spread(0.00025, 0.0009),
            random(0.88, 1),
            random(1.6, 3.2),
            random(0.6, 1.6),
            0.22,
          );
        // Spall torn off the face, flying every way out of it.
        for (let i = 0; i < count(60); i++)
          spark(
            dir(n, 0.4),
            spread(6, 30),
            spread(0.0003, 0.0012),
            random(0.8, 1),
            random(1.2, 2.4),
            random(0.8, 2),
            0.3,
          );
        // Molten drops that fall glowing and roll on the ground.
        for (let i = 0; i < count(9); i++)
          spark(
            dir(n, 0.6)
              .add(new THREE.Vector3(0, -0.4, 0))
              .normalize(),
            random(1.5, 7),
            random(0.0016, 0.003),
            0.97,
            random(0.45, 0.8),
            random(2.5, 4),
            0,
            1.6,
          );
        break;
      case "bullet":
        for (let i = 0; i < count(14); i++)
          spark(
            dir(fan, 1.6),
            spread(12, 42),
            spread(0.0002, 0.0006),
            random(0.8, 1),
            random(2.5, 4.5),
            random(0.25, 0.7),
            0.1,
          );
        break;
      case "cover":
        for (let i = 0; i < count(35); i++)
          spark(
            dir(n, 0.5),
            spread(8, 35),
            spread(0.0003, 0.0008),
            random(0.7, 0.9),
            random(2.5, 4),
            random(0.3, 0.9),
            0.05,
          );
        break;
      case "ground":
        for (let i = 0; i < count(10); i++)
          spark(
            dir(n, 1.5),
            spread(8, 22),
            spread(0.0003, 0.0007),
            random(0.65, 0.85),
            random(3, 5),
            random(0.2, 0.6),
          );
        break;
      case "blast":
        // Casing fragments thrown out of the fireball.
        for (let i = 0; i < count(90); i++)
          spark(
            dir(n, 0.5),
            spread(30, 110),
            spread(0.0005, 0.0014),
            random(0.9, 1),
            random(1, 2),
            random(1, 2.4),
            0.25,
          );
        break;
    }
  }

  private spawn(
    at: THREE.Vector3 | number[],
    velocity: THREE.Vector3 | number[],
    radius: number,
    heat: number,
    cool: number,
    life: number,
    burst: number,
    glow: number,
  ) {
    // When full, take over a random spark rather than lose the strike.
    const i =
      this.count < this.capacity
        ? this.count++
        : Math.floor(Math.random() * this.capacity);
    const a = at instanceof THREE.Vector3 ? at.toArray() : at;
    const v = velocity instanceof THREE.Vector3 ? velocity.toArray() : velocity;
    this.p.set(a, i * 3);
    this.v.set(v, i * 3);
    this.radius[i] = radius;
    this.heat[i] = heat;
    this.cool[i] = cool;
    this.age[i] = 0;
    this.life[i] = life;
    this.burst[i] = burst;
    this.bounces[i] = 0;
    this.glow[i] = glow;
  }

  clear() {
    this.count = 0;
    this.geometry.instanceCount = 0;
  }

  step(dt: number) {
    if (dt <= 0 && this.count === 0) return;
    let i = 0;
    while (i < this.count) {
      const j = i * 3;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i] || this.heat[i] < 0.03) {
        this.remove(i);
        continue;
      }
      let vx = this.v[j],
        vy = this.v[j + 1],
        vz = this.v[j + 2];
      const speed = Math.hypot(vx, vy, vz);
      if (speed > 1e-4) {
        const slow = Math.min(
          speed,
          (DRAG / this.radius[i]) * speed * speed * dt,
        );
        const k = 1 - slow / speed;
        vx *= k;
        vy *= k;
        vz *= k;
      }
      vy -= GRAVITY * dt;
      let x = this.p[j] + vx * dt,
        y = this.p[j + 1] + vy * dt,
        z = this.p[j + 2] + vz * dt;
      const floor = this.ground(x, z) + 0.01;
      if (y < floor) {
        y = floor;
        if (vy < 0) {
          // Skips off the ground, losing speed and heat each time.
          this.bounces[i]++;
          vy = -vy * random(0.2, 0.42);
          vx *= random(0.45, 0.7);
          vz *= random(0.45, 0.7);
          this.heat[i] *= QUENCH;
          if (this.bounces[i] > 3 || Math.hypot(vx, vy, vz) < 0.5) {
            vx = vy = vz = 0;
            // Lying in the grass it dies quickly.
            this.cool[i] = Math.max(this.cool[i], 2.5);
          }
        }
      }
      this.p[j] = x;
      this.p[j + 1] = y;
      this.p[j + 2] = z;
      this.v[j] = vx;
      this.v[j + 1] = vy;
      this.v[j + 2] = vz;
      this.heat[i] *= Math.exp(-this.cool[i] * dt);
      if (this.burst[i] > 0 && this.age[i] >= this.burst[i]) {
        // The fleck's carbon flashes off: a little fork of fresh sparks.
        this.burst[i] = -1;
        const forks = 3 + Math.floor(Math.random() * 4);
        for (let k = 0; k < forks; k++) {
          const a = random(0, Math.PI * 2),
            c = random(-1, 1),
            r = Math.sqrt(1 - c * c),
            out = random(5, 13);
          this.births.push([
            x,
            y,
            z,
            vx * 0.35 + Math.cos(a) * r * out,
            vy * 0.35 + c * out,
            vz * 0.35 + Math.sin(a) * r * out,
            this.radius[i] * 0.55,
            Math.min(1, this.heat[i] + 0.15),
            this.cool[i] * 1.8,
            random(0.12, 0.35),
          ]);
        }
        this.heat[i] *= 0.6;
      }
      i++;
    }
    for (const b of this.births)
      this.spawn(b.slice(0, 3), b.slice(3, 6), b[6], b[7], b[8], b[9], -1, 1);
    this.births.length = 0;
    this.write();
  }

  private remove(i: number) {
    const last = this.count - 1;
    if (i !== last) {
      const move3 = (a: Float32Array) =>
        a.copyWithin(i * 3, last * 3, last * 3 + 3);
      move3(this.p);
      move3(this.v);
      for (const a of [
        this.radius,
        this.heat,
        this.cool,
        this.age,
        this.life,
        this.burst,
        this.glow,
      ])
        a[i] = a[last];
      this.bounces[i] = this.bounces[last];
    }
    this.count--;
  }

  private colour = [0, 0, 0];

  private write() {
    this.geometry.instanceCount = this.count;
    if (!this.count) return;
    const c = this.colour;
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      const smear = Math.min(this.age[i], SHUTTER);
      this.head.setXYZ(i, this.p[j], this.p[j + 1], this.p[j + 2]);
      this.tail.setXYZ(
        i,
        this.p[j] - this.v[j] * smear,
        this.p[j + 1] - this.v[j + 1] * smear,
        this.p[j + 2] - this.v[j + 2] * smear,
      );
      const h = this.heat[i];
      incandescence(h, c);
      // Radiance climbs steeply with temperature; drops glow larger.
      const light = 4.5 * Math.pow(h, 2.4);
      this.tint.setXYZW(
        i,
        c[0] * light,
        c[1] * light,
        c[2] * light,
        (0.0035 + this.radius[i] * 2.2) * this.glow[i],
      );
    }
    for (const a of [this.head, this.tail, this.tint]) {
      a.needsUpdate = true;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Colour of glowing steel from white-hot (1) to barely red (0), linear RGB. */
const RAMP: [number, number, number, number][] = [
  [0, 0.2, 0.02, 0],
  [0.2, 0.62, 0.12, 0.02],
  [0.4, 0.95, 0.32, 0.05],
  [0.6, 1, 0.55, 0.16],
  [0.8, 1, 0.78, 0.42],
  [1, 1, 0.93, 0.78],
];
export function incandescence(heat: number, out: number[]) {
  const h = Math.max(0, Math.min(1, heat));
  let k = 1;
  while (k < RAMP.length - 1 && RAMP[k][0] < h) k++;
  const [h0, r0, g0, b0] = RAMP[k - 1];
  const [h1, r1, g1, b1] = RAMP[k];
  const t = (h - h0) / (h1 - h0);
  out[0] = r0 + (r1 - r0) * t;
  out[1] = g0 + (g1 - g0) * t;
  out[2] = b0 + (b1 - b0) * t;
  return out;
}
