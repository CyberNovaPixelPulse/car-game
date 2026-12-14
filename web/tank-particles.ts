import * as THREE from "three";

export const random = (min: number, max: number) =>
  min + Math.random() * (max - min);

/**
 * Sprite cells in the two atlases rendered by tools/fx/make_fx_textures.py:
 * glow.png (additive, RGB on black) and smoke.png (lit, straight alpha).
 * Pixel rectangles with rows from the top; `flipbook` plays its cells over a
 * particle's life, otherwise each particle picks one cell at random.
 */
export const ATLAS = {
  glow: { url: "/art/fx/glow.png", w: 2048, h: 2048 },
  smoke: { url: "/art/fx/smoke.png", w: 2048, h: 1024 },
} as const;
/**
 * Cells baked by tools/fx/make_fx_textures.py, then the volumetric ones by
 * tools/fx/make_explosion_textures.py: the rolling `fireball` flipbook, the
 * billowing `smoke` lit from above and the same lit from below by fire
 * (`firelit`), and `spray`, fingers of thrown earth along +u (they run along
 * the particle's flight).
 */
const SPRITES = {
  fire: { x: 0, y: 0, w: 1024, h: 1024, cols: 8, rows: 8, flipbook: true },
  fireball: {
    x: 0,
    y: 1024,
    w: 2048,
    h: 1024,
    cols: 8,
    rows: 4,
    flipbook: true,
  },
  flash: { x: 1024, y: 0, w: 512, h: 512, cols: 2, rows: 2 },
  glow: { x: 1536, y: 0, w: 256, h: 256, cols: 1, rows: 1 },
  ring: { x: 1792, y: 0, w: 256, h: 256, cols: 1, rows: 1 },
  spark: { x: 1536, y: 256, w: 512, h: 128, cols: 1, rows: 1 },
  smoke: { x: 0, y: 0, w: 1024, h: 1024, cols: 4, rows: 4, lit: true },
  dirt: { x: 1024, y: 0, w: 512, h: 512, cols: 2, rows: 2, lit: true },
  firelit: { x: 1536, y: 0, w: 512, h: 512, cols: 2, rows: 2, lit: true },
  spray: { x: 1024, y: 512, w: 1024, h: 512, cols: 2, rows: 2 },
} as const;
type SpriteName = keyof typeof SPRITES;
const SPRITE_NAMES = Object.keys(SPRITES) as SpriteName[];

interface Spawn {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  size: [number, number];
  /** Start and end colour; alpha is the fourth channel. */
  from: [number, number, number, number];
  to: [number, number, number, number];
  /** Velocity damping per second. */
  drag?: number;
  /** Downward acceleration; negative rises. */
  gravity?: number;
  spin?: number;
  /** Atlas cell; defaults to the system's own (glow puff or lit smoke). */
  sprite?: SpriteName;
  /** Seconds of travel smeared behind the particle (sparks, streaks). */
  stretch?: number;
  /**
   * Seconds it travels unseen before showing: soot that takes over from a
   * flame moves with it until the flame chokes, then appears where it is.
   */
  delay?: number;
}

/**
 * CPU-simulated, GPU-drawn camera-facing quads (instanced), with per-particle
 * atlas cell or flipbook frame, size, tint and spin; sparks stretch along
 * their screen-space velocity. Lit smoke keeps its baked top light upright.
 */
export class Particles {
  readonly mesh: THREE.Mesh;
  /** Ground height under a point; falling particles land on it. */
  ground: (x: number, z: number) => number = () => 0;
  /** Air the particles are carried on as their drag slows them. */
  wind = new THREE.Vector3();
  private count = 0;
  private pos: Float32Array;
  private vel: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private size: Float32Array;
  private from: Float32Array;
  private to: Float32Array;
  private drag: Float32Array;
  private gravity: Float32Array;
  private spin: Float32Array;
  private sprite: Uint8Array;
  private cell: Uint16Array;
  private stretch: Float32Array;
  private outPos: THREE.InstancedBufferAttribute;
  private outSize: THREE.InstancedBufferAttribute;
  private outTint: THREE.InstancedBufferAttribute;
  private outAngle: THREE.InstancedBufferAttribute;
  private outRect: THREE.InstancedBufferAttribute;
  private outMotion: THREE.InstancedBufferAttribute;
  private geometry: THREE.InstancedBufferGeometry;
  private material: THREE.ShaderMaterial;

  constructor(
    private capacity: number,
    map: THREE.Texture,
    private atlas: { w: number; h: number },
    private fallback: SpriteName,
    additive: boolean,
  ) {
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.size = new Float32Array(capacity * 2);
    this.from = new Float32Array(capacity * 4);
    this.to = new Float32Array(capacity * 4);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.spin = new Float32Array(capacity * 2);
    this.sprite = new Uint8Array(capacity);
    this.cell = new Uint16Array(capacity);
    this.stretch = new Float32Array(capacity);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
        3,
      ),
    );
    geometry.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2),
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const attribute = (items: number) =>
      new THREE.InstancedBufferAttribute(
        new Float32Array(capacity * items),
        items,
      ).setUsage(THREE.DynamicDrawUsage);
    this.outPos = attribute(3);
    this.outSize = attribute(1);
    this.outTint = attribute(4);
    this.outAngle = attribute(1);
    this.outRect = attribute(4);
    this.outMotion = attribute(4);
    geometry.setAttribute("offset", this.outPos);
    geometry.setAttribute("size", this.outSize);
    geometry.setAttribute("tint", this.outTint);
    geometry.setAttribute("angle", this.outAngle);
    geometry.setAttribute("rect", this.outRect);
    geometry.setAttribute("motion", this.outMotion);
    geometry.instanceCount = 0;
    this.geometry = geometry;
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: !additive,
      // Additive glow close to the lens is damped so the gunner's own shot
      // reads as a flash, not a white screen.
      uniforms: {
        map: { value: map },
        nearGlow: { value: additive ? 0.35 : 1 },
      },
      vertexShader: `attribute vec3 offset;
        attribute float size;
        attribute vec4 tint;
        attribute float angle;
        attribute vec4 rect;
        attribute vec4 motion;
        uniform float nearGlow;
        varying vec4 vTint;
        varying vec2 vUv;
        void main() {
          vec4 view = modelViewMatrix * vec4(offset, 1.0);
          float depth = max(0.05, -view.z);
          // Fade puffs that sit on the lens instead of filling the screen.
          vTint = vec4(tint.rgb, tint.a * smoothstep(0.6, 2.4, depth) * mix(nearGlow, 1.0, smoothstep(2.0, 8.0, depth)));
          vec2 across = vec2(cos(angle), sin(angle));
          float span = size;
          if (motion.w > 0.0) {
            // Sparks: the quad runs along the screen-space velocity.
            vec2 v = (modelViewMatrix * vec4(motion.xyz, 0.0)).xy;
            float speed = length(v);
            if (speed > 0.001) {
              across = v / speed;
              span = size + speed * motion.w;
            }
          }
          vec2 up = vec2(-across.y, across.x);
          view.xy += across * position.x * span + up * position.y * size;
          gl_Position = projectionMatrix * view;
          vUv = rect.xy + uv * rect.zw;
        }`,
      fragmentShader: `uniform sampler2D map;
        varying vec4 vTint;
        varying vec2 vUv;
        void main() {
          vec4 texel = texture2D(map, vUv);
          float alpha = texel.a * vTint.a;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(vTint.rgb * texel.rgb, alpha);
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 3 : 2;
  }

  get alive() {
    return this.count;
  }

  spawn(s: Spawn) {
    // When full, recycle a random slot rather than dropping the blast.
    const i =
      this.count < this.capacity
        ? this.count++
        : Math.floor(Math.random() * this.capacity);
    this.pos.set([s.position.x, s.position.y, s.position.z], i * 3);
    this.vel.set([s.velocity.x, s.velocity.y, s.velocity.z], i * 3);
    this.age[i] = -(s.delay ?? 0);
    this.life[i] = s.life;
    this.size.set(s.size, i * 2);
    this.from.set(s.from, i * 4);
    this.to.set(s.to, i * 4);
    this.drag[i] = s.drag ?? 0;
    this.gravity[i] = s.gravity ?? 0;
    const name = s.sprite ?? this.fallback;
    const sprite = SPRITES[name];
    this.sprite[i] = SPRITE_NAMES.indexOf(name);
    this.cell[i] = Math.floor(Math.random() * sprite.cols * sprite.rows);
    this.stretch[i] = s.stretch ?? 0;
    // Baked top light must stay roughly upright; glows can turn any way.
    const lit = "lit" in sprite && sprite.lit;
    this.spin.set(
      lit
        ? [random(-0.3, 0.3), (s.spin ?? random(-0.4, 0.4)) * 0.3]
        : [Math.random() * Math.PI * 2, s.spin ?? random(-1, 1)],
      i * 2,
    );
  }

  clear() {
    this.count = 0;
    this.geometry.instanceCount = 0;
  }

  step(dt: number) {
    if (!this.count) return;
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.move(this.count - 1, i);
        this.count--;
        continue;
      }
      const damping = Math.exp(-this.drag[i] * dt);
      for (let k = 0; k < 3; k++) {
        // Drag slows a particle to the wind's speed, not to a standstill.
        const air = k === 0 ? this.wind.x : k === 1 ? this.wind.y : this.wind.z;
        this.vel[i * 3 + k] = air + (this.vel[i * 3 + k] - air) * damping;
        this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
      }
      this.vel[i * 3 + 1] -= this.gravity[i] * dt;
      // Debris bounces off the ground once instead of sinking through it.
      if (this.gravity[i] > 0 && this.vel[i * 3 + 1] < 0) {
        const floor = this.ground(this.pos[i * 3], this.pos[i * 3 + 2]) + 0.05;
        if (this.pos[i * 3 + 1] < floor) {
          this.pos[i * 3 + 1] = floor;
          this.vel[i * 3 + 1] *= -0.25;
          this.vel[i * 3] *= 0.5;
          this.vel[i * 3 + 2] *= 0.5;
        }
      }
      this.spin[i * 2] += this.spin[i * 2 + 1] * dt;
      const shown = this.age[i] >= 0;
      const t = shown ? this.age[i] / this.life[i] : 0;
      // Quick fade-in, eased fade-out; nothing while still delayed.
      const envelope = shown ? Math.min(1, t / 0.06) * (1 - t * t) : 0;
      this.outPos.setXYZ(
        i,
        this.pos[i * 3],
        this.pos[i * 3 + 1],
        this.pos[i * 3 + 2],
      );
      this.outSize.setX(
        i,
        this.size[i * 2] +
          (this.size[i * 2 + 1] - this.size[i * 2]) * Math.sqrt(t),
      );
      const mix = (k: number) =>
        this.from[i * 4 + k] + (this.to[i * 4 + k] - this.from[i * 4 + k]) * t;
      this.outTint.setXYZW(i, mix(0), mix(1), mix(2), mix(3) * envelope);
      this.outAngle.setX(i, this.spin[i * 2]);
      const sprite = SPRITES[SPRITE_NAMES[this.sprite[i]]];
      const cells = sprite.cols * sprite.rows;
      const cell =
        "flipbook" in sprite && sprite.flipbook
          ? Math.min(cells - 1, Math.floor(t * cells))
          : this.cell[i];
      const cw = sprite.w / sprite.cols,
        ch = sprite.h / sprite.rows;
      const px = sprite.x + (cell % sprite.cols) * cw,
        py = sprite.y + Math.floor(cell / sprite.cols) * ch;
      this.outRect.setXYZW(
        i,
        px / this.atlas.w,
        1 - (py + ch) / this.atlas.h,
        cw / this.atlas.w,
        ch / this.atlas.h,
      );
      this.outMotion.setXYZW(
        i,
        this.vel[i * 3],
        this.vel[i * 3 + 1],
        this.vel[i * 3 + 2],
        this.stretch[i],
      );
      i++;
    }
    this.geometry.instanceCount = this.count;
    if (!this.count) return;
    for (const attribute of [
      this.outPos,
      this.outSize,
      this.outTint,
      this.outAngle,
      this.outRect,
      this.outMotion,
    ]) {
      attribute.needsUpdate = true;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
    }
  }

  private move(from: number, to: number) {
    if (from === to) return;
    const copy = (array: Float32Array | Uint8Array | Uint16Array, n: number) =>
      array.copyWithin(to * n, from * n, from * n + n);
    copy(this.pos, 3);
    copy(this.vel, 3);
    copy(this.age, 1);
    copy(this.life, 1);
    copy(this.size, 2);
    copy(this.from, 4);
    copy(this.to, 4);
    copy(this.drag, 1);
    copy(this.gravity, 1);
    copy(this.spin, 2);
    copy(this.sprite, 1);
    copy(this.cell, 1);
    copy(this.stretch, 1);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
